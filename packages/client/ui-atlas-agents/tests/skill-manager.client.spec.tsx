// @vitest-environment jsdom
/** Skill 管理器保留已观察原文和角色草稿，并明确区分精确绑定与导航。 @module */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ManagedSkill, Role, RoleCatalog, RoleId, SkillImportPreview } from '@deepseek-ai/dsh-atlas-agents/types'
import { SkillManager, type SkillManagerProps } from '../src/client/SkillManager.tsx'
import { createConfigViewStore, type ConfigView } from '../src/client/view-store.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const entry: ManagedSkill = { name: 'project-review', description: 'Review project changes', path: '/managed/project-review/SKILL.md',
  source: 'atlas-managed', managed: true, enabled: true, effective: true, modelInvocable: true, userInvocable: true }

function role(patch: Partial<Role> = {}): Role {
  return { id: 'role-reviewer' as RoleId, revision: 7, name: 'Reviewer', description: 'Review a project', prompt: 'Review carefully',
    template: 'standard', capabilities: ['read', 'web'], skills: { mode: 'none', names: [] }, mcp: { mode: 'none', names: [] },
    delegates: [], enabled: true, advanced: false, ...patch }
}
function mount(roles: readonly Role[] = [], initial: {
  skill?: NonNullable<ConfigView['skill']>
  role?: Role
  roleRevision?: number | null
} = {}) {
  const store = createConfigViewStore().create()
  if (initial.skill !== undefined) store.actions.skill(initial.skill)
  if (initial.role !== undefined) store.actions.editRole(initial.role,
    initial.roleRevision === undefined ? initial.role.revision : initial.roleRevision)
  store.actions.tab('skills')
  const catalog: RoleCatalog = { roles: [...roles], defaultId: '', resources: { skills: [entry], servers: [], statuses: [],
    directories: [], diagnostics: [], complete: true } }
  const props = {
    useStore: bindSnapshotSelector(store), actions: store.actions, t: makeTranslate(en), catalog,
    readSkill: vi.fn<SkillManagerProps['readSkill']>(async () => 'concurrently changed document'),
    saveSkill: vi.fn<SkillManagerProps['saveSkill']>(async () => true),
    deleteSkill: vi.fn<SkillManagerProps['deleteSkill']>(async () => false),
    enableSkill: vi.fn<SkillManagerProps['enableSkill']>(async () => true),
    previewSkillImport: vi.fn<SkillManagerProps['previewSkillImport']>(async () => null),
    importSkill: vi.fn<SkillManagerProps['importSkill']>(async () => null),
    saveDirectories: vi.fn<SkillManagerProps['saveDirectories']>(async () => true),
    saveRole: vi.fn<SkillManagerProps['saveRole']>(async value => ({ ...value, revision: value.revision + 1 })),
    browseSkillMarket: vi.fn(async () => null), previewMarketSkill: vi.fn(async () => null),
    importMarketSkill: vi.fn(async () => null), releaseMarketSkill: vi.fn(async () => {}),
    trashedSkills: vi.fn(async () => []), restoreSkill: vi.fn(async () => null), cancelGeneration: vi.fn(),
    onRole: vi.fn<SkillManagerProps['onRole']>(),
  } satisfies SkillManagerProps
  const view = render(<SkillManager {...props} />)
  return { store, props, view }
}
function openBindings(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: en.skillManageBindings }))
  return screen.getByRole('dialog', { name: en.skillBindings })
}
function roleRow(dialog: HTMLElement, selected: Role): HTMLElement {
  const row = dialog.querySelector<HTMLElement>(`[data-skill-role="${selected.id}"]`)
  if (row === null) throw new Error('Expected a role binding row')
  return row
}

describe('Skill manager', () => {
  it('keeps the import dialog, source and reviewed package when the role catalog reloads', async () => {
    const { props, view } = mount()
    const pending = Promise.withResolvers<SkillImportPreview>()
    props.previewSkillImport.mockReturnValueOnce(pending.promise)
    props.importSkill.mockResolvedValueOnce('fixture')
    fireEvent.click(screen.getByRole('button', { name: en.skillImport }))
    const dialog = screen.getByRole('dialog', { name: en.skillImportReview })
    const path = '/fixture/skill.zip'
    fireEvent.change(within(dialog).getByRole('textbox', { name: en.skillImportPath }), { target: { value: path } })
    fireEvent.click(within(dialog).getByRole('button', { name: en.skillPreviewImport }))

    view.rerender(<SkillManager {...props} catalog={undefined} />)
    expect(screen.getByRole('dialog', { name: en.skillImportReview })).toBe(dialog)
    expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.skillImportPath }).value).toBe(path)
    await act(async () => { pending.resolve({ name: 'fixture', description: 'Fixture Skill',
      document: 'Review the fixture.', fingerprint: 'reviewed-fixture', files: [], exists: false }) })

    view.rerender(<SkillManager {...props} />)
    expect(screen.getByRole('dialog', { name: en.skillImportReview })).toBe(dialog)
    expect(within(dialog).getByRole('heading', { name: 'fixture' })).toBeDefined()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: en.skillImportConfirm })) })
    expect(props.importSkill).toHaveBeenCalledExactlyOnceWith(path, 'reviewed-fixture')
    expect(screen.queryByRole('dialog', { name: en.skillImportReview })).toBeNull()
  })

  it('deletes a newly saved detail using its observed text and retains the detail when deletion fails', async () => {
    const draft: NonNullable<ConfigView['skill']> = { name: entry.name, description: entry.description, document: 'observed',
      previous: 'observed', path: null, editable: true, editing: false }
    const h = mount([], { skill: draft })
    fireEvent.click(screen.getByRole('button', { name: en.remove }))
    const confirmation = screen.getByRole('dialog', { name: en.skillDeleteTitle })
    await act(async () => { fireEvent.click(within(confirmation).getByRole('button', { name: en.remove })) })
    expect(h.props.deleteSkill).toHaveBeenCalledExactlyOnceWith(entry.name, 'observed')
    expect(h.props.readSkill).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: en.skillDeleteTitle })).toBe(confirmation)
    expect(screen.getByText('observed')).toBeDefined()
    expect(h.store.getSnapshot().skill).toEqual(draft)
  })

  it('binds only the selected Skill from None and preserves capabilities when unbinding the last Skill', async () => {
    const current = role({ capabilities: ['read', 'write', 'web', 'delegate'], skills: { mode: 'none', names: ['other-skill'] } })
    const h = mount([current])
    let dialog = openBindings()
    await act(async () => { fireEvent.click(within(roleRow(dialog, current)).getByRole('button', { name: en.skillBind })) })
    const selected: Role = { ...current, capabilities: [...current.capabilities, 'skills'],
      skills: { mode: 'selected', names: [entry.name] } }
    expect(h.props.saveRole).toHaveBeenCalledExactlyOnceWith(selected, current.revision)
    const saved = { ...selected, revision: current.revision + 1 }
    h.view.rerender(<SkillManager {...h.props} catalog={{ ...h.props.catalog, roles: [saved] }} />)
    dialog = screen.getByRole('dialog', { name: en.skillBindings })
    await act(async () => { fireEvent.click(within(roleRow(dialog, saved)).getByRole('button', { name: en.skillUnbind })) })
    expect(h.props.saveRole).toHaveBeenLastCalledWith({ ...saved, skills: { mode: 'none', names: [] } }, saved.revision)
    expect(h.props.onRole).not.toHaveBeenCalled()
  })

  it('navigates to All-following and minimal roles without directly saving their configuration', () => {
    const following = role({ id: 'role-all' as RoleId, name: 'All skills', capabilities: ['read', 'skills'],
      skills: { mode: 'all', names: [] } })
    const minimal = role({ id: 'role-minimal' as RoleId, name: 'Terminal', template: 'minimal', capabilities: ['read', 'terminal'] })
    const h = mount([following, minimal])
    let dialog = openBindings()
    expect(within(roleRow(dialog, following)).getByText(en.skillFollowsAll)).toBeDefined()
    fireEvent.click(within(roleRow(dialog, following)).getByRole('button', { name: en.returnRole }))
    expect(h.props.onRole).toHaveBeenNthCalledWith(1, following)
    dialog = openBindings()
    expect(within(roleRow(dialog, minimal)).getByText(en.minimalHint)).toBeDefined()
    fireEvent.click(within(roleRow(dialog, minimal)).getByRole('button', { name: en.returnRole }))
    expect(h.props.onRole).toHaveBeenNthCalledWith(2, minimal)
    expect(h.props.saveRole).not.toHaveBeenCalled()
  })

  it('returns to a matching unsaved role draft without replacing its null revision or saving it', () => {
    const listed = role(), draft = { ...listed, prompt: 'Unsaved role instructions' }
    const h = mount([listed], { role: draft, roleRevision: null })
    const dialog = openBindings(), row = roleRow(dialog, listed)
    expect(within(row).getByText(en.skillRoleDraft)).toBeDefined()
    expect(within(row).queryByRole('button', { name: en.skillBind })).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: en.returnRole }))
    expect(h.props.onRole).toHaveBeenCalledExactlyOnceWith(null)
    expect(h.props.saveRole).not.toHaveBeenCalled()
    expect(h.store.getSnapshot().role).toEqual(draft)
    expect(h.store.getSnapshot().roleRevision).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
