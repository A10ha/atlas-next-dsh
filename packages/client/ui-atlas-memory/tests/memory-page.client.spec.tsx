// @vitest-environment jsdom
/** 浏览、编辑与确认始终针对明确的保存版本。 */
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowAllAccess, contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { MemoryPage, type MemoryPageProps } from '../src/client/MemoryPage.tsx'
import type { AtlasMemoryId, AtlasPreparationId, MethodPrepareRequest, MemoryEntry, MemorySnapshot, MemoryEditRequest, AtlasEntityId, MemoryGovernance, AtlasMemoryChangeId, AtlasMemoryProposalId, AtlasLearningBatchId, AtlasMemorySourceId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { en, zh } from '../src/client/locales.ts'
import type { MemoryMaterialsOwnerProps } from '../src/client/slot-contract.ts'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryModelChoices } from '../src/client/model-choices.ts'
import type { MemoryView } from '../src/client/controller.ts'

vi.mock('../src/client/GraphCanvas.tsx', () => ({ GraphCanvas: () => null }))

afterEach(cleanup)
const empty: MemorySnapshot = { revision: 0, entries: [], entities: [], relations: [],
  controls: { recall: true, capture: true, sessions: {} } }
function entry(overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return { id: 'memory' as AtlasMemoryId, title: 'Tea preference', text: 'Choose tea', kind: 'fact', scope: { kind: 'personal' },
    source: { text: 'Original request', label: 'User' }, version: 'v1', revision: 1, status: 'confirmed', enabled: true,
    entities: [], validations: [], reusedSessions: [], history: [], createdAt: 1, updatedAt: 1, ...overrides }
}
const plan = { preparationId: 'preparation' as AtlasPreparationId, instruction: 'Classify HTTP errors', purpose: 'Classify statuses', steps: ['Read status'], boundaries: ['Text only'], task: 'Input status 408', expectedJson: '{"category":"timeout"}' }
function mount(dictionary: typeof en = en, initial: Partial<MemoryView> = {}, acceptCreate = true,
  models: MemoryModelChoices = { status: 'ready', partial: false, items: [{ provider: 'configured', model: 'review-model', label: 'Configured / Review' }] },
  sources: Partial<Pick<MemoryPageProps, 'useSessions' | 'useWorkspaces' | 'renderSlot'>> = {}) {
  const state = createSnapshotStore<MemoryView>({ graphQuery: { scope: { kind: 'personal' }, includeCandidates: false }, catalog: empty,
    graph: null, graphLoading: false, busy: false, loading: false, error: null, saved: false, ...initial })
  const onEdit = vi.fn(async (request: MemoryEditRequest) => {
    if (request.action === 'revise') {
      const current = state.getSnapshot()
      if (current.catalog !== null) state.set({ ...current, catalog: { ...current.catalog, entries: current.catalog.entries.map(item =>
        item.id === request.id ?
          { ...item, text: request.text ?? item.text, source: request.source ?? item.source, revision: 2, version: 'v2' } : item) } })
    }
    return true
  })
  const props: MemoryPageProps = {
    openPreferences: vi.fn(),
    ...({} as GlobalStandardProps),
    renderSlot: (_name: string, input: object) => { const owner = input as MemoryMaterialsOwnerProps; return <div>{owner.memories.map(item => <button type="button" key={item.id} data-memory-id={item.id} onClick={() => { owner.onSelectMemory(item.id) }}>{item.title}</button>)}</div> },
    renderFactorySlot: (_name, input) => <button type="button" aria-label={dictionary.scope} onClick={() => {
      (input as { onChange(value: { kind: 'personal' }): void }).onChange({ kind: 'personal' })
    }}>Choose scope</button>,
    useMemory: select => useSyncExternalStore(listener => state.subscribe(listener), () => select(state.getSnapshot())),
    useModels: select => select(models),
    useLearning: select => select({ status: null, reading: false, busy: false, error: null }),
    useClassification: select => select({ status: null, verified: true, busy: false, error: null }),
    useSessions: select => select({ ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }),
    useWorkspaces: select => select({ items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }),
    usePanelInfo: select => select({ activePanelId: null }), useSessionStatus: select => select(new Map()),
    useSessionRetainInfo: () => undefined,
    useContextMenu: contextMenuHook(), ...allowAllAccess,
    t: makeTranslate(dictionary), onGraph: vi.fn(async () => {}), onCandidate: vi.fn(async () => 'saved' as const), onRefresh: vi.fn(async () => {}),
    onLoadModels: vi.fn(async () => {}), onCreate: vi.fn(async () => { if (!acceptCreate) state.set({ ...state.getSnapshot(), error: 'error.conflict' }); return acceptCreate }), onEdit,
    onControls: vi.fn(async () => true), onEntity: vi.fn(async () => true), onRelate: vi.fn(async () => true),
    onEntityCommand: vi.fn(async () => true), onStartClassification: vi.fn(async () => {}), onControlClassification: vi.fn(async () => {}),
    onReadClassification: vi.fn(async () => {}), onQueryEntities: vi.fn(async () => {}),
    onRetrievalStatus: vi.fn(async () => {}), onRebuildIndex: vi.fn(async () => {}),
    onLearning: vi.fn(async () => true), onTemporary: vi.fn(async () => true), onReview: vi.fn(async () => true),
    onReadLearning: vi.fn(async () => {}), onCancelLearning: vi.fn(async () => {}), onRetryLearning: vi.fn(async () => {}),
    onReviewWorkspace: (value) => { state.set({ ...state.getSnapshot(), reviewWorkspace: value }) },
    onMethodWorkspace: (value) => { state.set({ ...state.getSnapshot(), methodWorkspace: value }) },
    onMaterialEditing: (value) => { state.set({ ...state.getSnapshot(), materialEditing: value }) },
    onPrepare: vi.fn(async (request: MethodPrepareRequest) => { const result = entry({ id: request.id, status: 'candidate', kind: 'method', title: 'Classify HTTP errors', methodPlan: { ...plan, instruction: request.instruction } }); state.set({ ...state.getSnapshot(), catalog: { ...empty, entries: [result] } }); return result }), onCancelPreparation: vi.fn(async () => true),
    onValidate: vi.fn(async () => true), onCancelValidation: vi.fn(async () => {}),
    ...sources,
  }
  const rendered = render(<MemoryPage {...props} />)
  return { ...props, state, onEdit, unmount: rendered.unmount, mountAgain: () => render(<MemoryPage {...props} />) }
}
function create(dictionary: typeof en = en) {
  fireEvent.click(screen.getByRole('button', { name: dictionary.newContent }))
  fireEvent.click(screen.getByRole('menuitem', { name: dictionary.newMemory }))
  fireEvent.click(screen.getByRole('button', { name: dictionary.scope }))
}
describe('Atlas memory workbench', () => {
  it('restores browsing after leaving a transient material candidate', () => {
    const props = mount(en, {}, true, undefined, {
      renderSlot: (_name: string, input: object) => {
        const owner = input as MemoryMaterialsOwnerProps
        return <button type="button" onClick={() => { owner.onMaterialEditing(true, 'candidate') }}>Prepare candidate</button>
      },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Prepare candidate' }))
    expect(screen.queryByRole('button', { name: en.newContent })).toBeNull()
    props.unmount(); props.mountAgain()
    expect(screen.getByRole('button', { name: en.newContent })).toBeDefined()
    expect(props.state.getSnapshot().materialEditing).not.toBe(true)
  })
  it('retains the material editing layout across main-panel remounts', () => {
    const props = mount()
    act(() => { props.onMaterialEditing(true) })
    props.unmount(); props.mountAgain()
    expect(screen.queryByRole('button', { name: en.newContent })).toBeNull()
    act(() => { props.onMaterialEditing(false) })
    expect(screen.getByRole('button', { name: en.newContent })).toBeDefined()
  })
  it('saves explicit evidence through the injected action and returns to browsing', async () => {
    const props = mount(zh)
    create(zh)
    fireEvent.change(screen.getByLabelText(zh.titleField), { target: { value: 'Tea preference' } })
    fireEvent.change(screen.getByLabelText(zh.text), { target: { value: 'Choose green tea' } })
    fireEvent.click(screen.getByText(zh.evidence))
    fireEvent.change(screen.getByLabelText(zh.source), { target: { value: 'The user requested green tea' } })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(zh.saveConfirmed) }))
    await waitFor(() => { expect(props.onCreate).toHaveBeenCalledWith({ kind: 'fact', scope: { kind: 'personal' }, title: 'Tea preference', text: 'Choose green tea', source: { text: 'The user requested green tea', label: zh.manualSource }, candidate: false, entities: [], validFrom: null, validUntil: null }) })
    expect(screen.queryByRole('button', { name: new RegExp(zh.saveConfirmed) })).toBeNull()
  })
  it('derives a title and source when only content is entered', async () => {
    const props = mount()
    create()
    fireEvent.change(screen.getByLabelText(en.text), { target: { value: 'Keep useful details' } })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }))
    await waitFor(() => { expect(props.onCreate).toHaveBeenCalledWith(expect.objectContaining({ title: 'Keep useful details', source: { text: 'Keep useful details', label: en.manualSource } })) })
  })
  it('can retry a review list read and adopt a saved practice whose current revision awaits approval', () => {
    const props = mount(en, { catalog: null, error: 'error.generic' })
    fireEvent.click(screen.getByRole('button', { name: en['tab.review'] }))
    expect(screen.getByRole('alert').textContent).toBe(en['error.generic'])
    fireEvent.click(screen.getByRole('button', { name: en.refresh }))
    expect(props.onRefresh).toHaveBeenCalledOnce()
    const practice = entry({ kind: 'method' })
    act(() => { props.state.set({ ...props.state.getSnapshot(), catalog: { ...empty, entries: [practice] }, error: null }) })
    fireEvent.click(screen.getByRole('button', { name: /Tea preference/ }))
    fireEvent.click(screen.getByRole('button', { name: en.adopt }))
    expect(props.onEdit).toHaveBeenCalledWith({ action: 'confirm', id: practice.id, ifVersion: practice.version })
  })
  it('opens read-only details and keeps confirmation separate from unsaved edits', async () => {
    const props = mount(en, { catalog: { ...empty, entries: [entry({ status: 'candidate' })] } })
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: /Tea preference/ }))
    const detail = screen.getByRole('complementary', { name: en.memoryDetails })
    expect(within(detail).queryByRole('textbox')).toBeNull()
    fireEvent.click(within(detail).getByRole('button', { name: en.edit }))
    fireEvent.change(screen.getByLabelText(en.text), { target: { value: 'Corrected tea preference' } })
    expect(screen.queryByRole('button', { name: en.confirm })).toBeNull()
    expect(props.onEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(en.revise) }))
    await waitFor(() => { expect(screen.getByRole('complementary', { name: en.memoryDetails })).toBeDefined() })
    fireEvent.click(screen.getByRole('button', { name: en.confirm }))
    expect(props.onEdit.mock.calls[0]?.[0]).toMatchObject({ action: 'revise', ifVersion: 'v1', text: 'Corrected tea preference' })
    expect(props.onEdit.mock.calls[1]?.[0]).toMatchObject({ action: 'confirm', ifVersion: 'v2' })
  })
  it('protects a dirty draft when returning to browsing', () => {
    mount()
    create()
    fireEvent.change(screen.getByLabelText(en.text), { target: { value: 'Unsaved draft' } })
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(screen.getByRole('dialog', { name: en.discardTitle })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.keepEditing }))
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.text }).value).toBe('Unsaved draft')
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    fireEvent.click(screen.getByRole('button', { name: en.discard }))
    expect(screen.queryByRole('textbox', { name: en.text })).toBeNull()
  })
  it('keeps a rejected save editable and reports the conflict beside the draft', async () => {
    mount(en, {}, false)
    create()
    fireEvent.change(screen.getByLabelText(en.text), { target: { value: 'Retained revision' } })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(en.saveConfirmed) }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe(en['error.conflict']) })
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.text }).value).toBe('Retained revision')
  })
  it('checks a stored structured plan using a configured model without adopting it', async () => {
    const props = mount(en, { catalog: { ...empty, entries: [entry({ kind: 'method', methodPlan: plan, status: 'candidate' })] } })
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: /Tea preference/ }))
    expect(screen.getByRole('button', { name: en.adopt })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    fireEvent.click(screen.getByRole('button', { name: en['practice.advanced'] }))
    expect(props.onLoadModels).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('combobox', { name: en.model }))
    fireEvent.click(screen.getByRole('option', { name: 'Configured / Review' }))
    fireEvent.click(screen.getByRole('button', { name: en.validate }))
    await waitFor(() => { expect(props.onValidate).toHaveBeenCalledWith({ id: 'memory', ifVersion: 'v1', format: 'json', provider: 'configured', model: 'review-model' }) })
    expect(props.onEdit).not.toHaveBeenCalled()
  })
  it('keeps the edited plan version when another client refreshes a newer method', async () => {
    const original = entry({ kind: 'method', methodPlan: plan, status: 'candidate' })
    const props = mount(en, { catalog: { ...empty, entries: [original] } })
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: /Tea preference/ }))
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    fireEvent.click(screen.getByRole('button', { name: en['practice.advanced'] }))
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    fireEvent.change(screen.getByLabelText(en.methodPurpose), { target: { value: 'My draft purpose' } })
    act(() => { props.state.set({ ...props.state.getSnapshot(), catalog: { ...empty,
      entries: [{ ...original, version: 'other-client-v2', revision: 2, methodPlan: { ...plan, task: 'Other client task' } }] } }) })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(en.revise) }))
    await waitFor(() => { expect(props.onEdit.mock.calls[0]?.[0]).toMatchObject({ ifVersion: 'v1',
      methodPlan: { purpose: 'My draft purpose', task: plan.task } }) })
  })
  it('restores the one-sentence instruction and edited preview after switching away from the main panel', () => {
    const props = mount(en, { catalog: { ...empty, entries: [entry({ kind: 'method', methodPlan: plan, status: 'candidate' })] } })
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: /Tea preference/ }))
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    fireEvent.click(screen.getByRole('button', { name: en['practice.advanced'] }))
    fireEvent.change(screen.getByLabelText(en.methodInstruction), { target: { value: 'Retained one-sentence instruction' } })
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    fireEvent.change(screen.getByLabelText(en.methodPurpose), { target: { value: 'Retained preview edits' } })
    props.unmount()
    props.mountAgain()
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.methodInstruction }).value).toBe('Retained one-sentence instruction')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.methodPurpose }).value).toBe('Retained preview edits')
    expect(props.onPrepare).not.toHaveBeenCalled()
    expect(props.onEdit).not.toHaveBeenCalled()
  })
  it('reports failed catalog lookups without claiming that no models are configured', () => {
    mount(en, { catalog: { ...empty, entries: [entry({ kind: 'method' })] } }, true, { status: 'ready', partial: true, items: [] })
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: /Tea preference/ }))
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    fireEvent.click(screen.getByRole('button', { name: en['practice.advanced'] }))
    expect(screen.getByRole('alert').textContent).toBe(en.modelCatalogFailed)
    expect(screen.queryByText(en.noModels)).toBeNull()
    expect(screen.getByRole('button', { name: en.prepareMethod }).hasAttribute('disabled')).toBe(true)
  })
  it('protects an unfinished instruction when returning to the method', () => {
    const props = mount(en, { catalog: { ...empty, entries: [entry({ kind: 'method' })] } })
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: /Tea preference/ }))
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    fireEvent.click(screen.getByRole('button', { name: en['practice.advanced'] }))
    fireEvent.change(screen.getByLabelText(en.methodInstruction), { target: { value: 'Unsubmitted instruction' } })
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(screen.getByRole('dialog', { name: en.discardTitle })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.discard }))
    expect(screen.getByRole('complementary', { name: en.memoryDetails })).toBeDefined()
    expect(props.onValidate).not.toHaveBeenCalled()
  })
  it('keeps aliases as items and submits the last unadded alias', async () => {
    const props = mount()
    fireEvent.click(screen.getByRole('button', { name: en['tab.entities'] }))
    fireEvent.click(screen.getByRole('button', { name: en.addEntity }))
    fireEvent.change(screen.getByLabelText(en.entityName), { target: { value: 'Atlas' } })
    fireEvent.change(screen.getByLabelText(en.entityAliases), { target: { value: 'one,two' } })
    fireEvent.click(screen.getByRole('button', { name: en.add }))
    fireEvent.change(screen.getByLabelText(en.entityAliases), { target: { value: 'last' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.addEntity }))
    await waitFor(() => { expect(props.onEntity).toHaveBeenCalledWith(expect.objectContaining({ name: 'Atlas', aliases: ['one,two', 'last'], scope: { kind: 'personal' }, type: 'unclassified' })) })
  })
  it('can reload an unavailable model catalog from entity classification', () => {
    const props = mount(en, { catalog: { ...empty, entities: [
      { id: 'one' as AtlasEntityId, name: 'Atlas', aliases: [], scope: { kind: 'personal' } },
    ] } }, true, { status: 'error', partial: false, items: [] })
    fireEvent.click(screen.getByRole('button', { name: en['tab.entities'] }))
    const panel = within(screen.getByRole('region', { name: en['backfill.title'] }))
    fireEvent.click(panel.getByRole('button', { name: /1 unclassified/ }))
    expect(panel.getByRole('status').textContent).toBe(en.modelCatalogFailed)
    expect(panel.getByRole('button', { name: en['backfill.run'] }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(panel.getByRole('button', { name: en.refresh }))
    expect(props.onLoadModels).toHaveBeenCalledOnce()
    expect(props.onStartClassification).not.toHaveBeenCalled()
  })

  it('resolves relation choices by entity id within the memory scope', async () => {
    const from = 'entity-a' as AtlasEntityId; const to = 'entity-b' as AtlasEntityId
    const props = mount(en, { catalog: { ...empty, entries: [entry({ entities: [from] })], entities: [
      { id: from, name: 'Atlas', aliases: [], scope: { kind: 'personal' } },
      { id: to, name: 'DSH', aliases: [], scope: { kind: 'personal' } },
      { id: 'other' as AtlasEntityId, name: 'Other scope', aliases: [], scope: { kind: 'project', key: '/other' } },
    ] } })
    fireEvent.click(screen.getByRole('button', { name: 'Tea preference' }))
    fireEvent.click(screen.getByRole('button', { name: en.more }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.viewRelations }))
    fireEvent.click(screen.getByRole('button', { name: en.addRelation }))
    expect(screen.queryByRole('option', { name: /^Other scope/u })).toBeNull()
    fireEvent.click(screen.getByRole('combobox', { name: en.to }))
    expect(screen.queryByRole('option', { name: /^Other scope/u })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: `DSH · ${en['entity.type.unclassified']}` }))
    fireEvent.change(screen.getByLabelText(en.relation), { target: { value: 'uses' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.addRelation }))
    await waitFor(() => { expect(props.onRelate).toHaveBeenCalledWith({ from, to, label: 'uses', memoryId: 'memory' }) })
  })
  it('opens the one-sentence method composer and saves the actual AI result as a reviewable candidate', async () => {
    const props = mount(en, {}, true, { status: 'ready', partial: false, selection: { provider: 'configured', model: 'review-model' }, items: [{ provider: 'configured', model: 'review-model', label: 'Configured / Review' }] })
    fireEvent.click(screen.getByRole('button', { name: en.newContent }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.newMethod }))
    expect(screen.getByRole('heading', { name: en.newMethod })).toBeDefined()
    expect(screen.queryByLabelText(en.expected)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: en['practice.advanced'] }))
    fireEvent.change(screen.getByLabelText(en.methodInstruction), { target: { value: 'Classify HTTP errors' } })
    fireEvent.click(screen.getByRole('button', { name: en.prepareMethod }))
    await waitFor(() => { expect(props.onPrepare).toHaveBeenCalledWith(expect.objectContaining({ instruction: 'Classify HTTP errors', provider: 'configured', model: 'review-model', ifVersion: null })) })
    expect(await screen.findByText(plan.task)).toBeDefined()
    expect(screen.getByText(plan.expectedJson)).toBeDefined()
    expect(props.onCreate).not.toHaveBeenCalled()
    expect(props.onValidate).not.toHaveBeenCalled()
    expect(props.onEdit).not.toHaveBeenCalled()
  })
  it('does not select the first catalog model when no explicit default exists', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: en.newContent }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.newMethod }))
    fireEvent.click(screen.getByRole('button', { name: en['practice.advanced'] }))
    fireEvent.change(screen.getByLabelText(en.methodInstruction), { target: { value: 'Classify HTTP errors' } })
    expect(screen.getByRole('button', { name: en.prepareMethod }).hasAttribute('disabled')).toBe(true)
  })
  it('keeps help and long description out of the default browsing surface', () => {
    mount()
    expect(screen.queryByText(en.description)).toBeNull()
    expect(screen.getByRole('button', { name: en.help })).toBeDefined()
    expect(screen.getByRole('button', { name: en.newContent }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: en['tab.methods'] })).toBeNull()
  })

  it('returns from recent changes to the exact fact or method and returns a reviewed proposal to the review list', () => {
    const fact = entry({ status: 'confirmed' })
    const method = entry({ id: 'method' as AtlasMemoryId, title: 'Stored method', kind: 'method', methodPlan: plan })
    const governance: MemoryGovernance = { policyRevision: 1, exclusionRevision: 0, conversationsSince: null, materialsSince: null,
      temporarySessions: [], exclusions: [], batches: [{ id: 'batch' as AtlasLearningBatchId, policyRevision: 1, exclusionRevision: 0,
        scope: { kind: 'personal' }, sources: [{ id: 'source' as AtlasMemorySourceId, version: 'source-v1', kind: 'conversation',
          sessionId: 'session' as SessionId, messageId: 'message' as MessageId, seq: 1 as SessionSeq }], targets: [], status: 'review', at: 1, updatedAt: 1 }],
      learning: { mode: 'review', paused: false,
        conversations: false, materials: false, model: { kind: 'current' } },
      proposals: [{ id: 'proposal' as AtlasMemoryProposalId, batchId: 'batch' as AtlasLearningBatchId,
        change: 'create', kind: 'fact', title: 'Pending fact', text: 'Pending text', scope: { kind: 'personal' },
        citations: [{ sourceId: 'source' as AtlasMemorySourceId, quote: 'A controlled source' }],
        reason: 'Controlled pending proposal', status: 'pending', at: 1 }],
      changes: [fact, method].map(item => ({ id: `receipt-${item.id}` as AtlasMemoryChangeId, entryId: item.id,
        revision: 1, version: item.version, action: 'create', basis: 'explicit', at: 1 })) }
    governance.proposals.push({ ...governance.proposals[0]!, id: 'stale' as AtlasMemoryProposalId, title: 'Stale proposal', status: 'stale' })
    const props = mount(en, { catalog: { ...empty, entries: [fact, method], governance } })
    expect(screen.queryByRole('button', { name: en['changes.title'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: en['changes.title'] }))
    const details = screen.getAllByRole('button', { name: en.viewDetails })
    fireEvent.click(details[0]!)
    expect(screen.getByRole('complementary', { name: en.memoryDetails }).textContent).toContain('Stored method')
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    expect(screen.getByRole('heading', { name: en['kind.method'] })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    fireEvent.click(screen.getByRole('button', { name: /^Pending review/ }))
    fireEvent.click(screen.getByRole('button', { name: en['changes.title'] }))
    fireEvent.click(screen.getAllByRole('button', { name: en.viewDetails })[1]!)
    expect(screen.getByRole('complementary', { name: en.memoryDetails }).textContent).toContain(fact.title)
    fireEvent.click(screen.getByRole('button', { name: en.close }))
    fireEvent.click(screen.getByRole('button', { name: en['review.pendingCount'].replace('{count}', '3') }))
    fireEvent.click(screen.getByRole('button', { name: /Pending fact/ }))
    expect(props.state.getSnapshot().reviewWorkspace).toEqual({ id: 'proposal', draft: null })
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    expect(props.state.getSnapshot().reviewWorkspace).toBeUndefined()
    expect(screen.getByRole('region', { name: en['review.pending'] })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en['tab.memory'] }))
    expect(screen.getByRole('button', { name: fact.title })).toBeDefined()
  })

  it('uses known project and session titles with explicit fallback labels for missing scope names', () => {
    type WorkspaceId = Parameters<Parameters<GlobalStandardProps['useWorkspaces']>[0]>[0]['items'][number]['workspaceId']
    const sessionId = 'session' as SessionId
    const items = [entry({ id: 'project' as AtlasMemoryId, title: 'Project fact', scope: { kind: 'project', key: '/atlas' } }),
      entry({ id: 'missing-project' as AtlasMemoryId, title: 'Missing project fact', scope: { kind: 'project', key: '/missing' } }),
      entry({ id: 'session' as AtlasMemoryId, title: 'Session fact', scope: { kind: 'session', key: sessionId } }),
      entry({ id: 'missing-session' as AtlasMemoryId, title: 'Missing session fact', scope: { kind: 'session', key: 'missing' as SessionId } })]
    mount(en, { catalog: { ...empty, entries: items } }, true, undefined, {
      useWorkspaces: select => select({ items: [{ workspaceId: 'workspace' as WorkspaceId, title: 'Named project', path: '/atlas',
        sessionIds: [], createdAt: '', updatedAt: '' }], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }),
      useSessions: select => select({ ids: [sessionId], byId: { [sessionId]: { id: sessionId, title: 'Named discussion', displayTitle: 'Named discussion',
        running: false, retainedBy: {}, blank: false, updatedAt: 1 } }, phase: 'ready', projectionsBySession: {} }),
    })
    for (const [title, label] of [['Project fact', 'Named project'], ['Missing project fact', en['scope.project']],
      ['Session fact', 'Named discussion'], ['Missing session fact', en['scope.session']]] as const) {
      fireEvent.click(screen.getByRole('button', { name: title }))
      expect(screen.getByRole('complementary', { name: en.memoryDetails }).textContent).toContain(label)
      fireEvent.click(screen.getByRole('button', { name: en.close }))
    }
  })

  it('shows catalog failures while browsing and preserves the same error in a new editor', () => {
    mount(en, { catalog: null, error: 'error.generic' })
    expect(screen.getByRole('alert').textContent).toBe(en['error.generic'])
    create()
    expect(screen.getByRole('alert').textContent).toBe(en['error.generic'])
  })

  it('retains an editing snapshot during a catalog failure and displays the current error without claiming empty references', () => {
    const current = entry()
    const props = mount(en, { catalog: { ...empty, entries: [current] } })
    fireEvent.click(screen.getByRole('button', { name: current.title }))
    fireEvent.click(screen.getByRole('button', { name: en.edit }))
    act(() => { props.state.set({ ...props.state.getSnapshot(), catalog: null, error: 'error.generic' }) })
    expect(screen.getByRole('alert').textContent).toBe(en['error.generic'])
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.text }).value).toBe(current.text)
  })

  it('shows failures inside a method workspace and preserves a restored review while its collection is not selected', () => {
    const props = mount(en, { error: 'error.generic' })
    fireEvent.click(screen.getByRole('button', { name: en.newContent }))
    fireEvent.click(screen.getByRole('menuitem', { name: en.newMethod }))
    expect(screen.getByRole('alert').textContent).toBe(en['error.generic'])
    fireEvent.click(screen.getByRole('button', { name: en.back }))
    const proposal = { id: 'restored' as AtlasMemoryProposalId, batchId: 'missing' as AtlasLearningBatchId,
      change: 'create' as const, kind: 'fact' as const, title: 'Restored review', text: 'Proposal text', scope: { kind: 'personal' as const },
      citations: [{ sourceId: 'source' as AtlasMemorySourceId, quote: 'Saved source' }], reason: 'Explicit source', status: 'stale' as const, at: 1 }
    const governance: MemoryGovernance = { policyRevision: 1, exclusionRevision: 0, conversationsSince: null, materialsSince: null,
      learning: { mode: 'manual', paused: false, conversations: false, materials: false, model: { kind: 'current' } },
      temporarySessions: [], batches: [], changes: [], exclusions: [], proposals: [proposal] }
    act(() => {
      props.state.set({ ...props.state.getSnapshot(), catalog: { ...empty, governance },
        reviewWorkspace: { id: proposal.id, draft: null }, error: 'error.generic' })
    })
    expect(screen.getByRole('region', { name: en['review.title'] })).toBeDefined()
    expect(screen.getByRole('alert').textContent).toBe(en['error.generic'])
  })
})
