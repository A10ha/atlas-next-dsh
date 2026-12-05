// @vitest-environment jsdom
/** 统一内容库保持分页、草稿与已保存版本的操作边界。 */
import { useSyncExternalStore } from 'react'
import type { GlobalStandardProps, FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type {} from '../src/client/index.ts'
import { cleanup, fireEvent, render, screen, waitFor, within, act } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MemoryMaterialsOwnerProps } from '@deepseek-ai/dsh-client-ui-atlas-memory/client'
import type { AtlasMemoryId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { AtlasNote, NoteId, NoteWrite } from '@deepseek-ai/dsh-atlas-workbench/types'
import { WorkbenchPage, type CatalogState } from '../src/client/Page.tsx'
import { en } from '../src/client/locales.ts'
import { editRichText } from './rich-text.ts'
import { MaterialEditorController } from '../src/client/material-editor.ts'
import type { MaterialEditorView } from '../src/client/material-editor.ts'

afterEach(cleanup)
function memory(index: number, title = `Memory ${index}`): MemoryMaterialsOwnerProps['memories'][number] {
  return { id: brandString<AtlasMemoryId>(`memory-${index}`), title, kind: 'fact', text: `Fact ${index}`, searchText: `${title} Fact ${index} source-only`,
    label: 'Fact · Personal', scope: { kind: 'personal' }, status: 'confirmed', enabled: true, updatedAt: 100 - index }
}
function material(id = 'material', title = 'Source note'): AtlasNote {
  return { id: brandString<NoteId>(id), title, text: 'Source text', color: 'blue', pinned: true, assets: [], version: 1, updatedAt: 1 }
}
function mount(memories: MemoryMaterialsOwnerProps['memories'] = [], notes: AtlasNote[] = [], loadingMemory = false, all = true) {
  const state = createSnapshotStore<CatalogState>({ state: 'ready', catalog: { notes, flows: [], runs: [] } })
  const saveNote = vi.fn(async (request: NoteWrite): Promise<AtlasNote> => {
    const note: AtlasNote = { ...request, id: request.id ?? brandString<NoteId>('note'), version: (request.ifVersion ?? 0) + 1, updatedAt: 1 }
    state.set({ state: 'ready', catalog: { ...state.getSnapshot().catalog, notes: [...state.getSnapshot().catalog.notes.filter(item => item.id !== note.id), note] } })
    return note
  })
  const readNote = vi.fn(async (id: NoteId) => state.getSnapshot().catalog.notes.find(note => note.id === id))
  const editor = new MaterialEditorController({ write: request => saveNote(request), read: readNote })
  const useEditor = <T,>(select: (value: MaterialEditorView) => T): T => useSyncExternalStore(
    listener => editor.store.subscribe(listener), () => select(editor.store.getSnapshot()))
  const actions = { uploadImage: vi.fn(), saveNote,
    openEditor: (note: AtlasNote) => { editor.open(note) },
    updateEditor: (initial: Parameters<typeof editor.update>[0], changes: Parameters<typeof editor.update>[1]) => {
      editor.update(initial, changes)
    },
    saveEditor: (initial: Parameters<typeof editor.save>[0]) => editor.save(initial), copyEditor: () => editor.copy(),
    useSavedEditor: () => { editor.useSaved() }, closeEditor: () => { editor.discard() },
    deleteNote: vi.fn(async () => {}), refresh: vi.fn(async () => {}), notify: vi.fn(), openSource: vi.fn() }
  const useCatalog = <T,>(select: (value: CatalogState) => T): T => useSyncExternalStore(
    listener => state.subscribe(listener), () => select(state.getSnapshot()))
  let creatingMaterial = false
  let selectedMemory: AtlasMemoryId | null = null
  const owner = { memories, loadingMemory, includeMaterials: true, onRefreshMemory: vi.fn(async () => {}), onMaterialEditing: vi.fn(),
    onSelectMemory: vi.fn((id: AtlasMemoryId | null) => { selectedMemory = id; draw() }),
    onCloseMaterial: () => { creatingMaterial = false; draw() },
    onCandidate: vi.fn<MemoryMaterialsOwnerProps['onCandidate']>(async () => 'saved' as const), onViewCandidates: vi.fn() }
  const element = () => <WorkbenchPage {...({} as GlobalStandardProps)} {...actions} {...owner} creatingMaterial={creatingMaterial}
    selectedMemory={selectedMemory}
    useResource={() => ({ status: 'none', value: undefined, failure: undefined })}
    useWorkspaces={select => select({ items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })}
    useSessions={select => select({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} })} useCatalog={useCatalog} useEditor={useEditor} renderFactorySlot={(_name, input) => <button type="button" onClick={() => {
      (input as FactoryComponentPropsOf<'atlas.memory.scope'>).onChange({ kind: 'personal' })
    }}>Choose scope</button>} t={makeTranslate(en)} />
  let view = render(element())
  if (all) choose(en.filterType, en['filter.all'])
  function draw() { view.rerender(element()) }
  return { state, editor, readNote, ...owner, ...actions,
    remount: () => { view.unmount(); creatingMaterial = false; selectedMemory = null; view = render(element()) },
    showMethods: () => { choose(en.filterType, en.methodsTitle) },
    create: () => { act(() => { creatingMaterial = true; draw() }) } }
}
function choose(label: string, option: string) {
  if (label === en.filterType) { fireEvent.click(screen.getByRole('button', { name: option })); return }
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(screen.getByRole('option', { name: option }))
}
function openMaterial() {
  fireEvent.click(within(screen.getByRole('list')).getByRole('button'))
  return screen.getByRole('complementary', { name: en.materialDetails })
}
describe('Atlas workbench client operations', () => {
  it('restores an unsaved material after navigating away and returning', async () => {
    const ui = mount()
    ui.create()
    await editRichText(screen.getByLabelText(en.text), 'Retained across navigation')
    ui.remount()
    expect(screen.getByRole('textbox', { name: en.text }).textContent).toBe('Retained across navigation')
    expect(ui.saveNote).not.toHaveBeenCalled()
  })
  it('filters practices without duplicating them in the combined list', () => {
    const ui = mount([{ ...memory(0), kind: 'method' }, memory(1)])
    expect(within(screen.getByRole('list')).getAllByText('Memory 0')).toHaveLength(1)
    ui.showMethods()
    expect(screen.queryByRole('button', { name: /^Candidate\s+\d/u })).toBeNull()
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(1)
    expect(within(screen.getByRole('list')).getByText('Memory 0')).toBeDefined()
  })
  it('shows each memory’s current state in filtered and combined collections', () => {
    mount([memory(0), { ...memory(1), status: 'candidate', enabled: false }, { ...memory(2), validUntil: 1 }], [], false, false)
    const list = screen.getByRole('list')
    expect(within(list).queryByText(en['filter.memory'], { exact: true })).toBeNull()
    expect(within(list).getByText(en['status.available'])).toBeDefined()
    expect(within(list).getByText('Fact · Personal')).toBeDefined()
    choose(en.memoryStatus, en.allStatuses)
    expect(within(list).getByText(en['status.candidate'])).toBeDefined()
    expect(within(list).getByText(en['status.disabled'])).toBeDefined()
    expect(within(list).getByText(en['status.expired'])).toBeDefined()
    choose(en.memoryStatus, en['status.disabled'])
    expect(within(list).getByText(en['status.candidate'])).toBeDefined()
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    choose(en.filterType, en['filter.all'])
    expect(within(list).getAllByText(en['filter.memory'], { exact: true })).toHaveLength(3)
    expect(within(list).getByText(en['status.available'])).toBeDefined()
  })
  it('shows the text of a one-line capture only once in its row', () => {
    mount([], [{ ...material('capture', ''), text: 'Review the report' }])
    expect(within(screen.getByRole('list')).getAllByText('Review the report')).toHaveLength(1)
  })
  it('restores the current collection after a search returns no results', () => {
    mount([memory(0), { ...memory(1), status: 'candidate' }], [material()], false, false)
    choose(en.memoryStatus, en['status.candidate'])
    const search = screen.getByRole<HTMLInputElement>('searchbox')
    fireEvent.change(search, { target: { value: 'Missing search text' } })
    expect(screen.getByRole('status').textContent).toBe(en.empty)
    fireEvent.click(screen.getByRole('button', { name: en.resetFilters }))
    expect(document.activeElement).toBe(search)
    expect(search.value).toBe('')
    expect(within(screen.getByRole('list')).getByText('Memory 0')).toBeDefined()
    expect(within(screen.getByRole('list')).queryByText('Source note')).toBeNull()
  })
  it('can show all states when the default collection only has candidates', () => {
    mount([{ ...memory(0), status: 'candidate' }], [], false, false)
    const list = screen.getByRole('list')
    expect(within(list).queryByText('Memory 0')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en.showAllStatuses }))
    expect(within(list).getByText('Memory 0')).toBeDefined()
    expect(screen.queryByRole('button', { name: en.showAllStatuses })).toBeNull()
  })
  it('records the shared card content consumed by the browser replay', async () => {
    mount([{ ...memory(0, 'Shared memory'), text: 'Saved fact', searchText: 'Shared memory Saved fact' }], [{ ...material('shared', 'Shared material'), text: 'Saved material' }])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Shared' } })
    const list = screen.getByRole('list')
    expect(list.getAttribute('data-layout')).toBe('list')
    fireEvent.click(screen.getByRole('button', { name: en['layout.cards'] }))
    const icons = [...list.querySelectorAll('svg[data-icon]')].map(icon => icon.getAttribute('data-icon'))
    fireEvent.click(within(list).getByRole('button', { name: /Shared material/ }))
    const detail = screen.getByRole('complementary', { name: en.materialDetails })
    const preview = { title: within(detail).getByRole('heading').textContent,
      actions: within(detail).getAllByRole('button', { name: /^(?:Edit|Remember an excerpt)$/ }).map(button => button.textContent),
      disclosures: [...detail.querySelectorAll('summary')].map(summary => summary.textContent) }
    const snapshot = { layout: list.getAttribute('data-layout'), icons, items: within(list).getAllByRole('listitem').map(item => item.textContent), preview }
    await expect(`${JSON.stringify(snapshot, null, 2)}\n`).toMatchFileSnapshot('./expected/collection.expected.json')
  })
  it('opens read-only details before editing and keeps the exact id and revision', async () => {
    const ui = mount([], Array.from({ length: 12 }, (_, index) => material(`fixed-${index}`)))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'No matches' } })
    ui.create()
    fireEvent.change(screen.getByLabelText(en.name), { target: { value: 'Project note' } })
    await editRichText(screen.getByLabelText(en.text), 'Keep this detail')
    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(screen.getByRole('complementary', { name: en.materialDetails })).toBeDefined() })
    const detail = screen.getByRole('complementary', { name: en.materialDetails })
    expect(within(screen.getByRole('list')).getByText('Project note')).toBeDefined()
    expect(screen.getByText('Page 2 of 2')).toBeDefined()
    expect(within(detail).queryByRole('textbox')).toBeNull()
    expect(document.activeElement).toBe(detail)
    fireEvent.click(within(detail).getByRole('button', { name: en.edit }))
    await editRichText(screen.getByLabelText(en.text), 'Corrected detail')
    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(ui.saveNote).toHaveBeenCalledTimes(2) })
    expect(ui.saveNote.mock.calls[1]?.[0]).toMatchObject({ id: ui.saveNote.mock.calls[0]?.[0].id, ifVersion: 1, text: 'Corrected detail' })
    expect(ui.notify).toHaveBeenCalledWith('saved')
  })
  it('mixes both types, searches source evidence, and preserves pagination across layouts', async () => {
    const ui = mount(Array.from({ length: 13 }, (_, index) => memory(index)), [material('pinned', 'Pinned material')])
    const list = screen.getByRole('list', { name: en.collectionTitle })
    expect(within(list).getAllByRole('listitem')).toHaveLength(12)
    expect(within(list).getAllByRole('button')[0]?.textContent).toContain('Pinned material')
    fireEvent.click(screen.getByRole('button', { name: en.next }))
    fireEvent.click(screen.getByRole('button', { name: en['layout.cards'] }))
    fireEvent.click(screen.getByRole('button', { name: en['layout.list'] }))
    expect(list.getAttribute('data-layout')).toBe('list')
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Page 2 of 2')).toBeDefined()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'source-only' } })
    expect(screen.getByText('Page 1 of 2')).toBeDefined()
    expect(within(list).queryByText('Pinned material')).toBeNull()
    fireEvent.click(within(list).getAllByRole('button')[0]!)
    expect(ui.onSelectMemory).toHaveBeenCalledWith('memory-0')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
    choose(en.filterType, en['filter.material'])
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByRole('navigation', { name: en.pagination })).toBeNull()
    await expect(`${list.textContent}\n`).toMatchFileSnapshot('./expected/material-list.txt')
    openMaterial()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
  it('filters memory status without treating materials as confirmed memories', () => {
    mount([memory(0), { ...memory(1), status: 'candidate' }], [material()], false, false)
    choose(en.memoryStatus, en['status.candidate'])
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(1)
    expect(within(screen.getByRole('list')).getByText('Memory 1')).toBeDefined()
    choose(en.filterType, en['filter.material'])
    expect(within(screen.getByRole('list')).getByText('Source note')).toBeDefined()
  })
  it('keeps method filters available after browsing only materials', () => {
    const ui = mount([memory(0)], [material()])
    choose(en.filterType, en['filter.material'])
    ui.showMethods()
    expect(screen.getByRole('searchbox', { name: en.searchMethods })).toBeDefined()
    expect(screen.getByRole('combobox', { name: en.scope })).toBeDefined()
    expect(screen.getByRole('combobox', { name: en.memoryStatus })).toBeDefined()
    expect(screen.getByRole('button', { name: en.methodsTitle }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('list', { name: en.collectionTitle })).toBeDefined()
  })
  it('shows placeholders while the first memory catalog is still loading', () => {
    mount([], [], true)
    expect(screen.getByRole('status', { name: en.loading })).toBeDefined()
    expect(screen.queryByText(en.empty)).toBeNull()
    expect(screen.getByRole('list').getAttribute('aria-busy')).toBe('true')
  })
  it('resets page size and clamps the page after catalog shrinkage', () => {
    const ui = mount([], Array.from({ length: 25 }, (_, index) => ({ ...material(`note-${index}`, `Material ${index}`), updatedAt: index })))
    fireEvent.click(screen.getByRole('button', { name: en.next }))
    expect(screen.getByText('Page 2 of 3')).toBeDefined()
    choose(en.pageSize, '24')
    expect(screen.getByText('Page 1 of 2')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.next }))
    act(() => { ui.state.set({ state: 'ready', catalog: { notes: [], flows: [], runs: [] } }) })
    expect(screen.queryByRole('navigation', { name: en.pagination })).toBeNull()
    expect(screen.getByText(en.emptyLibrary)).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })
  it('retains failed drafts, reuses the creation id, and protects dirty cancellation', async () => {
    const ui = mount()
    ui.saveNote.mockRejectedValueOnce(new Error('write conflict'))
    ui.create()
    await editRichText(screen.getByLabelText(en.text), 'Retain draft')
    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(screen.getByRole('alert')).toBeDefined() })
    expect(screen.getByRole('textbox', { name: en.text }).textContent).toBe('Retain draft')
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    fireEvent.click(screen.getByRole('button', { name: en.keepEditing }))
    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(ui.saveNote).toHaveBeenCalledTimes(2) })
    expect(ui.saveNote.mock.calls[1]?.[0].id).toBe(ui.saveNote.mock.calls[0]?.[0].id)
  })
  it('confirms closing an unknown save even after the visible text returns to its original value', async () => {
    const ui = mount([], [material()])
    fireEvent.click(within(openMaterial()).getByRole('button', { name: en.edit }))
    await editRichText(screen.getByLabelText(en.text), 'Unconfirmed edit')
    ui.saveNote.mockRejectedValueOnce(new Error('response lost'))
    ui.readNote.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain(en.captureUnknown) })
    await editRichText(screen.getByLabelText(en.text), 'Source text')
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(screen.getByRole('dialog', { name: en.discardTitle })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.keepEditing }))
    expect(ui.editor.store.getSnapshot().status).toBe('unknown')
    expect(screen.getByRole('textbox', { name: en.text }).textContent).toBe('Source text')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: en.save }).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(screen.getByRole('complementary', { name: en.materialDetails })).toBeDefined() })
    expect(ui.saveNote.mock.lastCall?.[0]).toMatchObject({ text: 'Source text', ifVersion: 1 })
  })
  it('keeps references as individual paths when saving', async () => {
    const ui = mount([], [material()])
    fireEvent.click(within(openMaterial()).getByRole('button', { name: en.edit }))
    const filePath = screen.getByRole('textbox', { name: en.referencePath })
    fireEvent.change(filePath, { target: { value: '/work/a,b.md' } })
    fireEvent.keyDown(filePath, { key: 'Enter' })
    expect(ui.saveNote).not.toHaveBeenCalled()
    expect(within(screen.getByRole('list', { name: en.assets })).getByText('/work/a,b.md')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.save }))
    await waitFor(() => { expect(ui.saveNote).toHaveBeenCalledWith(expect.objectContaining({ assets: ['/work/a,b.md'], color: 'blue', pinned: true })) })
  })
  it('shows only applicable disclosures and keeps the material explanation in More actions', () => {
    mount([], [material()])
    const detail = within(openMaterial())
    expect(detail.getByRole('heading', { name: 'Source note' })).toBeDefined()
    expect(detail.queryByText(en.assets, { exact: false })).toBeNull()
    expect(detail.queryByText(en.sourceAnswer)).toBeNull()
    expect(detail.queryByText(en.materialHint)).toBeNull()
    fireEvent.click(detail.getByRole('button', { name: en.more }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.materialHelp }))
    expect(detail.getByRole('status').textContent).toBe(en.materialHint)
  })
  it('opens the library review queue after saving a material candidate', async () => {
    const ui = mount([memory(0), { ...memory(1, 'Candidate memory'), status: 'candidate' }], [material()])
    choose(en.filterType, en['filter.material'])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Source' } })
    fireEvent.click(within(openMaterial()).getByRole('button', { name: en.more }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.makeCandidate }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose scope' }))
    fireEvent.click(screen.getByRole('button', { name: en.saveCandidate }))
    await waitFor(() => { expect(screen.getByRole('button', { name: en.viewCandidate })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: en.viewCandidate }))
    expect(ui.onViewCandidates).toHaveBeenCalledOnce()
    expect(ui.onCandidate.mock.calls[0]?.[0]).toMatchObject({ candidate: true, source: { text: 'Source text' } })
    expect(ui.onCandidate.mock.calls[0]?.[1]).toBe(false)
  })
  it('retains the material and detail when deletion fails', async () => {
    const ui = mount([], [material()])
    ui.deleteNote.mockRejectedValueOnce(new Error('conflict'))
    const detail = openMaterial()
    fireEvent.click(within(detail).getByRole('button', { name: en.more }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.delete }))
    fireEvent.click(screen.getByRole('button', { name: en.confirmDelete }))
    await waitFor(() => { expect(ui.notify).toHaveBeenCalledWith('failed') })
    expect(screen.getByRole('dialog', { name: en.deleteConfirm })).toBeDefined()
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(1)
  })
})
