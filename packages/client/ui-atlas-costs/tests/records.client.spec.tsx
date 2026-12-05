// @vitest-environment jsdom
/** 逐次记录、当前单价估算与失败时保留编辑内容。 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ReferencePrice, PriceVersion, UsageCall, UsageReport } from '@deepseek-ai/dsh-atlas-costs/types'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { UsageDetails } from '../src/client/UsageDetails.tsx'
import { currentPrices, estimateCost, sessionCostCny } from '../src/client/usage-records.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const price: PriceVersion = { provider: 'provider', model: 'chat', currency: 'USD', version: 1, createdAt: 1,
  inputMicroPerMillion: 1000000, outputMicroPerMillion: 4000000, cacheReadMicroPerMillion: 100000, cacheWriteMicroPerMillion: 2000000 }
const call: UsageCall = { provider: 'provider', model: 'chat', sessionId: SessionId('session'), seq: 1, time: 1, status: 'completed',
  input: 1000000, output: 1000000, cacheRead: 1000000, cacheWrite: 1000000, reasoning: 10, calls: 1, unknownCalls: 0 }
const report: UsageReport = { query: { since: null, until: 100, utcOffsetMinutes: 0 }, requests: [call], prices: [price], totals: call,
  models: [call], providers: [{ ...call, model: null }], days: [], sessions: [],
  scannedSessions: 1, omittedSessions: 0, failedSessions: 0, truncated: false, updatedAt: 1 }
function mount(value = report, saved = true) {
  const open = vi.fn(); const savePrice = vi.fn(async () => saved)
  render(<UsageDetails report={value} open={open} savePrice={savePrice} t={makeTranslate(en)} />)
  return { open, savePrice }
}
it('separates currencies and leaves missing price or missing usage unpriced', () => {
  const latest = currentPrices([price, { ...price, version: 2, inputMicroPerMillion: 2000000 }, { ...price, provider: 'other', currency: 'CNY' }])
  expect(latest).toHaveLength(2)
  const result = estimateCost([call, { ...call, provider: 'other' }, { ...call, model: 'unknown' }, { ...call, unknownCalls: 1 }], latest)
  expect(result).toEqual({ amounts: [{ currency: 'USD', amount: 8.1 }, { currency: 'CNY', amount: 7.1 }], missing: 2 })
})
it('totals CNY and converted USD while identifying unsupported currencies and missing quotes', () => {
  const calls = [call, { ...call, provider: 'foreign' }, { ...call, provider: 'other' }]
  const prices = [price, { ...price, provider: 'foreign', currency: 'CNY' }, { ...price, provider: 'other', currency: 'EUR' }]
  const mixed = { ...report, requests: calls, prices }
  expect(sessionCostCny(mixed)).toEqual({ calls: 3, missing: 2, cny: 7.1 })
  const pricing = { pending: false, failure: null, checkedAt: null, state: { automatic: false, prices: [], bindings: [], matched: 0,
    protectedManual: 0, unmatched: [], lastSyncedAt: 0, exchange: { date: '2026-11-09', rate: 7 } } }
  const converted = sessionCostCny({ ...mixed, pricing })
  expect(converted?.cny).toBeCloseTo(56.8)
  expect(converted?.missing).toBe(1)
  expect(sessionCostCny(report)).toEqual({ calls: 1, missing: 1, cny: null })
  expect(sessionCostCny({ ...mixed, truncated: true })).toBeNull()
})
it('paginates request logs and keeps filter results and native session navigation usable', () => {
  const requests = Array.from({ length: 23 }, (_, seq) => ({ ...call, seq, status: seq === 0 ? 'interrupted' as const : 'completed' as const }))
  const ui = mount({ ...report, requests })
  const rows = (): HTMLElement[] => within(screen.getByRole('table')).getAllByRole('row')
  expect(rows()).toHaveLength(21)
  fireEvent.click(screen.getByRole('button', { name: en['records.next'] }))
  expect(rows()).toHaveLength(4)
  fireEvent.click(screen.getAllByRole('button', { name: /^Open session/ })[0]!)
  expect(ui.open).toHaveBeenCalledWith(call.sessionId)
  fireEvent.click(screen.getByRole('combobox', { name: en['records.status'] }))
  fireEvent.click(screen.getByRole('option', { name: en['records.interrupted'] }))
  expect(rows()).toHaveLength(2)
  expect(screen.queryByRole('button', { name: en['records.next'] })).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'unmatched' } })
  expect(screen.getByText(en['records.empty'])).toBeDefined()
})
it('shows model spend next to public rates, their source and unpriced calls', () => {
  mount({ ...report, requests: [{ ...call, cacheWrite: 0 }, { ...call, seq: 2 }], prices: [{ ...price, source: {
    provider: 'catalog', model: 'canonical', usdToCny: 7, exchangeDate: '2026-11-06', missing: ['cacheWrite'],
  } }] })
  fireEvent.click(screen.getByRole('tab', { name: en['records.pricing'] }))
  const card = within(screen.getByRole('article'))
  expect(card.getByText('USD').parentElement?.textContent).toBe('USD 5.1000')
  expect(card.getByText('Unpriced calls: 1')).toBeDefined()
  expect(card.getByText('models.dev · catalog / canonical')).toBeDefined()
  expect(card.getByText(en['pricing.notQuoted'])).toBeDefined()
})
it('edits all four per-million rates without swapping output and cache rates', async () => {
  const ui = mount()
  fireEvent.click(screen.getByRole('tab', { name: en['records.pricing'] }))
  fireEvent.click(screen.getByRole('button', { name: en['records.editPrice'] }))
  const form = screen.getByRole('form', { name: en['records.editPrice'] })
  expect(within(form).getByLabelText<HTMLInputElement>(en['monitor.output']).value).toBe('4')
  fireEvent.change(within(form).getByLabelText(en['monitor.input']), { target: { value: '0.000123' } })
  fireEvent.change(within(form).getByLabelText(en['monitor.output']), { target: { value: '0' } })
  fireEvent.submit(form)
  await waitFor(() => {
    expect(ui.savePrice).toHaveBeenCalledWith({ provider: price.provider, model: price.model, currency: price.currency,
      inputMicroPerMillion: 123, outputMicroPerMillion: 0, cacheReadMicroPerMillion: price.cacheReadMicroPerMillion,
      cacheWriteMicroPerMillion: price.cacheWriteMicroPerMillion })
  })
})
it('retains an unconfirmed pricing draft and blocks negative or overly precise rates', async () => {
  mount(report, false)
  fireEvent.click(screen.getByRole('tab', { name: en['records.pricing'] }))
  fireEvent.click(screen.getByRole('button', { name: en['records.editPrice'] }))
  const form = screen.getByRole('form', { name: en['records.editPrice'] })
  const input = within(form).getByLabelText<HTMLInputElement>(en['monitor.input'])
  for (const invalid of ['-1', '0.0000001', '']) {
    fireEvent.change(input, { target: { value: invalid } })
    expect(within(form).getByRole('button', { name: en['records.save'] }).hasAttribute('disabled')).toBe(true)
  }
  fireEvent.change(input, { target: { value: '7.25' } })
  fireEvent.submit(form)
  await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['records.saveFailed']) })
  expect(input.value).toBe('7.25')
})

it('does not price cache traffic that the public catalog does not quote', () => {
  const imported: ReferencePrice = { ...price, currency: 'CNY', source: { provider: 'public', model: 'chat', usdToCny: 7,
    exchangeDate: '2026-11-06', missing: ['cacheWrite'] } }
  expect(estimateCost([call], [imported])).toEqual({ amounts: [], missing: 1 })
  expect(estimateCost([{ ...call, cacheWrite: 0 }], [imported]).missing).toBe(0)
})
