// @vitest-environment jsdom
/** 价格同步取消保留参考摘要，真实失败仍可见并支持重新同步。 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { PricingView } from '@deepseek-ai/dsh-atlas-costs/types'
import { PricingControls } from '../src/client/PricingControls.tsx'
import type { PricingActions } from '../src/client/PricingControls.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const observed: PricingView = { pending: false, failure: null, checkedAt: 2000,
  state: { automatic: false, bindings: [], prices: [], lastSyncedAt: 1000,
    exchange: { date: '2026-11-11', rate: 7.1 }, matched: 0, protectedManual: 1,
    unmatched: [{ provider: 'fixture', model: 'unpriced' }] } }
function actions(): PricingActions {
  return { syncPricing: vi.fn(async () => true), configurePricing: vi.fn(async () => true),
    cancelPricing: vi.fn(async () => {}), loadPricingCatalog: vi.fn(async () => []) }
}

it('shows cancellation neutrally, retains the previous summary and permits a new sync', async () => {
  const operation = actions()
  const sync = Promise.withResolvers<boolean>()
  operation.syncPricing = vi.fn(() => sync.promise)
  const t = makeTranslate(en)
  const ui = render(<PricingControls view={{ ...observed, pending: true }} actions={operation} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: en['pricing.cancelSync'] }))
  expect(operation.cancelPricing).toHaveBeenCalledOnce()
  ui.rerender(<PricingControls view={{ ...observed, failure: 'cancelled' }} actions={operation} t={t} />)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe(en['pricing.error.cancelled'])
  expect(screen.getByText(`${en['pricing.lastSync']}: ${new Date(1000).toLocaleString()}`)).toBeDefined()
  expect(screen.getByText(t('pricing.exchange', { rate: 7.1, date: '2026-11-11' }))).toBeDefined()
  expect(screen.getByText(t('pricing.summary', { matched: 0, manual: 1, missing: 1 }))).toBeDefined()
  const retry = screen.getByRole<HTMLButtonElement>('button', { name: en['pricing.syncNow'] })
  expect(retry.disabled).toBe(false)
  fireEvent.click(retry)
  expect(operation.syncPricing).toHaveBeenCalledOnce()
  expect(retry.disabled).toBe(true)
  await act(async () => { sync.resolve(true) })
  await waitFor(() => { expect(retry.disabled).toBe(false) })
})

it.each(['catalog', 'exchange', 'storage'] as const)('keeps a real %s failure visible beside saved reference values', (failure) => {
  render(<PricingControls view={{ ...observed, failure }} actions={actions()} t={makeTranslate(en)} />)
  expect(screen.getByRole('alert').textContent).toBe(en[`pricing.error.${failure}`])
  expect(screen.getByText(`${en['pricing.lastSync']}: ${new Date(1000).toLocaleString()}`)).toBeDefined()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en['pricing.syncNow'] }).disabled).toBe(false)
})
