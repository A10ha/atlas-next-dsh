// @vitest-environment jsdom
/** 真实客户端装配保证插槽动作到达对应Remote，并按作用域停止状态流。 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import { createClientTest, ClientRoster, TestClient, webApp, type ClientTestFixtures } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { loadPluginModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import type {} from '@deepseek-ai/dsh-atlas-memory/remote'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { Context } from '@deepseek-ai/cordis'
import type { MemoryMaterialsOwnerProps } from '../src/client/slot-contract.ts'
import { WELCOME_NOTICE_ACK_FIELD, WELCOME_NOTICE_SETTINGS_NAMESPACE, WELCOME_NOTICE_VERSION } from '@deepseek-ai/dsh-client-ui-settings-models/src/onboarding-copy.ts'
import type { MemorySnapshot, MemoryGovernance, MemoryEntry, MemoryCreateRequest, MemoryEntity, MemoryEmbeddingStatus, MemoryEmbeddingConfigureRequest, MemoryEmbeddingBuildStatus, AtlasEmbeddingIndexId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { AtlasEntityId, AtlasMemoryId, AtlasMemoryProposalId, AtlasLearningBatchId, AtlasPreparationId, AtlasValidationId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MemoryInjected } from '../src/client/MemoryPage.tsx'
import type { EmbeddingActivityInjected } from '../src/client/EmbeddingActivity.tsx'
import { MemoryPage } from '../src/client/MemoryPage.tsx'
import { apply as hostApply } from '../src/index.ts'
import { en } from '../src/client/locales.ts'

usePinnedBrowserLanguages('en-US')
let scrollIntoViewDescriptor: PropertyDescriptor | undefined
beforeEach(() => {
  scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  if (scrollIntoViewDescriptor === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  else Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoViewDescriptor)
})
const memoryPackage = '@deepseek-ai/dsh-client-ui-atlas-memory'
const additions = [
  { name: memoryPackage, immediately: false, inject: ['@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-conversation'] },
  { name: '@deepseek-ai/dsh-client-ui-atlas-workbench', immediately: false, inject: ['@deepseek-ai/dsh-api-remotes',
    '@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-workspace', '@deepseek-ai/dsh-client-shortcuts', '@deepseek-ai/dsh-client-ui-settings'] },
]
const roster = ClientRoster.of([...webApp.rows, ...additions.filter(row => !webApp.rows.some(existing => existing.name === row.name))])
beforeAll(async () => {
  // 仅并发预载模块，避免逐插件等待；激活与 Remote 仍由每个用例独立完成。
  const preload = roster.without([
    '@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-api-remote-access',
  ])
  await Promise.all(preload.rows.map(row => loadPluginModules({ roster: preload.pick([row.name]) })))
}, 30_000)
const test = createClientTest({ roster }, { mount: true })
const ok = <T,>(value: T) => ({ ok: true as const, value })
const scope = { kind: 'personal' as const }

function script(mock: ClientTestFixtures['mock']) {
  mock.unary('settings/describe', ok({ writable: true, hasDocument: true, namespaces: [{ ns: WELCOME_NOTICE_SETTINGS_NAMESPACE,
    schema: {}, value: { [WELCOME_NOTICE_ACK_FIELD]: WELCOME_NOTICE_VERSION }, base: {}, user: {},
    autoGenerate: true, applies: 'live', secrets: [], revision: 1 }] }))
  const governance: MemoryGovernance = { policyRevision: 1, exclusionRevision: 0, conversationsSince: null, materialsSince: null,
    temporarySessions: [], batches: [], proposals: [], changes: [], exclusions: [],
    learning: { mode: 'manual', paused: false, conversations: false, materials: false, model: { kind: 'current' } } }
  const entity: MemoryEntity = { id: 'entity' as AtlasEntityId, name: 'Atlas', aliases: [], scope }
  const entry: MemoryEntry = { id: 'entry' as AtlasMemoryId, kind: 'fact', scope, title: 'Saved knowledge', text: 'Saved body',
    source: { label: 'User', text: 'Saved evidence' }, version: 'v1', revision: 1, enabled: true, status: 'confirmed',
    history: [], entities: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
  let catalog: MemorySnapshot & { governance: MemoryGovernance } = { revision: 1, entries: [entry], entities: [entity], relations: [],
    controls: { recall: true, capture: true, sessions: {} }, governance }
  const embedding: MemoryEmbeddingStatus = { revision: 1, writable: true, state: 'disabled', error: null, httpStatus: null,
    dimensions: null, checkedAt: null, cachedEntries: 0,
    value: { enabled: false, endpoint: '', model: '', credentialRef: '', minSimilarity: 0.35 } }
  mock.unary('atlasMemory/catalog', () => ok(catalog))
  mock.unary('atlasMemory/graph', ok(ok({ revision: 1, scope, entities: [], entries: [], relations: [], truncated: false })))
  mock.unary('atlasMemory/queryEntities', ok(ok({ revision: 1, scope, items: [], offset: 0, limit: 20, total: 0, hasMore: false })))
  mock.unary('atlasMemory/retrievalStatus', ok({ state: 'ready', revision: 1, indexedEntries: 1, cachedVectors: 0, error: null }))
  mock.unary('atlasMemory/rebuildIndex', ok({ state: 'ready', revision: 1, indexedEntries: 1, cachedVectors: 0, error: null }))
  mock.unary('atlasMemory/embeddingStatus', ok(embedding))
  mock.unary('atlasMemory/embeddingIndexStatus', ok(null))
  mock.unary('atlasLearning/status', ok({ state: 'manual', active: null, queued: 0, automaticAdmission: 'unconfigured', error: null }))
  mock.unary('atlasWorkbench/catalog', ok({ notes: [], flows: [], runs: [] }))
  mock.stream('atlasMemory/watchCatalog', (_args, stream) => { stream.push(1) })
  mock.unary('atlasMemory/entityClassificationStatus', ok(null))
  mock.stream('atlasMemory/watchEntityClassification', (_args, stream) => { stream.push(null) })
  mock.stream('atlasLearning/watchStatus', (_args, stream) => { stream.push(1) })
  mock.stream('atlasMemory/watchEmbeddingIndex', (_args, stream) => { stream.push(null) })
  mock.unary<[MemoryCreateRequest]>('atlasMemory/create', (request) => {
    const created: MemoryEntry = { ...entry, id: 'created' as AtlasMemoryId, title: request.title, text: request.text, scope: request.scope,
      source: request.source, entities: request.entities ?? [], status: request.candidate ? 'candidate' : 'confirmed' }
    catalog = { ...catalog, revision: catalog.revision + 1, entries: [...catalog.entries, created] }
    return ok(ok(created))
  })
  return { entry, entity, governance, embedding, getCatalog: () => catalog,
    setCatalog: (value: typeof catalog) => { catalog = value } }
}

test('mounts the memory page and saves a new fact through the real slot and RPC assembly', async ({ mock, remote, start }) => {
  const fixture = script(mock)
  const client = await start()
  await client.ctx.plugin({ apply: hostApply }).await()
  fireEvent.click(await screen.findByRole('button', { name: en.title }))
  expect(await screen.findByRole('list', { name: 'Memory and materials' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.newContent }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.newMemory }))
  fireEvent.change(screen.getByRole('textbox', { name: en.text }), { target: { value: 'Created through the registered page' } })
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.personal'] }))
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }))
  await waitFor(() => { expect(remote.atlasMemory.create).toHaveBeenCalledOnce() })
  expect(fixture.getCatalog().entries.at(-1)?.text).toBe('Created through the registered page')
  const entry = client.ctx.slots.entries('main').find(value => value.options.key === 'atlas-memory')
  expect(entry?.component).toBe(MemoryPage)
  const actions = (entry?.inject as () => MemoryInjected & Record<string, unknown>)()
  await waitFor(() => { expect(actions.hooks.memory.getSnapshot().catalog?.revision).toBe(2) })
  const current = actions.hooks.memory.getSnapshot()
  await act(async () => { await client.unload(memoryPackage) })
  mock.streams.fail('atlasMemory/watchCatalog', new Error('Late physical failure'))
  mock.streams.fail('atlasLearning/watchStatus', new Error('Late physical failure'))
  mock.streams.fail('atlasMemory/watchEmbeddingIndex', new Error('Late physical failure'))
  expect(actions.hooks.memory.getSnapshot()).toBe(current)
  expect(client.ctx.slots.entries('main').some(value => value.options.key === 'atlas-memory')).toBe(false)
}, 30_000)

test('announces completion across panels without mounting a footer', async ({ mock, start }) => {
  const fixture = script(mock)
  const task: MemoryEmbeddingBuildStatus = { id: 'global-preparation' as AtlasEmbeddingIndexId, scope,
    settingsRevision: 1, state: 'running', total: 70, prepared: 8, remaining: 62, failedCount: 0,
    startedAt: 1, updatedAt: 2, error: null }
  let current: MemoryEmbeddingBuildStatus | null = null
  const feed = { push: (_value: MemoryEmbeddingBuildStatus | null): void => { throw new Error('准备状态流尚未打开') } }
  mock.unary('atlasMemory/embeddingStatus', ok({ ...fixture.embedding, value: { ...fixture.embedding.value, enabled: true } }))
  mock.unary('atlasMemory/embeddingIndexStatus', () => ok(current))
  mock.stream('atlasMemory/watchEmbeddingIndex', (_args, stream) => {
    feed.push = (value) => { current = value; stream.push(value) }
    stream.push(current)
  })
  const client = await start()
  await act(async () => { feed.push(task) })
  expect(client.ctx.slots.entries('shell.status')).toHaveLength(0)
  fireEvent.click(await screen.findByRole('button', { name: en.title }))
  await screen.findByRole('list', { name: 'Memory and materials' })
  await act(async () => { client.ctx.layout.selectPanel(null) })
  await act(async () => { feed.push({ ...task, state: 'completed', prepared: 70, remaining: 0 }) })
  expect((await screen.findByRole('alert')).textContent).toBe(en['semantic.global.completed'])
  await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() }, { timeout: 8000 })
  await act(async () => { feed.push({ ...task, state: 'completed', prepared: 70, remaining: 0 }) })
  expect(screen.queryByRole('alert')).toBeNull()
  const registration = client.ctx.slots.entries('shell.overlay').find(entry => entry.options.id === 'atlas-memory-preparation-notice')
  const actions = (registration?.inject as () => EmbeddingActivityInjected & Record<string, unknown>)()
  const final = actions.hooks.embeddingActivity.getSnapshot()
  await act(async () => { await client.unload(memoryPackage) })
  mock.streams.fail('atlasMemory/watchEmbeddingIndex', new Error('准备流卸载后的迟到错误'))
  expect(actions.hooks.embeddingActivity.getSnapshot()).toBe(final)
  expect(client.ctx.slots.entries('shell.status')).toHaveLength(0)
}, 30_000)

test('mounts embedding preferences, dispatches explicit preparation and marks failed native streams unavailable', async ({ mock, remote, start }) => {
  const fixture = script(mock)
  let configured = fixture.embedding
  let task: MemoryEmbeddingBuildStatus | null = null
  mock.unary('atlasMemory/embeddingStatus', () => ok(configured))
  mock.unary<[MemoryEmbeddingConfigureRequest]>('atlasMemory/configureEmbedding', (request) => {
    configured = { ...configured, revision: configured.revision + 1, value: request.value }
    return ok(configured)
  })
  mock.unary('credentials/set', ok(undefined))
  mock.unary('llm/listProviders', ok([]))
  mock.unary('llm/listConfigurableProviders', ok([]))
  const testResult = Promise.withResolvers<ReturnType<typeof ok<MemoryEmbeddingStatus>>>()
  mock.unary('atlasMemory/testEmbedding', () => testResult.promise)
  mock.unary('atlasMemory/cancelEmbedding', ok(false))
  mock.unary('atlasMemory/embeddingIndexStatus', () => ok(task))
  mock.unary('atlasMemory/startEmbeddingIndex', () => {
    task = { id: 'task' as AtlasEmbeddingIndexId, scope, settingsRevision: configured.revision, state: 'running',
      total: 1, prepared: 0, remaining: 1, failedCount: 0, startedAt: 1, updatedAt: 1, error: null }
    return ok(ok(task))
  })
  mock.unary('atlasMemory/cancelEmbeddingIndex', () => {
    if (task === null) throw new Error('没有待停止的任务')
    task = { ...task, state: 'cancelled', error: 'cancelled' }
    return ok(ok(task))
  })
  const client = await start()
  fireEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Settings' }))
  const settings = await screen.findByRole('dialog', { name: 'Settings' })
  fireEvent.click(within(settings).getByRole('button', { name: 'Models' }))
  const card = await screen.findByRole('region', { name: en['embedding.title'] })
  fireEvent.click(within(card).getByRole('button', { name: en['embedding.configure'] }))
  fireEvent.change(within(card).getByRole('textbox', { name: en['embedding.endpoint'] }), {
    target: { value: 'http://127.0.0.1:12345/v1/embeddings' },
  })
  fireEvent.change(within(card).getByRole('textbox', { name: en['embedding.model'] }), { target: { value: 'controlled-model' } })
  fireEvent.click(within(card).getByRole('switch', { name: en['embedding.enable'] }))
  fireEvent.click(within(card).getByRole('combobox', { name: en['embedding.credential'] }))
  fireEvent.click(screen.getByRole('option', { name: en['embedding.ownKey'] }))
  fireEvent.change(within(card).getByLabelText(en['embedding.apiKey']), { target: { value: 'synthetic-key' } })
  fireEvent.click(within(card).getByRole('button', { name: en['embedding.save'] }))
  await waitFor(() => { expect(remote.atlasMemory.configureEmbedding).toHaveBeenCalledOnce() })
  await waitFor(() => { expect(within(card).getByRole('button', { name: en['embedding.test'] }).hasAttribute('disabled')).toBe(false) })
  fireEvent.click(within(card).getByRole('button', { name: en['embedding.test'] }))
  await waitFor(() => { expect(remote.atlasMemory.testEmbedding).toHaveBeenCalledOnce() })
  fireEvent.click(await within(card).findByRole('button', { name: en['embedding.cancel'] }))
  await act(async () => { testResult.resolve(ok(configured)) })
  fireEvent.click(within(card).getByRole('button', { name: en['embedding.refreshStatus'] }))
  fireEvent.click(within(settings).getByRole('button', { name: en.preferences }))
  const index = await screen.findByRole('region', { name: en['semantic.title'] })
  fireEvent.click(within(index).getByRole('button', { name: en['semantic.start'] }))
  await waitFor(() => { expect(remote.atlasMemory.startEmbeddingIndex).toHaveBeenCalledOnce() })
  fireEvent.click(await within(index).findByRole('button', { name: en['semantic.cancel'] }))
  await waitFor(() => { expect(remote.atlasMemory.cancelEmbeddingIndex).toHaveBeenCalledWith({ id: 'task' }) })
  await waitFor(() => { expect(screen.queryByText(en['embedding.testPassed'])).toBeNull() }, { timeout: 5_000 })
  fireEvent.click(within(index).getByRole('button', { name: en.refresh }))
  fireEvent.click(within(index).getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.project'] }))
  await screen.findByText(en['semantic.noTask'])
  await act(async () => {
    mock.streams.fail('atlasMemory/watchCatalog', new Error('Controlled catalog failure'))
    mock.streams.fail('atlasLearning/watchStatus', new Error('Controlled learning failure'))
    mock.streams.fail('atlasMemory/watchEmbeddingIndex', new Error('Controlled preparation failure'))
  })
  await waitFor(() => { expect(within(index).getByRole('alert').textContent).toBe(en['semantic.readFailed']) })
  await act(async () => { await client.unload(memoryPackage) })
}, 30_000)

test('treats an ended or lost physical subscription as unavailable and releases retries when stopped', async ({ mock, start }) => {
  script(mock)
  const client = await start()
  fireEvent.click(await screen.findByRole('button', { name: en.title }))
  await screen.findByRole('list', { name: 'Memory and materials' })
  const definition = client.ctx.slots.entries('main').find(value => value.options.key === 'atlas-memory')!
  const actions = (definition.inject as () => MemoryInjected & Record<string, unknown>)()
  await act(async () => {
    mock.streams.end('atlasMemory/watchCatalog')
    mock.streams.end('atlasLearning/watchStatus')
    mock.streams.end('atlasMemory/watchEmbeddingIndex')
  })
  await waitFor(() => { expect(actions.hooks.memory.getSnapshot().error).toBe('error.generic') })
  mock.stream('atlasMemory/watchCatalog', (_args, stream) => { stream.fail(new RemoteStreamCarrierError('Controlled carrier loss')) })
  mock.stream('atlasLearning/watchStatus', (_args, stream) => { stream.fail(new RemoteStreamCarrierError('Controlled carrier loss')) })
  mock.stream('atlasMemory/watchEmbeddingIndex', (_args, stream) => { stream.fail(new RemoteStreamCarrierError('Controlled carrier loss')) })
  await act(async () => { await client.reload(memoryPackage) })
  const reloaded = client.ctx.slots.entries('main').find(value => value.options.key === 'atlas-memory')!
  const current = (reloaded.inject as () => MemoryInjected & Record<string, unknown>)()
  await waitFor(() => { expect(current.hooks.memory.getSnapshot().error).toBe('error.generic') })
  await act(async () => { await client.unload(memoryPackage) })
}, 30_000)

test('routes registered management actions and verifies uncertain fact and method writes by stable identity', async ({ mock, remote, start }) => {
  const fixture = script(mock)
  const client = await start()
  fireEvent.click(await screen.findByRole('button', { name: en.title }))
  await screen.findByRole('list', { name: 'Memory and materials' })
  const definition = client.ctx.slots.entries('main').find(value => value.options.key === 'atlas-memory')!
  const actions = (definition.inject as () => MemoryInjected & Record<string, unknown>)()
  const temporary = client.ctx.slots.entries('conversation.session.header.utilities').find(value => value.options.id === 'atlas-memory-temporary')!
  const temporaryFace = (temporary.inject as () => Pick<MemoryInjected, 'hooks' | 'onTemporary'> & Record<string, unknown>)()
  expect(temporaryFace.hooks).toBe(actions.hooks)
  expect(temporaryFace.onTemporary).toBe(actions.onTemporary)
  const tool = client.ctx.slots.entries('tool.call.toolview').find(value => value.options.key === 'atlas_memory')!
  const toolFace = (tool.inject as () => Pick<MemoryInjected, 'hooks' | 'onEdit'> & Record<string, unknown>)()
  expect(toolFace.hooks).toBe(actions.hooks)
  expect(toolFace.onEdit).toBe(actions.onEdit)
  for (const endpoint of ['edit', 'controls', 'learningSettings', 'temporarySession', 'reviewProposal', 'entity', 'entityCommand', 'relate', 'validate']) {
    mock.unary(`atlasMemory/${endpoint}`, ok({ ok: false, code: 'conflict' }))
  }
  const relation = { memoryId: fixture.entry.id, from: fixture.entity.id, to: 'other' as AtlasEntityId, label: 'uses' }
  await act(async () => {
    await actions.onEdit({ action: 'disable', id: fixture.entry.id, ifVersion: 'v1' })
    await actions.onControls({ ifRevision: 1, value: fixture.getCatalog().controls })
    await actions.onLearning({ ifPolicyRevision: 1, value: fixture.governance.learning })
    await actions.onTemporary({ sessionId: 'session' as SessionId, temporary: true, ifPolicyRevision: 1 })
    await actions.onReview({ action: 'ignore', id: 'proposal' as AtlasMemoryProposalId, ifPolicyRevision: 1 })
    await actions.onEntity({ name: 'Distinct', aliases: [], scope })
    await actions.onEntityCommand({ action: 'remove', id: fixture.entity.id, ifRevision: 1 })
    await actions.onRelate(relation)
    await actions.onValidate({ id: fixture.entry.id, ifVersion: 'v1', provider: 'provider', model: 'model', format: 'json' })
    await actions.onGraph({ scope, includeCandidates: false })
    await actions.onQueryEntities({ scope, offset: 20 })
    await actions.onRetrievalStatus(); await actions.onRebuildIndex(); await actions.onLoadModels()
    actions.onReviewWorkspace({ id: 'proposal' as AtlasMemoryProposalId, draft: null }); actions.onReviewWorkspace(undefined)
    actions.onMethodWorkspace(undefined)
    await actions.onReadLearning()
  })
  expect(remote.atlasMemory.relate).toHaveBeenCalledWith(relation)
  expect(remote.atlasMemory.queryEntities).toHaveBeenLastCalledWith({ scope, offset: 20 })
  mock.unary('atlasLearning/cancel', ok(true)); mock.unary('atlasLearning/retry', ok(true))
  mock.unary('atlasMemory/cancelPreparation', ok(false)); mock.unary('atlasMemory/cancelValidation', ok(false))
  await act(async () => {
    await actions.onCancelLearning(); await actions.onRetryLearning('batch' as AtlasLearningBatchId)
    expect(await actions.onCancelPreparation('prepare' as AtlasPreparationId)).toBe(false)
    await actions.onCancelValidation('probe' as AtlasValidationId)
  })
  mock.unary('atlasMemory/cancelPreparation', ok(true))
  await act(async () => { expect(await actions.onCancelPreparation('prepare' as AtlasPreparationId)).toBe(true) })
  mock.unary('atlasMemory/cancelPreparation', () => { throw new Error('Controlled cancel response loss') })
  mock.unary('atlasMemory/cancelValidation', () => { throw new Error('Controlled probe response loss') })
  await act(async () => {
    expect(await actions.onCancelPreparation('prepare' as AtlasPreparationId)).toBe(false)
    await actions.onCancelValidation('probe' as AtlasValidationId)
  })
  const request: MemoryCreateRequest = { kind: 'fact', candidate: true, title: fixture.entry.title,
    text: fixture.entry.text, source: fixture.entry.source, scope }
  await act(async () => { expect(await actions.onCandidate(request, true)).toBe('unknown') })
  await act(async () => { expect(await actions.onCandidate({ ...request, candidate: false }, true)).toBe('saved') })
  fixture.setCatalog({ ...fixture.getCatalog(), entries: [{ ...fixture.entry, status: 'candidate' }] })
  await act(async () => { expect(await actions.onCandidate(request, true)).toBe('saved') })
  await act(async () => { expect(await actions.onCandidate({ ...request, text: 'Missing' }, true)).toBe('unknown') })
  mock.unary('atlasMemory/create', ok({ ok: false, code: 'capture-disabled' }))
  await act(async () => { expect(await actions.onCandidate(request, false)).toBe('failed') })
  mock.unary('atlasMemory/create', () => { throw new Error('Controlled write response loss') })
  await act(async () => { expect(await actions.onCandidate(request, false)).toBe('saved') })
  mock.unary('atlasMemory/create', ok(ok(fixture.entry)))
  await act(async () => { expect(await actions.onCandidate(request, false)).toBe('saved') })
  mock.unary('atlasMemory/catalog', () => { throw new Error('Controlled readback failure') })
  await act(async () => { expect(await actions.onCandidate(request, true)).toBe('unknown') })
  mock.unary('atlasMemory/catalog', () => ok(fixture.getCatalog()))
  const preparationId = 'prepared' as AtlasPreparationId
  const method = { ...fixture.entry, kind: 'method' as const, methodPlan: { preparationId, instruction: 'Classify statuses',
    purpose: 'Classify', steps: ['Read input'], boundaries: [], task: 'HTTP 408', expectedJson: '{"retry":true}' } }
  const prepare = { id: method.id, ifVersion: 'v1', preparationId, instruction: 'Classify statuses', scope, provider: 'provider', model: 'model' }
  mock.unary('atlasMemory/prepareMethod', ok(ok(method)))
  await act(async () => { expect(await actions.onPrepare(prepare)).toEqual(method) })
  fixture.setCatalog({ ...fixture.getCatalog(), entries: [method] })
  mock.unary('atlasMemory/prepareMethod', () => { throw new Error('Controlled preparation response loss') })
  await act(async () => { expect(await actions.onPrepare(prepare)).toEqual(method) })
  fixture.setCatalog({ ...fixture.getCatalog(), entries: [fixture.entry] })
  await act(async () => { expect(await actions.onPrepare(prepare)).toBeNull() })
  mock.unary('atlasMemory/prepareMethod', ok({ ok: false, code: 'preparation-failed' }))
  await act(async () => { expect(await actions.onPrepare(prepare)).toBeNull() })
  await act(async () => { await actions.onRefresh() })
  await waitFor(() => { expect(actions.hooks.memory.getSnapshot().failureNotice).toBeUndefined() }, { timeout: 5_000 })
  const current = actions.hooks.memory.getSnapshot()
  await act(async () => { await client.unload(memoryPackage) })
  mock.streams.fail('atlasMemory/watchCatalog', new Error('Late failure after stop'))
  expect(actions.hooks.memory.getSnapshot()).toBe(current)
}, 30_000)

test('creates and edits material in the registered collection before explicitly saving a fact candidate', async ({ mock, remote, start }) => {
  const fixture = script(mock)
  type Catalog = Extract<Awaited<ReturnType<ClientRemote['atlasWorkbench']['catalog']>>, { ok: true }>['value']
  type Note = Catalog['notes'][number]
  let notes: Note[] = []
  mock.unary('atlasWorkbench/catalog', () => ok({ notes, flows: [], runs: [] }))
  mock.unary<[Parameters<ClientRemote['atlasWorkbench']['saveNote']>[0]]>('atlasWorkbench/saveNote', (request) => {
    const note: Note = { ...request, id: request.id ?? 'material' as Note['id'], version: (request.ifVersion ?? 0) + 1, updatedAt: 1 }
    notes = [...notes.filter(value => value.id !== note.id), note]
    return ok(note)
  })
  const client = await start()
  fireEvent.click(await screen.findByRole('button', { name: en.title }))
  await screen.findByRole('list', { name: 'Memory and materials' })
  fireEvent.click(screen.getByRole('button', { name: 'Material' }))
  fireEvent.click(screen.getByRole('button', { name: en.newContent }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.newMaterial }))
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  fireEvent.click(screen.getByRole('button', { name: en.newContent }))
  fireEvent.click(screen.getByRole('menuitem', { name: en.newMaterial }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Controlled material' } })
  await act(async () => {
    const editor = screen.getByRole('textbox', { name: 'Content' })
    const paragraph = document.createElement('p'); paragraph.textContent = 'Source content for a candidate'
    editor.append(paragraph)
    fireEvent.input(editor, { inputType: 'insertText', data: paragraph.textContent })
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  const detail = await screen.findByRole('complementary', { name: 'Material details' })
  fireEvent.click(within(detail).getByRole('button', { name: 'Edit' }))
  expect(screen.queryByRole('heading', { name: en.title })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  fireEvent.click(within(screen.getByRole('complementary', { name: 'Material details' })).getByRole('button', { name: 'More actions' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Organize as memory candidate' }))
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.personal'] }))
  fireEvent.click(screen.getByRole('button', { name: 'Save as memory candidate' }))
  fireEvent.click(await screen.findByRole('button', { name: 'View candidate' }))
  await waitFor(() => { expect(remote.atlasMemory.create).toHaveBeenCalledOnce() })
  expect(fixture.getCatalog().entries.at(-1)).toMatchObject({ title: 'Controlled material', text: 'Source content for a candidate', status: 'candidate' })
  expect(screen.getByRole('heading', { name: en.title })).toBeDefined()
  await act(async () => { await client.unload(memoryPackage) })
}, 30_000)

test('contains a custom material provider selecting knowledge after the memory page unmounts', async ({ mock }) => {
  script(mock)
  mock.unary('pluginInventory/list', ok({ entries: [], managementAvailable: false }))
  const selection = Promise.withResolvers<undefined>()
  const completed = Promise.withResolvers<undefined>()
  function DelayedMaterials(props: MemoryMaterialsOwnerProps) {
    return <button type="button" onClick={() => {
      void selection.promise.then(() => { props.onSelectMemory(props.memories[0]!.id); completed.resolve(undefined) })
    }}>Select knowledge after lookup</button>
  }
  const provider = { inject: ['slots'], apply(ctx: Context) {
    ctx.slots.inject('atlas.memory.materials', () => ctx.slots.register({ name: 'atlas.memory.materials' }, DelayedMaterials))
  } }
  const client = await TestClient.start({ roster, provide: { '@deepseek-ai/dsh-client-ui-atlas-workbench': provider } }, mock, { mount: true })
  try {
    fireEvent.click(await screen.findByRole('button', { name: en.title }))
    fireEvent.click(await screen.findByRole('button', { name: 'Select knowledge after lookup' }))
    fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))
    await waitFor(() => { expect(screen.queryByRole('region', { name: en.title })).toBeNull() })
    await act(async () => { selection.resolve(undefined); await completed.promise })
    expect(screen.queryByRole('complementary', { name: en.memoryDetails })).toBeNull()
  } finally { selection.resolve(undefined); await client.dispose() }
}, 30_000)
