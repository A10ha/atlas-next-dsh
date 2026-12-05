// @vitest-environment jsdom
/** 范围按已有标题选择，实际写入保留精确路径与会话身份。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { GraphScopeMenu } from '../src/client/GraphScopeMenu.tsx'
import { ScopeField } from '../src/client/ScopeField.tsx'
import { en } from '../src/client/locales.ts'

type WorkspaceId = Parameters<Parameters<GlobalStandardProps['useWorkspaces']>[0]>[0]['items'][number]['workspaceId']

afterEach(cleanup)
it('offers named workspaces and sessions and keeps a missing saved scope available', () => {
  const changed = vi.fn()
  const sessionId = 'session-id' as SessionId
  function Form() {
    const [value, setValue] = useState<MemoryScope>({ kind: 'project', key: '/missing' })
    return <ScopeField {...({} as GlobalStandardProps)} renderFactorySlot={() => null} useFactorySlot={() => () => null} value={value}
      onChange={(next) => { setValue(next); changed(next) }} t={makeTranslate(en)}
      useWorkspaces={select => select({ items: [{ workspaceId: 'workspace' as WorkspaceId, title: 'Atlas project', path: '/atlas', sessionIds: [], createdAt: '', updatedAt: '' }], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })}
      useSessions={select => select({ ids: [sessionId], byId: { [sessionId]: { id: sessionId, title: 'Named session', displayTitle: 'Named session', running: false, retainedBy: {}, blank: false, updatedAt: 1 } }, phase: 'ready', projectionsBySession: {} })} />
  }
  render(<Form />)
  fireEvent.click(screen.getByRole('combobox', { name: en.chooseProject }))
  expect(screen.getByRole('option', { name: '/missing' })).toBeDefined()
  fireEvent.click(screen.getByRole('option', { name: 'Atlas project' }))
  expect(changed).toHaveBeenLastCalledWith({ kind: 'project', key: '/atlas' })
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.session'] }))
  fireEvent.click(screen.getByRole('combobox', { name: en.chooseSession }))
  fireEvent.click(screen.getByRole('option', { name: 'Named session' }))
  expect(changed).toHaveBeenLastCalledWith({ kind: 'session', key: sessionId })
  fireEvent.click(screen.getByRole('button', { name: en.customScope }))
  fireEvent.change(screen.getByLabelText(en.chooseSession), { target: { value: 'custom-session' } })
  expect(changed).toHaveBeenLastCalledWith({ kind: 'session', key: 'custom-session' })
  fireEvent.click(screen.getByRole('button', { name: en.chooseExisting }))
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.personal'] }))
  expect(changed).toHaveBeenLastCalledWith({ kind: 'personal' })
})

it('uses a path or unnamed-session label when the selected source has no display title', () => {
  const first = 'first' as SessionId
  const missing = 'missing' as SessionId
  const props = { ...({} as GlobalStandardProps), renderFactorySlot: () => null, useFactorySlot: () => () => null,
    t: makeTranslate(en), onChange: vi.fn(),
    useWorkspaces: (select => select({ items: [{ workspaceId: 'workspace' as WorkspaceId, title: '', path: '/path',
      sessionIds: [], createdAt: '', updatedAt: '' }], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })) as GlobalStandardProps['useWorkspaces'],
    useSessions: ((select: Parameters<GlobalStandardProps['useSessions']>[0]) => select({ ids: [first, missing], byId: { [first]: { id: first, title: '', displayTitle: '',
      running: false, retainedBy: {}, blank: false, updatedAt: 1 } }, phase: 'ready', projectionsBySession: {} })) as GlobalStandardProps['useSessions'] }
  const view = render(<ScopeField {...props} value={{ kind: 'project', key: '' }} />)
  fireEvent.click(screen.getByRole('combobox', { name: en.chooseProject }))
  expect(screen.getByRole('option', { name: '/path' })).toBeDefined()
  fireEvent.click(screen.getByRole('option', { name: '/path' }))
  view.rerender(<ScopeField {...props} value={{ kind: 'session', key: first }} />)
  fireEvent.click(screen.getByRole('combobox', { name: en.chooseSession }))
  expect(screen.getAllByRole('option', { name: en.unnamedSession })).toHaveLength(2)
})

it('keeps scope navigation separate from committing a named session or a custom project path', () => {
  const select = vi.fn()
  const options = [{ key: 's-1', label: 'Weekly review' }, { key: 's-2', label: 'Weekly review' }]
  render(<GraphScopeMenu value={{ kind: 'personal' }} t={makeTranslate(en)}
    optionsFor={kind => kind === 'project' ? [] : options} onSelect={select} />)
  const trigger = screen.getByRole('button', { name: 'Scope · Personal' })
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Session' }))
  const search = screen.getByRole('searchbox', { name: en.searchSessions })
  fireEvent.change(search, { target: { value: 's-2' } })
  expect(screen.queryByRole('menuitem', { name: /s-1/ })).toBeNull()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(select).not.toHaveBeenCalled()
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Session' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /Weekly review.*s-2/ }))
  expect(select).toHaveBeenLastCalledWith('session', 's-2')
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('menuitem', { name: 'Project' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '/another/workspace' } })
  fireEvent.click(screen.getByRole('menuitem', { name: en.useScopePath }))
  expect(select.mock.calls).toEqual([['session', 's-2'], ['project', '/another/workspace']])
})
