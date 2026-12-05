// @vitest-environment jsdom
/** 学习许可、临时会话、提案版本与回执撤销使用真实领域值。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { FactoryComponentPropsOf, GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type {
  AtlasLearningBatchId, AtlasMemoryChangeId, AtlasMemoryId, AtlasMemoryMaterialId, AtlasMemoryProposalId, AtlasMemorySourceId,
  MemoryEntry, MemoryGovernance, MemorySnapshot,
} from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryView } from '../src/client/controller.ts'
import type { MemoryModelChoices } from '../src/client/model-choices.ts'
import { MemoryPreferences } from '../src/client/Preferences.tsx'
import { SessionMemoryControl } from '../src/client/SessionMemoryControl.tsx'
import { reviewList } from '../src/client/review-list.ts'
import { GovernanceView } from '../src/client/GovernanceView.tsx'
import { en } from '../src/client/locales.ts'
import { sessionProps } from './session-props.ts'

afterEach(cleanup)
const sessionId = 'session' as SessionId
const entry: MemoryEntry = {
  id: 'knowledge' as AtlasMemoryId, title: 'Tea', text: 'Choose black tea', kind: 'profile', scope: { kind: 'personal' },
  source: { label: 'User', text: 'Black tea' }, version: 'v1', revision: 1, status: 'confirmed', enabled: true,
  history: [], entities: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1,
}
function catalog(): MemorySnapshot {
  const governance: MemoryGovernance = { policyRevision: 3, exclusionRevision: 0,
    learning: { mode: 'manual', paused: false, conversations: false, materials: false, model: { kind: 'current' } },
    conversationsSince: null, materialsSince: null, temporarySessions: [], exclusions: [], changes: [],
    batches: [{ id: 'batch' as AtlasLearningBatchId, policyRevision: 3, exclusionRevision: 0, scope: { kind: 'personal' },
      sources: [{ id: 'source' as AtlasMemorySourceId, version: 'source-v1', kind: 'conversation', sessionId,
        messageId: 'message' as MessageId, seq: 1 as SessionSeq }], targets: [{ id: entry.id, version: 'v1' }],
      status: 'review', at: 1, updatedAt: 1 }],
    proposals: [{ id: 'proposal' as AtlasMemoryProposalId, batchId: 'batch' as AtlasLearningBatchId, change: 'revise',
      targetId: entry.id, ifVersion: 'v1', kind: 'profile', title: 'Tea', text: 'Choose green tea',
      scope: { kind: 'personal' }, citations: [{ sourceId: 'source' as AtlasMemorySourceId, quote: 'I now prefer green tea.' }],
      reason: 'The user corrected a preference.', status: 'pending', at: 1 }],
  }
  return { revision: 1, entries: [entry], entities: [], relations: [], controls: { recall: true, capture: true, sessions: {} }, governance }
}
function view(snapshot: MemorySnapshot): MemoryView {
  return { catalog: snapshot, graphQuery: { scope: { kind: 'personal' }, includeCandidates: false }, graph: null,
    graphLoading: false, loading: false, busy: false, error: null, saved: false }
}
function preferences(snapshot = catalog(), initial: Partial<MemoryView> = {}, models: MemoryModelChoices = {
  status: 'ready', partial: false, items: [{ provider: 'provider', model: 'model', label: 'Dedicated model' }],
}, retained = true) {
  const onLearning = vi.fn(async () => true)
  const onControls = vi.fn(async () => true)
  const onRefresh = vi.fn(async () => {})
  const onLoadModels = vi.fn(async () => {})
  const onRetrievalStatus = vi.fn(async () => {})
  const onRebuildIndex = vi.fn(async () => {})
  render(<MemoryPreferences {...({} as GlobalStandardProps)} close={vi.fn()} openModels={vi.fn()} t={makeTranslate(en)}
    useMemory={select => select({ ...view(snapshot), ...initial })}
    useModels={select => select(models)}
    useLearning={select => select({ status: null, reading: false, busy: false, error: null })}
    useEmbedding={select => select({ status: null, credentialConfigured: null, busy: false, testing: false, failed: false, notice: null })}
    useEmbeddingIndex={select => select({ scope: { kind: 'personal' }, settingsRevision: null, status: null, otherScope: null,
      reading: false, working: false, error: null })}
    selectEmbeddingIndexScope={vi.fn()} readEmbeddingIndex={vi.fn(async () => {})} startEmbeddingIndex={vi.fn(async () => {})}
    cancelEmbeddingIndex={vi.fn(async () => {})} renderFactorySlot={() => null}
    useSessions={select => select({ ids: [sessionId], byId: { [sessionId]: { id: sessionId, title: 'Current', displayTitle: 'Current',
      running: false, retainedBy: retained ? { mainView: 1 } : {}, blank: false, updatedAt: 1 } }, phase: 'ready', projectionsBySession: {} })}
    onReadLearning={vi.fn(async () => {})} onCancelLearning={vi.fn(async () => {})} onRetryLearning={vi.fn(async () => {})}
    onRetrievalStatus={onRetrievalStatus} onRebuildIndex={onRebuildIndex}
    onLearning={onLearning} onControls={onControls} onRefresh={onRefresh} onLoadModels={onLoadModels} />)
  return { onLearning, onControls, onRefresh, onLoadModels, onRetrievalStatus, onRebuildIndex }
}

it('saves source permission with the observed policy revision without changing learning mode', () => {
  preferences()
  expect(screen.queryByRole('checkbox', { name: en['learning.conversations'] })).toBeNull()
  cleanup()
  const snapshot = catalog()
  snapshot.governance!.learning.mode = 'review'
  const props = preferences(snapshot)
  expect(props.onLearning).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: en['learning.conversations'] }))
  expect(props.onLearning).toHaveBeenCalledWith({ ifPolicyRevision: 3,
    value: { mode: 'review', paused: false, conversations: true, materials: false, model: { kind: 'current' } } })
  expect(props.onControls).not.toHaveBeenCalled()
})

it('uses the native configured route as a dedicated learning model', () => {
  const { onLearning } = preferences()
  fireEvent.click(screen.getByRole('combobox', { name: en['learning.model'] }))
  fireEvent.click(screen.getByRole('option', { name: 'Dedicated model' }))
  expect(onLearning).toHaveBeenCalledWith({ ifPolicyRevision: 3, value: {
    mode: 'manual', paused: false, conversations: false, materials: false,
    model: { kind: 'specific', provider: 'provider', model: 'model' },
  } })
})

it('does not display invented manual policy while governance could not be read', () => {
  const snapshot = catalog()
  delete snapshot.governance
  const { onLearning } = preferences(snapshot)
  expect(screen.getByText(en['learning.unavailable'])).toBeDefined()
  expect(screen.queryByRole('combobox', { name: en['learning.mode'] })).toBeNull()
  expect(onLearning).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByText(en['learning.unavailable'])).getByRole('button', { name: en.refresh }))
})

it('updates pause, mode, material permission and recall independently and refreshes local index status', async () => {
  const snapshot = catalog()
  snapshot.governance!.learning.mode = 'review'
  const props = preferences(snapshot, { retrieval: { state: 'ready', revision: 1, indexedEntries: 2, cachedVectors: 1, error: null },
    error: 'error.generic' }, { status: 'error', partial: true, items: [] })
  fireEvent.click(screen.getByRole('combobox', { name: en['learning.mode'] }))
  fireEvent.click(screen.getByRole('option', { name: en['learning.mode.automatic'] }))
  expect(props.onLearning).toHaveBeenLastCalledWith({ ifPolicyRevision: 3,
    value: { ...snapshot.governance!.learning, mode: 'automatic' } })
  fireEvent.click(screen.getByRole('button', { name: en['learning.pause'] }))
  expect(props.onLearning).toHaveBeenLastCalledWith({ ifPolicyRevision: 3,
    value: { ...snapshot.governance!.learning, paused: true } })
  fireEvent.click(screen.getByRole('checkbox', { name: en['learning.materials'] }))
  expect(props.onLearning).toHaveBeenLastCalledWith({ ifPolicyRevision: 3,
    value: { ...snapshot.governance!.learning, materials: true } })
  fireEvent.click(screen.getByRole('checkbox', { name: en.recall }))
  expect(props.onControls).toHaveBeenCalledWith({ ifRevision: 1, value: { ...snapshot.controls, recall: false } })
  const index = screen.getByRole('region', { name: en['retrieval.title'] })
  expect(within(index).getByRole('status').textContent).toContain(en['retrieval.state.ready'])
  expect(within(index).getByRole('status').textContent).toContain('1 cached vectors at last refresh')
  await expect(`${within(index).getByRole('status').textContent}\n`).toMatchFileSnapshot('./expected/retrieval-status.expected.txt')
  fireEvent.click(within(index).getByRole('button', { name: en['retrieval.rebuild'] }))
  fireEvent.click(within(index).getByRole('button', { name: en.refresh }))
  expect(props.onRebuildIndex).toHaveBeenCalledOnce()
  expect(props.onRetrievalStatus).toHaveBeenCalledOnce()
  const alerts = screen.getAllByRole('alert')
  fireEvent.click(within(alerts.find(node => node.textContent?.includes(en['error.generic']))!).getByRole('button', { name: en.refresh }))
  expect(props.onRefresh).toHaveBeenCalledOnce()
  const modelHint = alerts.find(node => node.textContent?.includes(en.modelCatalogFailed))!
  fireEvent.click(within(modelHint).getByRole('button', { name: en.refresh }))
  expect(props.onLoadModels).toHaveBeenCalledOnce()
})

it('withdraws the previous ready status when the index refresh fails', () => {
  preferences(catalog(), { retrieval: { state: 'ready', revision: 1, indexedEntries: 2, cachedVectors: 1, error: null }, retrievalFailed: true })
  const index = screen.getByRole('region', { name: en['retrieval.title'] })
  expect(within(index).getByRole('status').textContent).toBe(en['retrieval.unavailable'])
  expect(within(index).queryByText(en['retrieval.state.ready'])).toBeNull()
})

it('keeps a missing dedicated model visible and allows choosing the current route', () => {
  const snapshot = catalog()
  snapshot.governance!.learning.model = { kind: 'specific', provider: 'missing', model: 'removed' }
  const { onLearning } = preferences(snapshot, { busy: true, retrievalLoading: true }, { status: 'loading', partial: false, items: [] })
  expect(screen.getByRole('combobox', { name: en['learning.model'] }).textContent).toContain(en['learning.modelUnavailable'])
  expect(screen.getByRole('checkbox', { name: en.recall }).hasAttribute('disabled')).toBe(true)
  expect(onLearning).not.toHaveBeenCalled()
  cleanup()
  const available = preferences(snapshot)
  fireEvent.click(screen.getByRole('combobox', { name: en['learning.model'] }))
  fireEvent.click(screen.getByRole('option', { name: en['learning.modelUnavailable'] }))
  expect(available.onLearning).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('combobox', { name: en['learning.model'] }))
  fireEvent.click(screen.getByRole('option', { name: en['learning.currentModel'] }))
  expect(available.onLearning).toHaveBeenCalledWith({ ifPolicyRevision: 3,
    value: { ...snapshot.governance!.learning, model: { kind: 'current' } } })
})

it('shows an unknown library without claiming saved recall or allowing controls writes', () => {
  preferences(catalog(), { catalog: null })
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: en.recall }).checked).toBe(false)
  expect(screen.getByRole('checkbox', { name: en.recall }).hasAttribute('disabled')).toBe(true)
})

it('does not infer a current conversation from a session without a main-view lease', () => {
  preferences(catalog(), {}, undefined, false)
  expect(screen.getByRole('checkbox', { name: en.recall }).hasAttribute('disabled')).toBe(false)
})

it('sets temporary conversation atomically through the Host and waits for its readback', () => {
  const snapshot = catalog()
  const onTemporary = vi.fn(async () => true)
  render(<SessionMemoryControl {...({} as GlobalStandardProps)} {...sessionProps} sessionId={sessionId}
    t={makeTranslate(en)} useMemory={select => select(view(snapshot))}
    useLearning={select => select({ status: null, reading: false, busy: false, error: null })}
    useModels={select => select({ status: 'idle', partial: false, items: [] })} onTemporary={onTemporary} />)
  const button = screen.getByRole('button', { name: en['temporary.title'] })
  fireEvent.click(button)
  expect(onTemporary).toHaveBeenCalledWith({ sessionId, temporary: true, ifPolicyRevision: 3 })
  expect(button.getAttribute('aria-pressed')).toBe('false')
})

it('can leave confirmed temporary mode and disables the button while governance is unavailable or busy', () => {
  const snapshot = catalog()
  snapshot.governance!.temporarySessions = [sessionId]
  let state = view(snapshot)
  const onTemporary = vi.fn(async () => true)
  const props = { ...({} as GlobalStandardProps), ...sessionProps, sessionId, t: makeTranslate(en),
    useMemory: (select => select(state)) as Parameters<typeof SessionMemoryControl>[0]['useMemory'],
    useLearning: (select => select({ status: null, reading: false, busy: false, error: null })) as Parameters<typeof SessionMemoryControl>[0]['useLearning'],
    useModels: (select => select({ status: 'idle', partial: false, items: [] })) as Parameters<typeof SessionMemoryControl>[0]['useModels'], onTemporary }
  const rendered = render(<SessionMemoryControl {...props} />)
  fireEvent.click(screen.getByRole('button', { name: en['temporary.title'] }))
  expect(onTemporary).toHaveBeenCalledWith({ sessionId, temporary: false, ifPolicyRevision: 3 })
  state = { ...state, catalog: null }
  rendered.rerender(<SessionMemoryControl {...props} />)
  expect(screen.getByRole('button', { name: en['temporary.title'] }).hasAttribute('disabled')).toBe(true)
  state = { ...state, catalog: snapshot, busy: true }
  rendered.rerender(<SessionMemoryControl {...props} />)
  expect(screen.getByRole('button', { name: en['temporary.title'] }).hasAttribute('disabled')).toBe(true)
})

function governance(snapshot: MemorySnapshot, section: 'pending' | 'changes', selected = false) {
  const actions = { onEdit: vi.fn(async () => true), onReview: vi.fn(async () => false), onReviewWorkspace: vi.fn(), onOpenSource: vi.fn() }
  const props = { catalog: snapshot, pending: reviewList(snapshot), section, workspace: selected ? {
    id: 'proposal' as AtlasMemoryProposalId, draft: null,
  } : undefined, actions, busy: false, error: null, onClose: vi.fn(), onViewMemory: vi.fn(),
  scopeName: () => 'Personal', sessionName: () => 'Tea discussion', renderFactorySlot: () => null, t: makeTranslate(en) }
  const rendered = render(<GovernanceView {...props} />)
  return { ...actions, props, rendered }
}

it('compares the exact proposal target and submits the observed policy generation', () => {
  const snapshot = catalog()
  const actions = governance(snapshot, 'pending', true)
  expect(screen.getByText('Choose black tea')).toBeDefined()
  expect(screen.getByText('Choose green tea')).toBeDefined()
  expect(screen.getByText('Tea discussion')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['source.openMessage'] }))
  expect(actions.onOpenSource).toHaveBeenCalledWith(snapshot.governance!.batches[0]!.sources[0])
  fireEvent.click(screen.getByRole('button', { name: en['review.accept'] }))
  expect(actions.onReview).toHaveBeenCalledWith({ id: 'proposal', ifPolicyRevision: 3, action: 'accept',
    revision: { title: 'Tea', text: 'Choose green tea', scope: { kind: 'personal' } }, entitySelections: [] })
})

it('asks for an ambiguous changeover time and submits only a time inside the previous period', () => {
  const snapshot = catalog()
  snapshot.entries = [{ ...entry, kind: 'fact', validFrom: Date.parse('2025-01-01T00:00') }]
  const proposal = snapshot.governance!.proposals[0]!
  proposal.kind = 'fact'; proposal.effectiveDate = null
  const actions = governance(snapshot, 'pending', true)
  const confirm = screen.getByRole('button', { name: en['review.accept'] })
  const field = screen.getByLabelText(en['review.effectiveFrom'])
  expect(confirm.hasAttribute('disabled')).toBe(true)
  fireEvent.change(field, { target: { value: '2024-12-31T23:59' } })
  expect(confirm.hasAttribute('disabled')).toBe(true)
  fireEvent.change(field, { target: { value: '2025-06-01T09:30' } })
  fireEvent.click(confirm)
  expect(actions.onReview).toHaveBeenCalledWith(expect.objectContaining({ id: proposal.id, effectiveFrom: Date.parse('2025-06-01T09:30') }))
})

it('keeps a proposal visible but prevents acceptance after its target changes', () => {
  const snapshot = catalog()
  snapshot.entries[0] = { ...entry, version: 'v2', text: 'A newer correction' }
  governance(snapshot, 'pending', true)
  expect(screen.getByText(en['review.beforeUnavailable'])).toBeDefined()
  expect(screen.queryByText('A newer correction')).toBeNull()
  expect(screen.getByRole('button', { name: en['review.accept'] }).hasAttribute('disabled')).toBe(true)
})

it('only offers undo for an unchanged receipt version and never for forgotten text', () => {
  const snapshot = catalog()
  snapshot.governance!.changes = [
    { id: 'old' as AtlasMemoryChangeId, entryId: entry.id, revision: 1, version: 'old', action: 'revise', basis: 'review',
      at: 1, undo: { action: 'rollback', revision: 1 } },
    { id: 'latest' as AtlasMemoryChangeId, entryId: entry.id, revision: 1, version: 'v1', action: 'disable', basis: 'explicit',
      at: 2, undo: { action: 'enable' } },
    { id: 'forgotten' as AtlasMemoryChangeId, entryId: 'gone' as AtlasMemoryId, revision: 1, version: 'forgotten',
      action: 'forget', basis: 'explicit', at: 3 },
  ]
  const actions = governance(snapshot, 'changes')
  expect(screen.getAllByRole('button', { name: en['changes.undo'] })).toHaveLength(1)
  const forgotten = screen.getByText(en['changes.forgotten']).closest('li')!
  expect(within(forgotten).queryByRole('button', { name: en['changes.undo'] })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['changes.undo'] }))
  expect(actions.onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'v1', action: 'enable' })
})

it('paginates pending proposals, opens the selected identity and distinguishes missing workspaces from empty collections', () => {
  const snapshot = catalog()
  const proposal = snapshot.governance!.proposals[0]!
  snapshot.governance!.proposals = Array.from({ length: 24 }, (_, index) => ({ ...proposal,
    id: `proposal-${index}` as AtlasMemoryProposalId, title: index === 0 ? '' : `Proposal ${index}`,
    status: index === 0 ? 'stale' : 'pending' }))
  snapshot.governance!.proposals.push({ ...proposal, id: 'accepted' as AtlasMemoryProposalId, status: 'accepted' })
  const actions = governance(snapshot, 'pending')
  expect(screen.getAllByRole('listitem')).toHaveLength(20)
  fireEvent.click(screen.getByRole('button', { name: en['changes.more'] }))
  expect(screen.getAllByRole('listitem')).toHaveLength(24)
  fireEvent.click(screen.getByRole('button', { name: /Proposal 23/ }))
  expect(actions.onReviewWorkspace).toHaveBeenCalledWith({ id: 'proposal-23', draft: null })
  expect(screen.queryByRole('button', { name: en.back })).toBeNull()
  actions.rendered.rerender(<GovernanceView {...actions.props} workspace={{ id: 'missing' as AtlasMemoryProposalId, draft: null }} />)
  expect(screen.getByRole('status').textContent).toContain(en['review.unavailable'])
  actions.rendered.rerender(<GovernanceView {...actions.props} pending={[]} catalog={{ ...snapshot, governance: {
    ...snapshot.governance!, proposals: [], changes: [],
  } }} />)
  expect(screen.getByText(en['review.empty'])).toBeDefined()
  actions.rendered.rerender(<GovernanceView {...actions.props} section="changes" error={en['error.generic']} />)
  expect(screen.getByText(en['changes.empty'])).toBeDefined()
  expect(screen.getByRole('alert').textContent).toBe(en['error.generic'])
  const without = { ...snapshot }; delete without.governance
  actions.rendered.rerender(<GovernanceView {...actions.props} catalog={without} />)
  expect(screen.getByRole('status').textContent).toBe(en['learning.unavailable'])
})

it('opens current knowledge from a receipt and sends the exact rollback revision while unavailable changes stay unreadable', () => {
  const snapshot = catalog()
  snapshot.governance!.changes = [
    { id: 'rollback' as AtlasMemoryChangeId, entryId: entry.id, version: entry.version, revision: 1, action: 'revise',
      basis: 'explicit', at: 1, undo: { action: 'rollback', revision: 1 } },
    { id: 'missing' as AtlasMemoryChangeId, entryId: 'missing' as AtlasMemoryId, version: 'v1', revision: 1,
      action: 'disable', basis: 'explicit', at: 1 },
  ]
  const actions = governance(snapshot, 'changes')
  fireEvent.click(screen.getByRole('button', { name: en.viewDetails }))
  expect(actions.props.onViewMemory).toHaveBeenCalledWith(entry.id)
  fireEvent.click(screen.getByRole('button', { name: en['changes.undo'] }))
  expect(actions.onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'v1', action: 'rollback', revision: 1 })
  expect(screen.getByText(en['changes.unavailable'])).toBeDefined()
})

it.each(['ignore', 'block-source'] as const)('clears a reviewed workspace only after a successful %s decision', async (action) => {
  const actions = governance(catalog(), 'pending', true)
  fireEvent.click(screen.getByRole('button', { name: en[action === 'ignore' ? 'review.ignore' : 'review.blockSource'] }))
  await waitFor(() => { expect(actions.onReview).toHaveBeenCalledOnce() })
  expect(actions.onReviewWorkspace).not.toHaveBeenCalled()
  actions.onReview.mockResolvedValueOnce(true)
  fireEvent.click(screen.getByRole('button', { name: en[action === 'ignore' ? 'review.ignore' : 'review.blockSource'] }))
  await waitFor(() => { expect(actions.onReviewWorkspace).toHaveBeenCalledWith(undefined) })
  expect(actions.onReview).toHaveBeenCalledWith({ id: 'proposal', ifPolicyRevision: 3, action })
})

it('keeps entity suggestions in the same review and clears selected identities when the draft scope changes', async () => {
  const snapshot = catalog()
  snapshot.governance!.proposals[0] = { ...snapshot.governance!.proposals[0]!, change: 'create',
    entitySuggestions: [{ key: 'entity', name: 'Atlas', type: 'project', description: '', aliases: [],
      sourceId: 'source' as AtlasMemorySourceId, quote: 'Atlas project' }] }
  const onReview = vi.fn(async () => true)
  const changed = vi.fn()
  function Review() {
    const [workspace, setWorkspace] = useState<MemoryView['reviewWorkspace']>({ id: 'proposal' as AtlasMemoryProposalId, draft: null })
    return <GovernanceView catalog={snapshot} pending={reviewList(snapshot)} section="pending" workspace={workspace} actions={{ onReview,
      onEdit: vi.fn(async () => true), onReviewWorkspace: (next) => { changed(next); setWorkspace(next) } }}
    busy={false} error={null} onClose={vi.fn()} onViewMemory={vi.fn()} scopeName={() => 'Personal'} sessionName={() => undefined}
    renderFactorySlot={(_name, input) => <button type="button" onClick={() => {
      (input as Pick<FactoryComponentPropsOf<'atlas.memory.scope'>, 'onChange'>).onChange({ kind: 'project', key: '/next' })
    }}>Change review scope</button>} t={makeTranslate(en)} />
  }
  render(<Review />)
  expect(screen.getByText(en['review.conversationSource'])).toBeDefined()
  fireEvent.click(screen.getByRole('combobox', { name: `${en['entity.references']} · Atlas` }))
  fireEvent.click(screen.getByRole('option', { name: en['entity.newSuggestion'] }))
  expect(changed).toHaveBeenLastCalledWith({ id: 'proposal', draft: null, entitySelections: [{ key: 'entity' }] })
  fireEvent.click(screen.getByRole('button', { name: en['review.adjust'] }))
  fireEvent.click(screen.getByRole('button', { name: 'Change review scope' }))
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ entitySelections: undefined,
    draft: { title: 'Tea', text: 'Choose green tea', scope: { kind: 'project', key: '/next' } } }))
  fireEvent.click(screen.getByRole('textbox', { name: en.titleField }))
  fireEvent.change(screen.getByRole('textbox', { name: en.titleField }), { target: { value: 'Revised proposal' } })
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  fireEvent.click(within(screen.getByRole('dialog', { name: en.discardTitle })).getByRole('button', { name: en.discard }))
  fireEvent.click(screen.getByRole('combobox', { name: `${en['entity.references']} · Atlas` }))
  fireEvent.click(screen.getByRole('option', { name: en['entity.newSuggestion'] }))
  fireEvent.click(screen.getByRole('button', { name: en['review.accept'] }))
  await waitFor(() => { expect(onReview).toHaveBeenCalledWith({ id: 'proposal', ifPolicyRevision: 3, action: 'accept',
    revision: { title: 'Tea', text: 'Choose green tea', scope: { kind: 'personal' } }, entitySelections: [{ key: 'entity' }] }) })
  await waitFor(() => { expect(changed).toHaveBeenLastCalledWith(undefined) })
})

it('selects sourced entities by default and sends an explicit empty selection when the owner skips them', () => {
  const snapshot = catalog()
  snapshot.governance!.proposals[0]!.entitySuggestions = [{ key: 'atlas', name: 'Atlas', type: 'project', aliases: [],
    description: '', sourceId: 'source' as AtlasMemorySourceId, quote: 'Atlas project' }]
  const actions = governance(snapshot, 'pending', true)
  fireEvent.click(screen.getByRole('button', { name: en['review.accept'] }))
  expect(actions.onReview).toHaveBeenLastCalledWith(expect.objectContaining({ entitySelections: [{ key: 'atlas' }] }))
  actions.rendered.rerender(<GovernanceView {...actions.props} workspace={{ id: 'proposal' as AtlasMemoryProposalId,
    draft: null, entitySelections: [] }} />)
  fireEvent.click(screen.getByRole('button', { name: en['review.accept'] }))
  expect(actions.onReview).toHaveBeenLastCalledWith(expect.objectContaining({ entitySelections: [] }))
})

it('labels verified material evidence and rejects a proposal whose cited source cannot be found', () => {
  const snapshot = catalog()
  snapshot.governance!.batches[0]!.sources = [{ id: 'source' as AtlasMemorySourceId, kind: 'material',
    materialId: 'material' as AtlasMemoryMaterialId, version: 'source-v1' }]
  const actions = governance(snapshot, 'pending', true)
  expect(screen.getByText(en['review.materialSource'])).toBeDefined()
  expect(screen.queryByRole('button', { name: en['source.openMessage'] })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.back }))
  expect(actions.onReviewWorkspace).toHaveBeenCalledWith(undefined)
  actions.rendered.rerender(<GovernanceView {...actions.props} catalog={{ ...snapshot, governance: {
    ...snapshot.governance!, batches: [{ ...snapshot.governance!.batches[0]!, sources: [] }],
  } }} />)
  expect(screen.getByText(en['review.sourceUnavailable'])).toBeDefined()
})

it('offers support on a related observed record and lists an identical candidate only once', () => {
  const snapshot = catalog()
  const proposal = snapshot.governance!.proposals[0]!
  proposal.change = 'create'; delete proposal.ifVersion; delete proposal.targetId
  snapshot.entries[0] = { ...entry, status: 'candidate', text: proposal.text }
  expect(reviewList(snapshot).map(row => row.kind)).toEqual(['proposal'])
  const actions = governance(snapshot, 'pending', true)
  fireEvent.click(screen.getByText(en['review.related']))
  fireEvent.click(screen.getByRole('button', { name: en['review.addEvidence'] }))
  expect(actions.onReview).toHaveBeenCalledWith({ id: proposal.id, ifPolicyRevision: 3, action: 'accept',
    supportTarget: { id: entry.id, version: entry.version }, entitySelections: [] })
  proposal.status = 'ignored'
  expect(reviewList(snapshot).map(row => row.kind)).toEqual(['entry'])
})
