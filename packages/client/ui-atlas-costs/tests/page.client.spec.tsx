// @vitest-environment jsdom
/** 原生用量监测显示已知小计和遗漏，不再呈现账本或预算表单。 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UsageReport } from '@deepseek-ai/dsh-atlas-costs/types'
import type {} from '../src/client/index.ts'
import { UsagePage } from '../src/client/UsagePage.tsx'
import { UsageMonitor, usageQuery, customUsageQuery, type UsageMonitorState } from '../src/client/usage-monitor.ts'
import { en } from '../src/client/locales.ts'

beforeEach(() => { vi.stubGlobal('ResizeObserver', undefined) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const report: UsageReport = { query: { since: null, until: 100, utcOffsetMinutes: 0 },
  totals: { calls: 2, unknownCalls: 1, input: 10, output: 4, cacheRead: 6, cacheWrite: 4, reasoning: 2 },
  requests: [], prices: [], sessions: [], providers: [], models: [], days: [],
  scannedSessions: 1, omittedSessions: 2, failedSessions: 1, truncated: true, updatedAt: 10 }
function mount(overrides: Partial<UsageReport> = {}, modal = false) {
  const state = createSnapshotStore<UsageMonitorState>({ status: 'ready', scope: 'all', range: '7d', dates: { from: '2026-11-01', to: '2026-11-03' }, report: { ...report, ...overrides } })
  const actions = { syncPricing: vi.fn(async () => true), configurePricing: vi.fn(async () => true),
    cancelPricing: vi.fn(async () => {}), loadPricingCatalog: vi.fn(async () => []), close: vi.fn(), savePrice: vi.fn(async () => true),
    dismissUsageNotice: vi.fn(), refreshUsage: vi.fn(async () => {}), selectUsageRange: vi.fn(), selectUsageScope: vi.fn(),
    setUsageDates: vi.fn(), open: vi.fn() }
  const onClose = vi.fn()
  const page = <UsagePage {...({} as GlobalStandardProps)}
    {...actions} useUsage={bindSnapshotSelector(state)} t={makeTranslate(en)} renderSlot={() => null} />
  render(modal ? <Modal open onClose={onClose} title="Settings" closeLabel="Close">{page}</Modal> : page)
  return { state, onClose, ...actions }
}
it('shows incomplete known totals and keeps former billing controls absent', () => {
  const ui = mount()
  fireEvent.click(screen.getByRole('tab', { name: en['monitor.scope.learning'] }))
  expect(ui.selectUsageScope).toHaveBeenCalledWith('learning')
  expect(screen.getByText('24')).toBeDefined()
  expect(screen.getByText('30%')).toBeDefined()
  expect(screen.queryByText(/unknown usage/i)).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('2 sessions exceed scan limits; 1 sessions could not be read')
  expect(screen.queryByRole('button', { name: /budget|price|reconcile/i })).toBeNull()
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), status: 'error' }) })
  expect(screen.getByText('24')).toBeDefined()
  expect(screen.getByText(en['monitor.failed'])).toBeDefined()
})
it('shows the selected period estimate and the count of calls it excludes above the trend', () => {
  const call = { ...report.totals, model: 'chat', provider: 'company', input: 1000000, calls: 1, unknownCalls: 0, seq: 1,
    time: 1, sessionId: SessionId('session'), status: 'completed' as const }
  mount({ requests: [call, { ...call, seq: 2, model: 'unpriced' }], prices: [{ ...call, version: 1, createdAt: 1,
    currency: 'CNY', inputMicroPerMillion: 2000000, outputMicroPerMillion: 0, cacheReadMicroPerMillion: 0, cacheWriteMicroPerMillion: 0 }] })
  const metric = screen.getByText(en['records.periodCost']).parentElement
  expect(metric?.textContent).toContain('CNY 2.0000')
  expect(metric?.textContent).toContain('Unpriced calls: 1')
})
it('selects a new date range through the shared picker without touching model settings', () => {
  const ui = mount()
  fireEvent.click(screen.getByRole('combobox', { name: en['monitor.range'] }))
  fireEvent.click(screen.getByRole('option', { name: en['monitor.range.30d'] }))
  expect(ui.selectUsageRange).toHaveBeenCalledWith('30d')
})
it('converts local calendar periods to explicit query bounds', () => {
  const now = new Date(2026, 10, 3, 14, 20)
  const query = usageQuery('7d', now)
  expect(query.since).toBe(new Date(2026, 9, 28, 0, 0).getTime())
  expect(query.until).toBe(now.getTime())
  expect(usageQuery('all', now).since).toBeNull()
  expect(usageQuery('today', now).interval).toBe('hour')
  expect(customUsageQuery({ from: '2026-10-28', to: '2026-10-29' }, now)).toMatchObject({
    since: new Date(2026, 9, 28).getTime(), until: new Date(2026, 9, 30).getTime(), interval: 'day',
  })
  expect(customUsageQuery({ from: '2026-11-03', to: '2026-11-03' }, now)).toMatchObject({ until: now.getTime(), interval: 'hour' })
  expect(customUsageQuery({ from: '2026-02-31', to: '2026-11-03' }, now)).toBeNull()
  expect(customUsageQuery({ from: '2026-11-04', to: '2026-11-03' }, now)).toBeNull()
})
it('submits valid custom dates and keeps reversed dates out of the query', () => {
  const ui = mount()
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), range: 'custom' }) })
  fireEvent.change(screen.getByLabelText(en['monitor.from']), { target: { value: '2020-01-02' } })
  fireEvent.change(screen.getByLabelText(en['monitor.to']), { target: { value: '2020-01-01' } })
  expect(screen.getByRole('button', { name: en['monitor.applyDates'] }).hasAttribute('disabled')).toBe(true)
  expect(ui.setUsageDates).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(en['monitor.to']), { target: { value: '2020-01-03' } })
  fireEvent.submit(screen.getByRole('form', { name: en['monitor.customDates'] }))
  expect(ui.setUsageDates).toHaveBeenCalledWith({ from: '2020-01-02', to: '2020-01-03' })
})
it('renders real accessible charts and reads individual points with the keyboard', async () => {
  const row = { input: 10, output: 4, cacheRead: 6, cacheWrite: 0, reasoning: 0, calls: 1, unknownCalls: 0 }
  mount({ query: { since: Date.UTC(2020, 0, 1), until: Date.UTC(2020, 0, 3), utcOffsetMinutes: 0 }, truncated: false,
    days: [{ ...row, day: '2020-01-01' }, { ...row, input: 30, day: '2020-01-02' }],
    models: [{ ...row, provider: 'Provider', model: 'Embedding-free chat' }],
    requests: [0, 1].map(day => ({ ...row, input: day === 0 ? 10 : 30, provider: 'Provider', model: 'Embedding-free chat', seq: day, sessionId: SessionId('session'), time: Date.UTC(2020, 0, day + 1), status: 'completed' })) })
  const chart = screen.getByRole('table', { name: en['monitor.heatmap'] })
  const [first, second] = within(chart).getAllByRole('button')
  expect(first!.dataset.heat).toBe('2')
  expect(second!.dataset.heat).toBe('4')
  act(() => { first!.focus() })
  expect(screen.getByRole('status').textContent).toContain('2020-01-01')
  fireEvent.keyDown(first!, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(second)
  expect(screen.getByRole('status').textContent).toContain('2020-01-02')
  expect(screen.getByRole('status').textContent).toContain('Input30')
  fireEvent.keyDown(second!, { key: 'Escape' })
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.pointerEnter(second!, { pointerType: 'mouse' })
  await waitFor(() => { expect(screen.getByRole('status').textContent).toContain('2020-01-02') })
  fireEvent.pointerLeave(second!, { pointerType: 'mouse' })
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(second!)
  expect(screen.getByRole('status').textContent).toContain('Input30')
  fireEvent.pointerDown(screen.getByRole('heading', { name: en['monitor.title'] }))
  expect(screen.queryByRole('status')).toBeNull()
})
it('shows unreported tokens as zero in the heatmap and the request breakdown', () => {
  const missing = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 1, unknownCalls: 1, reasoning: 0 }
  mount({ totals: missing, query: { since: Date.UTC(2020, 0, 1), until: Date.UTC(2020, 0, 3), utcOffsetMinutes: 0 },
    truncated: false, days: [{ ...missing, day: '2020-01-01' }], models: [{ ...missing, provider: 'Provider', model: 'Chat' }],
    requests: [{ ...missing, provider: 'Provider', model: 'Chat', seq: 0, sessionId: SessionId('session'), time: Date.UTC(2020, 0, 1), status: 'completed' }] })
  const chart = screen.getByRole('table', { name: en['monitor.heatmap'] })
  const [unknown, empty] = within(chart).getAllByRole('button')
  expect(unknown!.dataset.partial).toBeUndefined()
  expect(unknown!.dataset.heat).toBe(empty!.dataset.heat)
  const logs = screen.getByRole('tabpanel', { name: en['records.requests'] })
  expect(logs.querySelector('summary')?.textContent).toBe('0')
  expect(within(logs).getAllByRole('definition', { hidden: true }).map(el => el.textContent)).toEqual(['0', '0', '0', '0'])
  expect(empty!.dataset.partial).toBeUndefined()
  fireEvent.click(unknown!)
  expect(within(screen.getByRole('status')).getAllByText('0')).toHaveLength(5)
  fireEvent.click(empty!)
  expect(within(screen.getByRole('status')).getAllByText('0')).toHaveLength(5)
})
it('dismisses chart readings before the enclosing modal and releases Escape after dismissal', () => {
  const row = { input: 10, output: 4, cacheRead: 6, cacheWrite: 0, reasoning: 0, calls: 1, unknownCalls: 0 }
  const ui = mount({ query: { since: Date.UTC(2020, 0, 1), until: Date.UTC(2020, 0, 3), utcOffsetMinutes: 0 }, truncated: false,
    days: [{ ...row, day: '2020-01-01' }, { ...row, input: 30, day: '2020-01-02' }],
    models: [{ ...row, provider: 'Provider', model: 'Chat' }],
    requests: [{ ...row, provider: 'Provider', model: 'Chat', seq: 0, sessionId: SessionId('session'), time: Date.UTC(2020, 0, 1), status: 'completed' }] }, true)
  const chart = screen.getByRole('table', { name: en['monitor.heatmap'] })
  const cell = within(chart).getAllByRole('button')[0]!
  act(() => { cell.focus() })
  expect(screen.getByRole('status')).toBeDefined()
  fireEvent.keyDown(cell, { key: 'Escape' })
  expect(screen.queryByRole('status')).toBeNull()
  expect(ui.onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(cell, { key: 'Escape' })
  expect(ui.onClose).toHaveBeenCalledOnce()
})
it('does not read hidden history on invalidation and ignores a superseded query', async () => {
  const first = Promise.withResolvers<{ ok: true; value: UsageReport }>()
  const remote = { usage: vi.fn().mockReturnValueOnce(first.promise)
    .mockResolvedValue({ ok: true, value: { ...report, scannedSessions: 3 } }) }
  const monitor = new UsageMonitor(remote)
  monitor.invalidate()
  expect(remote.usage).not.toHaveBeenCalled()
  const obsolete = monitor.refresh()
  monitor.select('all')
  await monitor.refresh()
  first.resolve({ ok: true, value: report }); await obsolete
  expect(monitor.store.getSnapshot()).toMatchObject({ status: 'ready', range: 'all', report: { scannedSessions: 3 } })
  monitor.dispose()
})
it('queries the selected custom range and ignores success after the carrier fails', async () => {
  const pending = Promise.withResolvers<{ ok: true; value: UsageReport }>()
  const remote = { usage: vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue({ ok: true, value: report }) }
  const monitor = new UsageMonitor(remote)
  monitor.selectDates({ from: '2020-01-01', to: '2020-01-01' })
  const obsolete = monitor.refresh()
  expect(remote.usage.mock.calls[0]?.[0]).toMatchObject({ since: new Date(2020, 0, 1).getTime(), until: new Date(2020, 0, 2).getTime(), interval: 'hour' })
  monitor.unavailable()
  pending.resolve({ ok: true, value: report }); await obsolete
  expect(monitor.store.getSnapshot().status).toBe('error')
  monitor.invalidate(); await monitor.refresh()
  expect(monitor.store.getSnapshot().status).toBe('ready')
  monitor.dispose()
})
