// @vitest-environment jsdom
/** 原生工具回执只以持久身份核对当前知识，不从输出文字推断保存。 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ToolCallPhaseProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { AtlasMemoryId, AtlasEntityId, AtlasMemoryChangeId, MemoryEntry, MemoryEntity, MemoryChangeReceipt, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import { MemoryToolView } from '../src/client/MemoryToolView.tsx'
import { en } from '../src/client/locales.ts'
import { sessionProps } from './session-props.ts'

afterEach(cleanup)
const entry: MemoryEntry = { id: 'memory' as AtlasMemoryId, title: 'Tea', text: 'Choose green tea', scope: { kind: 'personal' },
  kind: 'profile', source: { label: 'User', text: 'Green tea' }, version: 'v1', revision: 1, status: 'confirmed', enabled: true,
  history: [], entities: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
const receipt: MemoryChangeReceipt = { id: 'receipt' as AtlasMemoryChangeId, entryId: entry.id, revision: 1,
  version: 'v1', action: 'create', basis: 'explicit', at: 1, undo: { action: 'disable' } }
function useDisclosure() {
  const [expanded, setExpanded] = useState(false)
  return { expanded, setExpanded, toggle: () => { setExpanded(value => !value) } }
}
function mount(current = entry, change = receipt, meta: unknown = { atlasMemoryReceiptId: receipt.id }, resultText = '{"ok":true}', action = 'teach', isError = false, entities: MemoryEntity[] = [], options: {
  phase?: 'preparing' | 'start'
  missingCatalog?: boolean
  noInspect?: boolean
  scopeNames?: boolean
} = {}) {
  const snapshot: MemorySnapshot = { revision: 1, entries: [current], entities, relations: [],
    controls: { recall: true, capture: true, sessions: {} }, governance: {
      policyRevision: 1, exclusionRevision: 0, conversationsSince: null, materialsSince: null, temporarySessions: [],
      learning: { mode: 'manual', paused: false, conversations: false, materials: false, model: { kind: 'current' } },
      proposals: [], batches: [], exclusions: [], changes: [change],
    } }
  const block: ToolResultNode = { kind: 'tool-result', seq: 1, time: 1, callId: 'call', name: 'atlas_memory',
    args: PartialArguments.fromObject({ action }), call: { name: 'atlas_memory', argsRaw: JSON.stringify({ action }) }, callTime: 1,
    content: [{ type: 'text', text: resultText }], isError, meta, subCalls: [] }
  const onEdit = vi.fn(async () => true)
  const inspect = vi.fn()
  const phase: ToolCallPhaseProps = options.phase === undefined ? { phase: 'result', block } :
    options.phase === 'preparing' ? { phase: 'preparing', block: { phase: 'preparing', callId: 'call', name: 'atlas_memory',
      turn: 1, step: 1, time: 1, subCalls: [], args: new PartialArguments() } } :
      { phase: 'start', block: { phase: 'start', callId: 'call', name: 'atlas_memory', turn: 1, step: 1, time: 1,
        subCalls: [], args: PartialArguments.fromObject({ action }), argsRaw: JSON.stringify({ action }) } }
  type WorkspaceId = Parameters<Parameters<GlobalStandardProps['useWorkspaces']>[0]>[0]['items'][number]['workspaceId']
  render(<MemoryToolView {...({} as GlobalStandardProps)} {...sessionProps} sessionId={'session' as SessionId}
    {...phase} toolName="atlas_memory" callId="call" useDisclosure={useDisclosure} inspect={options.noInspect ? undefined : inspect}
    openFile={vi.fn()} loadImage={vi.fn(async () => { throw new Error('Unused image loader') })}
    useMemory={select => select({ catalog: options.missingCatalog ? null : snapshot, graphQuery: { scope: { kind: 'personal' }, includeCandidates: false },
      graph: null, graphLoading: false, loading: false, busy: false, error: null, saved: false })}
    useModels={select => select({ status: 'idle', partial: false, items: [] })}
    useLearning={select => select({ status: null, reading: false, busy: false, error: null })}
    useSessions={select => select({ ids: [], byId: options.scopeNames ? { ['session' as SessionId]: { id: 'session' as SessionId,
      title: 'Named conversation', displayTitle: 'Named conversation', running: false, retainedBy: {}, blank: false, updatedAt: 1 } } : {},
    phase: 'ready', projectionsBySession: {} })}
    useWorkspaces={select => select({ items: options.scopeNames ? [{ workspaceId: 'other' as WorkspaceId, title: 'Other', path: '/other',
      sessionIds: [], createdAt: '', updatedAt: '' }, { workspaceId: 'project' as WorkspaceId, title: 'Named project', path: '/atlas',
      sessionIds: [], createdAt: '', updatedAt: '' }] : [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null })}
    onEdit={onEdit} t={makeTranslate(en)} />)
  return { onEdit, inspect }
}

it('views knowledge inside the tool row and undoes only its exact saved version', () => {
  const { onEdit } = mount()
  expect(screen.queryByText(entry.text)).toBeNull()
  expect(onEdit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Added/ }))
  expect(screen.getByText(entry.text)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en['changes.undo'] }))
  expect(onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: 'v1', action: 'disable' })
})

it('shows the current knowledge explicitly after a later edit and omits undo', () => {
  mount({ ...entry, text: 'A later correction', version: 'v2' })
  expect(screen.queryByRole('button', { name: en['changes.undo'] })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Added/ }))
  expect(screen.getByText(en['receipt.changed'])).toBeDefined()
  expect(screen.getByText('A later correction')).toBeDefined()
  expect(screen.queryByText(entry.text)).toBeNull()
})

it('explains forgetting without raw payloads or restoration and keeps trajectory inspection available', () => {
  const { inspect } = mount({ ...entry, text: '', title: '', status: 'forgotten' },
    { ...receipt, action: 'forget', undo: undefined }, { atlasMemoryReceiptId: receipt.id },
    '{"ok":true,"receipt":{"id":"internal-receipt-id","entryId":"forgotten-id"}}', 'forget')
  expect(screen.queryByRole('button', { name: en['changes.undo'] })).toBeNull()
  expect(screen.queryByText(entry.text)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Forgotten/ }))
  expect(screen.getByText(en['receipt.forgotten'])).toBeDefined()
  expect(screen.queryByText(/internal-receipt-id|forgotten-id|"action"/)).toBeNull()
  expect(document.querySelector('details')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en['receipt.inspect'] }))
  expect(inspect).toHaveBeenCalledOnce()
})

it('does not infer a write from the successful output when receipt metadata is missing', () => {
  mount(entry, receipt, { atlasMemoryReceiptId: 7 })
  expect(screen.queryByRole('button', { name: en['changes.undo'] })).toBeNull()
  expect(screen.getByText(en['receipt.completed'])).toBeDefined()
})

it('shows a localized business refusal without pretending that knowledge was saved', () => {
  mount(entry, receipt, { atlasMemoryErrorCode: 'temporary' }, '{"ok":false,"code":"temporary"}')
  expect(screen.getByText(en['error.temporary'])).toBeDefined()
  expect(screen.queryByRole('button', { name: en['changes.undo'] })).toBeNull()
  expect(screen.queryByText(en.saved)).toBeNull()
})

it('asks for the knowledge target when forgetting needs clarification', () => {
  mount(entry, receipt, { atlasMemoryErrorCode: 'authorization-required' }, '{"ok":false}', 'forget')
  expect(screen.getByText(en['receipt.clarifyForget'])).toBeDefined()
  expect(screen.queryByText(en['error.authorization-required'])).toBeNull()
})

it('keeps a failed call from showing a successful receipt or undo', () => {
  mount(entry, receipt, { atlasMemoryReceiptId: receipt.id }, '{"ok":true}', 'teach', true)
  expect(screen.getByText(en['receipt.failed'])).toBeDefined()
  expect(screen.queryByText(en['changes.action.create'])).toBeNull()
  expect(screen.queryByRole('button', { name: en['changes.undo'] })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Failed/ }))
  expect(screen.queryByText(entry.text)).toBeNull()
})

it.each(['entities', 'entity-create', 'entity'])('renders the current entity for %s without exposing result JSON', (action) => {
  const entity: MemoryEntity = { id: 'entity' as AtlasEntityId, name: 'Atlas', aliases: ['A'], type: 'project',
    description: 'Current description', scope: { kind: 'personal' } }
  mount(entry, receipt, { atlasMemoryEntityIds: ['entity'] }, '{"name":"Stale description","id":"entity"}', action, false, [entity])
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en['entity.tool.title']) }))
  expect(screen.getByText('Atlas · Project · Current description')).toBeDefined()
  expect(screen.queryByText(/Stale description/)).toBeNull()
  expect(screen.queryByText(entry.text)).toBeNull()
  expect(screen.queryByRole('button', { name: en['changes.undo'] })).toBeNull()
})

it('keeps entity business refusals localized without displaying a successful entity', () => {
  mount(entry, receipt, { atlasMemoryEntityIds: ['entity'], atlasMemoryErrorCode: 'conflict' }, '{"ok":false}', 'entity')
  expect(screen.getByText(en['error.conflict'])).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en['entity.tool.title']) }))
  expect(screen.queryByText('Atlas')).toBeNull()
})

it.each(['correct', 'scope', 'disable', 'enable', 'teach'])('explains the authorization required for %s', (action) => {
  mount(entry, receipt, { atlasMemoryErrorCode: 'authorization-required' }, '{"ok":false}', action)
  expect(screen.getByText(en[action === 'correct' ? 'receipt.clarifyCorrect' : action === 'scope' ? 'receipt.clarifyScope' :
    action === 'disable' || action === 'enable' ? 'receipt.clarifyEnabled' : 'error.authorization-required'])).toBeDefined()
})

it.each(['preparing', 'start'] as const)('keeps an unsettled %s call distinct from a saved receipt', (phase) => {
  mount(entry, receipt, null, '', 'teach', false, [], { phase, missingCatalog: true, noInspect: true })
  expect(screen.getAllByText(en['receipt.running']).length).toBeGreaterThan(0)
  expect(screen.queryByRole('button', { name: en['changes.undo'] })).toBeNull()
})

it('identifies a running entity search before its result arrives', () => {
  mount(entry, receipt, null, '', 'entities', false, [], { phase: 'start' })
  const header = screen.getByRole('button', { name: new RegExp(en['entity.tool.title']) })
  expect(header.textContent).toContain(en['receipt.running'])
  fireEvent.click(header)
  expect(screen.queryByText(en.noEntityMatches)).toBeNull()
})

it.each([null, 7, {}, { atlasMemoryErrorCode: 'future-code' }])('contains unsupported receipt metadata %j without inferring a write', (meta) => {
  mount(entry, receipt, meta)
  expect(screen.getByText(en[typeof meta === 'object' && meta !== null && 'atlasMemoryErrorCode' in meta ? 'error.generic' : 'receipt.completed'])).toBeDefined()
})

it.each([false, true])('uses a project or session display name only when available: %s', (scopeNames) => {
  const project = { ...entry, scope: { kind: 'project' as const, key: '/atlas' }, enabled: false }
  mount(project, receipt, { atlasMemoryReceiptId: receipt.id }, '', 'teach', false, [], { scopeNames })
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Added/ }))
  expect(screen.getByRole('region', { name: en['receipt.currentKnowledge'] }).textContent)
    .toContain(scopeNames ? 'Named project' : en['scope.project'])
  cleanup()
  mount({ ...entry, scope: { kind: 'session', key: 'session' as SessionId } }, receipt,
    { atlasMemoryReceiptId: receipt.id }, '', 'teach', false, [], { scopeNames })
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Added/ }))
  expect(screen.getByRole('region', { name: en['receipt.currentKnowledge'] }).textContent)
    .toContain(scopeNames ? 'Named conversation' : en['scope.session'])
})

it('resolves inspect-only identity, reports unavailable identities and submits an observed rollback revision', () => {
  mount(entry, receipt, { atlasMemoryInspectId: entry.id })
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Completed/ }))
  expect(screen.getByText(entry.text)).toBeDefined()
  cleanup()
  mount(entry, receipt, { atlasMemoryInspectId: 'missing' })
  fireEvent.click(screen.getByRole('button', { name: /Memory\s*Completed/ }))
  expect(screen.getByText(en['receipt.unavailable'])).toBeDefined()
  cleanup()
  const { onEdit } = mount(entry, { ...receipt, undo: { action: 'rollback', revision: 1 } })
  fireEvent.click(screen.getByRole('button', { name: en['changes.undo'] }))
  expect(onEdit).toHaveBeenCalledWith({ id: entry.id, ifVersion: entry.version, action: 'rollback', revision: 1 })
})

it('falls back to explicit knowledge references and distinguishes zero matches from removed identities', () => {
  const entity: MemoryEntity = { id: 'entity' as AtlasEntityId, name: 'Atlas', aliases: [], scope: { kind: 'personal' } }
  mount({ ...entry, entities: [entity.id] }, receipt, { atlasMemoryInspectId: entry.id }, '', 'entities', false, [entity])
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en['entity.tool.title']) }))
  expect(screen.getByText('Atlas · Unclassified')).toBeDefined()
  cleanup()
  mount(entry, receipt, { atlasMemoryEntityIds: ['entity', 7] }, '', 'entities', false, [{ ...entity, removed: true }])
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en['entity.tool.title']) }))
  expect(screen.getByText(en['entity.referenceUnavailable'])).toBeDefined()
  cleanup()
  mount(entry, receipt, {}, '', 'entities')
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en['entity.tool.title']) }))
  expect(screen.getByText(en.noEntityMatches)).toBeDefined()
})
