/** 范围、配置及任务流的并发读写不覆盖更新的准备进度。 */
import { afterEach, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type {} from '@deepseek-ai/dsh-atlas-memory/remote'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { AtlasEmbeddingIndexId, MemoryEmbeddingBuildStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { EmbeddingIndexController } from '../src/client/embedding-index.ts'

const task: MemoryEmbeddingBuildStatus = { id: 'task' as AtlasEmbeddingIndexId, scope: { kind: 'personal' }, settingsRevision: 1,
  state: 'running', total: 10, prepared: 2, remaining: 8, failedCount: 0, startedAt: 1, updatedAt: 2, error: null }
const refusal = { ok: false as const, error: new RemoteError('gateway/internal', 'Controlled disconnection', {}) }
const controllers: EmbeddingIndexController[] = []
afterEach(() => { for (const controller of controllers.splice(0)) controller.dispose() })
function fixture() {
  const remote = {
    embeddingIndexStatus: vi.fn<ClientRemote['atlasMemory']['embeddingIndexStatus']>().mockResolvedValue({ ok: true, value: null }),
    startEmbeddingIndex: vi.fn<ClientRemote['atlasMemory']['startEmbeddingIndex']>().mockResolvedValue({ ok: true, value: { ok: true, value: task } }),
    cancelEmbeddingIndex: vi.fn<ClientRemote['atlasMemory']['cancelEmbeddingIndex']>().mockResolvedValue({ ok: true,
      value: { ok: true, value: { ...task, state: 'cancelled', error: 'cancelled' } } }),
  }
  const controller = new EmbeddingIndexController(remote)
  controllers.push(controller)
  return { controller, remote }
}

it('requires an observed configuration and never starts from a scope or settings selection', async () => {
  const { controller, remote } = fixture()
  await controller.start()
  expect(remote.startEmbeddingIndex).not.toHaveBeenCalled()
  expect(controller.setSettingsRevision(null)).toBe(false)
  expect(controller.setSettingsRevision(1)).toBe(true)
  const current = controller.store.getSnapshot()
  controller.selectScope({ kind: 'personal' })
  expect(controller.store.getSnapshot()).toBe(current)
  expect(remote.startEmbeddingIndex).not.toHaveBeenCalled()
  await controller.start()
  expect(remote.startEmbeddingIndex).toHaveBeenCalledWith({ scope: { kind: 'personal' }, ifSettingsRevision: 1 })
  expect(controller.store.getSnapshot()).toMatchObject({ status: task, working: false })
})

it('hides stale counts after scope or settings changes and identifies a current task in another scope', () => {
  const { controller } = fixture()
  controller.setSettingsRevision(1); controller.receive(task)
  const project = { kind: 'project' as const, key: '/project' }
  controller.selectScope(project)
  expect(controller.store.getSnapshot()).toMatchObject({ scope: project, status: null })
  controller.receive(task)
  expect(controller.store.getSnapshot()).toMatchObject({ status: null, otherScope: { kind: 'personal' } })
  controller.receive({ ...task, state: 'completed', prepared: 10, remaining: 0 })
  expect(controller.store.getSnapshot().otherScope).toBeNull()
  controller.setSettingsRevision(2); controller.receive(task)
  expect(controller.store.getSnapshot()).toMatchObject({ settingsRevision: 2, status: null, otherScope: null })
  controller.receive(null)
  expect(controller.store.getSnapshot().status).toBeNull()
})

it.each(['refusal', 'throw'] as const)('reports a %s status read without pretending that preparation stopped', async (failure) => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1); controller.receive(task)
  if (failure === 'refusal') remote.embeddingIndexStatus.mockResolvedValueOnce(refusal)
  else remote.embeddingIndexStatus.mockRejectedValueOnce(new Error('Status response lost'))
  await controller.read()
  expect(controller.store.getSnapshot()).toMatchObject({ status: null, reading: false, error: 'semantic.readFailed' })
  controller.receive(task)
  expect(controller.store.getSnapshot()).toMatchObject({ status: task, error: null })
})

it.each(['carrier', 'business', 'throw'] as const)('retains an explicit operation error after %s until the user refreshes', async (failure) => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1)
  if (failure === 'carrier') remote.startEmbeddingIndex.mockResolvedValueOnce(refusal)
  else if (failure === 'business') remote.startEmbeddingIndex.mockResolvedValueOnce({ ok: true, value: { ok: false, code: 'conflict' } })
  else remote.startEmbeddingIndex.mockRejectedValueOnce(new Error('Start response lost'))
  await controller.start()
  const error = failure === 'business' ? 'error.conflict' : 'semantic.operationUnconfirmed'
  expect(controller.store.getSnapshot()).toMatchObject({ status: null, working: false, error })
  controller.receive(task)
  expect(controller.store.getSnapshot()).toMatchObject({ status: task, error })
  await controller.read(true)
  expect(controller.store.getSnapshot()).toMatchObject({ status: null, error: null })
})

it('cancels only the observed task and keeps its reusable prepared count', async () => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1); controller.receive(task)
  await controller.cancel(task.id)
  expect(remote.cancelEmbeddingIndex).toHaveBeenCalledWith({ id: task.id })
  expect(controller.store.getSnapshot()).toMatchObject({ status: { state: 'cancelled', prepared: 2, remaining: 8 }, working: false })
})

it('does not replace newer streamed progress with an older start or read response', async () => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1)
  const started = Promise.withResolvers<Awaited<ReturnType<typeof remote.startEmbeddingIndex>>>()
  remote.startEmbeddingIndex.mockReturnValueOnce(started.promise)
  const starting = controller.start()
  const newer = { ...task, prepared: 7, remaining: 3, updatedAt: 7 }
  controller.receive(newer)
  started.resolve({ ok: true, value: { ok: true, value: task } }); await starting
  expect(controller.store.getSnapshot()).toMatchObject({ status: newer, working: false })
  const read = Promise.withResolvers<Awaited<ReturnType<typeof remote.embeddingIndexStatus>>>()
  remote.embeddingIndexStatus.mockReturnValueOnce(read.promise)
  const reading = controller.read()
  const complete = { ...newer, state: 'completed' as const, prepared: 10, remaining: 0 }
  controller.receive(complete)
  read.resolve({ ok: true, value: task }); await reading
  expect(controller.store.getSnapshot().status).toEqual(complete)
})

it('keeps accepted background work visible without moving the selected scope or overlapping operations', async () => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1)
  const started = Promise.withResolvers<Awaited<ReturnType<typeof remote.startEmbeddingIndex>>>()
  remote.startEmbeddingIndex.mockReturnValueOnce(started.promise)
  const starting = controller.start()
  await controller.start(); await controller.cancel(task.id)
  expect(remote.startEmbeddingIndex).toHaveBeenCalledOnce(); expect(remote.cancelEmbeddingIndex).not.toHaveBeenCalled()
  controller.selectScope({ kind: 'session', key: 'different-session' as SessionId })
  started.resolve({ ok: true, value: { ok: true, value: task } }); await starting
  expect(controller.store.getSnapshot()).toMatchObject({ scope: { kind: 'session', key: 'different-session' },
    status: null, otherScope: task.scope, working: false })
  expect(controller.activity.getSnapshot()).toMatchObject({ status: task })
})

it('ignores obsolete read and operation rejections and all work after disposal', async () => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1)
  const read = Promise.withResolvers<Awaited<ReturnType<typeof remote.embeddingIndexStatus>>>()
  remote.embeddingIndexStatus.mockReturnValueOnce(read.promise)
  const reading = controller.read(); controller.receive(task)
  const current = controller.store.getSnapshot()
  read.reject(new Error('Obsolete read')); await reading
  expect(controller.store.getSnapshot()).toBe(current)
  const cancelled = Promise.withResolvers<Awaited<ReturnType<typeof remote.cancelEmbeddingIndex>>>()
  remote.cancelEmbeddingIndex.mockReturnValueOnce(cancelled.promise)
  const cancelling = controller.cancel(task.id); controller.dispose()
  const final = controller.store.getSnapshot()
  cancelled.reject(new Error('Late cancellation')); await cancelling
  await controller.read(); await controller.start(); await controller.cancel(task.id)
  controller.receive(task); controller.unavailable(); controller.selectScope({ kind: 'personal' })
  expect(controller.setSettingsRevision(9)).toBe(false)
  expect(controller.store.getSnapshot()).toBe(final)
})

it('marks a lost progress stream as unknown and ignores an older read when the configuration changes', async () => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1); controller.receive(task); controller.unavailable()
  expect(controller.store.getSnapshot()).toMatchObject({ status: null, error: 'semantic.readFailed' })
  const read = Promise.withResolvers<Awaited<ReturnType<typeof remote.embeddingIndexStatus>>>()
  remote.embeddingIndexStatus.mockReturnValueOnce(read.promise)
  const reading = controller.read(); controller.setSettingsRevision(2)
  const current = controller.store.getSnapshot()
  read.resolve({ ok: true, value: task }); await reading
  expect(controller.store.getSnapshot()).toBe(current)
})

it('keeps global progress across scope changes and announces each confirmed terminal task once', () => {
  const { controller } = fixture()
  controller.setSettingsRevision(1); controller.receive(task)
  controller.selectScope({ kind: 'project', key: '/another-project' })
  expect(controller.activity.getSnapshot().status).toEqual(task)
  const complete = { ...task, state: 'completed' as const, prepared: 10, remaining: 0 }
  controller.receive(complete)
  expect(controller.store.getSnapshot().status).toBeNull()
  expect(controller.activity.getSnapshot()).toMatchObject({ status: complete, notice: { id: task.id, state: 'completed' } })
  controller.dismissNotice(task.id)
  controller.receive(complete)
  expect(controller.activity.getSnapshot().notice).toBeNull()
  const next = { ...task, id: 'next' as AtlasEmbeddingIndexId }
  controller.receive(next)
  expect(controller.activity.getSnapshot().notice).toBeNull()
  controller.receive({ ...next, state: 'completed', prepared: 10, remaining: 0 })
  controller.dismissNotice(task.id)
  expect(controller.activity.getSnapshot().notice?.id).toBe(next.id)
  controller.dismissNotice(next.id)
  expect(controller.activity.getSnapshot()).toMatchObject({ notice: null })
})

it.each(['cancelled', 'interrupted', 'failed'] as const)('announces a confirmed %s without reporting successful preparation', (state) => {
  const { controller } = fixture()
  controller.setSettingsRevision(1); controller.receive(task)
  controller.receive({ ...task, state, error: state === 'cancelled' ? 'cancelled' : 'network' })
  expect(controller.activity.getSnapshot().notice).toEqual({ id: task.id, state })
})

it('does not replay a previous completion on reconnect but reports an explicit empty preparation', async () => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1)
  const complete = { ...task, state: 'completed' as const, total: 0, prepared: 0, remaining: 0 }
  remote.embeddingIndexStatus.mockResolvedValue({ ok: true, value: complete })
  await controller.read(); await controller.read()
  expect(controller.activity.getSnapshot()).toMatchObject({ status: complete, notice: null })
  remote.startEmbeddingIndex.mockResolvedValue({ ok: true, value: { ok: true, value: complete } })
  await controller.start()
  expect(controller.activity.getSnapshot().notice).toEqual({ id: task.id, state: 'completed' })
})

it('shows uncertain progress without inventing completion and rejects old configuration readiness', async () => {
  const { controller, remote } = fixture()
  controller.receive(task)
  controller.setSettingsRevision(1)
  controller.unavailable()
  expect(controller.activity.getSnapshot()).toMatchObject({ status: task, notice: null })
  controller.setSettingsRevision(2)
  controller.receive(task)
  controller.receive({ ...task, state: 'completed', prepared: 10, remaining: 0 })
  expect(controller.activity.getSnapshot().notice).toBeNull()
  controller.receive({ ...task, state: 'interrupted', error: 'configuration-changed' })
  expect(controller.activity.getSnapshot()).toMatchObject({ notice: { id: task.id, state: 'interrupted' } })
  controller.setSettingsRevision(3)
  expect(controller.activity.getSnapshot()).toMatchObject({ status: null, notice: null })
  remote.startEmbeddingIndex.mockResolvedValueOnce(refusal)
  await controller.start()
  expect(controller.store.getSnapshot().error).toBe('semantic.operationUnconfirmed')
})

it('cannot publish global results or acknowledge a later task after disposal', () => {
  const { controller } = fixture()
  controller.setSettingsRevision(1); controller.receive(task)
  controller.dispose()
  const current = controller.activity.getSnapshot()
  controller.receive({ ...task, state: 'completed', prepared: 10, remaining: 0 })
  controller.dismissNotice(task.id)
  expect(controller.activity.getSnapshot()).toBe(current)
})

it('ignores a successful operation response after the controller is disposed', async () => {
  const { controller, remote } = fixture()
  controller.setSettingsRevision(1)
  const response = Promise.withResolvers<Awaited<ReturnType<typeof remote.startEmbeddingIndex>>>()
  remote.startEmbeddingIndex.mockReturnValueOnce(response.promise)
  const pending = controller.start()
  controller.dispose()
  const current = controller.activity.getSnapshot()
  response.resolve({ ok: true, value: { ok: true, value: task } })
  await pending
  expect(controller.activity.getSnapshot()).toBe(current)
})
