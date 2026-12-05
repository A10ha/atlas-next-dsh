// @vitest-environment jsdom
/** 余额配置、状态、凭据隔离和未知结果的界面行为。 */
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProviderBalanceView, BalanceQuery } from '@deepseek-ai/dsh-atlas-balances/types'
import { ProviderBalances } from '../src/client/ProviderBalances.tsx'
import type { BalancesState } from '../src/client/balances-state.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const query: BalanceQuery = { adapter: 'openrouter', endpoint: 'https://openrouter.ai/api/v1/credits', credentialRef: 'MANAGEMENT_REF' }
const initial: ProviderBalanceView = { provider: 'alpha', query: null, status: 'unsupported', values: [], updatedAt: null, checkedAt: null, stale: false, error: null, httpStatus: null }
function mount(value: Partial<ProviderBalanceView> = {}) {
  const state = createSnapshotStore<BalancesState>({
    catalog: { revision: 7, writable: true, providers: [{ ...initial, ...value }] },
    failed: false, pending: {}, notice: null })
  const actions = {
    read: vi.fn(async () => {}), refreshBalance: vi.fn(async () => {}), cancelBalance: vi.fn(async () => {}),
    configureBalance: vi.fn(async (_provider: string, next: BalanceQuery | null, revision: number) => {
      state.set({ ...state.getSnapshot(), catalog: { revision: revision + 1, writable: true,
        providers: [{ ...initial, query: next, status: next === null ? 'unsupported' : 'idle' }] } })
      return { revision: revision + 1, query: next }
    }),
    saveBalanceCredential: vi.fn(async (_provider: string, _ref: string, _value: string) => true), dismissBalanceNotice: vi.fn(),
  }
  const useBalances = <T,>(select: (value: BalancesState) => T): T =>
    useSyncExternalStore(listener => state.subscribe(listener), () => select(state.getSnapshot()))
  render(<ProviderBalances {...({} as GlobalStandardProps)} {...actions} useBalances={useBalances} t={makeTranslate(en)}
    presentation="detail" provider={{ provider: 'alpha', displayName: 'Alpha', settingsNs: 'fixture', settingsPath: [], active: true }}
    credentialRef="EXISTING_CHAT_REF" configured keyConfigured />)
  return { state, ...actions }
}
it('saves query settings independently and queries only after an explicit refresh', async () => {
  const ui = mount()
  fireEvent.click(screen.getByText(en.balanceQuerySettings))
  fireEvent.change(screen.getByLabelText(en.balanceAdapter), { target: { value: 'openrouter' } })
  fireEvent.change(screen.getByLabelText(en.balanceCredentialRef), { target: { value: 'MANAGEMENT_REF' } })
  expect(screen.getByText(en.managementKeyHint)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.saveBalanceSettings }))
  await waitFor(() => { expect(ui.configureBalance).toHaveBeenCalledWith('alpha', query, 7) })
  expect(ui.refreshBalance).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.refreshBalance }))
  expect(ui.refreshBalance).toHaveBeenCalledWith('alpha')
})
it('keeps an expired last value on failure and never presents a first failure as zero', () => {
  const ui = mount({ query, status: 'failed', error: 'http', httpStatus: 403, values: [], checkedAt: 1 })
  expect(screen.queryByText(/USD 0/)).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('HTTP 403')
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), catalog: { revision: 7, writable: true,

    providers: [{ ...initial, query, status: 'failed', stale: true, values: [{ currency: 'USD', remaining: '8.50' }], updatedAt: 1, checkedAt: 2, error: 'http', httpStatus: 403 }] } }) })
  expect(screen.getByText('USD 8.50')).toBeDefined()
  expect(screen.getByText(new RegExp(en.oldBalance.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeDefined()
})
it('retains drafts and their observed revision when another client changes the query', async () => {
  const ui = mount({ query, status: 'idle' })
  fireEvent.click(screen.getByText(en.balanceQuerySettings))
  fireEvent.change(screen.getByLabelText(en.balanceEndpoint), { target: { value: 'https://proxy.example/api/v1/credits' } })
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), catalog: { revision: 9, writable: true,
    providers: [{ ...initial, query: { ...query, credentialRef: 'CHANGED_REF' }, status: 'idle' }] } }) })
  fireEvent.click(screen.getByRole('button', { name: en.saveBalanceSettings }))
  await waitFor(() => { expect(ui.configureBalance).toHaveBeenCalledWith('alpha', { ...query, endpoint: 'https://proxy.example/api/v1/credits' }, 7) })
})
it('saves a draft with the latest revision after a different provider changes', async () => {
  const ui = mount({ query, status: 'idle' })
  fireEvent.click(screen.getByText(en.balanceQuerySettings))
  const draft = { ...query, endpoint: 'https://proxy.example/api/v1/credits' }
  fireEvent.change(screen.getByLabelText(en.balanceEndpoint), { target: { value: draft.endpoint } })
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), catalog: { revision: 9, writable: true,
    providers: [{ ...initial, query: { ...query }, status: 'idle' }, { ...initial, provider: 'beta',
      query: { ...query, credentialRef: 'BETA_REF' }, status: 'idle' }] } }) })
  fireEvent.click(screen.getByRole('button', { name: en.saveBalanceSettings }))
  await waitFor(() => { expect(ui.configureBalance).toHaveBeenCalledWith('alpha', draft, 9) })
})
it('saves a separate secret under a fresh reference without overwriting model credentials', async () => {
  const ui = mount()
  fireEvent.click(screen.getByText(en.balanceQuerySettings))
  fireEvent.click(screen.getByText(en.separateBalanceKey))
  fireEvent.change(screen.getByLabelText<HTMLInputElement>(en.balanceNewSecret), { target: { value: 'synthetic-management-key' } })
  fireEvent.click(screen.getByRole('button', { name: en.saveBalanceKey }))
  await waitFor(() => { expect(ui.saveBalanceCredential).toHaveBeenCalledTimes(1) })
  const call = ui.saveBalanceCredential.mock.calls[0]
  expect(call?.[1]).toMatch(/^ATLAS_BALANCE_/)
  expect(call?.[1]).not.toBe('EXISTING_CHAT_REF')
  expect(call?.[2]).toBe('synthetic-management-key')
  await waitFor(() => { expect((screen.getByLabelText<HTMLInputElement>(en.balanceNewSecret)).value).toBe('') })
  expect(ui.configureBalance).not.toHaveBeenCalled()
  expect(ui.refreshBalance).not.toHaveBeenCalled()
})
