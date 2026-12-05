// @vitest-environment jsdom
/** 向量配置保留草稿，复用凭据，且只测试已保存的连接。 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryEmbeddingConfigureRequest, MemoryEmbeddingStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import type {} from '../src/client/index.ts'
import { MemoryEmbeddingCard } from '../src/client/EmbeddingSettings.tsx'
import { EmbeddingSettings, type EmbeddingView } from '../src/client/embedding-settings.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const initial: MemoryEmbeddingStatus = { revision: 4, writable: true,
  value: { enabled: false, endpoint: 'https://embedding.example/v1/embeddings', model: 'test-embedding', credentialRef: 'SHARED_KEY', minSimilarity: 0.35 },
  state: 'disabled', error: null, httpStatus: null, dimensions: null, checkedAt: null, cachedEntries: 0 }
const ok = <T,>(value: T) => ({ ok: true as const, value })

function mount() {
  const state = createSnapshotStore<EmbeddingView>({
    status: initial, credentialConfigured: true, busy: false, testing: false, failed: false, notice: null,
  })
  const saveEmbedding = vi.fn(async (request: MemoryEmbeddingConfigureRequest) => {
    const saved = { ...initial, revision: 5, value: request.value }
    state.set({ ...state.getSnapshot(), status: saved })
    return saved
  })
  const testEmbedding = vi.fn(async () => {})
  render(<MemoryEmbeddingCard {...({} as GlobalStandardProps)} useEmbedding={bindSnapshotSelector(state)}
    connections={[{ provider: 'shared', displayName: 'Shared provider', credentialRef: 'SHARED_KEY' }]}
    readEmbedding={vi.fn(async () => {})} saveEmbedding={saveEmbedding} testEmbedding={testEmbedding}
    cancelEmbedding={vi.fn(async () => {})} dismissEmbeddingNotice={vi.fn()} t={makeTranslate(en)} />)
  return { state, saveEmbedding, testEmbedding }
}

it('keeps the form collapsed and preserves its draft while collapsing and refreshing', () => {
  const ui = mount()
  expect(screen.getByText(initial.value.model)).toBeDefined()
  expect(screen.getByText(en['embedding.state.disabled'])).toBeDefined()
  expect(screen.queryByLabelText(en['embedding.endpoint'])).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['embedding.configure'] }))
  fireEvent.change(screen.getByLabelText(en['embedding.model']), { target: { value: 'unsaved-model' } })
  fireEvent.click(screen.getByRole('button', { name: en['embedding.collapse'] }))
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), status: { ...initial, revision: 9 } }) })
  fireEvent.click(screen.getByRole('button', { name: en['embedding.configure'] }))
  expect(screen.getByLabelText<HTMLInputElement>(en['embedding.model']).value).toBe('unsaved-model')
  expect(screen.getByText(en['embedding.changed'])).toBeDefined()
  expect(screen.getByRole('button', { name: en['embedding.save'] }).hasAttribute('disabled')).toBe(true)
  expect(ui.saveEmbedding).not.toHaveBeenCalled()
})

it('reuses a provider credential and blocks tests of an unsaved draft', async () => {
  const ui = mount()
  fireEvent.click(screen.getByRole('button', { name: en['embedding.configure'] }))
  fireEvent.change(screen.getByLabelText(en['embedding.model']), { target: { value: 'another-embedding' } })
  expect(screen.getByRole('button', { name: en['embedding.test'] }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en['embedding.save'] }))
  await waitFor(() => { expect(ui.saveEmbedding).toHaveBeenCalledWith({ ifRevision: 4, value: { ...initial.value, model: 'another-embedding' } }, '') })
  await waitFor(() => { expect(screen.getByRole('button', { name: en['embedding.test'] }).hasAttribute('disabled')).toBe(false) })
  fireEvent.click(screen.getByRole('button', { name: en['embedding.test'] }))
  expect(ui.testEmbedding).toHaveBeenCalledTimes(1)
})

it('shows a failed semantic request and its lexical fallback', () => {
  const ui = mount()
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), status: { ...initial, value: { ...initial.value, enabled: true }, state: 'failed', error: 'http', httpStatus: 401 } }) })
  expect(screen.getByText(en['embedding.state.failed'])).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['embedding.configure'] }))
  expect(screen.getByRole('alert').textContent).toContain('401')
})

it('offers the latest saved values when another client changes an untouched form', () => {
  const ui = mount()
  fireEvent.click(screen.getByRole('button', { name: en['embedding.configure'] }))
  act(() => { ui.state.set({ ...ui.state.getSnapshot(), status: {
    ...initial, revision: 9, value: { ...initial.value, model: 'changed-elsewhere' },
  } }) })
  expect(screen.getByRole('button', { name: en['embedding.test'] }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en['embedding.reload'] }))
  expect(screen.getByLabelText<HTMLInputElement>(en['embedding.model']).value).toBe('changed-elsewhere')
  expect(screen.queryByText(en['embedding.changed'])).toBeNull()
  expect(ui.saveEmbedding).not.toHaveBeenCalled()
})

it('reports a saved credential separately from unconfirmed settings and retains the current configuration', async () => {
  const remote = {
    atlasMemory: {
      embeddingStatus: vi.fn(async () => ok(initial)),
      configureEmbedding: vi.fn(async () => { throw new Error('disconnected') }),
      testEmbedding: vi.fn(async () => ok(initial)), cancelEmbedding: vi.fn(async () => ok(false)),
    },
    credentials: { set: vi.fn(async () => ok(undefined)),
      describe: vi.fn(async () => ok({ SHARED_KEY: { configured: true, writable: true } })) },
  }
  const controller = new EmbeddingSettings(remote)
  await controller.read()
  expect(remote.atlasMemory.testEmbedding).not.toHaveBeenCalled()
  expect(await controller.save({ ifRevision: 4, value: initial.value }, 'synthetic-key')).toBeNull()
  expect(controller.store.getSnapshot()).toMatchObject({ status: initial, busy: false, notice: { key: 'embedding.partialSave' } })
  expect(remote.credentials.set).toHaveBeenCalledWith('SHARED_KEY', 'synthetic-key')
  controller.dispose()
})

it('ignores an older settings read that completes after a newer read', async () => {
  const first = Promise.withResolvers<ReturnType<typeof ok<MemoryEmbeddingStatus>>>()
  const remote = {
    atlasMemory: {
      embeddingStatus: vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(ok({ ...initial, revision: 8 })),
      configureEmbedding: vi.fn(async () => ok(initial)), testEmbedding: vi.fn(async () => ok(initial)),
      cancelEmbedding: vi.fn(async () => ok(false)),
    },
    credentials: { set: vi.fn(async () => ok(undefined)),
      describe: vi.fn(async () => ok({ SHARED_KEY: { configured: true, writable: true } })) },
  }
  const controller = new EmbeddingSettings(remote)
  const obsolete = controller.read()
  await controller.read()
  first.resolve(ok(initial)); await obsolete
  expect(controller.store.getSnapshot().status?.revision).toBe(8)
  controller.dispose()
})
