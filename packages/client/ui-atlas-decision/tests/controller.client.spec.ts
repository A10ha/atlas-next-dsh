/** 配置与命令读回不把匹配、响应丢失或迟到请求当成授权。 @module */
import { expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { DecisionStatus } from '@deepseek-ai/dsh-atlas-decision/types'
import type { ApprovalStatus } from '@deepseek-ai/dsh-atlas-approval/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { DecisionController, ApprovalController } from '../src/client/controller.ts'

const sessionId = 'session' as SessionId
function status(): DecisionStatus {
  return { value: { enabled: false, endpoint: 'https://example.test/v1/systemone', model: 'jev-1.2.3', credentialRef: 'JEV_KEY',
    purposes: { knowledge: false, tool: false } }, revision: 1, writable: true, state: 'disabled', active: [], checkedAt: null, error: null, httpStatus: null }
}
function approval(): ApprovalStatus {
  return { sessionId, mode: 'off', tools: [], scope: 'workspace', revision: 1, automaticAvailable: false,
    thresholdsConfigured: false, connectionReady: false, last: null, error: null }
}

it('retains a draft on refresh and refuses to overwrite a newer settings revision', async () => {
  let saved = status()
  const configure = vi.fn(async () => ({ ok: true as const, value: saved }))
  const controller = new DecisionController({ status: async () => ({ ok: true, value: saved }),
    configure, testConnection: vi.fn(), cancel: vi.fn() })
  await controller.read()
  const draft = { ...saved.value, model: 'jev-2.0.0' }
  controller.change(draft)
  saved = { ...saved, revision: 2 }
  await controller.read(); await controller.save()
  expect(configure).not.toHaveBeenCalled()
  expect(controller.store.getSnapshot()).toMatchObject({ draft, revision: 1, status: { revision: 2 } })
  controller.reload()
  expect(controller.store.getSnapshot()).toMatchObject({ draft: saved.value, revision: 2 })
  controller.dispose()
})

it('confirms a lost save response through a read without replaying configuration', async () => {
  let saved = status()
  const configure = vi.fn(async (request: { value: DecisionStatus['value']; revision: number }) => {
    saved = { ...saved, value: request.value, revision: request.revision + 1 }
    throw new Error('Lost response')
  })
  const controller = new DecisionController({ status: async () => ({ ok: true, value: saved }),
    configure, testConnection: vi.fn(), cancel: vi.fn() })
  await controller.read()
  controller.change({ ...saved.value, enabled: true, purposes: { knowledge: true, tool: false } })
  await controller.save()
  expect(configure).toHaveBeenCalledOnce()
  expect(controller.store.getSnapshot()).toMatchObject({ revision: 2, busy: false, notice: { key: 'saved', success: true } })
  controller.dispose()
})

it('keeps the connection draft after an unconfirmed save and sends no test implicitly', async () => {
  const saved = status()
  const testConnection = vi.fn()
  const controller = new DecisionController({ status: async () => ({ ok: true, value: saved }),
    configure: async () => { throw new Error('Refused') }, testConnection, cancel: vi.fn() })
  await controller.read()
  const draft = { ...saved.value, model: 'jev-2.0.0' }
  controller.change(draft); await controller.save()
  expect(controller.store.getSnapshot()).toMatchObject({ draft, notice: { key: 'saveFailed' } })
  expect(testConnection).not.toHaveBeenCalled()
  controller.dispose()
})

it('cancels only its own fixed test and drops a result after disposal', async () => {
  const pending = Promise.withResolvers<{ ok: true; value: DecisionStatus }>()
  const cancel = vi.fn(async () => ({ ok: true as const, value: true }))
  const testConnection = vi.fn(() => pending.promise)
  const controller = new DecisionController({ status: async () => ({ ok: true, value: status() }),
    configure: vi.fn(), testConnection, cancel })
  await controller.read()
  const testing = controller.test()
  const id = controller.store.getSnapshot().testing
  expect(testConnection).toHaveBeenCalledWith({ id })
  await controller.cancel()
  expect(cancel).toHaveBeenCalledWith({ id })
  controller.dispose()
  const snapshot = controller.store.getSnapshot()
  pending.resolve({ ok: true, value: { ...status(), checkedAt: 10, state: 'ready' } })
  await testing
  expect(controller.store.getSnapshot()).toBe(snapshot)
})

it.each(['ready', 'http'] as const)('keeps prior %s connection facts after a cancelled test and allows another test', async (prior) => {
  const saved: DecisionStatus = { ...status(), checkedAt: 10, state: prior === 'ready' ? 'ready' : 'failed',
    error: prior === 'ready' ? null : 'http', httpStatus: prior === 'ready' ? null : 503 }
  const pending = Promise.withResolvers<{ ok: true; value: DecisionStatus }>()
  const read = vi.fn(async () => ({ ok: true as const, value: saved }))
  const testConnection = vi.fn(async () => ({ ok: true as const, value: saved }))
    .mockImplementationOnce(async () => ({ ok: true, value: saved }))
    .mockImplementationOnce(() => pending.promise)
  const controller = new DecisionController({ status: read, configure: vi.fn(), testConnection,
    cancel: async () => ({ ok: true, value: true }) })
  await controller.read()
  await controller.test()
  expect(controller.store.getSnapshot().notice).not.toBeNull()
  const testing = controller.test()
  expect(controller.store.getSnapshot().notice).toBeNull()
  await controller.cancel()
  pending.resolve({ ok: true, value: { ...saved, error: 'cancelled', httpStatus: null } })
  await testing
  expect(controller.store.getSnapshot()).toMatchObject({ busy: false, testing: null, notice: null, status: saved })
  expect(read).toHaveBeenCalledTimes(2)
  await controller.test()
  expect(testConnection).toHaveBeenCalledTimes(3)
  expect(controller.store.getSnapshot().notice?.key).toBe(prior === 'ready' ? 'testPassed' : 'testFailed')
  controller.dispose()
})

it('retains cancellation request failures without replacing them with a cancelled test failure', async () => {
  const saved = { ...status(), checkedAt: 10, state: 'ready' as const }
  const pending = Promise.withResolvers<{ ok: true; value: DecisionStatus }>()
  const controller = new DecisionController({ status: async () => ({ ok: true, value: saved }),
    configure: vi.fn(), testConnection: () => pending.promise, cancel: async () => ({ ok: true, value: false }) })
  await controller.read()
  const testing = controller.test()
  await controller.cancel()
  expect(controller.store.getSnapshot().notice?.key).toBe('cancelFailed')
  pending.resolve({ ok: true, value: { ...saved, error: 'cancelled' } })
  await testing
  expect(controller.store.getSnapshot()).toMatchObject({ busy: false, testing: null, status: saved, notice: { key: 'cancelFailed' } })
  controller.dispose()
})

it('ignores a late cancellation failure from the previous test', async () => {
  const saved = { ...status(), checkedAt: 10, state: 'ready' as const }
  const first = Promise.withResolvers<{ ok: true; value: DecisionStatus }>()
  const second = Promise.withResolvers<{ ok: true; value: DecisionStatus }>()
  const cancellation = Promise.withResolvers<{ ok: true; value: boolean }>()
  const testConnection = vi.fn(() => first.promise).mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise)
  const controller = new DecisionController({ status: async () => ({ ok: true, value: saved }),
    configure: vi.fn(), testConnection, cancel: () => cancellation.promise })
  await controller.read()
  const testing = controller.test()
  const cancelling = controller.cancel()
  first.resolve({ ok: true, value: { ...saved, error: 'cancelled' } })
  await testing
  const next = controller.test()
  const id = controller.store.getSnapshot().testing
  cancellation.resolve({ ok: true, value: false })
  await cancelling
  expect(controller.store.getSnapshot()).toMatchObject({ busy: true, testing: id, notice: null })
  second.resolve({ ok: true, value: { ...saved, state: 'failed', error: 'timeout' } })
  await next
  expect(controller.store.getSnapshot()).toMatchObject({ busy: false, testing: null, notice: { key: 'testFailed' } })
  controller.dispose()
})

it('does not treat a matched command as a saved review mode after Host rejection', async () => {
  const command = vi.fn(async () => true)
  const controller = new ApprovalController({ status: async () => ({ ok: true, value: approval() }) }, command)
  await controller.open(sessionId)
  await controller.save(sessionId, { mode: 'shadow', tools: ['edit'], scope: 'workspace' })
  expect(command).toHaveBeenCalledExactlyOnceWith(sessionId, '/atlas-review {"mode":"shadow","tools":["edit"],"scope":"workspace"}')
  expect(controller.store.getSnapshot()).toMatchObject({ status: { mode: 'off', tools: [] }, notice: { key: 'saveFailed' } })
  controller.dispose()
})

it('confirms the exact session and tools through status without switching permission presets', async () => {
  let saved = approval()
  const command = vi.fn(async (_sessionId: SessionId, _line: string) => {
    saved = { ...saved, mode: 'shadow', tools: ['write'], revision: 2 }; return true
  })
  const controller = new ApprovalController({ status: async () => ({ ok: true, value: saved }) }, command)
  await controller.open(sessionId)
  await controller.save(sessionId, { mode: 'shadow', tools: ['write'], scope: 'workspace' })
  expect(controller.store.getSnapshot()).toMatchObject({ status: { mode: 'shadow', tools: ['write'] }, notice: { key: 'saved' } })
  expect(command.mock.calls[0]?.[1]).toMatch(/^\/atlas-review /)
  controller.dispose()
})

it('does not send a selection from another session or while a previous selection is pending', async () => {
  const pending = Promise.withResolvers<boolean>()
  const command = vi.fn(() => pending.promise)
  const controller = new ApprovalController({ status: async () => ({ ok: true, value: approval() }) }, command)
  await controller.open(sessionId)
  const value = { mode: 'off' as const, tools: [], scope: 'workspace' as const }
  await controller.save('other' as SessionId, value)
  expect(command).not.toHaveBeenCalled()
  const saving = controller.save(sessionId, value)
  await controller.save(sessionId, { ...value, tools: ['write'] })
  expect(command).toHaveBeenCalledOnce()
  pending.resolve(true); await saving
  controller.dispose()
})


it('显示具体配置字段错误，保留草稿且编辑后可重新保存', async () => {
  let saved = status()
  const configure = vi.fn(async (request: { value: DecisionStatus['value']; revision: number }) => {
    if (request.value.model === 'tev1:latest') return { ok: false as const,
      error: new RemoteError('atlas-decision/settings-invalid', 'Invalid settings', { field: 'model' }) }
    saved = { ...saved, value: request.value, revision: request.revision + 1 }
    return { ok: true as const, value: saved }
  })
  const controller = new DecisionController({ status: async () => ({ ok: true, value: saved }),
    configure, testConnection: vi.fn(), cancel: vi.fn() })
  await controller.read()
  const draft = { ...saved.value, model: 'tev1:latest' }
  controller.change(draft)
  await controller.save()
  expect(controller.store.getSnapshot()).toMatchObject({ draft, validation: 'model', busy: false, notice: null })
  expect(configure).toHaveBeenCalledOnce()
  controller.change({ ...draft, model: 'tev1:0.8b' })
  expect(controller.store.getSnapshot().validation).toBeNull()
  await controller.save()
  expect(controller.store.getSnapshot()).toMatchObject({ validation: null, notice: { key: 'saved', success: true } })
  controller.dispose()
})
