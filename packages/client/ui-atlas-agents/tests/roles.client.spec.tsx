// @vitest-environment jsdom
/** 验证角色配置的单一入口、失效引用与集合操作。 @module */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { Role, RoleCatalog, RoleId } from '@deepseek-ai/dsh-atlas-agents/types'
import { RoleEditor, type RoleEditorProps } from '../src/client/RoleEditor.tsx'
import { RoleCollection, type RoleCollectionProps } from '../src/client/RoleCollection.tsx'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

function role(patch: Partial<Role> = {}): Role {
  return { id: 'researcher' as RoleId, revision: 1, name: 'Researcher', description: 'Compare evidence', prompt: 'Cite sources',
    template: 'standard', capabilities: ['read', 'skills'], skills: { mode: 'all', names: [] }, mcp: { mode: 'none', names: [] },
    delegates: [], enabled: true, advanced: false, ...patch }
}
function catalog(roles: Role[] = []): RoleCatalog {
  return { roles, defaultId: '', resources: { skills: [], servers: [], statuses: [], directories: [], complete: true, diagnostics: [] } }
}
function EditorHarness(props: RoleEditorProps) {
  const [draft, setDraft] = useState(props.role)
  return <RoleEditor {...props} role={draft} onChange={(patch) => { props.onChange(patch); setDraft({ ...draft, ...patch }) }} />
}
function editor(value = role(), overrides: Partial<RoleEditorProps> = {}) {
  const props: RoleEditorProps = { role: value, catalog: catalog([value]), busy: false, saved: true, t: makeTranslate(en),
    onChange: vi.fn(), onDelete: vi.fn(), onGenerate: vi.fn(), onManage: vi.fn(), ...overrides }
  render(<EditorHarness {...props} />)
  return props
}
function choose(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(screen.getByRole('option', { name: option }))
}

describe('role configuration', () => {
  it('uses the Skill selection mode as the sole control for its capability', () => {
    const props = editor()
    expect(screen.queryByRole('checkbox', { name: en['cap.skills'] })).toBeNull()
    choose(en.skills, en.none)
    expect(props.onChange).toHaveBeenLastCalledWith({ skills: { mode: 'none', names: [] }, capabilities: ['read'] })
    choose(en.skills, en.selected)
    expect(props.onChange).toHaveBeenLastCalledWith({ skills: { mode: 'selected', names: [] }, capabilities: ['read', 'skills'] })
    expect(screen.getByText(en.emptySkills)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.manageSkills }))
    expect(props.onManage).toHaveBeenCalledExactlyOnceWith('skills')
  })

  it('keeps unavailable resource selections visible and removable', () => {
    const props = editor(role({ skills: { mode: 'selected', names: ['missing-skill'] } }))
    expect(screen.getByText(en.unavailable)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: 'missing-skill' }))
    expect(props.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ skills: { mode: 'selected', names: [] } }))
  })

  it('shows specialists next to delegation and retains selections when delegation is switched off', () => {
    const value = role({ capabilities: ['delegate'], delegates: ['missing-role' as RoleId] })
    const props = editor(value)
    expect(screen.getByRole('checkbox', { name: 'missing-role' })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: en['cap.delegate'] }))
    expect(screen.queryByRole('checkbox', { name: 'missing-role' })).toBeNull()
    expect(props.onChange).toHaveBeenLastCalledWith({ capabilities: [] })
    fireEvent.click(screen.getByRole('checkbox', { name: en['cap.delegate'] }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'missing-role' }))
    expect(props.onChange).toHaveBeenLastCalledWith({ delegates: [] })
    expect(screen.getByText(en.inheritDelegate)).toBeTruthy()
  })

  it('explains the disabled default role controls when its status is opened', async () => {
    const value = role(), data = catalog([value])
    data.defaultId = value.id
    editor(value, { catalog: data })
    expect(screen.getByRole<HTMLButtonElement>('switch').disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.remove }).disabled).toBe(true)
    expect(screen.queryByText(en.defaultRoleHint)).toBeNull()
    fireEvent.click(screen.getByText(en.default, { exact: true }))
    expect(await screen.findByText(en.defaultRoleHint)).toBeTruthy()
  })

  it('locks editing while an operation is pending and leaves delete visible outside advanced options', () => {
    editor(role(), { busy: true })
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.name }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.remove }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.roleAiEdit }).disabled).toBe(true)
  })

  it('keeps source work modes readable without offering editable configuration', () => {
    const value = role({ id: 'purge' as RoleId }), data = catalog([value])
    data.builtInRoleIds = [value.id]
    editor(value, { catalog: data })
    expect(screen.getByText(en.builtInModeHint)).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.name }).disabled).toBe(true)
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.prompt }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('switch').disabled).toBe(true)
    expect(screen.queryByRole('button', { name: en.remove })).toBeNull()
  })
})

function CollectionHarness(props: RoleCollectionProps) {
  const [search, setSearch] = useState(props.search)
  return <RoleCollection {...props} search={search} onSearch={setSearch} />
}
function collection(roles = [role(), role({ id: 'writer' as RoleId, name: 'Writer', description: 'Draft articles', enabled: false })]) {
  const props: RoleCollectionProps = { catalog: catalog(roles), search: '', busy: false, t: makeTranslate(en),
    onSearch: vi.fn(), onEdit: vi.fn(), onCopy: vi.fn(), onDefault: vi.fn(), onTrial: vi.fn() }
  render(<CollectionHarness {...props} />)
  return props
}

describe('role collection', () => {
  it.each([true, false])('uses owner metadata for work-mode actions, built-in=%s', (builtIn) => {
    const value = role({ id: 'purge' as RoleId, name: 'Purge' }), data = catalog([value])
    data.builtInRoleIds = builtIn ? [value.id] : []
    const onTrial = vi.fn()
    render(<RoleCollection t={makeTranslate(en)} catalog={data} search="" busy={false} onSearch={vi.fn()}
      onEdit={vi.fn()} onCopy={vi.fn()} onDefault={vi.fn()} onTrial={onTrial} />)
    expect(screen.queryByRole('button', { name: `${en.roleMore} Purge` }) !== null).toBe(!builtIn)
    fireEvent.click(screen.getByRole('button', { name: en.trial }))
    expect(onTrial).toHaveBeenCalledExactlyOnceWith(value)
  })

  it('searches purposes, combines status filtering and recovers from an empty result', () => {
    collection()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'articles' } })
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Writer')).toBeTruthy()
    choose(en.roleFilter, en.enabled)
    expect(screen.getByText(en.emptySearch)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.roleClearFilters }))
    expect(screen.getAllByRole('article')).toHaveLength(2)
  })

  it('keeps trial directly available and places duplicate and default actions in a dismissible menu', () => {
    const props = collection([role()])
    fireEvent.click(screen.getByRole('button', { name: en.trial }))
    expect(props.onTrial).toHaveBeenCalledExactlyOnceWith(props.catalog.roles[0])
    expect(screen.queryByRole('button', { name: en.copy })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: `${en.roleMore} Researcher` }))
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: en.copy }))
    expect(props.onCopy).toHaveBeenCalledExactlyOnceWith(props.catalog.roles[0])
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: `${en.roleMore} Researcher` }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens advanced templates when they match a search', () => {
    collection([role({ advanced: true })])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Research' } })
    expect(screen.getByText(en.advancedRoles).closest('details')?.open).toBe(true)
    expect(screen.getByRole('button', { name: /^Researcher/u })).toBeTruthy()
  })
})
