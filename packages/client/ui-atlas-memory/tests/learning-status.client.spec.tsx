// @vitest-environment jsdom
/** 运行未知及未配置自动准入不会显示为已自动生效。 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasLearningBatchId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { LearningView } from '../src/client/learning-controller.ts'
import { LearningStatus } from '../src/client/LearningStatus.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
function mount(view: LearningView, failedBatch?: AtlasLearningBatchId) {
  const onCancel = vi.fn(async () => {})
  const onRetry = vi.fn(async () => {})
  const onRefresh = vi.fn(async () => {})
  render(<LearningStatus view={view} mode="automatic" failedBatch={failedBatch} onRefresh={onRefresh}
    onCancel={onCancel} onRetry={onRetry} t={makeTranslate(en)} />)
  return { onCancel, onRetry, onRefresh }
}

it('shows unconfigured automatic admission as review rather than automatic acceptance', () => {
  mount({ status: { state: 'idle', active: null, queued: 0, automaticAdmission: 'unconfigured', error: null },
    busy: false, reading: false, error: null })
  expect(screen.getByText(en['learning.admission.unconfigured'])).toBeDefined()
})

it('keeps idle admission details in preferences while the compact library shows active work and failures', () => {
  const actions = { onRefresh: vi.fn(async () => {}), onCancel: vi.fn(async () => {}), onRetry: vi.fn(async () => {}) }
  const idle: LearningView = { status: { state: 'idle', active: null, queued: 0, automaticAdmission: 'unconfigured', error: null }, busy: false, reading: false, error: null }
  const props = { ...actions, mode: 'automatic' as const, hideIdle: true, t: makeTranslate(en) }
  const ui = render(<LearningStatus {...props} view={idle} />)
  expect(ui.container.textContent).toBe('')
  ui.rerender(<LearningStatus {...props} view={{ ...idle, error: 'read' }} />)
  expect(screen.getByRole('alert').textContent).toBe(en['learning.runtimeUnavailable'])
  expect(screen.getAllByText(en['learning.runtimeUnavailable'])).toHaveLength(1)
  ui.rerender(<LearningStatus {...props} view={{ ...idle, status: { state: 'running', active: {
    batchId: 'active' as AtlasLearningBatchId, phase: 'extracting', sessionId: null,
  }, queued: 1, automaticAdmission: 'unconfigured', error: null } }} />)
  expect(screen.getByRole('status').textContent).toContain(en['learning.phase.extracting'])
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(actions.onCancel).toHaveBeenCalledOnce()
})

it('does not show a zero queue or idle status when the service could not be read', () => {
  const actions = mount({ status: null, busy: false, reading: false, error: 'read' })
  expect(screen.queryByText(en['learning.state.idle'])).toBeNull()
  expect(screen.queryByText('0 queued')).toBeNull()
  expect(screen.getByRole('alert').textContent).toBe(en['learning.runtimeUnavailable'])
  fireEvent.click(screen.getByRole('button', { name: en.refresh }))
  expect(actions.onRefresh).toHaveBeenCalledOnce()
})

it('shows initial reading, confirmed service failure and an unconfirmed operation separately', () => {
  const props = { mode: 'manual' as const, onRefresh: vi.fn(async () => {}), onCancel: vi.fn(async () => {}),
    onRetry: vi.fn(async () => {}), t: makeTranslate(en) }
  const view = render(<LearningStatus {...props} view={{ status: null, busy: false, reading: true, error: null }} />)
  expect(screen.getByRole('status', { name: en.loading })).toBeDefined()
  view.rerender(<LearningStatus {...props} view={{ status: { state: 'failed', active: null, queued: 0,
    automaticAdmission: 'ready', error: 'model-failed' }, busy: true, reading: true, error: 'operation' }} />)
  expect(screen.getByText(en['learning.failure.model-failed'])).toBeDefined()
  expect(screen.getByRole('alert').textContent).toBe(en['learning.operationUnknown'])
  expect(screen.getByRole('button', { name: en.refresh }).hasAttribute('disabled')).toBe(true)
})

it('offers cancellation of the active run and retry of the exact failed batch separately', () => {
  const { onCancel, onRetry } = mount({ status: { state: 'running', active: {
    batchId: 'running' as AtlasLearningBatchId, phase: 'extracting', sessionId: null,
  }, queued: 2, automaticAdmission: 'review-only', error: null }, busy: false, reading: false, error: null },
  'failed' as AtlasLearningBatchId)
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(screen.getByRole('status').textContent).toContain(en['learning.phase.extracting'])
  expect(onCancel).toHaveBeenCalledOnce()
  expect(onRetry).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en['learning.retry'] }))
  expect(onRetry).toHaveBeenCalledWith('failed')
  expect(screen.getByText(en['learning.admission.review-only'])).toBeDefined()
})
