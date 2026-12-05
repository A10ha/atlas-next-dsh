// @vitest-environment jsdom
/** 确认时同时显示提炼正文与来源，不允许旧依据确认后来的修订。 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate, allowAllAccess } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { AtlasMemoryId, MemoryEntry } from '@deepseek-ai/dsh-atlas-memory/types'
import { AnswerFeedbackActions } from '../src/client/AnswerFeedbackActions.tsx'
import type { MemoryView } from '../src/client/controller.ts'
import { en } from '../src/client/locales.ts'
import { sessionProps } from './session-props.ts'

afterEach(cleanup)
it('shows the exact learned text and retains historical evidence after an external revision', () => {
  const sessionId = 'chat' as SessionId; const messageId = 'answer' as MessageId
  const entry: MemoryEntry = { id: 'memory' as AtlasMemoryId, title: 'Language', text: 'Prefer Chinese answers', kind: 'profile',
    source: { text: 'When explaining a design, please use Chinese unless I ask otherwise.', label: 'Owner' },
    scope: { kind: 'session', key: sessionId }, version: 'v1', revision: 1, status: 'candidate', enabled: true,
    entities: [], history: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
  const state = createSnapshotStore<MemoryView>({ catalog: { revision: 1, entries: [entry], entities: [], relations: [],
    controls: { recall: true, capture: true, sessions: {} }, answerFeedback: [{ sessionId, messageId, version: 'mark', rating: 'positive',
      state: 'ready', entries: [{ id: entry.id, version: entry.version, revision: 1, created: true }] }] },
  graph: null, graphLoading: false, graphQuery: { scope: { kind: 'personal' }, includeCandidates: false },
  loading: false, busy: false, error: null, saved: false })
  const edit = vi.fn(async () => true)
  render(<AnswerFeedbackActions renderFactorySlot={() => null} {...({} as GlobalStandardProps)} {...sessionProps} {...allowAllAccess}
    sessionId={sessionId} messageId={messageId}
    useMemory={bindSnapshotSelector(state)} edit={edit} mark={vi.fn(async () => true)} create={vi.fn(async () => true)}
    openModels={vi.fn()} t={makeTranslate(en)} />)
  fireEvent.click(screen.getByRole('button', { name: en['answer.memoryStatus'] }))
  const dialog = screen.getByRole('dialog', { name: en['answer.memoryStatus'] })
  expect(within(dialog).getByText(entry.text)).toBeDefined()
  expect(within(dialog).getByText(entry.source.text)).toBeDefined()
  expect(within(dialog).getByRole('button', { name: en.confirm })).toBeDefined()
  act(() => { state.set({ ...state.getSnapshot(), catalog: { ...state.getSnapshot().catalog!, entries: [{ ...entry,
    version: 'v2', revision: 2, text: 'Prefer English answers', history: [{ revision: 1, text: entry.text, source: entry.source, at: 1 }] }] } }) })
  expect(within(dialog).queryByRole('button', { name: en.confirm })).toBeNull()
  expect(within(dialog).getByText(entry.text)).toBeDefined()
  expect(within(dialog).queryByText('Prefer English answers')).toBeNull()
  expect(edit).not.toHaveBeenCalled()
})
