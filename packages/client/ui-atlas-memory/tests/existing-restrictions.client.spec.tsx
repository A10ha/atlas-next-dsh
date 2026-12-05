// @vitest-environment jsdom
/** 默认不增加设置，已有覆盖只经明确 CAS 操作修改。 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { MemoryControls } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ExistingRestrictions } from '../src/client/ExistingRestrictions.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const current = 'current' as SessionId
function mount(controls: MemoryControls, saved = true) {
  const onControls = vi.fn(async () => saved)
  render(<ExistingRestrictions controls={controls} revision={7} currentSessionId={current} currentSessionTitle="Tea discussion"
    busy={false} onControls={onControls} t={makeTranslate(en)} />)
  return onControls
}

it('adds no advanced region for the default controls', () => {
  mount({ recall: true, capture: true, sessions: {} })
  expect(screen.queryByRole('region', { name: en['legacy.title'] })).toBeNull()
})

it('keeps the old capture opt-out and only changes it when explicitly requested', () => {
  const onControls = mount({ recall: true, capture: false, sessions: {} })
  expect(onControls).not.toHaveBeenCalled()
  const capture = screen.getByRole<HTMLInputElement>('checkbox', { name: en.capture })
  expect(capture.checked).toBe(false)
  fireEvent.click(capture)
  expect(onControls).toHaveBeenCalledWith({ ifRevision: 7, value: { recall: true, capture: true, sessions: {} } })
})

it('requires inline confirmation before removing the current override and retains a rejected operation', async () => {
  const controls = { recall: true, capture: true, sessions: {
    current: { recall: false, capture: false }, other: { recall: true, capture: false },
  } }
  const onControls = mount(controls, false)
  expect(screen.getByText('Tea discussion')).toBeDefined()
  expect(screen.queryByRole('combobox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['legacy.removeCurrent'] }))
  expect(onControls).not.toHaveBeenCalled()
  expect(screen.getByText(en['legacy.confirmCurrent'])).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['legacy.confirmRemove'] }))
  await waitFor(() => { expect(onControls).toHaveBeenCalledWith({ ifRevision: 7,
    value: { recall: true, capture: true, sessions: { other: { recall: true, capture: false } } } }) })
  expect(screen.getByRole('group', { name: en['legacy.confirmTitle'] })).toBeDefined()
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en['legacy.sessionRecall'] }).checked).toBe(false)
})

it('names the full effect before clearing all conversation overrides', () => {
  const onControls = mount({ recall: false, capture: false, sessions: {
    current: { recall: false, capture: false }, other: { recall: true, capture: true },
  } })
  fireEvent.click(screen.getByRole('button', { name: en['legacy.clearAll'] }))
  expect(screen.getByText(en['legacy.confirmAll'].replace('{count}', '2'))).toBeDefined()
  expect(onControls).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en['legacy.confirmRemove'] }))
  expect(onControls).toHaveBeenCalledWith({ ifRevision: 7, value: { recall: false, capture: false, sessions: {} } })
})

it('changes only the current override fields and allows cancelling the removal preview', () => {
  const controls = { recall: true, capture: false, sessions: { current: { recall: false, capture: false } } }
  const onControls = vi.fn(async () => true)
  render(<ExistingRestrictions controls={controls} revision={7} currentSessionId={current}
    busy={false} onControls={onControls} t={makeTranslate(en)} />)
  expect(screen.getByText(en['legacy.currentSession'])).toBeDefined()
  fireEvent.click(screen.getByRole('checkbox', { name: en['legacy.sessionRecall'] }))
  expect(onControls).toHaveBeenLastCalledWith({ ifRevision: 7, value: { ...controls,
    sessions: { current: { recall: true, capture: false } } } })
  fireEvent.click(screen.getByRole('checkbox', { name: en['legacy.sessionCapture'] }))
  expect(onControls).toHaveBeenLastCalledWith({ ifRevision: 7, value: { ...controls,
    sessions: { current: { recall: false, capture: true } } } })
  fireEvent.click(screen.getByRole('button', { name: en['legacy.removeCurrent'] }))
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(screen.queryByRole('group', { name: en['legacy.confirmTitle'] })).toBeNull()
})
