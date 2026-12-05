// @vitest-environment jsdom
/** 编辑器保留观察版本，可清除有效期，范围变化会解除旧实体选择。 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { FactoryComponentPropsOf, GlobalStandardProps, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry, MemoryEntity } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemoryEditor } from '../src/client/MemoryEditor.tsx'
import { ScopeField } from '../src/client/ScopeField.tsx'
import { entityChoiceLabel } from '../src/client/entity-ui.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(en)
const entity: MemoryEntity = { id: 'entity' as AtlasEntityId, scope: { kind: 'personal' }, name: 'Atlas', aliases: [] }
const entry: MemoryEntry = { id: 'entry' as AtlasMemoryId, title: 'Tea', text: 'Choose tea', kind: 'fact',
  scope: { kind: 'personal' }, source: { label: 'User', text: 'Tea evidence' }, version: 'v1', revision: 1, entities: [entity.id],
  history: [], validations: [], reusedSessions: [], enabled: true, status: 'confirmed', createdAt: 1, updatedAt: 1,
  validFrom: Date.parse('2026-11-08T10:00:00'), validUntil: Date.parse('2026-11-09T12:00:00') }
const scopeFactory: PropsRenderFactories['renderFactorySlot'] = (_name, input) => {
  const props = input as Pick<FactoryComponentPropsOf<'atlas.memory.scope'>, 'value' | 'onChange' | 'disabled' | 'compact'>
  return <ScopeField {...({} as GlobalStandardProps)} {...props} renderFactorySlot={() => null} useFactorySlot={() => () => null}
    useSessions={select => select({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} })}
    useWorkspaces={select => select({ items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })} t={t} />
}
function mount(current: MemoryEntry | null = null, initialKind: MemoryEntry['kind'] = 'fact') {
  const props = { entry: current, entities: [entity], kind: current?.kind ?? initialKind, busy: false, error: null,
    onCreate: vi.fn(async () => true), onEdit: vi.fn(async () => true), onClose: vi.fn(), renderFactorySlot: scopeFactory, t }
  const view = render(<MemoryEditor {...props} />)
  return { props, view }
}

it('selects kind and candidate status, changes the source label and clears references after a scope change', async () => {
  const { props } = mount()
  fireEvent.change(screen.getByRole('textbox', { name: en.text }), { target: { value: 'New profile' } })
  fireEvent.click(screen.getByText(en['editor.options'], { selector: 'summary' }))
  fireEvent.click(screen.getByText(en.evidence, { selector: 'summary' }))
  fireEvent.change(screen.getByRole('textbox', { name: en.sourceLabel }), { target: { value: 'Explicit statement' } })
  fireEvent.click(screen.getByRole('combobox', { name: en.kind }))
  fireEvent.click(screen.getByRole('option', { name: en['kind.profile'] }))
  fireEvent.click(screen.getByRole('combobox', { name: en.saveAs }))
  fireEvent.click(screen.getByRole('option', { name: en['status.candidate'] }))
  fireEvent.click(screen.getByRole('button', { name: en['entity.manageReferences'] }))
  fireEvent.click(screen.getByRole('button', { name: entityChoiceLabel(entity, t) }))
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.personal'] }))
  expect(screen.getByRole('button', { name: t('entity.detach', { name: entityChoiceLabel(entity, t) }) })).toBeDefined()
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.project'] }))
  fireEvent.click(screen.getByRole('button', { name: en.customScope }))
  fireEvent.change(screen.getByRole('textbox', { name: en.chooseProject }), { target: { value: '/atlas' } })
  expect(screen.queryByRole('button', { name: entityChoiceLabel(entity, t) })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.saveCandidate) }))
  await waitFor(() => { expect(props.onCreate).toHaveBeenCalledWith({ kind: 'profile', candidate: true, title: 'New profile',
    text: 'New profile', scope: { kind: 'project', key: '/atlas' }, source: { label: 'Explicit statement', text: 'New profile' },
    entities: [], validFrom: null, validUntil: null }) })
  expect(props.onClose).toHaveBeenCalledOnce()
})

it('requires an explicit scope and keeps method creation in the dedicated method flow', async () => {
  const { props } = mount()
  expect(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByText(en['editor.options']).closest('details')?.open).toBe(false)
  fireEvent.click(screen.getByText(en['editor.options']))
  fireEvent.click(screen.getByRole('combobox', { name: en.kind }))
  expect(screen.queryByRole('option', { name: en['kind.method'] })).toBeNull()
  fireEvent.click(screen.getByRole('option', { name: en['kind.fact'] }))
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.personal'] }))
  fireEvent.change(screen.getByRole('textbox', { name: en.text }), { target: { value: 'Explicit fact' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }))
  await waitFor(() => { expect(props.onCreate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'fact', candidate: false, scope: { kind: 'personal' } })) })
})

it('clears an existing time bound using null and preserves the unchanged exclusive timestamp exactly', async () => {
  const { props } = mount(entry)
  fireEvent.click(screen.getByText(en['editor.options'], { selector: 'summary' }))
  fireEvent.click(screen.getByText(en['valid.title']))
  fireEvent.change(screen.getByLabelText(en['valid.from']), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.revise) }))
  await waitFor(() => { expect(props.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: entry.id, ifVersion: 'v1',
    validFrom: null, validUntil: entry.validUntil })) })
  fireEvent.change(screen.getByLabelText(en['valid.until']), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.revise) }))
  await waitFor(() => { expect(props.onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ validFrom: null, validUntil: null })) })
})

it('closes an unchanged editor and lets a dirty draft remain open or be explicitly discarded', () => {
  const { props, view } = mount()
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  expect(props.onClose).toHaveBeenCalledOnce()
  fireEvent.change(screen.getByRole('textbox', { name: en.text }), { target: { value: 'Unsaved text' } })
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  let dialog = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  dialog = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(dialog).getByRole('button', { name: en.keepEditing }))
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.discard }))
  expect(props.onClose).toHaveBeenCalledTimes(2)
  view.rerender(<MemoryEditor {...props} busy />)
  expect(screen.getByRole('button', { name: new RegExp(en.saving) }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('button', { name: en.back }).hasAttribute('disabled')).toBe(true)
})

it('requires nonblank content before submitting an explicitly scoped memory', () => {
  const { props } = mount()
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.personal'] }))
  const content = screen.getByRole('textbox', { name: en.text })
  fireEvent.change(content, { target: { value: '   ' } })
  expect(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }).hasAttribute('disabled')).toBe(true)
  content.closest('form')!.requestSubmit()
  expect(props.onCreate).not.toHaveBeenCalled()
  expect(props.onClose).not.toHaveBeenCalled()
})

it('rejects an inverted interval even when the public form API submits without the disabled button', () => {
  const { props } = mount()
  const content = screen.getByRole('textbox', { name: en.text })
  fireEvent.change(content, { target: { value: 'A fact with an invalid interval' } })
  fireEvent.click(screen.getByText(en['editor.options'], { selector: 'summary' }))
  fireEvent.click(screen.getByText(en['valid.title']))
  fireEvent.change(screen.getByLabelText(en['valid.from']), { target: { value: '2026-11-09T12:00' } })
  fireEvent.change(screen.getByLabelText(en['valid.until']), { target: { value: '2026-11-08T12:00' } })
  expect(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }).hasAttribute('disabled')).toBe(true)
  const form = content.closest('form')!
  form.requestSubmit()
  expect(props.onCreate).not.toHaveBeenCalled()
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.text }).value).toBe('A fact with an invalid interval')
})

it('remembers owner-taught procedures with content and an explicit scope, without model or JSON fields', async () => {
  const { props } = mount(null, 'method')
  const save = screen.getByRole('button', { name: new RegExp(en['practice.remember']) })
  fireEvent.change(screen.getByLabelText(en['practice.content']), { target: { value: 'Group feedback, retain sources, then check omissions.' } })
  expect(save.hasAttribute('disabled')).toBe(true)
  expect(screen.queryByRole('combobox', { name: en.model })).toBeNull()
  expect(screen.queryByLabelText(en.methodExpectedJson)).toBeNull()
  fireEvent.click(screen.getByRole('combobox', { name: en.scope }))
  fireEvent.click(screen.getByRole('option', { name: en['scope.personal'] }))
  fireEvent.click(save)
  await waitFor(() => { expect(props.onCreate).toHaveBeenCalledWith(expect.objectContaining({ kind: 'method', candidate: false, scope: { kind: 'personal' } })) })
})

it('saves an explicitly adjusted procedure with adoption on the exact observed version', async () => {
  const { props } = mount({ ...entry, kind: 'method' })
  fireEvent.change(screen.getByLabelText(en['practice.content']), { target: { value: 'Revised steps with a final source check.' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en['practice.saveAndUse']) }))
  await waitFor(() => { expect(props.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: entry.id, ifVersion: 'v1', adoptMethod: true })) })
})
