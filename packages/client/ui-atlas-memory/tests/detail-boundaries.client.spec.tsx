// @vitest-environment jsdom
/** 详情操作通过真实菜单和弹窗验证当前版本、引用冲突及关系草稿。 */
import { createRef, type ComponentProps } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AtlasEntityId, AtlasMemoryId, AtlasValidationId, MemoryEntity, MemoryEntry, MemorySnapshot,
  MethodValidation } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemoryDetail } from '../src/client/MemoryDetail.tsx'
import { entityChoiceLabel } from '../src/client/entity-ui.ts'
import { en } from '../src/client/locales.ts'

beforeEach(() => { vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const t = makeTranslate(en)
type Props = ComponentProps<typeof MemoryDetail>
const personal = { kind: 'personal' as const }
const a: MemoryEntity = { id: 'a' as AtlasEntityId, name: '同名', type: 'project', aliases: [], scope: personal }
const b: MemoryEntity = { ...a, id: 'b' as AtlasEntityId, type: 'person' }
function memory(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return { id: 'detail' as AtlasMemoryId, title: 'Saved title', text: 'Saved fact', source: { text: 'Source text', label: 'User' },
    kind: 'fact', scope: personal, version: 'v2', revision: 2, status: 'confirmed', enabled: true,
    entities: [], validations: [], history: [], reusedSessions: [], createdAt: 1, updatedAt: 2, ...overrides }
}
function probe(id: string, status: MethodValidation['status'], revision = 2): MethodValidation {
  return { id: id as AtlasValidationId, sessionId: 'session' as SessionId, revision, status,
    prompt: `Prompt ${id}`, expected: '{}', output: `Output ${id}`, inputTokens: 3, outputTokens: 2, at: 1 }
}
function mount(entry = memory(), options: Partial<Props> = {}) {
  const state: MemorySnapshot = { revision: 1, entries: [entry], entities: [], relations: [],
    controls: { recall: true, capture: true, sessions: {} } }
  const actions = { onEdit: vi.fn<Props['actions']['onEdit']>(async () => true),
    onRelate: vi.fn<Props['actions']['onRelate']>(async () => true),
    onCancelValidation: vi.fn<Props['actions']['onCancelValidation']>(async () => {}),
    onEntityCommand: vi.fn<Props['actions']['onEntityCommand']>(async () => true) }
  const props: Props = { entry, state, actions, t, busy: false, anchorRef: createRef<HTMLElement>(),
    onClose: vi.fn(), onEdit: vi.fn(), ...options }
  const view = render(<MemoryDetail {...props} />)
  const update = (next: Partial<Props>): void => { Object.assign(props, next); view.rerender(<MemoryDetail {...props} />) }
  return { props, actions, update, view }
}
function menu(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: en.more }))
  fireEvent.click(screen.getByRole('menuitem', { name: label }))
}
function back(): void { fireEvent.click(screen.getByRole('button', { name: en.back })) }
function choose(label: string, value: string): void {
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(screen.getByRole('option', { name: value }))
}
function relation(): HTMLElement {
  menu(en.viewRelations); fireEvent.click(screen.getByRole('button', { name: en.addRelation }))
  return screen.getByRole('dialog', { name: en.addRelation })
}

it('renders missing references, validity endpoints and candidate evidence without an invented title', () => {
  const entry = memory({ title: '', enabled: false, entities: [a.id, 'missing' as AtlasEntityId],
    validFrom: 1, validUntil: 2, status: 'candidate', source: { text: 'Short evidence', label: 'Conversation' } })
  const f = mount(entry)
  f.update({ state: { ...f.props.state, entities: [a, { ...a, id: 'removed' as AtlasEntityId, removed: true }] } })
  expect(screen.queryByRole('heading', { name: 'Saved title' })).toBeNull()
  expect(screen.getByText(/Short evidence/)).toBeDefined()
  expect(screen.getByText(new RegExp(en['entity.referenceUnavailable']))).toBeDefined()
  expect(screen.getByText(new RegExp(en['valid.from']))).toBeDefined()
  expect(screen.getByText(new RegExp(en.disabled))).toBeDefined()
  f.update({ entry: { ...entry, source: { text: entry.text, label: 'User' }, validFrom: null } })
  expect(screen.queryByText('Short evidence')).toBeNull()
  f.update({ entry: { ...entry, validUntil: null } })
  expect(screen.getByText(new RegExp(en['valid.from']))).toBeDefined()
  menu(en['editor.options']); expect(f.props.onEdit).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: en.close })); expect(f.props.onClose).toHaveBeenCalledOnce()
})

it('opens and dismisses the menu and applies enable, disable and withdrawal against the observed version', () => {
  const f = mount()
  fireEvent.click(screen.getByRole('button', { name: en.more }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.disable }))
  expect(f.actions.onEdit).toHaveBeenLastCalledWith({ id: f.props.entry.id, ifVersion: 'v2', action: 'disable' })
  f.update({ entry: { ...f.props.entry, enabled: false } }); fireEvent.click(screen.getByRole('button', { name: en.enable }))
  expect(f.actions.onEdit).toHaveBeenLastCalledWith({ id: f.props.entry.id, ifVersion: 'v2', action: 'enable' })
  fireEvent.click(screen.getByRole('button', { name: en.withdraw }))
  expect(f.actions.onEdit).toHaveBeenLastCalledWith({ id: f.props.entry.id, ifVersion: 'v2', action: 'withdraw' })
  f.update({ entry: { ...f.props.entry, status: 'withdrawn' } })
  const withdrawal = screen.getByRole<HTMLButtonElement>('button', { name: en.withdraw })
  expect(withdrawal.disabled).toBe(true)
  fireEvent.click(withdrawal)
  expect(f.actions.onEdit).toHaveBeenCalledTimes(3)
})

it('keeps forgetting behind a confirmation and allows both cancellation routes', () => {
  const f = mount()
  fireEvent.click(screen.getByRole('button', { name: en.forget }))
  expect(f.actions.onEdit).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.cancel }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.forget }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.close }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.forget }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.forget }))
  expect(f.actions.onEdit).toHaveBeenCalledWith({ id: f.props.entry.id, ifVersion: 'v2', action: 'forget' })
})

it('separates owner adoption from optional sample checks and cancels visible running checks from both views', () => {
  const running = probe('running', 'running'); const old = probe('old', 'passed', 1)
  const entry = memory({ kind: 'method', status: 'candidate', validations: [old, running] })
  const f = mount(entry)
  expect(screen.getByRole('button', { name: en.adopt })).toBeDefined()
  expect(screen.getByText(en['practice.check.unverified'])).toBeDefined()
  expect(screen.queryByRole('button', { name: en.validate })).toBeNull()
  expect(screen.getByRole('button', { name: en.edit }).hasAttribute('disabled')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: en.cancelProbe }))
  expect(f.actions.onCancelValidation).toHaveBeenLastCalledWith(running.id)
  menu(en.validationDetails)
  expect(screen.getByText(running.output)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.cancelProbe }))
  expect(f.actions.onCancelValidation).toHaveBeenCalledTimes(2)
  back()
  f.update({ entry: { ...entry, validations: [old, probe('passed', 'passed')] } })
  fireEvent.click(screen.getByRole('button', { name: en.adopt }))
  expect(f.actions.onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'v2', action: 'confirm' })
  fireEvent.click(screen.getByRole('button', { name: en.edit })); expect(f.props.onEdit).toHaveBeenCalledOnce()
  f.update({ entry: { ...entry, status: 'confirmed', validations: [] } })
  expect(screen.queryByText(en['probe.passed'])).toBeNull()
})

it('reads saved revision names and scopes while rollback always targets the current record version', () => {
  const source = { text: 'Old source', label: 'Old conversation' }
  const entry = memory({ history: [
    { revision: 1, text: 'Old body', title: 'Old heading', scope: personal, source, at: 1 },
    { revision: 2, text: 'Same title', title: 'Same title', scope: { kind: 'project', key: '/synthetic' }, source, at: 1 },
    { revision: 3, text: '', title: '', source, at: 1 },
  ] })
  const f = mount(entry, { scopeName: () => 'Readable scope' })
  menu(en.viewHistory)
  expect(screen.getByRole('heading', { name: 'Old heading' })).toBeDefined()
  expect(screen.getAllByText('Readable scope')).toHaveLength(2)
  fireEvent.click(screen.getAllByRole('button', { name: en.rollback })[0]!)
  expect(f.actions.onEdit).toHaveBeenLastCalledWith({ id: entry.id, ifVersion: entry.version, action: 'rollback', revision: 3 })
  f.update({ scopeName: undefined })
  expect(screen.getByText(en['scope.project'])).toBeDefined()
  back(); menu(en.technicalDetails)
  expect(screen.queryByText('/synthetic')).toBeNull()
})

it('retains a rejected reference draft, saves raw selected identities and blocks a stale record version', async () => {
  const entry = memory({ entities: [a.id] }); const f = mount(entry)
  f.update({ state: { ...f.props.state, entities: [a, b] } })
  menu(en['entity.manageReferences'])
  expect(screen.getByRole('button', { name: en.revise }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: entityChoiceLabel(b, t) }))
  f.actions.onEntityCommand.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await waitFor(() => { expect(f.actions.onEntityCommand).toHaveBeenCalledOnce() })
  expect(screen.getByRole('button', { name: t('entity.detach', { name: entityChoiceLabel(b, t) }) }) !== null).toBe(true)
  f.update({ entry: { ...entry, version: 'v3' } })
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  expect(screen.getByRole('button', { name: en.revise }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  menu(en['entity.manageReferences'])
  fireEvent.click(screen.getByRole('button', { name: entityChoiceLabel(b, t) }))
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await waitFor(() => { expect(screen.queryByRole('searchbox')).toBeNull() })
  expect(f.actions.onEntityCommand).toHaveBeenLastCalledWith({ action: 'references', memoryId: entry.id,
    ifVersion: 'v3', entities: [a.id, b.id] })
})

it('labels same-name relation options by identity and excludes removed, merged and foreign objects', () => {
  const f = mount()
  f.update({ state: { ...f.props.state, entities: [a, b,
    { ...a, id: 'gone' as AtlasEntityId, name: 'Removed', removed: true },
    { ...a, id: 'merged' as AtlasEntityId, name: 'Merged', mergedInto: b.id },
    { ...a, id: 'foreign' as AtlasEntityId, name: 'Foreign', scope: { kind: 'project', key: '/other' } }] } })
  relation()
  fireEvent.click(screen.getByRole('combobox', { name: en.from }))
  expect(screen.getByRole('option', { name: entityChoiceLabel(a, t) })).toBeDefined()
  expect(screen.getByRole('option', { name: entityChoiceLabel(b, t) })).toBeDefined()
  expect(screen.queryByRole('option', { name: /Removed|Merged|Foreign/ })).toBeNull()
})

it('keeps saved relation evidence visible when no available endpoint pair can be chosen', () => {
  const entry = memory(); const f = mount(entry)
  f.update({ state: { ...f.props.state, entities: [a], relations: [
    { from: a.id, to: 'unavailable' as AtlasEntityId, memoryId: entry.id, label: 'Saved evidence' }] } })
  menu(en.viewRelations)
  expect(screen.getByRole('region', { name: en.viewRelations }).textContent).toContain('Saved evidence')
  expect(screen.queryByRole('button', { name: en.addRelation })).toBeNull()
})

it('starts a relation from the first available referenced object instead of a removed identity', async () => {
  const removed = { ...a, id: 'removed' as AtlasEntityId, removed: true }
  const entry = memory({ entities: [removed.id, b.id] }); const f = mount(entry)
  f.update({ state: { ...f.props.state, entities: [removed, a, b] } })
  const dialog = relation()
  expect(within(dialog).getByRole('combobox', { name: en.from }).textContent).toBe(entityChoiceLabel(b, t))
  choose(en.to, entityChoiceLabel(a, t))
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.relation }), { target: { value: 'Supports' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.addRelation }))
  await waitFor(() => { expect(f.actions.onRelate).toHaveBeenCalledWith({ from: b.id, to: a.id, label: 'Supports', memoryId: entry.id }) })
})

it('retains a rejected relation and saves the selected endpoints with the supporting record', async () => {
  const entry = memory({ entities: [a.id] }); const f = mount(entry)
  f.update({ state: { ...f.props.state, entities: [a, b], relations: [
    { from: a.id, to: b.id, memoryId: entry.id, label: 'Existing relation' },
    { from: 'missing' as AtlasEntityId, to: 'missing' as AtlasEntityId, memoryId: entry.id, label: 'Unavailable relation' },
    { from: a.id, to: b.id, memoryId: 'foreign' as AtlasMemoryId, label: 'Other record' }] } })
  const dialog = relation()
  expect(screen.queryByText('Other record')).toBeNull()
  choose(en.to, entityChoiceLabel(b, t))
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.relation }), { target: { value: 'Owns' } })
  f.actions.onRelate.mockResolvedValueOnce(false)
  fireEvent.click(within(dialog).getByRole('button', { name: en.addRelation }))
  await waitFor(() => { expect(within(dialog).getByRole('alert').textContent).toBe(en['error.invalid']) })
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.relation }).value).toBe('Owns')
  choose(en.from, entityChoiceLabel(b, t))
  choose(en.to, entityChoiceLabel(a, t))
  fireEvent.click(within(dialog).getByRole('button', { name: en.addRelation }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(f.actions.onRelate).toHaveBeenLastCalledWith({ from: b.id, to: a.id, label: 'Owns', memoryId: entry.id })
})

it('closes an untouched relation, protects changed drafts and keeps a pending relation open', () => {
  const f = mount()
  f.update({ state: { ...f.props.state, entities: [a, b] } })
  let dialog = relation()
  fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.addRelation }))
  dialog = screen.getByRole('dialog', { name: en.addRelation })
  choose(en.from, entityChoiceLabel(a, t))
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  let discard = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(discard).getByRole('button', { name: en.close }))
  expect(screen.queryByRole('dialog', { name: en.discardTitle })).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
  discard = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(discard).getByRole('button', { name: en.keepEditing }))
  f.update({ busy: true })
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  expect(screen.getByRole('dialog', { name: en.addRelation })).toBeDefined()
  f.update({ busy: false })
  fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
  fireEvent.click(within(screen.getByRole('dialog', { name: en.discardTitle })).getByRole('button', { name: en.discard }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each(['endpoint', 'label'] as const)('protects a relation draft when only its %s changes', (field) => {
  const entry = memory({ entities: [a.id] }); const f = mount(entry)
  f.update({ state: { ...f.props.state, entities: [a, b] } })
  const dialog = relation()
  if (field === 'endpoint') choose(en.to, entityChoiceLabel(b, t))
  else fireEvent.change(within(dialog).getByRole('textbox', { name: en.relation }), { target: { value: 'Draft relation' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  expect(screen.getByRole('dialog', { name: en.discardTitle })).toBeDefined()
  expect(f.actions.onRelate).not.toHaveBeenCalled()
})
