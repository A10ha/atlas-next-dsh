// @vitest-environment jsdom
/** 语义准备的显式范围、计数、停止和继续不冒充完整覆盖。 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasEmbeddingIndexId, MemoryEmbeddingBuildStatus, MemoryEmbeddingStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import { EmbeddingIndexControls } from '../src/client/EmbeddingIndex.tsx'
import type { EmbeddingIndexView } from '../src/client/embedding-index.ts'
import type { EmbeddingView } from '../src/client/embedding-settings.ts'
import { en, zh } from '../src/client/locales.ts'

afterEach(cleanup)
const configuration: MemoryEmbeddingStatus = { revision: 1, writable: true,
  state: 'idle', error: null, httpStatus: null, dimensions: null, checkedAt: null, cachedEntries: 2,
  value: { enabled: true, endpoint: 'https://embedding.example/v1/embeddings',
    model: 'controlled-model', credentialRef: '', minSimilarity: 0.35 } }
const embedding: EmbeddingView = { status: configuration, credentialConfigured: null,
  busy: false, testing: false, failed: false, notice: null }
const task: MemoryEmbeddingBuildStatus = { id: 'task' as AtlasEmbeddingIndexId, scope: { kind: 'personal' }, settingsRevision: 1,
  state: 'running', total: 10, prepared: 2, remaining: 8, failedCount: 0, startedAt: 1, updatedAt: 2, error: null }
const initial: EmbeddingIndexView = { scope: { kind: 'personal' }, settingsRevision: 1, status: null, otherScope: null,
  reading: false, working: false, error: null }
function mount(index: EmbeddingIndexView = initial, value = embedding, dictionary: typeof en = en) {
  const props = { index, embedding: value, openModels: vi.fn(), selectEmbeddingIndexScope: vi.fn(),
    readEmbeddingIndex: vi.fn(async () => {}), startEmbeddingIndex: vi.fn(async () => {}), cancelEmbeddingIndex: vi.fn(async () => {}),
    renderFactorySlot: vi.fn(() => null), t: makeTranslate(dictionary) }
  const view = render(<EmbeddingIndexControls {...props} />)
  return { ...view, props }
}

it('starts only the selected scope after an explicit gesture and uses the native scope factory', () => {
  const { props } = mount()
  expect(props.startEmbeddingIndex).not.toHaveBeenCalled()
  expect(props.renderFactorySlot).toHaveBeenCalledWith('atlas.memory.scope', {
    value: initial.scope, onChange: props.selectEmbeddingIndexScope, disabled: false,
  })
  expect(screen.getByText(en['semantic.noTask'])).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['semantic.start'] }))
  expect(props.startEmbeddingIndex).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(props.readEmbeddingIndex).toHaveBeenCalledOnce()
})

it('shows prepared and missing knowledge while stopping only the observed task', () => {
  const { props } = mount({ ...initial, status: task })
  expect(screen.getByRole('status').textContent).toContain('2/10 prepared')
  expect(screen.getByRole('progressbar', { name: en['semantic.progress'] }).getAttribute('value')).toBe('2')
  expect(screen.getByText(en['semantic.partial'])).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['semantic.cancel'] }))
  expect(props.cancelEmbeddingIndex).toHaveBeenCalledWith(task.id)
  expect(props.startEmbeddingIndex).not.toHaveBeenCalled()
})

it.each(['cancelled', 'interrupted', 'failed'] as const)('offers explicit continuation after %s while preserving the prepared count', (state) => {
  const { props } = mount({ ...initial, status: { ...task, state, failedCount: 1 } })
  expect(screen.getByRole('status').textContent).toContain(en[`semantic.state.${state}`])
  expect(screen.getByRole('status').textContent).toContain('1 failed')
  fireEvent.click(screen.getByRole('button', { name: en['semantic.resume'] }))
  expect(props.startEmbeddingIndex).toHaveBeenCalledOnce()
})

it('does not show a zero-length preparation as a partial progress bar', () => {
  mount({ ...initial, status: { ...task, state: 'completed', total: 0, prepared: 0, remaining: 0 } })
  expect(screen.getByText(en['semantic.state.completed'])).toBeDefined()
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(screen.queryByText(en['semantic.partial'])).toBeNull()
  expect(screen.getByRole('button', { name: en['semantic.start'] }).hasAttribute('disabled')).toBe(false)
})

it('locates a task in another scope without displaying its counts in the selected scope', () => {
  const otherScope = { kind: 'project' as const, key: '/project' }
  const { props } = mount({ ...initial, otherScope })
  expect(screen.getByText(en['semantic.otherScope'])).toBeDefined()
  expect(screen.getByRole('button', { name: en['semantic.start'] }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en['semantic.viewTask'] }))
  expect(props.selectEmbeddingIndexScope).toHaveBeenCalledWith(otherScope)
  expect(screen.queryByRole('progressbar')).toBeNull()
})

it.each(['missing', 'disabled', 'failed'] as const)('does not send knowledge while the embedding configuration is %s', (state) => {
  const value: EmbeddingView = { ...embedding, status: state === 'missing' ? null : state === 'disabled' ?
    { ...configuration, value: { ...configuration.value, enabled: false } } : configuration, failed: state === 'failed' }
  const { props } = mount(initial, value)
  expect(screen.getByText(en[state === 'failed' ? 'embedding.readFailed' : state === 'missing' ? 'loading' : 'semantic.enableFirst'])).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['semantic.models'] }))
  expect(props.openModels).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: en['semantic.start'] })).toBeNull()
  expect(props.startEmbeddingIndex).not.toHaveBeenCalled()
})

it.each(['working', 'reading', 'error'] as const)('requires verified idle state rather than sending through %s', (state) => {
  const { props } = mount({ ...initial, working: state === 'working', reading: state === 'reading',
    error: state === 'error' ? 'semantic.operationUnconfirmed' : null })
  expect(screen.getByRole('button', { name: en['semantic.start'] }).hasAttribute('disabled')).toBe(true)
  if (state === 'error') expect(screen.getByRole('alert').textContent).toBe(en['semantic.operationUnconfirmed'])
  fireEvent.click(screen.getByRole('button', { name: en['semantic.start'] }))
  expect(props.startEmbeddingIndex).not.toHaveBeenCalled()
})

it.each<NonNullable<MemoryEmbeddingBuildStatus['error']>>([
  'missing-credential', 'http', 'invalid-response', 'network', 'timeout', 'cancelled',
  'configuration-changed', 'permission-denied', 'memory-changed', 'no-progress',
])('shows the actionable task failure %s without request or response text', (error) => {
  mount({ ...initial, status: { ...task, state: 'failed', error } })
  expect(screen.getByRole('alert').textContent).toBe(en[`semantic.error.${error}`])
})

it('does not send a duplicate stop while the current stop request is pending', () => {
  const { props } = mount({ ...initial, status: task, working: true })
  fireEvent.click(screen.getByRole('button', { name: en['semantic.cancel'] }))
  expect(props.cancelEmbeddingIndex).not.toHaveBeenCalled()
})

it('records public preparation states and actions in English and Chinese', async () => {
  const states: { name: string; index: EmbeddingIndexView; embedding: EmbeddingView }[] = [
    { name: 'unprepared', index: initial, embedding },
    { name: 'running-partial', index: { ...initial, status: task }, embedding },
    { name: 'cancelled-partial', index: { ...initial, status: { ...task, state: 'cancelled' } }, embedding },
    { name: 'completed', index: { ...initial, status: { ...task, state: 'completed', prepared: 10, remaining: 0 } }, embedding },
    { name: 'disabled', index: initial, embedding: { ...embedding, status: { ...configuration,
      value: { ...configuration.value, enabled: false } } } },
  ]
  const output = []
  for (const [language, dictionary] of [['en', en], ['zh', zh]] as const) {
    for (const state of states) {
      const view = mount(state.index, state.embedding, dictionary)
      const region = screen.getByRole('region', { name: dictionary['semantic.title'] })
      output.push({ language, state: state.name,
        text: Array.from(region.querySelectorAll('h3,p'), element => element.textContent),
        actions: Array.from(region.querySelectorAll('button'), button => ({ text: button.textContent, disabled: button.disabled })) })
      view.unmount()
    }
  }
  await expect(`${JSON.stringify(output, null, 2)}\n`).toMatchFileSnapshot('./expected/semantic-preparation.expected.json')
})
