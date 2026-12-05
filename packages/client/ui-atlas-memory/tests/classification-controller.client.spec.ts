/** 任务重连只读回，未知开始保持稳定身份，旧进度不能覆盖新状态。 */
import { expect, it, vi } from 'vitest'
import type { AtlasEntityClassificationId, EntityClassificationStart, EntityClassificationStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import { ClassificationController } from '../src/client/classification-controller.ts'

const ok = <T>(value: T) => ({ ok: true as const, value })
function task(request: EntityClassificationStart = { id: 'task' as AtlasEntityClassificationId,
  scope: { kind: 'personal' }, provider: 'controlled' }): EntityClassificationStatus {
  return { ...request, revision: 3, state: 'running', total: 12, done: 5, applied: 4, skipped: 1, failed: 0,
    inFlight: 3, startedAt: 1, updatedAt: 3, error: null }
}
function fixture() {
  const remote = {
    entityClassificationStatus: vi.fn(async (): Promise<ReturnType<typeof ok<EntityClassificationStatus | null>>> => ok(null)),
    startEntityClassification: vi.fn(async (request: EntityClassificationStart) => ok(ok(task(request)))),
    controlEntityClassification: vi.fn(async () => ok(ok({ ...task(), state: 'paused' as const, inFlight: 0 }))) }
  return { remote, controller: new ClassificationController(remote) }
}

it('uses the same start identity after an unknown response and never starts during a read', async () => {
  const f = fixture()
  await f.controller.read()
  expect(f.remote.startEntityClassification).not.toHaveBeenCalled()
  f.remote.startEntityClassification.mockRejectedValueOnce(new Error('connection lost'))
  await f.controller.start({ scope: { kind: 'personal' }, provider: 'controlled' })
  const first = f.remote.startEntityClassification.mock.calls[0]![0]
  expect(f.controller.store.getSnapshot().error).toBe('operation')
  await f.controller.start({ scope: { kind: 'personal' }, provider: 'controlled' })
  expect(f.remote.startEntityClassification.mock.calls[1]![0]).toEqual(first)
})

it('does not reuse an unconfirmed start for a different scope', async () => {
  const f = fixture()
  f.remote.startEntityClassification.mockRejectedValueOnce(new Error('connection lost'))
  await f.controller.start({ scope: { kind: 'personal' }, provider: 'controlled' })
  await f.controller.start({ scope: { kind: 'project', key: '/other' }, provider: 'controlled' })
  expect(f.remote.startEntityClassification).toHaveBeenCalledOnce()
})

it('rejects stale readbacks and keeps progress visible when the status stream disconnects', async () => {
  const f = fixture()
  const pending = Promise.withResolvers<ReturnType<typeof ok<EntityClassificationStatus | null>>>()
  f.remote.entityClassificationStatus.mockReturnValueOnce(pending.promise)
  const reading = f.controller.read()
  f.controller.receive(task())
  pending.resolve(ok({ ...task(), revision: 1, done: 1 })); await reading
  expect(f.controller.store.getSnapshot().status?.done).toBe(5)
  f.controller.receive({ ...task(), revision: 2, done: 2 })
  expect(f.controller.store.getSnapshot().status?.done).toBe(5)
  f.controller.unavailable()
  expect(f.controller.store.getSnapshot()).toMatchObject({ verified: false, status: { done: 5 } })
  f.controller.receive({ ...task(), revision: 4, state: 'paused', inFlight: 0 })
  expect(f.controller.store.getSnapshot()).toMatchObject({ verified: true, error: null, status: { state: 'paused' } })
})

it('does not publish a response after disposal', async () => {
  const f = fixture()
  const pending = Promise.withResolvers<ReturnType<typeof ok<EntityClassificationStatus | null>>>()
  f.remote.entityClassificationStatus.mockReturnValueOnce(pending.promise)
  const reading = f.controller.read(); f.controller.dispose()
  const prior = f.controller.store.getSnapshot()
  pending.resolve(ok(task())); await reading
  expect(f.controller.store.getSnapshot()).toBe(prior)
})
