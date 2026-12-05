// @vitest-environment jsdom
/** 实际客户端装配复用目录和插槽，状态更新不重建主内容。 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import { createClientTest, ClientRoster, webApp, type ClientTestFixtures } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/index.ts'
import { loadPluginModules } from '@deepseek-ai/dsh-client-test-runtime/src/assembly/modules.ts'
import { usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteStreamCarrierError } from '@deepseek-ai/dsh-api-gateway/client'
import { WELCOME_NOTICE_ACK_FIELD, WELCOME_NOTICE_SETTINGS_NAMESPACE, WELCOME_NOTICE_VERSION } from '@deepseek-ai/dsh-client-ui-settings-models/src/onboarding-copy.ts'
import type {} from '@deepseek-ai/dsh-atlas-dashboard/remote'
import type { DashboardInjected } from '../src/client/Dashboard.tsx'
import { apply as hostApply } from '../src/index.ts'
import { snapshot, currentSession } from './fixture.ts'

usePinnedBrowserLanguages('en-US')
let scrollDescriptor: PropertyDescriptor | undefined
beforeEach(() => { scrollDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView'); Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() }) })
afterEach(() => { if (scrollDescriptor === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView'); else Object.defineProperty(Element.prototype, 'scrollIntoView', scrollDescriptor) })
const packageName = '@deepseek-ai/dsh-client-ui-atlas-dashboard'
const roster = ClientRoster.of([...webApp.rows, { name: packageName, immediately: false,
  inject: ['@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-model-selection'] }])
beforeAll(async () => {
  const preload = roster.without(['@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-api-remote-access'])
  await Promise.all(preload.rows.map(row => loadPluginModules({ roster: preload.pick([row.name]) })))
}, 30_000)
const test = createClientTest({ roster }, { mount: true })
function script(mock: ClientTestFixtures['mock']) {
  mock.unary('llm/listProviders', { ok: true, value: [] })
  mock.unary('llm/listConfigurableProviders', { ok: true, value: [] })
  mock.unary('schedule/catalog', { ok: true, value: [] })
  mock.unary('settings/describe', { ok: true, value: { writable: true, hasDocument: true, namespaces: [{ ns: WELCOME_NOTICE_SETTINGS_NAMESPACE,
    schema: {}, value: { [WELCOME_NOTICE_ACK_FIELD]: WELCOME_NOTICE_VERSION }, base: {}, user: {},
    autoGenerate: true, applies: 'live', secrets: [], revision: 1 }] } })
  mock.stream('atlasDashboard/watch', (_args, stream) => { stream.push(snapshot()) })
  mock.unary('atlasDashboard/snapshot', { ok: true, value: snapshot() })
  mock.unary('atlasDashboard/checkModel', { ok: true, value: { result: 'listed', checkedAt: 1 } })
}
test('registers a single compact bar and routes optional detail actions through native navigation', async ({ mock, start, remote }) => {
  script(mock)
  const client = await start(); await client.ctx.plugin({ apply: hostApply }, { retryIntervalMs: 1000 }).await()
  const bar = await screen.findByRole('region', { name: 'Feature status' })
  expect(within(bar).getAllByRole('button')).toHaveLength(7)
  const slot = client.ctx.slots.entries('atlas.dashboard')[0]
  if (slot === undefined) throw Error('dashboard entry missing')
  const actions = (slot.inject as NonNullable<typeof slot.inject> & ((id: undefined) => DashboardInjected))(undefined)
  const observed: boolean[] = []
  const stopWatching = actions.hooks.dashboard.subscribe(() => { observed.push(actions.hooks.dashboard.getSnapshot().verified) })
  await act(async () => { client.ctx.emit('connection/reset') })
  await waitFor(() => { expect(actions.hooks.dashboard.getSnapshot().verified).toBe(true) })
  expect(observed).toContain(false); stopWatching()
  const modelReads = remote.session.modelCatalog.mock.calls.length
  actions.hooks.catalog.getSnapshot()
  expect(remote.session.modelCatalog.mock.calls.length).toBe(modelReads)
  mock.unary('session/create', { ok: true, value: { sessionId: currentSession } })
  mock.stream('session/follow', () => {})
  const created = await client.ctx.sessions.create({ cwd: '/workspace' })
  using _reference = client.ctx.sessions.retain(created, { source: 'controllerOperation' })
  const scoped = (slot.inject as NonNullable<typeof slot.inject> & ((id: typeof currentSession) => DashboardInjected))(created)
  expect(scoped.hooks.directory).toBe(client.ctx.modelDirectories.directoryFor(created).store)
  const removeMemory = client.ctx.slots.register({ name: 'settings.section', id: 'atlas-memory', label: () => 'Memory preferences' }, () => null)
  const removeBackup = client.ctx.slots.register({ name: 'settings.section', id: 'atlas-recovery', label: () => 'Backup and restore' }, () => null)
  const settings: string[] = []
  const stop = client.ctx.on('settings/open', (id) => { settings.push(id) })
  actions.open('model'); actions.open('decision'); actions.open('memory'); actions.open('learning'); actions.open('backup'); actions.open('jobs')
  expect(settings).toEqual(['models', 'models', 'atlas-memory', 'atlas-memory', 'atlas-recovery'])
  stop()
  const classification = vi.fn()
  const stopClassification = client.ctx.on('atlas-memory/open-classification', classification)
  actions.open('classification')
  expect(classification).toHaveBeenCalledOnce()
  stopClassification()
  const removeAgents = client.ctx.slots.register({ name: 'main', key: 'atlas-agents' }, () => null)
  const removeBots = client.ctx.slots.register({ name: 'main', key: 'atlas-channels' }, () => null)
  await act(async () => { actions.open('mcp'); actions.open('bots') })
  expect(client.ctx.layout.panelInfo.getSnapshot().activePanelId).toBe('atlas-channels')
  removeBots(); removeAgents()
  await act(async () => { await client.unload(packageName) })
  removeMemory(); removeBackup()
  expect(client.ctx.slots.entries('main.status')).toHaveLength(0)
  const retained = actions.hooks.dashboard.getSnapshot()
  mock.streams.fail('atlasDashboard/watch', new Error('late failure'))
  expect(actions.hooks.dashboard.getSnapshot()).toBe(retained)
}, 30_000)
test('withdraws the old success on a broken carrier and preserves the page', async ({ mock, start }) => {
  script(mock); const client = await start()
  const bar = await screen.findByRole('region', { name: 'Feature status' })
  await waitFor(() => { expect(bar.querySelector('[data-feature="memory"]')?.getAttribute('data-state')).toBe('available') })
  mock.unary('atlasDashboard/snapshot', { ok: false, error: { code: 'gateway/internal', message: 'Disconnected', details: {} } })
  mock.stream('atlasDashboard/watch', () => {})
  await act(async () => { mock.streams.fail('atlasDashboard/watch', new RemoteStreamCarrierError('lost')) })
  await waitFor(() => { expect(bar.querySelector('[data-feature="memory"]')?.getAttribute('data-state')).toBe('checking') })
  fireEvent.click(within(bar).getByRole('button', { name: /View Memory search status/ }))
  expect(screen.getByRole('dialog').textContent).toContain('Reconnecting')
  await act(async () => { await client.unload(packageName) })
}, 30_000)
test('recovers an ended status stream without a manual refresh', async ({ mock, start, remote }) => {
  script(mock); const client = await start()
  const bar = await screen.findByRole('region', { name: 'Feature status' })
  await act(async () => { mock.streams.end('atlasDashboard/watch') })
  await waitFor(() => { expect(remote.atlasDashboard.snapshot).toHaveBeenCalled() })
  await waitFor(() => { expect(bar.querySelector('[data-feature="memory"]')?.getAttribute('data-state')).toBe('available') })
  await client.unload(packageName)
}, 30_000)
