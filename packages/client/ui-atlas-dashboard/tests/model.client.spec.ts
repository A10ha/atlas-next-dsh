/** 状态流、显式读取、断连和卸载遵循同一代次。 */
import { expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import { DashboardModel } from '../src/client/model.ts'
import { snapshot, classifying } from './fixture.ts'

function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

it('withdraws old facts on disconnect and accepts a replacement Host baseline', () => {
  const model = new DashboardModel({ snapshot: vi.fn() })
  model.receive({ ...snapshot(), revision: 8 })
  model.receive({ ...snapshot(), revision: 7 })
  expect(model.store.getSnapshot().snapshot?.revision).toBe(8)
  model.unavailable()
  expect(model.store.getSnapshot().verified).toBe(false)
  model.receive(snapshot())
  expect(model.store.getSnapshot().verified).toBe(true)
  expect(model.store.getSnapshot().snapshot?.revision).toBe(1)
  model.dispose(); model.receive({ ...snapshot(), revision: 9 }); model.unavailable()
  expect(model.store.getSnapshot().snapshot?.revision).toBe(1)
})

it('lets the newest stream update supersede a pending manual refresh', async () => {
  const pending = deferred<{ ok: true; value: ReturnType<typeof snapshot> }>()
  const remote = { snapshot: vi.fn(() => pending.promise) }, model = new DashboardModel(remote)
  const reading = model.read()
  expect(model.store.getSnapshot().reading).toBe(true)
  model.receive({ ...snapshot(), revision: 3 })
  pending.resolve({ ok: true, value: snapshot() }); await reading
  expect(model.store.getSnapshot().snapshot?.revision).toBe(3)
})

it('rejects reads from a lost generation or disposed owner', async () => {
  for (const end of ['disconnect', 'dispose'] as const) {
    const pending = deferred<{ ok: true; value: ReturnType<typeof snapshot> }>()
    const model = new DashboardModel({ snapshot: () => pending.promise })
    const reading = model.read()
    if (end === 'disconnect') model.unavailable(); else model.dispose()
    pending.resolve({ ok: true, value: snapshot() }); await reading
    expect(model.store.getSnapshot().verified).toBe(false)
    model.dispose(); await model.read()
  }
})

it('publishes explicit successful reads and withdraws failed reads without leaking errors', async () => {
  const remote = { snapshot: vi.fn(async () => ({ ok: true as const, value: snapshot() })) }, model = new DashboardModel(remote)
  await model.read(); expect(model.store.getSnapshot().verified).toBe(true)
  remote.snapshot.mockRejectedValueOnce(new Error('private-provider-detail'))
  await model.read(); expect(model.store.getSnapshot().verified).toBe(false)
  expect(JSON.stringify(model.store.getSnapshot())).not.toContain('private-provider-detail')
})

it('ignores a rejected read after a newer frame or disposal', async () => {
  for (const end of ['frame', 'dispose'] as const) {
    const pending = deferred<{ ok: true; value: ReturnType<typeof snapshot> }>()
    const model = new DashboardModel({ snapshot: () => pending.promise }), reading = model.read()
    if (end === 'frame') model.receive(snapshot()); else model.dispose()
    pending.reject(new Error('old')); await reading
    expect(model.store.getSnapshot().verified).toBe(end === 'frame')
  }
})

it('withdraws an explicit Remote failure', async () => {
  const model = new DashboardModel({ snapshot: async () => ({ ok: false, error: new RemoteError('gateway/internal', 'read failed', {}) }) })
  model.receive(snapshot()); await model.read(); expect(model.store.getSnapshot().verified).toBe(false)
})

it('keeps an unchanged feature time across unrelated pushes and blocks unary refresh during reconnection', async () => {
  const remote = { snapshot: vi.fn() }, model = new DashboardModel(remote), first = snapshot()
  model.receive(first)
  const second = snapshot(); second.revision++; second.observedAt += 2000
  if (second.backup.available) second.backup.value.busy = true
  model.receive(second)
  expect(model.store.getSnapshot().since).toMatchObject({ memory: first.observedAt, backup: second.observedAt, jobs: second.observedAt })
  model.unavailable(true); await model.read()
  expect(remote.snapshot).not.toHaveBeenCalled()
  model.receive({ ...second, revision: 0 }); expect(model.store.getSnapshot().reconnecting).toBe(false)
})

it('follows classification identity, state and counts without accepting an older task revision', () => {
  const model = new DashboardModel({ snapshot: vi.fn() }), first = snapshot()
  if (!first.memory.available) throw Error('fixture')
  first.memory.value.classification = classifying()
  model.receive(first)
  const next = structuredClone(first); next.revision++; next.observedAt += 1000
  if (!next.memory.available || next.memory.value.classification === null) throw Error('fixture')
  next.memory.value.classification = { ...next.memory.value.classification, revision: 5, done: 12, applied: 9 }
  model.receive(next)
  expect(model.store.getSnapshot().since?.jobs).toBe(next.observedAt)
  const repeated = structuredClone(next); repeated.revision++; repeated.observedAt += 1000
  if (!repeated.memory.available || repeated.memory.value.classification === null) throw Error('fixture')
  repeated.memory.value.classification.updatedAt++
  model.receive(repeated)
  expect(model.store.getSnapshot().since?.jobs).toBe(next.observedAt)
  model.receive({ ...first, revision: repeated.revision + 1 })
  expect(model.store.getSnapshot().snapshot).toBe(repeated)
  const paused = structuredClone(repeated); paused.revision++; paused.observedAt += 1000
  if (!paused.memory.available || paused.memory.value.classification === null) throw Error('fixture')
  paused.memory.value.classification.state = 'paused'
  model.receive(paused)
  expect(model.store.getSnapshot().since?.jobs).toBe(paused.observedAt)
  const newer = structuredClone(paused); newer.revision++; newer.observedAt += 1000
  if (!newer.memory.available || newer.memory.value.classification === null) throw Error('fixture')
  newer.memory.value.classification.id = 'another-task' as typeof newer.memory.value.classification.id
  model.receive(newer)
  expect(model.store.getSnapshot().since?.jobs).toBe(newer.observedAt)
})
