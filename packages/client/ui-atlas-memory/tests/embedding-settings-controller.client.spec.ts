/** 向量配置以真实返回区分失败、部分写入、取消和卸载。 */
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type {} from '@deepseek-ai/dsh-atlas-memory/remote'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { MemoryEmbeddingStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import { EmbeddingSettings } from '../src/client/embedding-settings.ts'

const initial: MemoryEmbeddingStatus = { revision: 1, writable: true, dimensions: null, checkedAt: null, cachedEntries: 0,
  state: 'disabled', error: null, httpStatus: null,
  value: { enabled: false, endpoint: 'https://embedding.example/v1/embeddings', model: 'controlled-model', credentialRef: 'SHARED_KEY', minSimilarity: 0.35 } }
const refusal = { ok: false as const, error: new RemoteError('gateway/internal', 'Controlled refusal', {}) }
const controllers: EmbeddingSettings[] = []
afterEach(() => { for (const controller of controllers.splice(0)) controller.dispose() })
function fixture() {
  const remote = {
    atlasMemory: {
      embeddingStatus: vi.fn<ClientRemote['atlasMemory']['embeddingStatus']>().mockResolvedValue({ ok: true, value: initial }),
      configureEmbedding: vi.fn<ClientRemote['atlasMemory']['configureEmbedding']>().mockResolvedValue({ ok: true, value: initial }),
      testEmbedding: vi.fn<ClientRemote['atlasMemory']['testEmbedding']>().mockResolvedValue({ ok: true, value: initial }),
      cancelEmbedding: vi.fn<ClientRemote['atlasMemory']['cancelEmbedding']>().mockResolvedValue({ ok: true, value: false }),
    },
    credentials: {
      describe: vi.fn<ClientRemote['credentials']['describe']>().mockResolvedValue({ ok: true, value: {} }),
      set: vi.fn<ClientRemote['credentials']['set']>().mockResolvedValue({ ok: true, value: undefined }),
    },
  }
  const controller = new EmbeddingSettings(remote)
  controllers.push(controller)
  return { controller, remote }
}

it('distinguishes no credential, an absent credential and an unavailable credential status', async () => {
  const { controller, remote } = fixture()
  await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ credentialConfigured: false, status: initial, failed: false })
  remote.credentials.describe.mockResolvedValueOnce(refusal)
  await controller.read()
  expect(controller.store.getSnapshot().credentialConfigured).toBeNull()
  remote.atlasMemory.embeddingStatus.mockResolvedValueOnce({ ok: true, value: { ...initial, value: { ...initial.value, credentialRef: '' } } })
  await controller.read()
  expect(controller.store.getSnapshot().credentialConfigured).toBeNull()
  expect(remote.credentials.describe).toHaveBeenCalledTimes(2)
})

it('retains the last verified configuration on structured read failure and ignores obsolete failures', async () => {
  const { controller, remote } = fixture()
  await controller.read()
  remote.atlasMemory.embeddingStatus.mockResolvedValueOnce(refusal)
  await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ failed: true, status: initial })
  const earlier = Promise.withResolvers<Awaited<ReturnType<typeof remote.atlasMemory.embeddingStatus>>>()
  remote.atlasMemory.embeddingStatus.mockReturnValueOnce(earlier.promise)
  const pending = controller.read(); await controller.read()
  const current = controller.store.getSnapshot()
  earlier.reject(new Error('Obsolete connection')); await pending
  expect(controller.store.getSnapshot()).toBe(current)
})

it.each(['credential', 'configuration'] as const)('reports the failed %s write without inventing a saved configuration', async (stage) => {
  const { controller, remote } = fixture()
  if (stage === 'credential') remote.credentials.set.mockResolvedValueOnce(refusal)
  else remote.atlasMemory.configureEmbedding.mockResolvedValueOnce(refusal)
  expect(await controller.save({ ifRevision: 1, value: initial.value }, stage === 'credential' ? 'synthetic-secret' : '')).toBeNull()
  expect(controller.store.getSnapshot()).toMatchObject({ busy: false, testing: false, notice: { key: 'embedding.saveFailed' } })
  if (stage === 'credential') expect(remote.atlasMemory.configureEmbedding).not.toHaveBeenCalled()
})

it('confirms a successful credential and configuration save and clears its one-shot feedback', async () => {
  const { controller, remote } = fixture()
  expect(await controller.save({ ifRevision: 1, value: initial.value }, 'synthetic-secret')).toEqual(initial)
  expect(remote.credentials.set).toHaveBeenCalledWith('SHARED_KEY', 'synthetic-secret')
  expect(remote.atlasMemory.configureEmbedding).toHaveBeenCalledWith({ ifRevision: 1, value: initial.value })
  expect(controller.store.getSnapshot()).toMatchObject({ busy: false, notice: { key: 'embedding.saved' } })
  controller.dismiss()
  expect(controller.store.getSnapshot().notice).toBeNull()
})

it('does not start overlapping writes or tests and does not publish after disposal', async () => {
  const { controller, remote } = fixture()
  const response = Promise.withResolvers<Awaited<ReturnType<typeof remote.atlasMemory.configureEmbedding>>>()
  remote.atlasMemory.configureEmbedding.mockReturnValueOnce(response.promise)
  const pending = controller.save({ ifRevision: 1, value: initial.value }, '')
  expect(await controller.save({ ifRevision: 1, value: initial.value }, '')).toBeNull()
  await controller.test()
  expect(remote.atlasMemory.configureEmbedding).toHaveBeenCalledOnce()
  expect(remote.atlasMemory.testEmbedding).not.toHaveBeenCalled()
  controller.dispose(); const final = controller.store.getSnapshot()
  response.resolve({ ok: true, value: initial }); await pending
  expect(await controller.save({ ifRevision: 1, value: initial.value }, '')).toBeNull()
  await controller.test()
  expect(controller.store.getSnapshot()).toBe(final)
})

it.each(['passed', 'business', 'carrier', 'throw'] as const)('shows the actual saved-connection test outcome for %s', async (result) => {
  const { controller, remote } = fixture()
  if (result === 'business') remote.atlasMemory.testEmbedding.mockResolvedValueOnce({ ok: true, value: { ...initial, state: 'failed', error: 'http', httpStatus: 401 } })
  if (result === 'carrier') remote.atlasMemory.testEmbedding.mockResolvedValueOnce(refusal)
  if (result === 'throw') remote.atlasMemory.testEmbedding.mockRejectedValueOnce(new Error('Test response lost'))
  await controller.test()
  expect(controller.store.getSnapshot()).toMatchObject({ busy: false, testing: false,
    notice: { key: result === 'passed' ? 'embedding.testPassed' : 'embedding.testFailed' } })
  expect(remote.atlasMemory.embeddingStatus).toHaveBeenCalledOnce()
})

it.each(['carrier', 'throw'] as const)('keeps cancellation uncertainty visible for %s', async (failure) => {
  const { controller, remote } = fixture()
  if (failure === 'carrier') remote.atlasMemory.cancelEmbedding.mockResolvedValueOnce(refusal)
  else remote.atlasMemory.cancelEmbedding.mockRejectedValueOnce(new Error('Cancellation lost'))
  await controller.cancel()
  expect(controller.store.getSnapshot().notice?.key).toBe('embedding.cancelFailed')
})

it('does not show a cancellation error after a confirmed idle cancellation', async () => {
  const { controller } = fixture()
  await controller.cancel()
  expect(controller.store.getSnapshot().notice).toBeNull()
})

it.each([null, 'http'] as const)('ends a cancelled test without replacing the previous %s connection fact or reporting a result', async (error) => {
  const { controller, remote } = fixture()
  remote.atlasMemory.testEmbedding.mockResolvedValueOnce({ ok: true, value: { ...initial, error: 'http', httpStatus: 503 } })
  await controller.test()
  expect(controller.store.getSnapshot().notice?.key).toBe('embedding.testFailed')
  const observed: MemoryEmbeddingStatus = { ...initial, state: error === null ? 'ready' : 'failed',
    checkedAt: 1000, dimensions: 3, error, httpStatus: error === null ? null : 503 }
  remote.atlasMemory.embeddingStatus.mockResolvedValue({ ok: true, value: observed })
  const response = Promise.withResolvers<Awaited<ReturnType<typeof remote.atlasMemory.testEmbedding>>>()
  remote.atlasMemory.testEmbedding.mockReturnValueOnce(response.promise)
  const pending = controller.test()
  expect(controller.store.getSnapshot().notice).toBeNull()
  response.resolve({ ok: true, value: { ...observed, error: 'cancelled', httpStatus: null } })
  await pending
  expect(controller.store.getSnapshot()).toMatchObject({ status: observed, busy: false, testing: false, notice: null })
  remote.atlasMemory.embeddingStatus.mockResolvedValueOnce({ ok: true, value: initial })
  await controller.test()
  expect(controller.store.getSnapshot().notice?.key).toBe('embedding.testPassed')
})

it('ignores a test rejection and its refresh after the view has been disposed', async () => {
  const { controller, remote } = fixture()
  const response = Promise.withResolvers<Awaited<ReturnType<typeof remote.atlasMemory.testEmbedding>>>()
  remote.atlasMemory.testEmbedding.mockReturnValueOnce(response.promise)
  const pending = controller.test(); controller.dispose()
  const final = controller.store.getSnapshot()
  response.reject(new Error('Late test failure')); await pending
  expect(controller.store.getSnapshot()).toBe(final)
})
