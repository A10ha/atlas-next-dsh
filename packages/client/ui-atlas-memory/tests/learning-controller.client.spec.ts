/** 明确的远程完成屏障覆盖取消、读回竞态及卸载。 */
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { LearningStatus } from '@deepseek-ai/dsh-atlas-learning/types'
import type { AtlasLearningBatchId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { LearningController } from '../src/client/learning-controller.ts'

const idle: LearningStatus = { state: 'idle', active: null, queued: 0, automaticAdmission: 'review-only', error: null }
const controllers: LearningController[] = []
afterEach(() => { for (const controller of controllers.splice(0)) controller.dispose() })
function setup(status: () => Promise<RemoteResult<LearningStatus>> = async () => ({ ok: true, value: idle })) {
  const remote = { status: vi.fn(status), cancel: vi.fn(async (): Promise<RemoteResult<LearningStatus>> => ({ ok: true, value: idle })),
    retry: vi.fn(async (): Promise<RemoteResult<boolean>> => ({ ok: true, value: true })) }
  const controller = new LearningController(remote)
  controllers.push(controller)
  return { remote, controller }
}

it('does not replace an unavailable initial read with an invented idle state', async () => {
  const { remote, controller } = setup(async () => { throw new Error('offline') })
  await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ status: null, error: 'read', reading: false })
  expect(remote.cancel).not.toHaveBeenCalled()
  expect(remote.retry).not.toHaveBeenCalled()
  remote.status.mockResolvedValue({ ok: true, value: idle })
  await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ status: idle, error: null })
})

it('keeps the confirmed cancellation when an earlier status read arrives late', async () => {
  const older = Promise.withResolvers<RemoteResult<LearningStatus>>()
  const { controller } = setup(() => older.promise)
  const reading = controller.read()
  await controller.cancel()
  older.resolve({ ok: true, value: { ...idle, state: 'running', queued: 1 } })
  await reading
  expect(controller.store.getSnapshot()).toMatchObject({ status: idle, busy: false, reading: false })
})

it('retains an unknown cancellation until the user explicitly refreshes', async () => {
  const { remote, controller } = setup()
  remote.cancel.mockRejectedValue(new Error('response lost'))
  await controller.read()
  await controller.cancel()
  await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ status: idle, busy: false, error: 'operation' })
  await controller.read(true)
  expect(controller.store.getSnapshot().error).toBeNull()
})

it('retries only the selected failed batch and reads its actual current state', async () => {
  const { remote, controller } = setup(async () => ({ ok: true, value: { ...idle, state: 'running', queued: 1 } }))
  await controller.retry('batch' as AtlasLearningBatchId)
  expect(remote.retry).toHaveBeenCalledWith({ id: 'batch' })
  expect(controller.store.getSnapshot()).toMatchObject({ status: { state: 'running', queued: 1 }, busy: false, error: null })
})

it('ignores cancellation and status responses after disposal', async () => {
  const cancelled = Promise.withResolvers<RemoteResult<LearningStatus>>()
  const { remote, controller } = setup()
  remote.cancel.mockReturnValue(cancelled.promise)
  const pending = controller.cancel()
  const before = controller.store.getSnapshot()
  controller.dispose()
  cancelled.resolve({ ok: true, value: { ...idle, state: 'paused' } })
  await pending
  expect(controller.store.getSnapshot()).toBe(before)
})

it('reports structured read and cancellation refusals and keeps the observed operation failure', async () => {
  const { remote, controller } = setup()
  const refusal = { ok: false as const, error: new RemoteError('gateway/internal', 'Controlled refusal', {}) }
  remote.status.mockResolvedValueOnce(refusal)
  await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ error: 'read', reading: false, status: null })
  remote.cancel.mockResolvedValueOnce(refusal)
  await controller.cancel(); await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ status: idle, error: 'operation', busy: false })
})

it.each(['refusal', 'false', 'throw'] as const)('keeps a refused retry visible after %s', async (failure) => {
  const { remote, controller } = setup()
  if (failure === 'refusal') remote.retry.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Retry refused', {}) })
  else if (failure === 'false') remote.retry.mockResolvedValueOnce({ ok: true, value: false })
  else remote.retry.mockRejectedValueOnce(new Error('Retry response lost'))
  await controller.retry('observed-batch' as AtlasLearningBatchId)
  expect(controller.store.getSnapshot()).toMatchObject({ busy: false, error: 'operation' })
})

it('does not start overlapping cancellation or retry operations', async () => {
  const { remote, controller } = setup()
  const response = Promise.withResolvers<RemoteResult<LearningStatus>>()
  remote.cancel.mockReturnValueOnce(response.promise)
  const pending = controller.cancel()
  await controller.cancel(); await controller.retry('batch' as AtlasLearningBatchId)
  expect(remote.cancel).toHaveBeenCalledOnce(); expect(remote.retry).not.toHaveBeenCalled()
  response.resolve({ ok: true, value: idle }); await pending
  expect(controller.store.getSnapshot()).toMatchObject({ status: idle, busy: false, error: null })
})

it.each(['resolve', 'reject'] as const)('ignores a late retry %s after disposal', async (completion) => {
  const { remote, controller } = setup()
  const response = Promise.withResolvers<RemoteResult<boolean>>()
  remote.retry.mockReturnValueOnce(response.promise)
  const pending = controller.retry('batch' as AtlasLearningBatchId)
  controller.dispose(); const final = controller.store.getSnapshot()
  if (completion === 'resolve') response.resolve({ ok: true, value: true })
  else response.reject(new Error('Late retry failure'))
  await pending; await controller.read(); await controller.cancel(); await controller.retry('batch' as AtlasLearningBatchId)
  controller.unavailable()
  expect(remote.status).not.toHaveBeenCalled()
  expect(controller.store.getSnapshot()).toBe(final)
})

it('ignores an obsolete read rejection and an aborted cancellation rejection', async () => {
  const { remote, controller } = setup()
  const response = Promise.withResolvers<RemoteResult<LearningStatus>>()
  remote.status.mockReturnValueOnce(response.promise)
  const reading = controller.read(); await controller.read()
  const current = controller.store.getSnapshot()
  response.reject(new Error('Obsolete read')); await reading
  expect(controller.store.getSnapshot()).toBe(current)
  const cancellation = Promise.withResolvers<RemoteResult<LearningStatus>>()
  remote.cancel.mockReturnValueOnce(cancellation.promise)
  const cancelling = controller.cancel(); controller.dispose()
  const final = controller.store.getSnapshot()
  cancellation.reject(new Error('Late cancellation')); await cancelling
  expect(controller.store.getSnapshot()).toBe(final)
})

it('marks an unavailable invalidation stream without replacing the last known task status', async () => {
  const { controller } = setup()
  await controller.read(); controller.unavailable()
  expect(controller.store.getSnapshot()).toMatchObject({ status: idle, reading: false, error: 'read' })
})
