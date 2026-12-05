// @vitest-environment jsdom
/** 向量配置明确选择凭据，保留失败草稿并呈现可恢复诊断。 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryEmbeddingStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import { EmbeddingNotice, MemoryEmbeddingCard } from '../src/client/EmbeddingSettings.tsx'
import type { EmbeddingView } from '../src/client/embedding-settings.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const status: MemoryEmbeddingStatus = { revision: 1, writable: true, state: 'disabled', error: null, httpStatus: null,
  dimensions: null, checkedAt: null, cachedEntries: 0,
  value: { enabled: false, endpoint: '', model: '', credentialRef: '', minSimilarity: 0.35 } }
function mount(value: Partial<EmbeddingView> = {}) {
  const state = createSnapshotStore<EmbeddingView>({ status, credentialConfigured: null, busy: false,
    testing: false, failed: false, notice: null, ...value })
  const actions = { readEmbedding: vi.fn(async () => {}), saveEmbedding: vi.fn(async () => null as MemoryEmbeddingStatus | null),
    testEmbedding: vi.fn(async () => {}), cancelEmbedding: vi.fn(async () => {}), dismissEmbeddingNotice: vi.fn() }
  const props = { ...({} as GlobalStandardProps), useEmbedding: bindSnapshotSelector(state),
    connections: [{ provider: 'no-key', displayName: 'No key' },
      { provider: 'shared', displayName: 'Shared provider', credentialRef: 'SHARED_KEY' },
      { provider: 'duplicate', displayName: 'Shared provider', credentialRef: 'SHARED_KEY' }], ...actions, t: makeTranslate(en) }
  const view = render(<><MemoryEmbeddingCard {...props} /><EmbeddingNotice {...props} /></>)
  return { state, actions, props, view, update: (changes: Partial<EmbeddingView>) => {
    act(() => { state.set({ ...state.getSnapshot(), ...changes }) })
  } }
}
function open() { fireEvent.click(screen.getByRole('button', { name: en['embedding.configure'] })) }
function credential(label: string) {
  fireEvent.click(screen.getByRole('combobox', { name: en['embedding.credential'] }))
  fireEvent.click(screen.getByRole('option', { name: label }))
}

it('uses explicit own, shared and no-key choices and saves trimmed settings with a revision', async () => {
  const ui = mount()
  open()
  fireEvent.click(screen.getByRole('switch', { name: en['embedding.enable'] }))
  expect(screen.getByRole('button', { name: en['embedding.save'] }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByLabelText(en['embedding.endpoint']), { target: { value: ' https://embedding.example/v1/embeddings ' } })
  fireEvent.change(screen.getByLabelText(en['embedding.model']), { target: { value: ' model-name ' } })
  fireEvent.click(screen.getByText(en['embedding.advanced']))
  fireEvent.change(screen.getByLabelText(en['embedding.threshold']), { target: { value: '0.6' } })
  credential(en['embedding.ownKey'])
  expect(screen.getByText(en['embedding.verifyAfterSave'])).toBeDefined()
  const key = screen.getByLabelText(en['embedding.apiKey'])
  fireEvent.change(key, { target: { value: '测试' } })
  expect(screen.getByRole('alert').textContent).toBe(en['embedding.invalidKey'])
  fireEvent.change(key, { target: { value: ' synthetic-key ' } })
  fireEvent.click(screen.getByRole('button', { name: en['embedding.save'] }))
  await waitFor(() => { expect(ui.actions.saveEmbedding).toHaveBeenCalledWith({ ifRevision: 1, value: {
    enabled: true, endpoint: 'https://embedding.example/v1/embeddings', model: 'model-name',
    credentialRef: 'ATLAS_MEMORY_EMBEDDING_API_KEY', minSimilarity: 0.6,
  } }, 'synthetic-key') })
  expect(screen.getByLabelText<HTMLInputElement>(en['embedding.apiKey']).value).toBe(' synthetic-key ')
  credential('Shared provider')
  expect(screen.queryByLabelText(en['embedding.apiKey'])).toBeNull()
  credential(en['embedding.noKey'])
  expect(screen.queryByText(en['embedding.verifyAfterSave'])).toBeNull()
  expect(ui.actions.testEmbedding).not.toHaveBeenCalled()
})

it('keeps loading and unavailable settings explicit and retries the owned read operation', () => {
  const ui = mount({ status: null, failed: true })
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  open()
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(ui.actions.readEmbedding).toHaveBeenCalledTimes(3)
  ui.update({ status: { ...status, value: { ...status.value, enabled: true }, state: 'failed' } })
  fireEvent.click(screen.getByRole('button', { name: en['embedding.collapse'] }))
  expect(screen.getAllByRole('alert').some(node => node.textContent === en['embedding.state.failed'])).toBe(true)
})

it.each([null, status])('keeps one recovery read with a failed snapshot %j across expansion', (saved) => {
  const ui = mount({ status: saved, failed: true })
  for (const expanded of [false, true, false]) {
    if (expanded) open()
    else if (screen.queryByRole('button', { name: en['embedding.collapse'] })) {
      fireEvent.click(screen.getByRole('button', { name: en['embedding.collapse'] }))
    }
    const recovery = screen.getAllByRole('button', { name: /refresh/iu })
    expect(recovery).toHaveLength(1)
    expect(recovery[0]?.hasAttribute('disabled')).toBe(false)
    fireEvent.click(recovery[0]!)
  }
  expect(ui.actions.readEmbedding).toHaveBeenCalledTimes(4)
})

it.each([true, false, null])('shows saved own-key availability %s without exposing the secret', (configured) => {
  const ui = mount({ credentialConfigured: configured, status: { ...status,
    value: { ...status.value, credentialRef: 'ATLAS_MEMORY_EMBEDDING_API_KEY' } } })
  open()
  expect(screen.getByPlaceholderText(en[configured === true ? 'embedding.keepKey' : 'embedding.enterKey'])).toBeDefined()
  expect(screen.getByText(en[configured === true ? 'embedding.keyConfigured' :
    configured === false ? 'embedding.keyMissing' : 'embedding.keyUnchecked'])).toBeDefined()
  ui.update({ status: { ...status, revision: 2 } })
  fireEvent.click(screen.getByRole('button', { name: en['embedding.reload'] }))
  expect(screen.queryByLabelText(en['embedding.apiKey'])).toBeNull()
})

it('retains an unknown saved reference and reloads current own and provider choices', () => {
  const ui = mount({ status: { ...status, value: { ...status.value, credentialRef: 'LEGACY_KEY' } } })
  open()
  fireEvent.click(screen.getByRole('combobox', { name: en['embedding.credential'] }))
  expect(screen.getByRole('option', { name: 'LEGACY_KEY' })).toBeDefined()
  fireEvent.click(screen.getByRole('option', { name: 'LEGACY_KEY' }))
  for (const [index, ref] of ['ATLAS_MEMORY_EMBEDDING_API_KEY', 'SHARED_KEY'].entries()) {
    ui.update({ status: { ...status, revision: index + 2, value: { ...status.value, credentialRef: ref } } })
    fireEvent.click(screen.getByRole('button', { name: en['embedding.reload'] }))
  }
  expect(screen.getByRole('combobox', { name: en['embedding.credential'] }).textContent).toContain('Shared provider')
})

it('reports dimensions, cache counts, service errors and an active connection-test cancellation', () => {
  const ui = mount({ testing: true, status: { ...status, state: 'loading', dimensions: 128, cachedEntries: 7,
    checkedAt: 1, error: 'network' } })
  open()
  expect(screen.getByRole('status').textContent).toContain('128')
  expect(screen.getByRole('status').textContent).toContain('7')
  expect(screen.getByRole('alert').textContent).toBe(en['embedding.error.network'])
  fireEvent.click(screen.getByRole('button', { name: en['embedding.cancel'] }))
  fireEvent.click(screen.getByRole('button', { name: en['embedding.refreshStatus'] }))
  expect(ui.actions.cancelEmbedding).toHaveBeenCalledOnce()
  expect(ui.actions.readEmbedding).toHaveBeenCalledTimes(2)
  ui.update({ testing: false, busy: true })
  expect(screen.getByRole('button', { name: en['embedding.refreshStatus'] }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true)
})

it('requires a writable confirmed read and allows a footer without provider connections', () => {
  const ui = mount({ status: { ...status, writable: false } })
  const { connections, ...props } = ui.props
  expect(connections).toHaveLength(3)
  ui.view.rerender(<MemoryEmbeddingCard {...props} />)
  open()
  expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true)
  ui.update({ status, failed: true })
  expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true)
})

it('keeps the saved feedback visible after the configuration panel closes', () => {
  mount({ notice: { id: 1, key: 'embedding.saved' } })
  expect(screen.getByText(en['embedding.saved'])).toBeDefined()
})
