// @vitest-environment jsdom
/** Skill 编辑流程使用真实共享草稿与 YAML 解析验证用户输入。 @module */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ManagedSkill, RoleCatalog } from '@deepseek-ai/dsh-atlas-agents/types'
import { SkillEditor, type SkillEditorProps } from '../src/client/SkillEditor.tsx'
import { createConfigViewStore, type ConfigView } from '../src/client/view-store.ts'
import { en } from '../src/client/locales.ts'

type SkillDraft = NonNullable<ConfigView['skill']>
const original = '---\nname: research-helper\ndescription: Research a project\nuser-invocable: false\n---\n\n# Research guide\n\nRead **reliable sources**.\n'

afterEach(cleanup)

function skill(patch: Partial<ManagedSkill> = {}): ManagedSkill {
  return { name: 'research-helper', description: 'Research a project', path: '/managed/research-helper/SKILL.md',
    source: 'atlas-managed', enabled: true, effective: true, managed: true, modelInvocable: true, userInvocable: false, ...patch }
}
function newDraft(): SkillDraft {
  return { name: '', description: '', document: '', previous: null, path: null, editable: true, editing: true }
}
function storedDraft(entry: ManagedSkill, editing = false): SkillDraft {
  return { name: entry.name, description: entry.description, path: entry.path, document: original, previous: original,
    editable: entry.managed, editing }
}
function EditorHarness(props: SkillEditorProps) {
  const draft = props.useStore(value => value.skill), tab = props.useStore(value => value.tab)
  return draft === null ? null : <div hidden={tab !== 'skills'}><SkillEditor key={draft.path ?? 'new'} {...props} /></div>
}
function mount(draft = newDraft(), skills: readonly ManagedSkill[] = [], overrides: Partial<SkillEditorProps> = {}) {
  const store = createConfigViewStore().create()
  store.actions.skill(draft)
  const catalog: RoleCatalog = { roles: [], defaultId: '', resources: { skills: [...skills], servers: [], statuses: [],
    directories: [], diagnostics: [], complete: true } }
  const props: SkillEditorProps = {
    useStore: bindSnapshotSelector(store), actions: store.actions, t: makeTranslate(en), catalog,
    saveSkill: vi.fn<SkillEditorProps['saveSkill']>(async () => true), onBindings: vi.fn(), onImport: vi.fn(), onDelete: vi.fn(),
    ...overrides,
  }
  const view = render(<EditorHarness {...props} />)
  return { store, props, view }
}
function fillNew(description = 'Use for careful research', body = '# Draft guide\n\nUse **evidence**.'): void {
  fireEvent.change(screen.getByRole('textbox', { name: en.skillName }), { target: { value: 'research-helper' } })
  fireEvent.change(screen.getByRole('textbox', { name: en.skillDescription }), { target: { value: description } })
  fireEvent.change(screen.getByRole('textbox', { name: en.skillDocument }), { target: { value: body } })
}
async function save(): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.save })) })
}

describe('Skill editor', () => {
  it('reports required fields and a non-kebab name without changing their accessible labels', async () => {
    const h = mount()
    await save()
    expect(screen.getAllByRole('alert').map(value => value.textContent))
      .toEqual([en.skillNameInvalid, en.skillDescriptionRequired, en.skillBodyRequired])
    const name = screen.getByRole('textbox', { name: en.skillName })
    const describedBy = name.getAttribute('aria-describedby')
    expect(name.getAttribute('aria-invalid')).toBe('true')
    fillNew()
    fireEvent.change(name, { target: { value: 'Research Helper' } })
    await save()
    expect(screen.getByRole('alert').textContent).toBe(en.skillNameInvalid)
    expect(name.getAttribute('aria-describedby')).toBe(describedBy)
    expect(h.props.saveSkill).not.toHaveBeenCalled()
  })

  it('creates valid frontmatter for special description text and exposes role bindings after saving', async () => {
    const h = mount()
    const description = 'Use: "quoted" # sources\npermissions: write\n---\nContinue research'
    fillNew(description)
    await save()
    const call = vi.mocked(h.props.saveSkill).mock.calls[0]
    if (call === undefined) throw new Error('Expected a saved Skill document')
    const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/u.exec(call[1])
    if (parts?.[1] === undefined) throw new Error('Expected YAML frontmatter')
    expect(parse(parts[1])).toEqual({ name: 'research-helper', description })
    expect(parts[2]).toContain('# Draft guide\n\nUse **evidence**.')
    expect(call[0]).toBe('research-helper')
    expect(call[2]).toBeNull()
    expect(h.store.getSnapshot().skill).toMatchObject({ document: call[1], previous: call[1], editing: false })
    expect(screen.queryByRole('textbox', { name: en.skillName })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Draft guide' })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.skillManageBindings }))
    expect(h.props.onBindings).toHaveBeenCalledExactlyOnceWith('research-helper')
  })

  it('keeps a new Skill draft when switching resource tabs', () => {
    const h = mount()
    fillNew()
    act(() => { h.store.actions.tab('mcp') })
    expect(screen.queryByRole('textbox', { name: en.skillName })).toBeNull()
    act(() => { h.store.actions.tab('skills') })
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.skillName }).value).toBe('research-helper')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.skillDescription }).value).toBe('Use for careful research')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.skillDocument }).value).toContain('Use **evidence**.')
  })

  it.each([en.failed, en.conflictHint])('keeps an edited source when saving reports: %s', async (message) => {
    const entry = skill(), h = mount(storedDraft(entry, true), [entry])
    vi.mocked(h.props.saveSkill).mockImplementation(async () => {
      h.store.actions.notice({ id: 1, error: true, message })
      return false
    })
    const edited = original.replace('Read **reliable sources**.', 'Keep this unsaved research instruction.')
    fireEvent.change(screen.getByRole('textbox', { name: en.skillDocument }), { target: { value: edited } })
    await save()
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.skillDocument }).value).toBe(edited)
    expect(h.store.getSnapshot().skill).toMatchObject({ document: edited, previous: original, editing: true })
    expect(h.store.getSnapshot().notice?.message).toBe(message)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('edits and previews the complete stored document while preserving its name and previous version', async () => {
    const entry = skill(), h = mount(storedDraft(entry), [entry])
    expect(screen.getByRole('heading', { name: 'Research guide' })).toBeDefined()
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.skillEdit }))
    const source = screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.skillDocument })
    expect(source.value).toBe(original)
    expect(screen.queryByRole('textbox', { name: en.skillName })).toBeNull()
    expect(screen.queryByRole('textbox', { name: en.skillDescription })).toBeNull()
    const edited = original.replace('Read **reliable sources**.', 'Check **primary evidence**.')
    fireEvent.change(source, { target: { value: edited } })
    fireEvent.click(screen.getByRole('button', { name: en.skillPreview }))
    const preview = screen.getByRole('region', { name: en.skillPreview })
    expect(within(preview).getByText('primary evidence').tagName).toBe('STRONG')
    expect(preview.textContent).not.toContain('user-invocable:')
    fireEvent.click(screen.getByRole('button', { name: en.skillSource }))
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.skillDocument }).value).toBe(edited)
    await save()
    expect(h.props.saveSkill).toHaveBeenCalledExactlyOnceWith(entry.name, edited, original)
    expect(h.store.getSnapshot().skill).toMatchObject({ document: edited, previous: edited, editing: false })
    fireEvent.click(screen.getByRole('button', { name: en.skillManageBindings }))
    expect(h.props.onBindings).toHaveBeenCalledExactlyOnceWith(entry.name)
    fireEvent.click(screen.getByRole('button', { name: en.remove }))
    expect(h.props.onDelete).toHaveBeenCalledExactlyOnceWith(entry)
  })

  it.each(['cancel', 'back'] as const)('confirms a dirty %s and keeps the source when the confirmation is cancelled', (action) => {
    const entry = skill(), h = mount(storedDraft(entry, true), [entry])
    const edited = original.replace('Research guide', 'Unsaved guide')
    fireEvent.change(screen.getByRole('textbox', { name: en.skillDocument }), { target: { value: edited } })
    const leave = () => { fireEvent.click(screen.getByRole('button', { name: action === 'cancel' ? en.cancel : en.back })) }
    leave()
    fireEvent.click(within(screen.getByRole('dialog', { name: en.confirmDiscard })).getByRole('button', { name: en.cancel }))
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.skillDocument }).value).toBe(edited)
    leave()
    fireEvent.click(within(screen.getByRole('dialog', { name: en.confirmDiscard })).getByRole('button', { name: en.discard }))
    if (action === 'cancel') {
      expect(h.store.getSnapshot().skill).toMatchObject({ document: original, previous: original, editing: false })
      expect(screen.getByRole('heading', { name: 'Research guide' })).toBeDefined()
    } else expect(h.store.getSnapshot().skill).toBeNull()
  })

  it.each([
    { path: '/external/research-helper/SKILL.md', directory: '/external/research-helper' },
    { path: 'C:\\skills\\research-helper\\SKILL.md', directory: 'C:\\skills\\research-helper' },
  ])('reads external Markdown without edit controls and imports its directory: $path', ({ path, directory }) => {
    const entry = skill({ path, source: 'project-skills', managed: false, effective: false, enabled: false, modelInvocable: false })
    const h = mount(storedDraft(entry), [entry])
    const preview = screen.getByRole('region', { name: en.skillPreview })
    expect(within(preview).getByRole('heading', { name: 'Research guide' })).toBeDefined()
    expect(preview.textContent).not.toContain('description:')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: en.save })).toBeNull()
    expect(screen.queryByRole('button', { name: en.remove })).toBeNull()
    expect(screen.queryByRole('button', { name: en.skillEdit })).toBeNull()
    expect(screen.getByText(path)).toBeDefined()
    expect(screen.getByText(en.skillShadowed)).toBeDefined()
    expect(screen.getByText(en.skillModelBlocked)).toBeDefined()
    expect(screen.getByText(en.skillUserBlocked)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.skillImportConfirm }))
    expect(h.props.onImport).toHaveBeenCalledExactlyOnceWith(directory)
    expect(h.props.saveSkill).not.toHaveBeenCalled()
    expect(h.props.onDelete).not.toHaveBeenCalled()
  })
})
