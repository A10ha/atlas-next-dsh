// @vitest-environment jsdom
/** 原生状态图标、详情和导航不占用输入区或主动开启配置。 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ModelCatalogState, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { Dashboard, DashboardRoot } from '../src/client/Dashboard.tsx'
import type { DashboardView, ModelCheck } from '../src/client/model.ts'
import { en, zh } from '../src/client/locales.ts'
import { snapshot, preparing, classifying, currentSession } from './fixture.ts'

afterEach(cleanup)
function fixture(language: 'en' | 'zh' = 'en') {
  const dashboard = createSnapshotStore<DashboardView>({ snapshot: snapshot(), verified: true, reading: false })
  const catalog = createSnapshotStore<ModelCatalogState>({ status: 'ready', error: null, value: { default: { provider: 'fixture', model: 'model' },
    routableProviders: ['fixture'], groups: [{ id: 'fixture', name: 'Fixture', models: [{ id: 'model', name: 'Model' }] }], failures: [] } })
  const directory = createSnapshotStore<ModelDirectoryState | null>(null)
  const session = createSnapshotStore<SessionSnapshot>({ sessionId: currentSession, pendingSubmissions: [], running: false, subagent: null,
    removed: false, openState: 'open', openError: null, hasMore: false, loadingOlder: false, promptError: null,
    blank: true, lastAgentError: null, promptAttempted: false, awaitingFirstTurn: false })
  const check = createSnapshotStore<ModelCheck | null>(null)
  const actions = { watchModel: vi.fn(() => () => {}), open: vi.fn() }
  const props = { ...({} as PropsRuntime<'atlas.dashboard'>), useDashboard: bindSnapshotSelector(dashboard),
    useModelCheck: bindSnapshotSelector(check), useCatalog: bindSnapshotSelector(catalog), useDirectory: bindSnapshotSelector(directory),
    useSession: bindSnapshotSelector(session), t: makeTranslate(language === 'en' ? en : zh), ...actions }
  return { dashboard, check, catalog, directory, session, actions, props }
}
it('shows seven compact icons, exact progress and optional navigation only after a click', () => {
  const f = fixture(), value = snapshot()
  if (!value.memory.available) throw Error('fixture')
  value.memory.value.preparation = preparing()
  f.dashboard.set({ snapshot: value, verified: true, reading: false })
  render(<Dashboard {...f.props} />)
  const bar = screen.getByRole('region', { name: en.title })
  expect(within(bar).getAllByRole('button')).toHaveLength(7)
  expect(bar.textContent).toBe('8/701')
  expect(f.actions.watchModel).toHaveBeenCalledWith('fixture', 'model')
  expect(f.actions.open).not.toHaveBeenCalled()
  fireEvent.click(within(bar).getByRole('button', { name: /View Memory search status/ }))
  const dialog = screen.getByRole('dialog', { name: en.memory })
  expect(dialog.textContent).toContain('Personal')
  expect(dialog.textContent).toContain('62')
  expect(within(dialog).queryByRole('button', { name: 'Refresh status' })).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: en['page.memory'] }))
  expect(f.actions.open).toHaveBeenCalledWith('memory')
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('keeps all status details and Chinese labels reachable without a configuration checklist', () => {
  const f = fixture('zh'); render(<Dashboard {...f.props} />)
  for (const name of ['model', 'jobs', 'decision', 'mcp', 'bots', 'backup'] as const) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`查看${zh[name]}状态`) }))
    const dialog = screen.getByRole('dialog', { name: zh[name] })
    if (name === 'jobs') expect(within(dialog).queryByRole('button', { name: zh.page })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: zh.close }))
  }
  expect(document.body.textContent).not.toContain('配置完成率')
})
it('shows learning activity with a status lamp and no task count', () => {
  const f = fixture('zh'), value = snapshot()
  if (!value.learning.available || !value.memory.available) throw Error('fixture')
  value.learning.value.state = 'running'
  value.learning.value.queued = 2
  value.learning.value.active = { batchId: 'batch' as never, sessionId: null, phase: 'extracting' }
  f.dashboard.set({ snapshot: value, verified: true, reading: false })
  render(<Dashboard {...f.props} />)
  const bar = screen.getByRole('region', { name: zh.title })
  expect(within(bar).getAllByRole('button')).toHaveLength(7)
  expect(within(bar).queryByRole('button', { name: /查看记忆学习状态/ })).toBeNull()
  const icon = within(bar).getByRole('button', { name: /查看后台活动状态/ })
  expect(icon.textContent).toBe('')
  expect(icon.getAttribute('data-learning')).toBe('true')
  fireEvent.click(icon)
  const dialog = screen.getByRole('dialog', { name: zh.jobs })
  expect(within(dialog).getByText(`${zh.learning} · ${zh.learningRunning}`)).toBeDefined()
  expect(dialog.textContent).not.toContain('排队学习批次')
  fireEvent.click(within(dialog).getByRole('button', { name: zh['page.learning'] }))
  expect(f.actions.open).toHaveBeenCalledWith('learning')
})
it('shows one classification progress and provides its entity graph control entry while paused', () => {
  const f = fixture('zh'), value = snapshot()
  if (!value.memory.available) throw Error('fixture')
  value.memory.value.classification = classifying()
  f.dashboard.set({ snapshot: value, verified: true, reading: false })
  const view = render(<Dashboard {...f.props} />)
  const icon = screen.getByRole('button', { name: /查看后台活动状态/ })
  expect(icon.getAttribute('data-busy')).toBe('true')
  expect(icon.textContent).toBe('11/43')
  fireEvent.click(icon)
  const dialog = screen.getByRole('dialog', { name: zh.jobs })
  expect(within(dialog).getByRole('progressbar', { name: zh.classification }).getAttribute('value')).toBe('11')
  expect(within(dialog).getByText(zh.applied).parentElement?.textContent).toBe(`${zh.applied}8`)
  const paused = structuredClone(value)
  if (!paused.memory.available || paused.memory.value.classification === null) throw Error('fixture')
  paused.memory.value.classification.state = 'paused'
  f.dashboard.set({ snapshot: paused, verified: true, reading: false }); view.rerender(<Dashboard {...f.props} />)
  expect(icon.getAttribute('data-busy')).toBeNull()
  expect(within(dialog).getByText(zh['classification.paused'])).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: zh['page.classification'] }))
  expect(f.actions.open).toHaveBeenCalledWith('classification')
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('distinguishes actual model failures, unselected routes and unknown configuration', () => {
  const f = fixture(); const view = render(<Dashboard {...f.props} />)
  const model = () => screen.getByRole('button', { name: /View Conversation model status/ })
  expect(model().getAttribute('data-state')).toBe('checking')
  fireEvent.click(model()); fireEvent.click(model())
  expect(screen.queryByRole('dialog')).toBeNull()
  const loaded = f.catalog.getSnapshot()
  if (loaded.value === null) throw Error('fixture')
  f.catalog.set({ ...loaded, value: { ...loaded.value, failures: [{ id: 'fixture', name: 'Fixture', message: 'private' }] } })
  view.rerender(<Dashboard {...f.props} />); fireEvent.click(model())
  expect(screen.getByRole('dialog').textContent).toContain(en.modelChecking)
  fireEvent.click(model()); f.catalog.set(loaded)
  f.session.set({ ...f.session.getSnapshot(), running: true }); view.rerender(<Dashboard {...f.props} sessionId={currentSession} />)
  expect(model().getAttribute('data-busy')).toBeNull()
  f.session.set({ ...f.session.getSnapshot(), running: false, lastAgentError: 'private-provider-failure' })
  const value = snapshot()
  const observation = { sessionId: currentSession, provider: 'fixture', model: 'model', busy: false, result: 'success' as const, checkedAt: 1 }
  for (const [observations, state] of [[[observation], 'available'], [[{ ...observation, model: 'other' }], 'checking'],
    [[{ ...observation, result: 'failure' }], 'unavailable']] as const) {
    f.dashboard.set({ snapshot: { ...value, models: { available: true, value: [...observations] } }, verified: true, reading: false })
    view.rerender(<Dashboard {...f.props} sessionId={currentSession} />)
    expect(model().getAttribute('data-state')).toBe(state)
  }
  fireEvent.click(model()); expect(screen.getByRole('dialog').textContent).toContain(en.modelRequestFailed)
  expect(document.body.textContent).not.toContain('private-provider-failure')
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  f.session.set({ ...f.session.getSnapshot(), lastAgentError: null })
  f.directory.set({ current: { provider: 'removed', model: 'old' }, routable: false, groups: [], failures: [], status: 'ready', pending: null, error: null })
  f.check.set({ provider: 'removed', model: 'old', result: 'not-listed', checkedAt: 1234 })
  view.rerender(<Dashboard {...f.props} />); fireEvent.click(model()); expect(screen.getByRole('dialog').textContent).toContain(en['modelProbe.not-listed'])
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  f.directory.update((s) => { if (s !== null) s.routable = null }); view.rerender(<Dashboard {...f.props} />)
  expect(model().getAttribute('data-state')).toBe('partial')
  f.directory.set(null)
  const catalog = f.catalog.getSnapshot()
  if (catalog.value === null) throw Error('fixture')
  f.catalog.set({ ...catalog, value: { ...catalog.value, default: { provider: '', model: '' } } })
  view.rerender(<Dashboard {...f.props} />)
  fireEvent.click(model()); expect(screen.getByRole('dialog').textContent).toContain(en.modelEmpty)
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  f.catalog.set({ status: 'error', error: 'private-error', value: null }); view.rerender(<Dashboard {...f.props} />)
  expect(model().getAttribute('data-state')).toBe('unknown')
})
it('updates an open model detail after the automatic check and ignores another route', () => {
  const f = fixture(), page = render(<Dashboard {...f.props} />)
  const icon = screen.getByRole('button', { name: /View Conversation model status/ })
  fireEvent.click(icon)
  for (const [result, state] of [['connected', 'available'], ['credential-required', 'unavailable'],
    ['listed', 'available'], ['catalog-unavailable', 'partial']] as const) {
    f.check.set({ provider: 'fixture', model: 'model', result, checkedAt: 1234 })
    page.rerender(<Dashboard {...f.props} />)
    expect(icon.getAttribute('data-state')).toBe(state)
    expect(screen.getByRole('dialog').textContent).toContain(en[`modelProbe.${result}`])
  }
  f.check.set({ provider: 'other', model: 'model', result: 'listed', checkedAt: 1234 })
  page.rerender(<Dashboard {...f.props} />)
  expect(icon.getAttribute('data-state')).toBe('checking')
})
it('withdraws stale success and numbers while a detail remains open', () => {
  const f = fixture(), view = render(<Dashboard {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: /View MCP services status/ }))
  f.dashboard.set({ snapshot: null, verified: false, reading: true }); view.rerender(<Dashboard {...f.props} />)
  const dialog = screen.getByRole('dialog')
  expect(dialog.textContent).toContain(en.checking)
  expect(screen.getByRole('region').querySelectorAll('[data-state="checking"]')).toHaveLength(7)
  fireEvent.click(within(dialog).getByRole('button', { name: en['page.mcp'] }))
  expect(f.actions.open).toHaveBeenCalledWith('mcp')
})
it('renders the declared optional-session child without creating a Session', () => {
  const renderSlot = vi.fn(() => <span />)
  render(<DashboardRoot renderSlot={renderSlot} SessionProvider={({ children }) => children} />)
  expect(renderSlot).toHaveBeenCalledWith('atlas.dashboard', {})
})
it('records owner-local English and Chinese status copy', async () => {
  await expect(JSON.stringify({ en, zh }, null, 2) + '\n').toMatchFileSnapshot('./expected/copy.expected.json')
})
