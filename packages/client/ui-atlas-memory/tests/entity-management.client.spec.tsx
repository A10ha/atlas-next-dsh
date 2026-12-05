// @vitest-environment jsdom
/** 实体身份、完整影响预览和显式引用在同一版本下提交。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AtlasEntityId, AtlasMemoryId, AtlasMemorySourceId, MemoryEntity, MemoryEntitySelection, MemoryEntry, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import { EntityEditor } from '../src/client/EntityEditor.tsx'
import { EntityActions } from '../src/client/EntityActions.tsx'
import { EntitySuggestions } from '../src/client/EntitySuggestions.tsx'
import { EntityReferences } from '../src/client/EntityReferences.tsx'
import { MemoryEditor } from '../src/client/MemoryEditor.tsx'
import { entityChoiceLabel } from '../src/client/entity-ui.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
const t = makeTranslate(en)
const personal = { kind: 'personal' as const }
const a: MemoryEntity = { id: 'a' as AtlasEntityId, name: 'Atlas', type: 'project', description: 'Local workspace', aliases: ['A'], scope: personal, revision: 2 }
const b: MemoryEntity = { ...a, id: 'b' as AtlasEntityId, type: 'product', description: 'Public service', revision: 4 }
function entry(id: string, entities: AtlasEntityId[], overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return { id: id as AtlasMemoryId, entities, title: id, text: `Knowledge ${id}`, kind: 'fact', scope: personal,
    source: { label: 'User', text: `Evidence ${id}` }, revision: 1, version: `${id}-v1`, status: 'confirmed', enabled: true,
    history: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1, ...overrides }
}
function snapshot(): MemorySnapshot {
  const source = { ...a, id: 'source' as AtlasEntityId, name: 'Old Atlas', mergedInto: a.id, revision: 3 }
  return { revision: 5, entities: [a, b, source], controls: { capture: true, recall: true, sessions: {} },
    entries: [entry('direct', [a.id]), entry('merged', [source.id], { enabled: false }), entry('relation', [], { status: 'candidate' }),
      entry('forgotten', [a.id], { status: 'forgotten', text: '' }), entry('unrelated', [b.id])],
    relations: [{ memoryId: 'relation' as AtlasMemoryId, from: source.id, to: b.id, label: 'depends on' }] }
}

it('saves a distinct typed identity with an observed revision and keeps a rejected draft', async () => {
  const onEntityCommand = vi.fn(async () => false)
  const onClose = vi.fn()
  const props = { entity: a, onEntityCommand, onClose, busy: false, renderFactorySlot: () => null, t }
  const view = render(<EntityEditor {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: en['entity.description'] }), { target: { value: 'Internal workspace' } })
  fireEvent.click(screen.getByRole('combobox', { name: en['entity.type'] }))
  expect(screen.getAllByRole('option')).toHaveLength(8)
  fireEvent.click(screen.getByRole('option', { name: en['entity.type.organization'] }))
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await waitFor(() => { expect(onEntityCommand).toHaveBeenCalledWith({ action: 'revise', id: a.id, ifRevision: 2,
    name: 'Atlas', type: 'organization', description: 'Internal workspace', aliases: ['A'] }) })
  expect(onClose).not.toHaveBeenCalled()
  view.rerender(<EntityEditor {...props} entity={{ ...a, revision: 3 }} />)
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  expect(screen.getByRole('button', { name: en.revise }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en['entity.description'] }).value).toBe('Internal workspace')
})

it('previews inactive, candidate and merged references before forgetting the complete object', async () => {
  const catalog = snapshot()
  const onEntityCommand = vi.fn(async () => true)
  render(<EntityActions entity={a} catalog={catalog} busy={false} onEntityCommand={onEntityCommand} renderFactorySlot={() => null} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.forgetRelated'] }))
  const dialog = screen.getByRole('dialog', { name: en['entity.forgetTitle'] })
  expect(within(dialog).getAllByRole('listitem').map(row => row.textContent)).toEqual([
    'directKnowledge direct', 'mergedKnowledge merged', 'relationKnowledge relation',
  ])
  expect(within(dialog).queryByText('Knowledge unrelated')).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: en.forget }))
  await waitFor(() => { expect(onEntityCommand).toHaveBeenCalledWith({ action: 'forget-related', id: a.id, ifRevision: 2,
    memories: [{ id: 'direct', version: 'direct-v1' }, { id: 'merged', version: 'merged-v1' }, { id: 'relation', version: 'relation-v1' }] }) })
})

it('invalidates an open impact preview when another record starts referencing the object', () => {
  const catalog = snapshot()
  const onEntityCommand = vi.fn(async () => true)
  const props = { entity: a, catalog, busy: false, onEntityCommand, renderFactorySlot: () => null, t }
  const view = render(<EntityActions {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.forgetRelated'] }))
  view.rerender(<EntityActions {...props} catalog={{ ...catalog, entries: [...catalog.entries, entry('new', [a.id])] }} />)
  const dialog = screen.getByRole('dialog', { name: en['entity.forgetTitle'] })
  expect(within(dialog).getByRole('alert').textContent).toBe(en['error.conflict'])
  expect(within(dialog).getByRole('button', { name: en.forget }).hasAttribute('disabled')).toBe(true)
  expect(onEntityCommand).not.toHaveBeenCalled()
})

it('removes only the entity and offers an explicit undo for the original merged identity', async () => {
  const catalog = snapshot()
  const onEntityCommand = vi.fn(async () => true)
  render(<EntityActions entity={a} catalog={catalog} busy={false} onEntityCommand={onEntityCommand} renderFactorySlot={() => null} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.undoMerge'] }))
  expect(onEntityCommand).toHaveBeenCalledWith({ action: 'undo-merge', id: 'source', ifRevision: 3 })
  fireEvent.click(screen.getByRole('button', { name: en['entity.remove'] }))
  const dialog = screen.getByRole('dialog', { name: en['entity.removeTitle'] })
  expect(within(dialog).getByText(en['entity.removeHint'])).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: en['entity.remove'] }))
  await waitFor(() => { expect(onEntityCommand).toHaveBeenCalledWith({ action: 'remove', id: a.id, ifRevision: 2 }) })
})

it('disambiguates equal names when selecting a merge target and compares both versions', async () => {
  const catalog = { ...snapshot(), entities: [a, b] }
  const onEntityCommand = vi.fn(async () => true)
  render(<EntityActions entity={a} catalog={catalog} busy={false} onEntityCommand={onEntityCommand} renderFactorySlot={() => null} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.merge'] }))
  const dialog = screen.getByRole('dialog', { name: en['entity.merge'] })
  fireEvent.click(within(dialog).getByRole('combobox', { name: en['entity.mergeTarget'] }))
  fireEvent.click(screen.getByRole('option', { name: entityChoiceLabel(b, t) }))
  fireEvent.click(within(dialog).getByRole('button', { name: en['entity.merge'] }))
  await waitFor(() => { expect(onEntityCommand).toHaveBeenCalledWith({ action: 'merge', id: a.id, ifRevision: 2, targetId: b.id, ifTargetRevision: 4 }) })
})

it('saves selected references with optional exclusive validity and blocks inverted dates', async () => {
  const onCreate = vi.fn(async () => false)
  render(<MemoryEditor entry={null} entities={[a, b]} kind="fact" busy={false} error={null}
    onCreate={onCreate} onEdit={vi.fn(async () => true)} onClose={vi.fn()} renderFactorySlot={(_name, input) =>
      <button type="button" onClick={() => { (input as { onChange(value: { kind: 'personal' }): void }).onChange({ kind: 'personal' }) }}>Choose scope</button>} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: 'Choose scope' }))
  fireEvent.change(screen.getByRole('textbox', { name: en.text }), { target: { value: 'Project fact' } })
  fireEvent.click(screen.getByText(en['editor.options'], { selector: 'summary' }))
  fireEvent.click(screen.getByRole('button', { name: en['entity.manageReferences'] }))
  fireEvent.click(screen.getByRole('button', { name: entityChoiceLabel(a, t) }))
  fireEvent.click(screen.getByText(en['valid.title']))
  fireEvent.change(screen.getByLabelText(en['valid.from']), { target: { value: '2026-11-08T12:00' } })
  fireEvent.change(screen.getByLabelText(en['valid.until']), { target: { value: '2026-11-08T11:00' } })
  expect(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }).hasAttribute('disabled')).toBe(true)
  expect(onCreate).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(en['valid.until']), { target: { value: '2026-11-08T13:00' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }))
  await waitFor(() => { expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ entities: [a.id],
    validFrom: Date.parse('2026-11-08T12:00'), validUntil: Date.parse('2026-11-08T13:00') })) })
})

it('leaves suggested identities unbound until the reviewer chooses creation or a versioned existing entity', () => {
  const onSelection = vi.fn()
  function Review() {
    const [selections, setSelections] = useState<MemoryEntitySelection[]>([])
    return <EntitySuggestions disabled={false} t={t} review={{ entities: [a, b], scope: personal, selections,
      suggestions: [{ key: 'atlas', name: 'Atlas', type: 'project', description: 'Mentioned project', aliases: [],
        sourceId: 'source' as AtlasMemorySourceId, quote: 'Atlas uses a local workspace.' }],
      onSelection(value) { onSelection(value); setSelections(value) } }} />
  }
  render(<Review />)
  const choose = (): void => { fireEvent.click(screen.getByRole('combobox', { name: `${en['entity.references']} · Atlas` })) }
  expect(onSelection).not.toHaveBeenCalled()
  choose(); fireEvent.click(screen.getByRole('option', { name: en['entity.newSuggestion'] }))
  expect(onSelection).toHaveBeenLastCalledWith([{ key: 'atlas' }])
  choose(); fireEvent.click(screen.getByRole('option', { name: entityChoiceLabel(b, t) }))
  expect(onSelection).toHaveBeenLastCalledWith([{ key: 'atlas', entityId: b.id, ifRevision: 4 }])
  choose(); fireEvent.click(screen.getByRole('option', { name: en['entity.skipSuggestion'] }))
  expect(onSelection).toHaveBeenLastCalledWith([])
})

it('lets a creation draft detach a selected entity which becomes unavailable', () => {
  const onChange = vi.fn()
  render(<EntityReferences entities={[]} scope={personal} value={[a.id]} onChange={onChange} disabled={false} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: t('entity.detach', { name: `${en['entity.referenceUnavailable']} · 1` }) }))
  expect(onChange).toHaveBeenCalledWith([])
})

it('adds, deduplicates and removes aliases without submitting composing input, and protects a dirty entity draft', () => {
  const onClose = vi.fn()
  render(<EntityEditor onEntity={vi.fn(async () => true)} busy={false} onClose={onClose} renderFactorySlot={() => null} t={t} />)
  const aliases = screen.getByRole('textbox', { name: en.entityAliases })
  fireEvent.click(screen.getByRole('button', { name: en.add }))
  fireEvent.change(aliases, { target: { value: 'A' } })
  fireEvent.keyDown(aliases, { key: 'Enter', isComposing: true })
  expect(screen.queryByRole('button', { name: en.removeAlias.replace('{alias}', 'A') })).toBeNull()
  fireEvent.keyDown(aliases, { key: 'Enter' })
  fireEvent.change(aliases, { target: { value: 'A' } })
  fireEvent.click(screen.getByRole('button', { name: en.add }))
  expect(screen.getAllByRole('button', { name: en.removeAlias.replace('{alias}', 'A') })).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: en.removeAlias.replace('{alias}', 'A') }))
  fireEvent.change(screen.getByRole('textbox', { name: en.entityName }), { target: { value: 'Distinct' } })
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  let discard = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(discard).getByRole('button', { name: en.keepEditing }))
  expect(screen.queryByRole('dialog', { name: en.discardTitle })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  discard = screen.getByRole('dialog', { name: en.discardTitle })
  fireEvent.click(within(discard).getByRole('button', { name: en.close }))
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  fireEvent.click(within(screen.getByRole('dialog', { name: en.discardTitle })).getByRole('button', { name: en.discard }))
  expect(onClose).toHaveBeenCalledOnce()
})

it('closes an unchanged entity, ignores closing while saving and saves a legacy scoped entity using revision one', async () => {
  const onClose = vi.fn()
  const entity = { ...a, scope: { kind: 'project' as const, key: '/atlas' } }
  delete entity.revision
  const onEntityCommand = vi.fn(async () => true)
  const props = { entity, onEntityCommand, busy: false, onClose, renderFactorySlot: () => null, t }
  const view = render(<EntityEditor {...props} />)
  expect(screen.getByText(/\/atlas/)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(onClose).toHaveBeenCalledOnce()
  view.rerender(<EntityEditor {...props} busy />)
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(onClose).toHaveBeenCalledOnce()
  view.rerender(<EntityEditor {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: en.entityName }), { target: { value: 'Renamed Atlas' } })
  fireEvent.click(screen.getByRole('button', { name: en.revise }))
  await waitFor(() => { expect(onEntityCommand).toHaveBeenCalledWith(expect.objectContaining({ ifRevision: 1, name: 'Renamed Atlas' })) })
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(2) })
})

it('opens entity editing and preserves a rejected removal preview with no affected knowledge', async () => {
  const catalog = { ...snapshot(), entities: [a, b], entries: [], relations: [] }
  const onEntityCommand = vi.fn(async () => false)
  const props = { entity: a, catalog, busy: false, onEntityCommand, renderFactorySlot: () => null, t }
  const view = render(<EntityActions {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.edit'] }))
  fireEvent.click(within(screen.getByRole('dialog', { name: en['entity.edit'] })).getByRole('button', { name: en.cancel }))
  expect(screen.queryByRole('dialog', { name: en['entity.edit'] })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['entity.remove'] }))
  const dialog = screen.getByRole('dialog', { name: en['entity.removeTitle'] })
  expect(within(dialog).getByText(en['entity.noAffected'])).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: en['entity.remove'] }))
  await waitFor(() => { expect(onEntityCommand).toHaveBeenCalledOnce() })
  expect(dialog.isConnected).toBe(true)
  view.rerender(<EntityActions {...props} busy />)
  fireEvent.click(within(dialog).getByRole('button', { name: en.close }))
  expect(dialog.isConnected).toBe(true)
  view.rerender(<EntityActions {...props} />)
  fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('invalidates changed evidence or a changed merge target and keeps a merged identity explicitly reversible', () => {
  const catalog = { ...snapshot(), entities: [a, { ...b, revision: undefined },
    { ...b, id: 'removed' as AtlasEntityId, removed: true },
    { ...b, id: 'other-scope' as AtlasEntityId, scope: { kind: 'project' as const, key: '/other' } }] }
  const onEntityCommand = vi.fn(async () => true)
  const props = { entity: a, catalog, busy: false, onEntityCommand, renderFactorySlot: () => null, t }
  const view = render(<EntityActions {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.merge'] }))
  const dialog = screen.getByRole('dialog', { name: en['entity.merge'] })
  fireEvent.click(within(dialog).getByRole('combobox'))
  expect(screen.getAllByRole('option')).toHaveLength(1)
  fireEvent.click(screen.getByRole('option', { name: entityChoiceLabel(b, t) }))
  view.rerender(<EntityActions {...props} catalog={{ ...catalog, entities: [a, { ...b, revision: 5 }] }} />)
  expect(screen.getByRole('alert').textContent).toBe(en['error.conflict'])
  fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
  fireEvent.click(screen.getByRole('button', { name: en['entity.forgetRelated'] }))
  view.rerender(<EntityActions {...props} catalog={{ ...catalog, entries: catalog.entries.map(item => ({ ...item, version: 'changed' })) }} />)
  expect(screen.getByText(en['review.beforeUnavailable'])).toBeDefined()
  view.unmount()
  const merged = { ...a, mergedInto: b.id }
  delete merged.revision
  render(<EntityActions {...props} entity={merged} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.undoMerge'] }))
  expect(onEntityCommand).toHaveBeenCalledWith({ action: 'undo-merge', id: a.id, ifRevision: 1 })
})

it('uses revision one for legacy remove, forget, merge and merged-source undo operations', async () => {
  const legacy = { ...a }; delete legacy.revision
  const source = { ...a, id: 'source' as AtlasEntityId, mergedInto: legacy.id }; delete source.revision
  const onEntityCommand = vi.fn(async () => true)
  const props = { entity: legacy, catalog: { ...snapshot(), entities: [legacy, source] }, busy: false,
    onEntityCommand, renderFactorySlot: () => null, t }
  const view = render(<EntityActions {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.undoMerge'] }))
  expect(onEntityCommand).toHaveBeenCalledWith({ action: 'undo-merge', id: source.id, ifRevision: 1 })
  fireEvent.click(screen.getByRole('button', { name: en['entity.remove'] }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en['entity.remove'] }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  fireEvent.click(screen.getByRole('button', { name: en['entity.forgetRelated'] }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.forget }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  view.rerender(<EntityActions {...props} catalog={{ ...props.catalog, entities: [legacy, b] }} />)
  fireEvent.click(screen.getByRole('button', { name: en['entity.merge'] }))
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: en['entity.merge'] }).hasAttribute('disabled')).toBe(true)
})

it('binds an observed legacy suggestion revision while preserving another suggestion choice', () => {
  const onSelection = vi.fn()
  const legacy = { ...a }; delete legacy.revision
  render(<EntitySuggestions disabled={false} t={t} review={{ entities: [legacy], scope: personal,
    selections: [{ key: 'other' }], onSelection, suggestions: [{ key: 'project', name: 'Atlas', type: 'project',
      description: '', aliases: [], sourceId: 'source' as AtlasMemorySourceId, quote: 'Atlas project' }] }} />)
  fireEvent.click(screen.getByRole('combobox'))
  fireEvent.click(screen.getByRole('option', { name: entityChoiceLabel(legacy, t) }))
  expect(onSelection).toHaveBeenCalledWith([{ key: 'other' }, { key: 'project', entityId: a.id, ifRevision: 1 }])
})
