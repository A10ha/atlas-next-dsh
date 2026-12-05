/** 真实 Cordis 服务生命周期下验证摘要、事件合并与来源隔离。 */
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { agentEvents, type Agent, type AssistantStreamFrame } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { EntityClassificationStatus, AtlasEntityClassificationId, MemoryEmbeddingBuildStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import type { LearningStatus } from '@deepseek-ai/dsh-atlas-learning/types'
import { afterEach, expect, it, vi } from 'vitest'
import AtlasDashboard from '../src/index.ts'

const owners: Fiber[] = []
afterEach(async () => {
  for (const owner of owners.splice(0).reverse()) await owner.dispose()
  vi.unstubAllGlobals()
})
async function fixture() {
  const root = new Context()
  let ctx!: Context
  const denied = SessionId('restricted'), allowed = SessionId('allowed')
  const values = {
    preparation: null as MemoryEmbeddingBuildStatus | null,
    classification: null as EntityClassificationStatus | null,
    classificationSessions: new Set<SessionId>(),
    learning: { state: 'manual', mode: 'manual' as const, active: null, queued: 0, automaticAdmission: 'review-only', error: null } as LearningStatus & { mode: 'manual' | 'review' | 'automatic' },
  }
  const memory = vi.fn(() => ({ recall: true, semanticEnabled: false, semanticState: 'disabled', semanticError: null, settingsRevision: 1, checkedAt: null }))
  const mcp = vi.fn(() => ({ enabled: 2, connected: 1, tested: 1, failed: 0, stale: 0 }))
  const official = { apiKeyEnv: 'FIXTURE_DEEPSEEK_KEY', baseURL: 'https://api.deepseek.com/anthropic' }
  const resolve = vi.fn(async (_ref: string) => ({ value: 'synthetic-key' }))
  const discoverModels = vi.fn(async () => [{ id: 'known' }])
  const audit = SessionId('model-audit')
  const owner = root.plugin((owned: Context) => {
    ctx = owned
    owned.provide('atlasMemory', { activitySummary: memory, embeddingIndexStatus: () => values.preparation,
      entityClassificationStatus: () => values.classification,
      isEntityClassificationSession: (id: SessionId) => values.classificationSessions.has(id) } as never)
    owned.provide('atlasLearning', { activitySummary: () => values.learning } as never)
    owned.provide('atlasDecision', { status: () => ({ value: { enabled: true, purposes: { knowledge: true, tool: false }, endpoint: 'PRIVATE_ENDPOINT', credentialRef: 'PRIVATE_CREDENTIAL' },
      state: 'idle', error: null, active: [], checkedAt: null }) } as never)
    owned.provide('atlasResources', { activitySummary: mcp, catalog: () => { throw Error('不得扫描目录') } } as never)
    owned.provide('atlasChannels', { activitySummary: () => ({ configured: 1, connected: 0, paused: 1, failed: 0 }), catalog: () => { throw Error('不得读取投递') } } as never)
    owned.provide('atlasRecovery', { activitySummary: () => ({ automatic: false, state: 'off', busy: false, lastBackupAt: null, nextBackupAt: null, pendingRestore: false }), status: () => { throw Error('不得读取备份文件') } } as never)
    owned.provide('agents', { list: () => [{ id: denied, status: 'running' }, { id: allowed, status: 'running' },
      ...Array.from(values.classificationSessions, id => ({ id, status: 'running' })), { id: SessionId('idle'), status: 'idle' },
      { id: audit, status: 'running' }].map(agent => ({ ...agent, session: { header: agent.id === audit ? { origin: 'subagent' } : {} } })) } as never)
    owned.provide('settings', { describe: () => [
      { ns: 'official', value: official },
      { ns: 'pi', value: { providers: { gateway: { baseURL: 'https://fixture.invalid/v1', api: 'openai-completions' } } } },
    ] } as never)
    owned.provide('llm', { discoverModels, listConfigurableProviders: () => [
      { provider: 'deepseek-official', settingsNs: 'official', settingsPath: [] },
      { provider: 'gateway', settingsNs: 'pi', settingsPath: ['providers', 'gateway'] },
    ] } as never)
    owned.provide('credentials', { resolve } as never)
    owned.provide('remoteAccess', { allows: ({ id }: { id: string }) => id !== denied } as never)
    owned.plugin(AtlasDashboard)
  })
  owners.push(owner); await owner.await()
  await expect.poll(() => ctx.get('atlasDashboard')).toBeDefined()
  const service = ctx.get('atlasDashboard')!
  return { ctx, owner, service, values, memory, mcp, denied, allowed, audit, official, discoverModels, resolve }
}
it('authenticates the official API independently of its model directory', async () => {
  const f = await fixture()
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ is_available: true }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ is_available: false }))
  vi.stubGlobal('fetch', request)
  expect(await f.service.checkModel('deepseek-official', 'not-in-catalog')).toMatchObject({ result: 'connected' })
  expect(request).toHaveBeenCalledWith('https://api.deepseek.com/user/balance',
    expect.objectContaining({ headers: { authorization: 'Bearer synthetic-key' }, redirect: 'error' }))
  expect(f.resolve).toHaveBeenCalledWith('FIXTURE_DEEPSEEK_KEY')
  expect(f.discoverModels).not.toHaveBeenCalled()
  f.ctx.emit('llm/models-updated', 'deepseek-official')
  expect(await f.service.checkModel('deepseek-official', 'not-in-catalog')).toMatchObject({ result: 'credential-required' })
  f.ctx.emit('llm/models-updated', 'deepseek-official')
  expect(await f.service.checkModel('deepseek-official', 'not-in-catalog')).toMatchObject({ result: 'account-unavailable' })
  f.official.baseURL = 'https://gateway.invalid/anthropic'
  f.ctx.emit('llm/models-updated', 'deepseek-official')
  expect(await f.service.checkModel('deepseek-official', 'not-in-catalog')).toMatchObject({ result: 'connection-unverified' })
  expect(request).toHaveBeenCalledTimes(3)
})
it('uses the third-party route endpoint and distinguishes an unlisted model from a failed directory read', async () => {
  const f = await fixture()
  expect(await f.service.checkModel('gateway', 'known')).toMatchObject({ result: 'listed' })
  expect(f.discoverModels).toHaveBeenCalledWith('pi', { provider: 'gateway', configuredModel: 'known',
    api: 'openai-completions', baseURL: 'https://fixture.invalid/v1' }, expect.any(AbortSignal))
  expect(await f.service.checkModel('gateway', 'not-listed')).toMatchObject({ result: 'not-listed' })
  f.discoverModels.mockRejectedValueOnce(new Error('no /models endpoint'))
  expect(await f.service.checkModel('gateway', 'custom')).toMatchObject({ result: 'catalog-unavailable' })
  expect(f.resolve).not.toHaveBeenCalled()
})
it('reads lightweight owners only and filters unauthorized Session facts', async () => {
  const f = await fixture(), value = f.service.snapshot()
  expect(value.memory).toMatchObject({ available: true, value: { recall: true } })
  expect(value.sessions).toEqual({ available: true, value: [f.allowed] })
  expect(value.mcp).toMatchObject({ available: true, value: { connected: 1, tested: 1 } })
  expect(JSON.stringify(value)).not.toContain('PRIVATE_')
  f.values.preparation = { id: 'job' as never, scope: { kind: 'session', key: f.denied }, settingsRevision: 1, state: 'running', total: 70, prepared: 8, remaining: 62, failedCount: 0, startedAt: 1, updatedAt: 2, error: null }
  f.values.learning = { ...f.values.learning, state: 'running', active: { batchId: 'batch' as never, sessionId: f.denied, phase: 'extracting' } }
  expect(f.service.snapshot().memory).toMatchObject({ available: true, value: { preparation: null } })
  expect(f.service.snapshot().learning).toMatchObject({ available: true, value: { active: null } })
  f.values.preparation.scope = { kind: 'session', key: f.allowed }; f.values.learning.active!.sessionId = f.allowed
  expect(f.service.snapshot().memory).toMatchObject({ available: true, value: { preparation: { prepared: 8 } } })
  expect(f.service.snapshot().learning).toMatchObject({ available: true, value: { active: { sessionId: f.allowed } } })
})
it('contains a failed source while retaining the other current facts', async () => {
  const f = await fixture()
  f.mcp.mockImplementationOnce(() => { throw Error('unavailable') })
  const value = f.service.snapshot()
  expect(value.mcp).toEqual({ available: false })
  expect(value.backup.available).toBe(true)
  expect(value.memory.available).toBe(true)
})
it('filters classification scope and excludes its model sessions from background conversations', async () => {
  const f = await fixture()
  f.values.classification = { id: 'classification' as AtlasEntityClassificationId, scope: { kind: 'session', key: f.denied },
    provider: 'controlled', revision: 1, state: 'running', total: 43, done: 11, applied: 8, skipped: 3,
    failed: 0, inFlight: 2, startedAt: 1, updatedAt: 2, error: null }
  f.values.classificationSessions.add(SessionId('classification-model-one'))
  f.values.classificationSessions.add(SessionId('classification-model-two'))
  expect(f.service.snapshot().memory).toMatchObject({ value: { classification: null } })
  expect(f.service.snapshot().sessions).toEqual({ available: true, value: [f.allowed] })
  f.values.classification.scope = { kind: 'session', key: f.allowed }
  const controller = new AbortController(), stream = f.service.watch(controller.signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ memory: { value: { classification: { done: 11, total: 43, applied: 8 } } } })
  f.values.classification.state = 'paused'
  f.ctx.emit('atlas-memory/entity-classification-changed')
  expect((await stream.next()).value).toMatchObject({ revision: 1, memory: { value: { classification: { state: 'paused' } } } })
  controller.abort(); expect((await stream.next()).done).toBe(true)
})
it('coalesces notifications, publishes an initial snapshot and stops on cancellation', async () => {
  const f = await fixture(), controller = new AbortController(), stream = f.service.watch(controller.signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ revision: 0 })
  f.ctx.emit('atlas-memory/embedding-index-changed'); f.ctx.emit('atlas-channels/status-changed')
  expect((await stream.next()).value).toMatchObject({ revision: 2 })
  const pending = stream.next(); controller.abort()
  expect(await pending).toEqual({ done: true, value: undefined })
  const before = f.memory.mock.calls.length
  f.ctx.emit('atlas-learning/status-changed')
  expect(f.memory.mock.calls.length).toBe(before)
})
it('wakes a waiting subscriber when the service owner unloads', async () => {
  const f = await fixture(), controller = new AbortController(), stream = f.service.watch(controller.signal)[Symbol.asyncIterator]()
  await stream.next(); const pending = stream.next(); await f.owner.dispose()
  expect(await pending).toEqual({ done: true, value: undefined })
})

it('attributes only actual model attempts to accessible sessions and forgets observations after route invalidation', async () => {
  const f = await fixture()
  let route: { provider: string; model: string } | undefined
  const stream = (id: typeof f.allowed) => agentEvents(f.ctx, { id, session: {
    header: id === f.audit ? { origin: 'subagent' } : {}, requestContext: () => route,
  } } as Agent)
  const visible = stream(f.allowed), hidden = stream(f.denied)
  const base = { attemptId: 'test-attempt' as AssistantStreamFrame['attemptId'], revision: 1 }
  const start = { ...base, type: 'start', turn: 1, step: 0 } as const
  const end = { ...base, type: 'end', index: 0, outcome: { kind: 'abandoned' } } as const
  const read = () => f.service.snapshot().models
  visible.emit('agent/assistant-stream', { frame: start })
  expect(read()).toEqual({ available: true, value: [] })
  route = { provider: 'fixture', model: 'alpha' }
  hidden.emit('agent/assistant-stream', { frame: start })
  stream(f.audit).emit('agent/assistant-stream', { frame: start })
  expect(read()).toEqual({ available: true, value: [] })
  visible.emit('agent/assistant-stream', { frame: start })
  const revision = f.service.snapshot().revision
  visible.emit('agent/assistant-stream', { frame: { ...base, type: 'chunk', time: 6, index: 0, chunk: { type: 'text-delta', index: 0, text: 'PRIVATE_MESSAGE' } } })
  expect(f.service.snapshot().revision).toBe(revision)
  for (const kind of ['stop', 'error', 'aborted'] as const) {
    visible.emit('agent/assistant-stream', { frame: start })
    const reason = kind === 'stop' ? { kind } : { kind, failure: { code: 'ABORTED', message: 'PRIVATE_ERROR' } } as const
    visible.emit('agent/assistant-stream', { frame: { ...base, type: 'chunk', index: 1, time: 10, chunk: { type: 'finish', reason } } })
    expect(read()).toMatchObject({ value: [{ ...route, busy: false, result: kind === 'stop' ? 'success' : kind === 'error' ? 'failure' : null,
      checkedAt: kind === 'aborted' ? null : 10 }] })
    expect(JSON.stringify(read())).not.toContain('PRIVATE_')
    visible.emit('agent/assistant-stream', { frame: end })
  }
  route = { ...route, model: 'beta' }; visible.emit('agent/assistant-stream', { frame: start })
  visible.emit('agent/assistant-stream', { frame: end }); expect(read()).toMatchObject({ value: [{ model: 'beta', result: null, busy: false }] })
  f.ctx.emit('llm/adapters-updated'); f.ctx.emit('llm/adapters-updated')
  expect(read()).toEqual({ available: true, value: [] })
  visible.emit('agent/assistant-stream', { frame: start }); visible.emit('agent/disposed', {})
  expect(read()).toEqual({ available: true, value: [] })
})
