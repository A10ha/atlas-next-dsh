// @vitest-environment jsdom
/** 回答只保留紧凑入口，完整状态与未确认草稿在点击后可恢复。 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate, allowAllAccess } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { AnswerFeedback, AtlasMemoryId, MemoryEntry } from '@deepseek-ai/dsh-atlas-memory/types'
import { AnswerFeedbackActions } from '../src/client/AnswerFeedbackActions.tsx'
import type { MemoryView } from '../src/client/controller.ts'
import { en } from '../src/client/locales.ts'
import { sessionProps } from './session-props.ts'

afterEach(cleanup)
function fixture(state: AnswerFeedback['state'] = 'excluded') {
  const sessionId = 'chat' as SessionId; const messageId = 'answer' as MessageId
  const store = createSnapshotStore<MemoryView>({ catalog: { revision: 1, entries: [], entities: [], relations: [],
    controls: { recall: true, capture: true, sessions: {} }, answerFeedback: [{ sessionId, messageId, version: 'mark-v1',
      rating: 'positive', state, entries: [] }] }, graph: null, graphLoading: false,
  graphQuery: { scope: { kind: 'personal' }, includeCandidates: false }, loading: false, busy: false, error: null, saved: false })
  const create = vi.fn(async () => false), mark = vi.fn(async () => true), edit = vi.fn(async () => true)
  const props = { ...({} as GlobalStandardProps), ...sessionProps, ...allowAllAccess, sessionId, messageId,
    useMemory: bindSnapshotSelector(store), create, mark, edit, openModels: vi.fn(), t: makeTranslate(en) }
  return { store, create, mark, edit, props }
}
function remembered(): MemoryEntry {
  return { id: 'memory' as AtlasMemoryId, kind: 'profile', text: 'Prefer concise answers', title: 'Answer preference',
    source: { label: 'Owner', text: 'Please keep answers concise.' }, scope: { kind: 'personal' }, status: 'confirmed',
    enabled: true, version: 'memory-v1', revision: 1, entities: [], history: [], validations: [], reusedSessions: [],
    createdAt: 1, updatedAt: 1 }
}
it('keeps restricted-source details and manual entry behind one compact memory status button', () => {
  const f = fixture()
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
  expect(screen.queryByRole('button', { name: en['answer.write'] })).toBeNull()
  expect(screen.getAllByRole('button')).toHaveLength(3)
  const status = screen.getByRole('button', { name: 'Memory status' })
  expect(status.textContent).toBe('')
  fireEvent.click(status)
  const dialog = screen.getByRole('dialog', { name: 'Memory status' })
  expect(within(dialog).getByText(en['answer.excluded'])).toBeDefined()
  expect(within(dialog).getByRole('button', { name: en['answer.write'] })).toBeDefined()
  expect(f.mark).not.toHaveBeenCalled()
  expect(f.create).not.toHaveBeenCalled()
})

it.each(['working', 'failed', 'paused', 'unconfigured', 'empty'] as const)(
  'keeps %s status readable on demand and preserves its recovery action', async (state) => {
    const f = fixture(state)
    render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
    const status = screen.getByRole('button', { name: en['answer.memoryStatus'] })
    expect(status.getAttribute('aria-busy')).toBe(String(state === 'working'))
    expect(status.getAttribute('data-memory-status')).toBe(state === 'working' ? 'working' :
      state === 'paused' ? 'paused' : state === 'empty' ? 'restricted' : 'failed')
    fireEvent.click(status)
    const dialog = screen.getByRole('dialog', { name: en['answer.memoryStatus'] })
    expect(within(dialog).getByText(en[`answer.${state}`])).toBeDefined()
    if (state === 'unconfigured') {
      fireEvent.click(within(dialog).getByRole('button', { name: en['answer.models'] }))
      expect(f.props.openModels).toHaveBeenCalledOnce()
      expect(screen.queryByRole('dialog')).toBeNull()
      fireEvent.click(status)
    }
    if (state === 'failed' || state === 'paused' || state === 'unconfigured') {
      await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en['answer.retry'] })) })
      expect(f.mark).toHaveBeenCalledWith({ sessionId: f.props.sessionId, messageId: f.props.messageId,
        ifVersion: 'mark-v1', action: 'retry' })
    } else expect(f.mark).not.toHaveBeenCalled()
  },
)

it('retains a manual draft when the status dialog is closed and opened again', () => {
  const f = fixture()
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en['answer.memoryStatus'] }))
  fireEvent.click(screen.getByRole('button', { name: en['answer.write'] }))
  fireEvent.change(screen.getByRole('textbox', { name: en['answer.noteLabel'] }), { target: { value: 'Keep this unfinished draft' } })
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(screen.queryByRole('dialog')).toBeNull()
  const status = screen.getByRole('button', { name: en['answer.memoryStatus'] })
  expect(status.getAttribute('data-memory-status')).toBe('pending')
  act(() => {
    const current = f.store.getSnapshot()
    f.store.set({ ...current, catalog: { ...current.catalog!, answerFeedback: [] } })
  })
  fireEvent.click(status)
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['answer.noteLabel'] }).value).toBe('Keep this unfinished draft')
  expect(within(screen.getByRole('dialog')).queryByText(en['answer.unavailable'])).toBeNull()
  expect(f.create).not.toHaveBeenCalled()
})

it.each(['unconfirmed', 'rejected'] as const)('retains an %s manual save and never resubmits it when reopening', async (outcome) => {
  const f = fixture()
  if (outcome === 'rejected') f.create.mockRejectedValueOnce(new Error('Private transport detail'))
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en['answer.memoryStatus'] }))
  fireEvent.click(screen.getByRole('button', { name: en['answer.write'] }))
  const text = 'Use compact labels in this chat'
  fireEvent.change(screen.getByRole('textbox', { name: en['answer.noteLabel'] }), { target: { value: text } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['embedding.save'] })) })
  expect(screen.getByRole('alert').textContent).toBe(en['answer.noteUnknown'])
  expect(document.body.textContent).not.toContain('Private transport detail')
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  const status = screen.getByRole('button', { name: en['answer.memoryStatus'] })
  expect(status.getAttribute('data-memory-status')).toBe('unknown')
  fireEvent.click(status)
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en['answer.noteLabel'] }).value).toBe(text)
  expect(screen.getByRole('button', { name: en['embedding.save'] }).hasAttribute('disabled')).toBe(true)
  fireEvent.submit(screen.getByRole('form', { name: en['answer.write'] }))
  expect(f.create).toHaveBeenCalledExactlyOnceWith({ kind: 'fact', scope: { kind: 'session', key: f.props.sessionId },
    text, title: text, source: { text, label: en.manualSource }, candidate: false })
})

it('keeps details opened during a footer mark after its delayed acknowledgement', async () => {
  const f = fixture()
  const pending = Promise.withResolvers<boolean>()
  f.mark.mockImplementationOnce(() => pending.promise)
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en['answer.exclude'] }))
  fireEvent.click(screen.getByRole('button', { name: en['answer.memoryStatus'] }))
  await act(async () => { pending.resolve(true) })
  expect(screen.getByRole('dialog', { name: en['answer.memoryStatus'] })).toBeDefined()
})

it('keeps save failures visible through the compact status entry and preserves the observed mark version', async () => {
  const f = fixture()
  const pending = Promise.withResolvers<boolean>()
  f.mark.mockImplementationOnce(() => pending.promise)
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en['answer.undo'] }))
  const status = screen.getByRole('button', { name: en['answer.memoryStatus'] })
  expect(status.getAttribute('aria-busy')).toBe('true')
  await act(async () => { pending.resolve(false) })
  expect(status.getAttribute('data-memory-status')).toBe('failed')
  fireEvent.click(status)
  expect(screen.getByRole('alert').textContent).toBe(en['answer.error'])
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(status.getAttribute('data-memory-status')).toBe('failed')
  expect(f.mark).toHaveBeenCalledExactlyOnceWith({ sessionId: f.props.sessionId, messageId: f.props.messageId,
    ifVersion: 'mark-v1', action: 'clear' })
})

it('keeps incorrect-recall selection, ordinary negative feedback and undo on their observed versions', async () => {
  const f = fixture()
  const entry = remembered(), initial = f.store.getSnapshot(), catalog = initial.catalog!
  f.store.set({ ...initial, catalog: { ...catalog, entries: [entry], answerFeedback: [{ ...catalog.answerFeedback![0]!,
    rating: 'negative', recalled: [{ id: entry.id, version: entry.version, revision: 1 }] }] } })
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
  fireEvent.click(screen.getByRole('button', { name: en['answer.memoryStatus'] }))
  expect(screen.getByText(en['answer.localOnly'])).toBeDefined()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: entry.text })) })
  expect(f.mark).toHaveBeenLastCalledWith({ sessionId: f.props.sessionId, messageId: f.props.messageId,
    ifVersion: 'mark-v1', action: 'negative', recallId: entry.id })
  act(() => {
    const current = f.store.getSnapshot(), source = current.catalog!
    f.store.set({ ...current, catalog: { ...source, answerFeedback: [{ ...source.answerFeedback![0]!, version: 'mark-v2',
      wrongRecall: { id: entry.id, queryHash: 'query' } }] } })
  })
  fireEvent.click(screen.getByRole('button', { name: en['answer.memoryStatus'] }))
  expect(screen.getByRole('button', { name: entry.text }).getAttribute('aria-pressed')).toBe('true')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['answer.badAnswer'] })) })
  expect(f.mark).toHaveBeenLastCalledWith({ sessionId: f.props.sessionId, messageId: f.props.messageId,
    ifVersion: 'mark-v2', action: 'negative' })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['answer.undo'] })) })
  expect(f.mark).toHaveBeenLastCalledWith({ sessionId: f.props.sessionId, messageId: f.props.messageId,
    ifVersion: 'mark-v2', action: 'clear' })
})

it('shows pending confirmation as a small count and confirms the displayed memory version', async () => {
  const f = fixture('ready'), entry = { ...remembered(), status: 'candidate' as const }
  const initial = f.store.getSnapshot(), catalog = initial.catalog!
  f.store.set({ ...initial, catalog: { ...catalog, entries: [entry], answerFeedback: [{ ...catalog.answerFeedback![0]!,
    entries: [{ id: entry.id, version: entry.version, revision: 1, created: true }] }] } })
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...f.props} />)
  const status = screen.getByRole('button', { name: en['answer.memoryStatus'] })
  expect(status.textContent).toBe('1')
  expect(status.getAttribute('data-memory-status')).toBe('pending')
  fireEvent.click(status)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.confirm })) })
  await waitFor(() => { expect(f.edit).toHaveBeenCalledExactlyOnceWith({ id: entry.id, ifVersion: 'memory-v1', action: 'confirm' }) })
})
