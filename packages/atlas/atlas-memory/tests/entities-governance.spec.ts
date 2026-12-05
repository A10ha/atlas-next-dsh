/** 提案接受的实体修订比较、原引用重绑与忽略后的敏感字段清理。 */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MemoryGovernanceManager, initialMemoryGovernance } from '../src/governance.ts'
import { applyEntityCommand, createMemoryEntity, resolveMemoryEntityId } from '../src/entities.ts'
import type { AtlasMemoryId, AtlasMemoryMaterialId, AtlasMemoryProposalId, AtlasMemorySourceId, AtlasLearningBatchId,
  MemoryEntity, MemoryEntry, MemoryEvidenceRef, MemoryProposal, MemoryResult, MemorySnapshot } from '../src/types.ts'

function unwrap<T>(result: MemoryResult<T>): T {
  if (!result.ok) throw new Error(result.code)
  return result.value
}
function fixture() {
  const scope = { kind: 'personal' } as const
  const ref: Extract<MemoryEvidenceRef, { kind: 'material' }> = { kind: 'material',
    id: brandString<AtlasMemorySourceId>('material-source'), version: 'source-v1',
    materialId: brandString<AtlasMemoryMaterialId>('material') }
  const entry: MemoryEntry = { id: brandString<AtlasMemoryId>('knowledge'), kind: 'fact', scope, title: '旧标题', text: '旧知识',
    source: { text: '陈敏又称小陈、老陈。', label: '旧来源' }, revision: 1, version: 'knowledge-v1',
    status: 'confirmed', enabled: true, entities: [], validations: [], history: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
  const quote = '陈敏又称小陈，负责新项目。'
  const proposal: MemoryProposal = { id: brandString<AtlasMemoryProposalId>('proposal'), change: 'revise', targetId: entry.id,
    ifVersion: entry.version, kind: 'fact', title: '陈敏的新职责', text: '陈敏负责新项目', scope,
    citations: [{ sourceId: ref.id, quote }], reason: '陈敏的职责发生变化', status: 'pending',
    batchId: brandString<AtlasLearningBatchId>('batch'), at: 1 }
  const governance = initialMemoryGovernance()
  governance.learning = { mode: 'review', paused: false, conversations: false, materials: true, model: { kind: 'current' } }
  governance.batches.push({ id: proposal.batchId, policyRevision: 0, exclusionRevision: 0, sources: [ref], scope,
    targets: [{ id: entry.id, version: entry.version }], status: 'review', at: 1, updatedAt: 1 })
  governance.proposals.push(proposal)
  const holder: { state: MemorySnapshot } = { state: { revision: 0, entries: [entry], entities: [], relations: [], governance,
    controls: { recall: true, capture: true, sessions: {} } } }
  const manager = new MemoryGovernanceManager({ snapshot: () => structuredClone(holder.state),
    mutate: async <T>(operation: (state: MemorySnapshot) => MemoryResult<T>): Promise<MemoryResult<T>> => {
      const next = structuredClone(holder.state)
      const result = operation(next)
      if (result.ok) { next.revision++; holder.state = next }
      return structuredClone(result)
    }, sources: { conversation: async () => null, pending: async () => [] }, durable: async () => true, related: async () => [],
    limits: { maxSources: 16, maxSourceChars: 16000, maxBatchChars: 64000 } })
  manager.registerMaterialResolver({ read: async () => ({ id: ref.materialId, version: ref.version, title: '来源', text: quote,
    scope, updatedAt: 1, allowed: true }), current: value => value.id === ref.id && value.version === ref.version })
  const addEntity = (name = '陈敏'): MemoryEntity => unwrap(createMemoryEntity(holder.state, { name,
    aliases: ['小陈', '老陈'], type: 'person', description: '旧职责', scope,
    support: { memoryId: entry.id, revision: entry.revision } }))
  const suggest = (): void => { proposal.entitySuggestions = [{ key: 'person', name: '陈敏', type: 'person', aliases: ['小陈'],
    description: '新职责', sourceId: ref.id, quote }] }
  return { holder, manager, entry, proposal, ref, addEntity, suggest }
}

describe('提案实体修订', () => {
  it('checks an existing selection before invalidation and rebinds the same source-only identity', async () => {
    const { holder, manager, proposal, entry, addEntity, suggest } = fixture()
    const entity = addEntity(); suggest()
    const accepted = unwrap(await manager.review({ id: proposal.id, action: 'accept', ifPolicyRevision: 0,
      entitySelections: [{ key: 'person', entityId: entity.id, ifRevision: 1 }] }))
    expect(accepted.status).toBe('accepted')
    const current = holder.state.entries.find(value => value.id === entry.id)!
    expect(current.revision).toBe(2); expect(current.entities).toEqual([entity.id])
    expect(holder.state.entities).toMatchObject([{ id: entity.id, name: '陈敏', aliases: ['小陈'], description: '',
      independent: { name: false }, evidence: [{ memoryId: entry.id, revision: 2, aliases: ['小陈'] }] }])
    expect(holder.state.governance!.proposals[0]?.entitySuggestions).toEqual([])
    manager.forget(holder.state, current)
    expect(holder.state.entities).toEqual([])
  })

  it('rejects a stale observed entity revision without changing the proposal or knowledge', async () => {
    const { holder, manager, proposal, addEntity, suggest } = fixture()
    const entity = addEntity(); suggest(); entity.revision = 2
    const before = structuredClone(holder.state)
    expect(await manager.review({ id: proposal.id, action: 'accept', ifPolicyRevision: 0,
      entitySelections: [{ key: 'person', entityId: entity.id, ifRevision: 1 }] })).toEqual({ ok: false, code: 'conflict' })
    expect(holder.state).toEqual(before)
  })

  it('retains explicit raw merge references across revisions without copying their old descriptions or unsupported aliases', async () => {
    const { holder, manager, proposal, entry, addEntity } = fixture()
    const source = addEntity('陈工'); const target = addEntity()
    unwrap(applyEntityCommand(holder.state, { action: 'merge', id: source.id, targetId: target.id,
      ifRevision: 1, ifTargetRevision: 1 }, { forget: () => {} }))
    entry.entities = [source.id]
    unwrap(await manager.review({ id: proposal.id, action: 'accept', ifPolicyRevision: 0 }))
    const current = holder.state.entries[0]!
    expect(current.entities).toEqual([source.id])
    expect(resolveMemoryEntityId(holder.state, source.id)).toBe(target.id)
    expect(holder.state.entities).toHaveLength(2)
    expect(holder.state.entities.every(value => value.description === '' && value.aliases.join(',') === '小陈')).toBe(true)
    expect(holder.state.entities.every(value => value.evidence?.every(evidence => evidence.revision === 2))).toBe(true)
    manager.forget(holder.state, current)
    expect(holder.state.entities).toEqual([])
  })

  it('rejects a selected removed or foreign entity and rolls back every knowledge change', async () => {
    for (const change of ['removed', 'foreign'] as const) {
      const { holder, manager, proposal, addEntity, suggest } = fixture()
      const entity = addEntity(); suggest()
      if (change === 'removed') entity.removed = true
      else entity.scope = { kind: 'project', key: '/synthetic/other' }
      const before = structuredClone(holder.state)
      expect(await manager.review({ id: proposal.id, action: 'accept', ifPolicyRevision: 0,
        entitySelections: [{ key: 'person', entityId: entity.id, ifRevision: 1 }] })).toEqual({ ok: false, code: 'invalid' })
      expect(holder.state).toEqual(before)
    }
  })

  it('drops old-scope references when the owner explicitly promotes the revised knowledge', async () => {
    const { holder, manager, proposal, entry, addEntity } = fixture()
    const entity = addEntity(); entry.entities = [entity.id]
    unwrap(await manager.review({ id: proposal.id, action: 'accept', ifPolicyRevision: 0,
      revision: { title: '项目职责', text: '新项目的知识', scope: { kind: 'project', key: '/synthetic/project' } } }))
    expect(holder.state.entries[0]?.entities).toEqual([])
    expect(holder.state.entries[0]?.scope).toEqual({ kind: 'project', key: '/synthetic/project' })
  })

  it('clears ignored titles, reasons and entity suggestions before source citations are discarded', async () => {
    const { holder, manager, proposal, entry, ref, suggest } = fixture()
    suggest(); entry.source.refs = [ref]
    unwrap(await manager.review({ id: proposal.id, action: 'ignore', ifPolicyRevision: 0 }))
    expect(holder.state.governance!.proposals[0]).toMatchObject({ status: 'ignored', title: '', text: '', reason: '',
      citations: [], entitySuggestions: [] })
    manager.forget(holder.state, holder.state.entries[0]!)
    expect(JSON.stringify(holder.state.governance!.proposals)).not.toContain('陈敏')
  })
})
