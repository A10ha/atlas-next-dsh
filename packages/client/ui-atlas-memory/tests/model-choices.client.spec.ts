/** 原生目录只接受最新响应，卸载和失败不会复活旧读取。 */
import { expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import { MemoryModels } from '../src/client/model-choices.ts'

type Response = Awaited<ReturnType<ClientRemote['session']['modelCatalog']>>
const catalog: Response = { ok: true, value: { default: { provider: 'native', model: 'one' }, routableProviders: ['native'], failures: [],
  groups: [{ id: 'native', name: 'Native provider', models: [{ id: 'one', name: 'Model one' }] }] } }
it('uses native route identities and preserves known choices after a failed refresh', async () => {
  const modelCatalog = vi.fn<ClientRemote['session']['modelCatalog']>().mockResolvedValueOnce(catalog).mockRejectedValueOnce(new Error('Disconnected'))
  const models = new MemoryModels({ modelCatalog })
  await models.load()
  expect(models.store.getSnapshot()).toEqual({ status: 'ready', partial: false, selection: { provider: 'native', model: 'one' }, items: [{ provider: 'native', model: 'one', label: 'Native provider / Model one' }] })
  await models.load()
  expect(models.store.getSnapshot()).toMatchObject({ status: 'error', items: [{ provider: 'native', model: 'one' }] })
})
it('ignores superseded responses and all work after disposal', async () => {
  const first = Promise.withResolvers<Response>(); const second = Promise.withResolvers<Response>()
  const modelCatalog = vi.fn<ClientRemote['session']['modelCatalog']>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const models = new MemoryModels({ modelCatalog })
  const older = models.load(); const newer = models.load()
  second.resolve(catalog); await newer
  first.resolve({ ok: true, value: { ...catalog.value, groups: [] } }); await older
  expect(models.store.getSnapshot().items).toHaveLength(1)
  const late = Promise.withResolvers<Response>()
  modelCatalog.mockReturnValueOnce(late.promise)
  const pending = models.load(); models.dispose()
  const before = models.store.getSnapshot()
  late.resolve(catalog); await pending; await models.load()
  expect(models.store.getSnapshot()).toBe(before)
  expect(modelCatalog).toHaveBeenCalledTimes(3)
})

it('keeps prior choices on a structured refusal and does not publish an obsolete rejection', async () => {
  const modelCatalog = vi.fn<ClientRemote['session']['modelCatalog']>().mockResolvedValue(catalog)
  const models = new MemoryModels({ modelCatalog })
  await models.load()
  modelCatalog.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'Catalog refused', {}) })
  await models.load()
  expect(models.store.getSnapshot()).toMatchObject({ status: 'error', items: [{ provider: 'native', model: 'one' }] })
  const first = Promise.withResolvers<Response>()
  modelCatalog.mockReturnValueOnce(first.promise)
  const pending = models.load(); await models.load()
  const current = models.store.getSnapshot()
  first.reject(new Error('Obsolete catalog')); await pending
  expect(models.store.getSnapshot()).toBe(current)
  models.dispose()
})
