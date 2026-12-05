/** 显式任务的权限、版本、进度和独立取消通过受控 HTTP 验证。 */
import { createServer, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MemoryEmbeddings } from '../src/embeddings.ts'
import { MemorySemanticBuild } from '../src/semantic-build.ts'
import { isActiveMemory } from '../src/entry-state.ts'
import type { AtlasEmbeddingIndexId, MemoryEmbeddingBuildStatus } from '../src/embedding-index-types.ts'
import type { AtlasMemoryId, MemoryEmbeddingSettings, MemoryEntry, MemoryResult } from '../src/types.ts'

const builders: MemorySemanticBuild[] = []; const runtimes: MemoryEmbeddings[] = []; const servers: Server[] = []
afterEach(async () => {
  await Promise.all(builders.splice(0).map(value => value.close()))
  await Promise.all(runtimes.splice(0).map(value => value.close()))
  await Promise.all(servers.splice(0).map(async (server) => {
    if (!server.listening) return
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
  }))
})
function unwrap<T>(result: MemoryResult<T>): T { if (!result.ok) throw new Error(result.code); return result.value }
function entry(index = 0): MemoryEntry {
  return { id: brandString<AtlasMemoryId>(`synthetic-${index}`), kind: 'fact', title: `记录${index}`, text: '周报周四提交',
    source: { text: '固定合成来源', label: '合成样本' }, scope: { kind: 'personal' }, revision: 1, version: 'v1',
    status: 'confirmed', enabled: true, entities: [], validations: [], history: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
}
async function fixture(options: { holdAfter?: number; count?: number; maxConcurrentRequests?: number; deadlineMs?: number } = {}) {
  const records = new Map(Array.from({ length: options.count ?? 3 }, (_, index) => {
    const value = entry(index); return [value.id, value]
  }))
  const inputs: string[][] = []; const responses: ServerResponse[] = []
  const arrivals = new Set<() => void>()
  let holdAfter = options.holdAfter ?? Infinity; let fail = false
  const reply = (response: ServerResponse, input: string[]): void => {
    if (fail) { response.writeHead(503); response.end('provider private detail'); return }
    response.end(JSON.stringify({ data: input.map((_text, index) => ({ index, embedding: [1, 0] })) }))
  }
  const server = createServer((request, response) => {
    request.setEncoding('utf8'); let body = ''
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => {
      const input = z.object({ input: z.array(z.string()) }).parse(JSON.parse(body)).input
      inputs.push(input); responses.push(response)
      for (const notify of arrivals) notify()
      if (inputs.length <= holdAfter) reply(response, input)
    })
  })
  servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Missing fixture address')
  let settings: MemoryEmbeddingSettings = { enabled: true, endpoint: `http://127.0.0.1:${address.port}/embeddings`,
    model: 'fixture', credentialRef: '', minSimilarity: 0.5 }
  let revision = 0; let permitted = true
  const current = (id: AtlasMemoryId): MemoryEntry | undefined => {
    const value = records.get(id); return value !== undefined && isActiveMemory(value) ? value : undefined
  }
  const runtime = new MemoryEmbeddings({ settings: () => settings, metadata: () => ({ revision, writable: true }),
    configure: async (value) => { settings = value; revision++ }, credential: async () => undefined,
    current: (id, version) => current(id)?.version === version, currentEntry: current, report: () => {} },
  { timeoutMs: 5000, maxResponseBytes: 65536, maxEntries: 2, maxInputChars: 256, foregroundMaxEntries: 1,
    requestDeadlineMs: options.deadlineMs ?? 2000, maxConcurrentRequests: options.maxConcurrentRequests ?? 2 })
  runtimes.push(runtime)
  const updates: MemoryEmbeddingBuildStatus[] = []; const listeners = new Set<(value: MemoryEmbeddingBuildStatus) => void>()
  const builder = new MemorySemanticBuild(runtime, { current: () => [...records.values()], permitted: () => permitted,
    changed: () => { const value = builder.status(); if (value !== null) {
      updates.push(value); for (const listener of listeners) listener(value)
    } } })
  builders.push(builder)
  return { runtime, builder, records, inputs, responses, updates,
    setPermitted: (value: boolean) => { permitted = value },
    setFailure: (value: boolean) => { fail = value },
    setSettings: (value: MemoryEmbeddingSettings, nextRevision = revision + 1) => { settings = value; revision = nextRevision },
    release: () => { holdAfter = Infinity; for (const [index, response] of responses.entries()) {
      if (!response.writableEnded && !response.destroyed) reply(response, inputs[index]!)
    } },
    waitRequests: async (count: number) => {
      if (inputs.length >= count) return
      await new Promise<void>((resolve) => { const notify = (): void => {
        if (inputs.length >= count) { arrivals.delete(notify); resolve() }
      }; arrivals.add(notify) })
    },
    waitStatus: async (predicate: (value: MemoryEmbeddingBuildStatus) => boolean): Promise<MemoryEmbeddingBuildStatus> => {
      const value = builder.status(); if (value !== null && predicate(value)) return value
      return new Promise((resolve) => { const notify = (next: MemoryEmbeddingBuildStatus): void => {
        if (predicate(next)) { listeners.delete(notify); resolve(next) }
      }; listeners.add(notify) })
    },
  }
}
const start = { scope: { kind: 'personal' } as const, ifSettingsRevision: 0 }

it('starts only explicitly, compares settings and permits one scope at a time while publishing bounded progress', async () => {
  const value = await fixture({ holdAfter: 0 })
  expect(value.builder.status()).toBeNull(); expect(value.inputs).toEqual([])
  expect(value.builder.start({ ...start, ifSettingsRevision: 1 })).toEqual({ ok: false, code: 'conflict' })
  value.setPermitted(false)
  expect(value.builder.start(start)).toEqual({ ok: false, code: 'permission-denied' })
  value.setPermitted(true)
  const configuration = value.runtime.status().value
  value.setSettings({ ...configuration, enabled: false }, 0)
  expect(value.builder.start(start)).toEqual({ ok: false, code: 'policy-changed' })
  value.setSettings(configuration, 0)
  const running = unwrap(value.builder.start(start)); await value.waitRequests(1)
  expect(unwrap(value.builder.start(start)).id).toBe(running.id)
  expect(value.builder.start({ ...start, scope: { kind: 'project', key: '/synthetic/project' } })).toEqual({ ok: false, code: 'conflict' })
  running.scope = { kind: 'project', key: '/mutated/copy' }
  expect(value.builder.status()?.scope).toEqual(start.scope)
  value.release()
  expect(await value.waitStatus(status => status.state === 'completed')).toMatchObject({ total: 3, prepared: 3, remaining: 0 })
  expect(value.inputs.map(input => input.length)).toEqual([2, 1])
  expect(value.updates.some(status => status.state === 'running' && status.prepared === 2)).toBe(true)
  const warm = unwrap(value.builder.start(start)); expect(warm.state).toBe('completed'); expect(value.inputs).toHaveLength(2)
  expect(value.builder.cancel({ id: warm.id })).toEqual({ ok: true, value: warm })
  expect(value.builder.cancel({ id: brandString<AtlasEmbeddingIndexId>('unknown') })).toEqual({ ok: false, code: 'not-found' })
  await value.builder.close(); expect(value.builder.start(start)).toEqual({ ok: false, code: 'cancelled' })
})

it('retains completed batches after cancellation and explicitly resumes only the remaining cache gap', async () => {
  const value = await fixture({ holdAfter: 1 })
  const running = unwrap(value.builder.start(start)); await value.waitRequests(2)
  const closed = once(value.responses[1]!, 'close')
  expect(unwrap(value.builder.cancel({ id: running.id }))).toMatchObject({ state: 'cancelled', prepared: 2, remaining: 1 })
  await closed
  expect(value.runtime.coverage([...value.records.values()]).covered).toBe(2)
  value.release(); unwrap(value.builder.start(start))
  expect(await value.waitStatus(status => status.state === 'completed')).toMatchObject({ prepared: 3, remaining: 0 })
  expect(value.inputs.map(input => input.length)).toEqual([2, 1, 1])
})

it.each(['configuration', 'permission', 'memory'] as const)('interrupts the in-flight HTTP immediately when %s changes', async (change) => {
  const value = await fixture({ holdAfter: 0 }); unwrap(value.builder.start(start)); await value.waitRequests(1)
  const closed = once(value.responses[0]!, 'close')
  if (change === 'configuration') value.setSettings({ ...value.runtime.status().value, model: 'changed' })
  if (change === 'permission') value.setPermitted(false)
  if (change === 'memory') value.records.delete(entry().id)
  value.builder.reconcile()
  expect(value.builder.status()).toMatchObject({ state: 'interrupted', error: change === 'configuration' ?
    'configuration-changed' : change === 'permission' ? 'permission-denied' : 'memory-changed' })
  await closed; value.release()
  expect(value.runtime.coverage([...value.records.values()]).covered).toBe(0)
})

it('binds a metadata-only version change to the new version without cancelling or repeating the encoded content', async () => {
  const value = await fixture({ holdAfter: 0, count: 1 }); unwrap(value.builder.start(start)); await value.waitRequests(1)
  const original = value.records.get(entry().id)!
  value.records.set(original.id, { ...original, version: 'metadata-v2', entities: [] })
  value.builder.reconcile(); expect(value.builder.status()?.state).toBe('running')
  value.release()
  expect(await value.waitStatus(status => status.state === 'completed')).toMatchObject({ prepared: 1, remaining: 0 })
  expect(value.inputs).toHaveLength(1)
  expect(value.runtime.coverage([...value.records.values()])).toMatchObject({ covered: 1, state: 'complete' })
})

it('reports failed document work without retaining provider bodies and retries only on another explicit start', async () => {
  const value = await fixture(); value.setFailure(true); unwrap(value.builder.start(start))
  expect(await value.waitStatus(status => status.state === 'failed')).toMatchObject({ prepared: 0, remaining: 3,
    failedCount: 2, error: 'http' })
  expect(value.inputs).toHaveLength(1); expect(JSON.stringify(value.builder.status())).not.toContain('provider private detail')
  value.setFailure(false); unwrap(value.builder.start(start))
  expect(await value.waitStatus(status => status.state === 'completed')).toMatchObject({ prepared: 3 })
  expect(value.inputs).toHaveLength(3)
})

it('keeps build ownership independent when a foreground preparation waiter is cancelled', async () => {
  const value = await fixture({ holdAfter: 0, count: 1 })
  const controller = new AbortController(); const records = [...value.records.values()]
  const foreground = value.runtime.rank(records, 'query', controller.signal); await value.waitRequests(1)
  unwrap(value.builder.start(start)); await Promise.resolve()
  controller.abort(); value.release()
  expect((await foreground).hits).toEqual([])
  expect(await value.waitStatus(status => status.state === 'completed')).toMatchObject({ prepared: 1, remaining: 0 })
  expect(value.inputs.map(input => input.length)).toEqual([2, 1])
})

it('includes request-slot waiting in the foreground deadline without cancelling the active build', async () => {
  const value = await fixture({ holdAfter: 0, count: 1, maxConcurrentRequests: 1, deadlineMs: 50 })
  unwrap(value.builder.start(start)); await value.waitRequests(1)
  const result = await value.runtime.rank([...value.records.values()], 'query', new AbortController().signal)
  expect(result.hits).toEqual([]); expect(value.inputs).toHaveLength(1); expect(value.builder.status()?.state).toBe('running')
  value.release()
  expect(await value.waitStatus(status => status.state === 'completed')).toMatchObject({ prepared: 1 })
})

it('closes an active build to quiescence and never restarts it from status reads', async () => {
  const value = await fixture({ holdAfter: 0 }); unwrap(value.builder.start(start)); await value.waitRequests(1)
  const closed = once(value.responses[0]!, 'close')
  await value.builder.close(); await closed
  expect(value.builder.status()).toMatchObject({ state: 'interrupted', error: 'cancelled' })
  expect(value.inputs).toHaveLength(1)
})

it('finishes an empty explicit scope without network work and can close before any task exists', async () => {
  const value = await fixture({ count: 0 })
  expect(unwrap(value.builder.start(start))).toMatchObject({ state: 'completed', total: 0, prepared: 0, remaining: 0 })
  expect(value.inputs).toEqual([])
  const neverStarted = await fixture({ count: 0 }); await neverStarted.builder.close()
  expect(neverStarted.builder.status()).toBeNull()
})

it('rechecks permission when a start is queued but the first batch has not begun', async () => {
  const value = await fixture(); unwrap(value.builder.start(start)); value.setPermitted(false)
  await Promise.resolve()
  expect(value.builder.status()).toMatchObject({ state: 'interrupted', error: 'permission-denied' })
  expect(value.inputs).toEqual([])
})

it.each(['stalled', 'rejected'] as const)('fails visibly when the preparation capability is %s', async (mode) => {
  const value = await fixture({ count: 1 })
  const prepare = vi.spyOn(value.runtime, 'prepare')
  if (mode === 'stalled') prepare.mockResolvedValueOnce({ covered: 0, total: 1, state: 'partial' })
  else prepare.mockRejectedValueOnce(new Error('backend-private-detail'))
  try {
    unwrap(value.builder.start(start))
    const status = await value.waitStatus(next => next.state === 'failed')
    expect(status.error).toBe('no-progress'); expect(JSON.stringify(status)).not.toContain('backend-private-detail')
  } finally { prepare.mockRestore() }
})

it('does not let a cancelled older task failure overwrite the next explicit task', async () => {
  const value = await fixture({ count: 1 })
  const entered = Promise.withResolvers<undefined>()
  const old = Promise.withResolvers<Awaited<ReturnType<MemoryEmbeddings['prepare']>>>()
  const prepare = vi.spyOn(value.runtime, 'prepare').mockImplementationOnce(() => { entered.resolve(undefined); return old.promise })
  try {
    const first = unwrap(value.builder.start(start)); await entered.promise
    value.builder.cancel({ id: first.id }); prepare.mockRestore()
    const second = unwrap(value.builder.start(start)); old.reject(new Error('older task failed late'))
    const completed = await value.waitStatus(status => status.id === second.id && status.state === 'completed')
    expect(completed.prepared).toBe(1)
    expect(value.updates.some(status => status.id === second.id && status.state === 'failed')).toBe(false)
  } finally { old.resolve({ covered: 0, total: 1, state: 'partial' }); prepare.mockRestore() }
})
