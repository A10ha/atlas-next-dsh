// @vitest-environment jsdom
/** 连接测试与受限工具许可均要求用户显式操作。 @module */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate, bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { GlobalStandardProps, SessionStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { DecisionCard } from '../src/client/DecisionCard.tsx'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives'
import { ApprovalMenu } from '../src/client/ApprovalMenu.tsx'
import type { ConnectionView, ApprovalView } from '../src/client/controller.ts'
import type {} from '../src/client/index.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
it('keeps uses off and tests only after an explicit test click', () => {
  const value = { enabled: false, endpoint: 'https://example.test/v1/systemone', model: 'jev-1.2.3', credentialRef: 'JEV_KEY', purposes: { knowledge: false, tool: false } }
  const store = createSnapshotStore<ConnectionView>({ status: { value, revision: 1, writable: true, state: 'disabled', active: [], checkedAt: null, error: null, httpStatus: null },
    draft: value, revision: 1, validation: null, busy: false, reading: false, testing: null, failed: false, notice: null })
  const test = vi.fn(async () => {})
  const change = vi.fn()
  render(<DecisionCard {...({} as GlobalStandardProps)} t={makeTranslate(en)} useDecision={bindSnapshotSelector(store)}
    read={vi.fn(async () => {})} change={change} reload={vi.fn()} save={vi.fn(async () => {})}
    test={test} cancelTest={vi.fn(async () => {})} dismiss={vi.fn()} />)
  expect(screen.getByText(value.model)).toBeDefined()
  expect(screen.getByText(en['state.disabled'])).toBeDefined()
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.configure }))
  expect(screen.getByRole('checkbox', { name: en.knowledge }).hasAttribute('checked')).toBe(false)
  expect(test).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.test }))
  expect(test).toHaveBeenCalledOnce()
  expect(change).not.toHaveBeenCalled()
  expect(screen.queryByLabelText(/API key/i)).toBeNull()
})

function unused(): never { throw new Error('Unexpected session capability') }
const sessionProps: Omit<SessionStandardProps, 'sessionId'> = {
  useSession: unused, useProjection: unused, useAccess: unused, useConversation: unused,
  useInput: unused, useChat: unused, useTrajectory: unused,
  inputActions: { insertQuote: unused, captureInsertion: unused, insertText: unused, setDraft: unused,
    persistDraft: unused, addAttachments: unused, removeAttachment: unused, pruneAttachments: unused, submit: unused },
}

it('saves menu selections directly and checks only the confirmed tools', () => {
  const sessionId = 'session' as SessionId
  const initial: ApprovalView = { sessionId, status: { sessionId, mode: 'off', tools: [], scope: 'workspace', revision: 1,
    automaticAvailable: false, thresholdsConfigured: false, connectionReady: false, last: null, error: null },
  busy: false, failed: false, notice: null }
  const store = createSnapshotStore(initial)
  const selectReview = vi.fn(async () => {})
  const close = vi.fn()
  const preset = vi.fn()
  render(<Menu open anchor={<button>Permissions</button>} onClose={close} onSelect={preset}>
    <ApprovalMenu {...({} as GlobalStandardProps)} {...sessionProps} sessionId={sessionId} locked={false} close={close}
      t={makeTranslate(en)} useApproval={bindSnapshotSelector(store)} openReview={vi.fn(async () => {})}
      selectReview={selectReview} dismissReview={vi.fn()} />
  </Menu>)
  fireEvent.click(screen.getByRole('menuitem', { name: en.reviewMenu }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button', { name: en.save })).toBeNull()
  expect(screen.getByRole('menuitemradio', { name: en['mode.off'] }).getAttribute('aria-checked')).toBe('true')
  const observeDisabled = screen.getByRole('menuitemradio', { name: en.observeSelectTools })
  expect(observeDisabled.hasAttribute('disabled')).toBe(true)
  fireEvent.click(observeDisabled)
  expect(selectReview).not.toHaveBeenCalled()
  const write = screen.getByRole('menuitemcheckbox', { name: en.write })
  fireEvent.pointerDown(write)
  fireEvent.click(write)
  expect(close).not.toHaveBeenCalled()
  expect(preset).not.toHaveBeenCalled()
  expect(selectReview).toHaveBeenCalledExactlyOnceWith(sessionId, { mode: 'off', tools: ['write'], scope: 'workspace' })
  expect(write.getAttribute('aria-checked')).toBe('false')
  act(() => { store.set({ ...initial, status: { ...initial.status!, tools: ['write'] } }) })
  expect(write.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('menuitemradio', { name: en['mode.shadow'] }))
  expect(selectReview).toHaveBeenLastCalledWith(sessionId, { mode: 'shadow', tools: ['write'], scope: 'workspace' })
  expect(screen.getByRole('menuitemradio', { name: en.automaticNeedsConnection }).hasAttribute('disabled')).toBe(true)
})

it('turns review off when its last selected tool is unchecked', () => {
  const sessionId = 'session' as SessionId
  const store = createSnapshotStore<ApprovalView>({ sessionId, status: { sessionId, mode: 'shadow', tools: ['edit'],
    scope: 'workspace', revision: 1, automaticAvailable: true, thresholdsConfigured: true, connectionReady: true,
    last: null, error: null }, busy: false, failed: false, notice: null })
  const selectReview = vi.fn(async () => {})
  render(<Menu open anchor={<button>Permissions</button>} onClose={vi.fn()}>
    <ApprovalMenu {...({} as GlobalStandardProps)} {...sessionProps} sessionId={sessionId} locked={false} close={vi.fn()}
      t={makeTranslate(en)} useApproval={bindSnapshotSelector(store)} openReview={vi.fn(async () => {})}
      selectReview={selectReview} dismissReview={vi.fn()} />
  </Menu>)
  fireEvent.click(screen.getByRole('menuitem', { name: en.reviewMenu }))
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: en.edit }))
  expect(selectReview).toHaveBeenCalledExactlyOnceWith(sessionId, { mode: 'off', tools: [], scope: 'workspace' })
})
