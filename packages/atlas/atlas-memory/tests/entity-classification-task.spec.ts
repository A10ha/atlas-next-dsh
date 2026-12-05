/** 分类任务通过受控请求验证并发、暂停、停止、失败恢复和关闭等待。 */
import { afterEach, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { EntityClassificationTask } from '../src/entity-classification-task.ts'
import type { AtlasEntityClassificationId, AtlasEntityId, AtlasMemoryId, EntityClassificationRequest,
  EntityClassificationStart, EntityClassificationStatus, EntityClassificationSuggestion, MemoryResult } from '../src/types.ts'

type Result = MemoryResult<EntityClassificationSuggestion | null>
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { await Promise.all(cleanups.splice(0).map(cleanup => cleanup())) })
const scope = { kind: 'personal' as const }
const start: EntityClassificationStart = {
  id: brandString<AtlasEntityClassificationId>('synthetic-classification'), scope, provider: 'controlled',
}
function unwrap<T>(result: MemoryResult<T>): T { if (!result.ok) throw new Error(result.code); return result.value }
function suggestion(request: EntityClassificationRequest): EntityClassificationSuggestion {
  return { id: request.id, scope: request.scope, ifRevision: request.ifRevision,
    memoryId: brandString<AtlasMemoryId>(`source-${request.id}`), version: 'v1', stamp: 's'.repeat(64), type: 'project' }
}
function fixture(options: { count?: number
  concurrency?: number
  holdAbort?: boolean
  changed?: (value: EntityClassificationStatus, task: EntityClassificationTask) => void
  apply?: (row: EntityClassificationSuggestion, signal: AbortSignal) => Promise<MemoryResult<boolean>> } = {}) {
  const count = options.count ?? 5
  const listeners = new Set<() => void>()
  const updates: EntityClassificationStatus[] = []
  const calls: { request: EntityClassificationRequest
    signal: AbortSignal
    aborted: boolean
    complete(value: Result): void
    reject(error: Error): void }[] = []
  const applied: EntityClassificationSuggestion[] = []
  let targetsRead = 0; let active = 0; let peak = 0
  const notify = (): void => { for (const listener of listeners) listener() }
  const task = new EntityClassificationTask(options.concurrency ?? 2, {
    targets: (selected) => {
      targetsRead++
      return Array.from({ length: count }, (_, index) => ({
        id: brandString<AtlasEntityId>(`entity-${index}`), ifRevision: 1, scope: selected,
      }))
    },
    classify: (request, signal) => {
      const pending = Promise.withResolvers<Result>()
      const call = { request, signal, aborted: false, complete: pending.resolve, reject: pending.reject }
      calls.push(call); active++; peak = Math.max(peak, active)
      const abort = (): void => {
        call.aborted = true
        if (!options.holdAbort) pending.resolve({ ok: false, code: 'cancelled' })
      }
      signal.addEventListener('abort', abort, { once: true })
      notify()
      return pending.promise.finally(() => { active--; signal.removeEventListener('abort', abort) })
    },
    apply: async (row, signal) => {
      if (options.apply) {
        const result = await options.apply(row, signal)
        if (!result.ok) return result
      }
      if (signal.aborted) return { ok: false, code: 'cancelled' }
      applied.push(row)
      return { ok: true, value: true }
    },
    changed: () => { const value = task.status(); if (value) { updates.push(value); options.changed?.(value, task) }; notify() },
  })
  cleanups.push(async () => {
    const closing = task.close()
    for (const call of calls) call.complete({ ok: false, code: 'cancelled' })
    await closing
  })
  const wait = async (predicate: () => boolean): Promise<void> => {
    if (predicate()) return
    await new Promise<void>((resolve) => { const listener = (): void => {
      if (predicate()) { listeners.delete(listener); resolve() }
    }; listeners.add(listener) })
  }
  return { task, calls, applied, updates, targetsRead: () => targetsRead, peak: () => peak,
    waitCalls: (total: number) => wait(() => calls.length >= total),
    waitStatus: async (predicate: (value: EntityClassificationStatus) => boolean) => {
      await wait(() => { const value = task.status(); return value !== null && predicate(value) })
      return task.status()!
    },
    succeed: (index: number) => { const call = calls[index]!; call.complete({ ok: true, value: suggestion(call.request) }) },
  }
}

it('starts explicitly and fills a bounded parallel window instead of waiting for each individual entity', async () => {
  const f = fixture({ count: 7, concurrency: 3 })
  expect(f.task.status()).toBeNull(); expect(f.calls).toEqual([])
  expect(unwrap(f.task.start(start))).toMatchObject({ state: 'running', total: 7, done: 0 })
  await f.waitCalls(3)
  expect(f.calls).toHaveLength(3); expect(f.task.status()?.inFlight).toBe(3)
  f.succeed(0); await f.waitCalls(4)
  expect(f.applied).toHaveLength(1)
  for (let index = 1; index < 7; index++) { await f.waitCalls(index + 1); f.succeed(index) }
  expect(await f.waitStatus(value => value.state === 'completed'))
    .toMatchObject({ done: 7, applied: 7, skipped: 0, failed: 0, inFlight: 0 })
  expect(f.peak()).toBe(3)
  expect(new Set(f.applied.map(row => row.id)).size).toBe(7)
  expect(f.updates.every(value => value.id === start.id)).toBe(true)
  expect(f.updates.every((value, index) => index === 0 || value.revision > f.updates[index - 1]!.revision)).toBe(true)
})

it('pauses active requests and resumes only unfinished entities while keeping already applied results', async () => {
  const f = fixture()
  unwrap(f.task.start(start)); await f.waitCalls(2)
  f.succeed(0); await f.waitCalls(3)
  const paused = unwrap(await f.task.control({ id: start.id, action: 'pause' }))
  expect(paused).toMatchObject({ state: 'paused', done: 1, applied: 1, failed: 0, inFlight: 0 })
  expect(f.calls.map(call => call.aborted)).toEqual([false, true, true])
  expect(f.task.start({ ...start, id: brandString<AtlasEntityClassificationId>('another') })).toEqual({ ok: false, code: 'conflict' })
  unwrap(await f.task.control({ id: start.id, action: 'resume' })); await f.waitCalls(5)
  for (let index = 3; index < 7; index++) { await f.waitCalls(index + 1); f.succeed(index) }
  expect(await f.waitStatus(value => value.state === 'completed')).toMatchObject({ done: 5, applied: 5, failed: 0 })
  expect(f.calls.filter(call => call.request.id === 'entity-0')).toHaveLength(1)
  expect(new Set(f.applied.map(row => row.id)).size).toBe(5)
})

it('waits for stopped requests to settle and refuses their late valid classifications', async () => {
  const f = fixture({ count: 3, holdAbort: true })
  unwrap(f.task.start(start)); await f.waitCalls(2)
  let stopped = false
  const stopping = f.task.control({ id: start.id, action: 'stop' }).then((result) => { stopped = true; return result })
  expect(f.task.status()?.state).toBe('stopping')
  expect(f.calls.every(call => call.signal.aborted)).toBe(true)
  await Promise.resolve(); expect(stopped).toBe(false)
  f.succeed(0); f.succeed(1)
  expect(unwrap(await stopping)).toMatchObject({ state: 'stopped', done: 0, applied: 0, inFlight: 0 })
  expect(f.applied).toEqual([]); expect(f.calls).toHaveLength(2)
  expect(await f.task.control({ id: start.id, action: 'resume' })).toEqual({ ok: false, code: 'conflict' })
})

it('keeps stop terminal when a pause from another observer arrives during cancellation', async () => {
  const f = fixture({ count: 1, holdAbort: true })
  unwrap(f.task.start(start)); await f.waitCalls(1)
  const stopping = f.task.control({ id: start.id, action: 'stop' })
  const pausing = f.task.control({ id: start.id, action: 'pause' })
  f.succeed(0)
  expect(unwrap(await stopping).state).toBe('stopped')
  expect(unwrap(await pausing).state).toBe('stopped')
  expect(f.applied).toEqual([])
})

it('returns the stopped task when its settlement observer immediately starts another task', async () => {
  const next = { ...start, id: brandString<AtlasEntityClassificationId>('observer-started-task') }
  const started: MemoryResult<EntityClassificationStatus>[] = []
  const f = fixture({ count: 1, holdAbort: true, changed: (value, task) => {
    if (value.id === start.id && value.state === 'stopped') started.push(task.start(next))
  } })
  unwrap(f.task.start(start)); await f.waitCalls(1)
  const stopping = f.task.control({ id: start.id, action: 'stop' })
  f.succeed(0)
  expect(unwrap(await stopping)).toMatchObject({ id: start.id, state: 'stopped', done: 0, applied: 0 })
  expect(started).toHaveLength(1); expect(unwrap(started[0]!).id).toBe(next.id)
  await f.waitCalls(2)
  expect(f.task.status()).toMatchObject({ id: next.id, state: 'running', done: 0 })
  f.succeed(1)
  expect(await f.waitStatus(value => value.state === 'completed')).toMatchObject({ id: next.id, done: 1, applied: 1 })
})

it('waits for an in-flight write before acknowledging pause and retains the entity when its write is cancelled', async () => {
  const writing = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  cleanups.push(async () => { release.resolve(undefined) })
  let writes = 0
  const f = fixture({ count: 2, concurrency: 1, apply: async (_row, signal) => {
    writes++
    if (writes === 1) { writing.resolve(undefined); await release.promise }
    return signal.aborted ? { ok: false, code: 'cancelled' } : { ok: true, value: true }
  } })
  unwrap(f.task.start(start)); await f.waitCalls(1); f.succeed(0); await writing.promise
  let settled = false
  const pausing = f.task.control({ id: start.id, action: 'pause' }).then((result) => { settled = true; return result })
  await Promise.resolve(); expect(settled).toBe(false)
  release.resolve(undefined)
  expect(unwrap(await pausing)).toMatchObject({ state: 'paused', done: 0, applied: 0, failed: 0 })
  expect(f.applied).toEqual([])
  unwrap(await f.task.control({ id: start.id, action: 'resume' })); await f.waitCalls(2)
  f.succeed(1); await f.waitCalls(3); f.succeed(2)
  expect(await f.waitStatus(value => value.state === 'completed')).toMatchObject({ done: 2, applied: 2 })
})

it('binds repeated starts and controls to an exact identity and returns independent status copies', async () => {
  const f = fixture({ count: 1 })
  const copy = unwrap(f.task.start(start)); await f.waitCalls(1)
  expect(unwrap(f.task.start(start)).id).toBe(start.id)
  expect(f.targetsRead()).toBe(1); expect(f.calls).toHaveLength(1)
  expect(f.task.start({ ...start, provider: 'other' })).toEqual({ ok: false, code: 'conflict' })
  expect(f.task.start({ ...start, id: brandString<AtlasEntityClassificationId>('other') })).toEqual({ ok: false, code: 'conflict' })
  expect(await f.task.control({ id: brandString<AtlasEntityClassificationId>('unknown'), action: 'stop' }))
    .toEqual({ ok: false, code: 'not-found' })
  copy.scope = { kind: 'project', key: '/synthetic' }; copy.done = 100
  expect(f.task.status()).toMatchObject({ scope, done: 0 })
  f.succeed(0); await f.waitStatus(value => value.state === 'completed')
  expect(unwrap(f.task.start(start))).toMatchObject({ state: 'completed', done: 1 })
  expect(f.targetsRead()).toBe(1); expect(f.calls).toHaveLength(1)
})

it('retains abstentions and successful writes while retrying only failed classifications', async () => {
  const f = fixture({ count: 4 })
  unwrap(f.task.start(start)); await f.waitCalls(2)
  f.calls[0]!.complete({ ok: false, code: 'preparation-failed' })
  f.calls[1]!.complete({ ok: true, value: null }); await f.waitCalls(4)
  f.succeed(2); f.calls[3]!.reject(new Error('private provider response'))
  const failed = await f.waitStatus(value => value.state === 'failed')
  expect(failed).toMatchObject({ total: 4, done: 4, applied: 1, skipped: 1, failed: 2, inFlight: 0, error: 'preparation-failed' })
  expect(JSON.stringify(failed)).not.toContain('private provider response')
  unwrap(await f.task.control({ id: start.id, action: 'resume' })); await f.waitCalls(6)
  expect(f.calls.slice(4).map(call => call.request.id)).toEqual(['entity-0', 'entity-3'])
  f.succeed(4); f.calls[5]!.complete({ ok: true, value: null })
  expect(await f.waitStatus(value => value.state === 'completed')).toMatchObject({ done: 4, applied: 2, skipped: 2, failed: 0, error: null })
  expect(f.applied.map(row => row.id).sort()).toEqual(['entity-0', 'entity-2'])
})

it('stops a failed task without discarding applied progress and allows a new scope instead of retrying it', async () => {
  const f = fixture({ count: 2, concurrency: 1 })
  unwrap(f.task.start(start)); await f.waitCalls(1)
  f.succeed(0); await f.waitCalls(2)
  f.calls[1]!.complete({ ok: false, code: 'preparation-failed' })
  await f.waitStatus(value => value.state === 'failed')
  expect(unwrap(await f.task.control({ id: start.id, action: 'stop' })))
    .toMatchObject({ id: start.id, state: 'stopped', total: 2, done: 2, applied: 1, failed: 1 })
  expect(f.calls).toHaveLength(2); expect(f.applied).toHaveLength(1)
  expect(await f.task.control({ id: start.id, action: 'resume' })).toEqual({ ok: false, code: 'conflict' })
  const next = { ...start, id: brandString<AtlasEntityClassificationId>('different-scope'),
    scope: { kind: 'project' as const, key: '/synthetic/next-project' } }
  expect(unwrap(f.task.start(next))).toMatchObject({ id: next.id, scope: next.scope, state: 'running', applied: 0 })
  await f.waitCalls(3)
  expect(f.calls[2]!.request.scope).toEqual(next.scope)
  expect(f.applied[0]!.scope).toEqual(scope)
})

it('closes to quiescence and never begins another request from retained status reads', async () => {
  const f = fixture({ count: 2, concurrency: 1, holdAbort: true })
  unwrap(f.task.start(start)); await f.waitCalls(1)
  let closed = false
  const closing = f.task.close().then(() => { closed = true })
  await Promise.resolve(); expect(closed).toBe(false)
  expect(f.calls[0]!.signal.aborted).toBe(true)
  expect(f.task.start(start)).toEqual({ ok: false, code: 'cancelled' })
  expect(await f.task.control({ id: start.id, action: 'resume' })).toEqual({ ok: false, code: 'cancelled' })
  f.succeed(0); await closing
  expect(f.task.status()).toMatchObject({ state: 'stopped', done: 0, inFlight: 0 })
  expect(f.applied).toEqual([]); expect(f.calls).toHaveLength(1)
  f.task.status(); f.task.status(); expect(f.calls).toHaveLength(1)
})

it('settles an empty explicit task and permits disposal before any task was started', async () => {
  const empty = fixture({ count: 0 })
  unwrap(empty.task.start(start))
  expect(await empty.waitStatus(value => value.state === 'completed')).toMatchObject({ total: 0, done: 0, applied: 0 })
  expect(empty.calls).toEqual([])
  const fresh = fixture(); await fresh.task.close()
  expect(fresh.task.status()).toBeNull(); expect(fresh.task.start(start)).toEqual({ ok: false, code: 'cancelled' })
})
