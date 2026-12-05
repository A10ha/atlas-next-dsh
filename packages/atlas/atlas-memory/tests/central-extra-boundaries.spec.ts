/** 中央服务通过公开管理入口验证关系邻居、许可变化和持久审计失败。 */
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { memoryDomain, snapshotSchema } from '../src/schema.ts'
import type { AtlasEntityId, AtlasLearningBatchId, AtlasMemoryDecisionId, AtlasMemoryId, AtlasMemoryMaterialId, AtlasMemoryProposalId,
  MemoryAdmissionDecision, MemoryMaterialSnapshot, MemorySnapshot } from '../src/types.ts'
import { boot, freshRoot, remember, unwrap } from './harness.ts'

const batchId = (id: string): AtlasLearningBatchId => brandString<AtlasLearningBatchId>(id)
const proposalId = (id: string): AtlasMemoryProposalId => brandString<AtlasMemoryProposalId>(id)
const entityId = (id: string): AtlasEntityId => brandString<AtlasEntityId>(id)
async function seed(state: MemorySnapshot): Promise<string> {
  const root = await freshRoot(); const backend = new JsonStorageBackend(join(root, 'storage'))
  try {
    const unit = await backend.kv.open({ name: memoryDomain.name, version: memoryDomain.version, tables: [], hasGlobal: true })
    try { await unit.setGlobal(state) } finally { await unit.close() }
  } finally { await backend.close() }
  return root
}
async function learningFixture() {
  const { ctx } = await boot(await freshRoot())
  unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'automatic', paused: false,
    conversations: false, materials: true, model: { kind: 'current' } } }))
  const material: MemoryMaterialSnapshot = { id: brandString<AtlasMemoryMaterialId>('source-material'), version: 'source-v1',
    title: '雪松发布安排', text: '雪松发布会在周六上午召开。', scope: { kind: 'personal' }, allowed: true, updatedAt: Date.now() + 1 }
  ctx.effect(() => ctx.atlasMemory.registerMaterialResolver({ read: async () => structuredClone(material),
    current: ref => ref.kind === 'material' && ref.materialId === material.id && ref.version === material.version }), 'controlled learning source')
  let sequence = 0
  const freeze = async () => unwrap(await ctx.atlasMemory.freezeBatch({ id: batchId(`batch-${++sequence}`), ifPolicyRevision: 1,
    materials: [{ id: material.id, ifVersion: material.version }] }))
  const prepare = async () => {
    const frozen = await freeze(); const ref = frozen.sources[0]?.ref
    if (ref === undefined) throw new Error('Expected one frozen material source')
    const proposal = { id: proposalId(`proposal-${sequence}`), change: 'create' as const, kind: 'fact' as const,
      title: material.title, text: material.text, reason: '明确发布安排', scope: material.scope,
      citations: [{ sourceId: ref.id, quote: material.text }] }
    unwrap(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [proposal] }))
    return proposal
  }
  return { ctx, freeze, prepare }
}

it('adds only current one-hop relation neighbors after query, type or identity graph filtering', async () => {
  const { ctx } = await boot(await freshRoot())
  const project = unwrap(await ctx.atlasMemory.entity({ name: '雪松计划', aliases: ['CEDAR'], description: 'Retention anchor',
    type: 'project', scope: { kind: 'personal' } }))
  const unrelated = unwrap(await ctx.atlasMemory.entity({ name: '无关项目', aliases: [], description: '',
    type: 'project', scope: { kind: 'personal' } }))
  const owner = unwrap(await ctx.atlasMemory.entity({ name: '宋宁', aliases: [], description: '', type: 'person', scope: { kind: 'personal' } }))
  const group = unwrap(await ctx.atlasMemory.entity({ name: '交付组', aliases: [], description: '', type: 'organization', scope: { kind: 'personal' } }))
  const first = await remember(ctx, '雪松计划由宋宁负责', { entities: [project.id] })
  const second = await remember(ctx, '宋宁属于交付组', { entities: [owner.id] })
  unwrap(await ctx.atlasMemory.relate({ from: project.id, to: owner.id, label: '负责人', memoryId: first.id }))
  unwrap(await ctx.atlasMemory.relate({ from: owner.id, to: group.id, label: '所在组', memoryId: second.id }))
  for (const filter of [{ query: 'ＣＥＤＡＲ' }, { query: 'retention anchor' }, { query: '雪松' }, { entityId: project.id }]) {
    const graph = unwrap(ctx.atlasMemory.graph({ scope: { kind: 'personal' }, includeCandidates: false, ...filter }))
    expect(graph.matchedEntityIds).toEqual([project.id]); expect(graph.entities.map(value => value.id)).toEqual([project.id, owner.id])
    expect(graph.relations).toHaveLength(1); expect(graph.entries.map(value => value.id)).toEqual([first.id, second.id])
    expect(graph.entities.some(value => value.id === group.id || value.id === unrelated.id)).toBe(false)
  }
  const projects = unwrap(ctx.atlasMemory.graph({ scope: { kind: 'personal' }, includeCandidates: false, type: 'project' }))
  expect(projects.matchedEntityIds).toEqual([project.id, unrelated.id]); expect(projects.entities.map(value => value.id))
    .toEqual([project.id, unrelated.id, owner.id])
  expect(unwrap(ctx.atlasMemory.graph({ scope: { kind: 'personal' }, includeCandidates: false, type: 'person', entityId: project.id }))
    .entities).toEqual([])
})

it('pauses waiting and running batches and stales only pending proposals when capture permissions change', async () => {
  const f = await learningFixture(); const waiting = await f.freeze(); const running = await f.freeze()
  unwrap(await f.ctx.atlasMemory.setBatchState({ id: running.batch.id, status: 'running' }))
  const pending = await f.prepare(); const ignored = await f.prepare()
  unwrap(await f.ctx.atlasMemory.reviewProposal({ id: ignored.id, ifPolicyRevision: 1, action: 'ignore' }))
  let before = f.ctx.atlasMemory.catalog()
  unwrap(await f.ctx.atlasMemory.controls({ ifRevision: before.revision, value: { ...before.controls, recall: false } }))
  before = f.ctx.atlasMemory.catalog()
  expect(before.governance.batches.find(value => value.id === waiting.batch.id)?.status).toBe('waiting')
  expect(before.governance.batches.find(value => value.id === running.batch.id)?.status).toBe('running')
  expect(before.governance.proposals.find(value => value.id === pending.id)?.status).toBe('pending')
  unwrap(await f.ctx.atlasMemory.controls({ ifRevision: before.revision, value: { ...before.controls, capture: false } }))
  let after = f.ctx.atlasMemory.catalog()
  expect(after.governance.batches.find(value => value.id === waiting.batch.id)?.status).toBe('paused')
  expect(after.governance.batches.find(value => value.id === running.batch.id)?.status).toBe('paused')
  expect(after.governance.proposals.find(value => value.id === pending.id)?.status).toBe('stale')
  expect(after.governance.proposals.find(value => value.id === ignored.id)?.status).toBe('ignored')
  unwrap(await f.ctx.atlasMemory.controls({ ifRevision: after.revision, value: { ...after.controls, capture: true } }))
  after = f.ctx.atlasMemory.catalog()
  expect(after.controls).toMatchObject({ capture: true, recall: false })
  expect(after.governance.batches.filter(value => value.status === 'waiting' || value.status === 'running')).toEqual([])
  expect(after.governance.proposals.find(value => value.id === pending.id)?.status).toBe('stale')
})

it('requires both a successful live flush and an openable durable audit before activating an otherwise valid proposal', async () => {
  const f = await learningFixture(); const proposal = await f.prepare()
  const audit = await f.ctx.agents.create({ sessionId: SessionId('controlled-admission-audit'), agentOptions: { provider: 'controlled', model: 'test' } })
  const decision: MemoryAdmissionDecision = { id: brandString<AtlasMemoryDecisionId>('admission-decision'), proposalId: proposal.id,
    sessionId: audit.agent.id, policyRevision: 1, model: 'controlled', questionVersion: 'v1', minimumProbability: 0.9,
    value: { choice: 'durable', probability: 0.99 }, support: { choice: 'supported', probability: 0.99 },
    relation: { choice: 'new', probability: 0.99 }, scope: { choice: 'same', probability: 0.99 }, impact: { choice: 'ordinary', probability: 0.99 } }
  f.ctx.effect(() => f.ctx.atlasMemory.registerAdmissionVerifier({ read: async () => structuredClone(decision), isCurrent: () => true }),
    'controlled admission verifier')
  audit.agent.followup(createUserMessage({ content: [{ type: 'text', text: JSON.stringify(decision) }],
    source: { kind: 'atlas-memory-task', task: 'validate', memoryId: brandString<AtlasMemoryId>('audit-only') } }))
  await audit.agent.whenIdle(); expect(await f.ctx.sessions.flush(audit.agent.session)).toBe(true)
  const request = { id: proposal.id, decisionId: decision.id, ifPolicyRevision: 1, ifExclusionRevision: 0 }
  const flush = vi.spyOn(f.ctx.sessions, 'flush').mockResolvedValueOnce(false)
  try { expect(await f.ctx.atlasMemory.admitProposal(request)).toEqual({ ok: false, code: 'permission-denied' }) }
  finally { flush.mockRestore() }
  expect(f.ctx.atlasMemory.catalog().entries).toEqual([])
  await audit.dispose()
  const open = vi.spyOn(f.ctx.sessionPersistence, 'open').mockRejectedValueOnce(new Error('controlled durable audit read failure'))
  try { expect(await f.ctx.atlasMemory.admitProposal(request)).toEqual({ ok: false, code: 'permission-denied' }) }
  finally { open.mockRestore() }
  expect(f.ctx.atlasMemory.catalog().entries).toEqual([])
  unwrap(await f.ctx.atlasMemory.admitProposal(request))
  expect(f.ctx.atlasMemory.catalog().entries[0]?.text).toBe('雪松发布会在周六上午召开。')
})

it('rolls back create and revision when a decoded legacy merge chain cannot be safely rebound', async () => {
  const state = snapshotSchema.parse({ revision: 0, controls: { capture: true, recall: true, sessions: {} }, relations: [],
    entries: [{ id: 'legacy-entry', version: 'v1', revision: 1, title: '旧安排', text: '旧安排', kind: 'fact', scope: { kind: 'personal' },
      source: { text: '旧来源', label: '历史来源' }, enabled: true, status: 'confirmed', entities: ['dangling', 'old-identity'],
      history: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }],
    entities: [
      { id: 'old-identity', name: '旧身份', aliases: [], scope: { kind: 'personal' }, revision: 1, mergedInto: 'intermediate',
        independent: { name: false, aliases: [] }, evidence: [{ memoryId: 'legacy-entry', revision: 1, name: true, aliases: [] }] },
      { id: 'intermediate', name: '中间身份', aliases: [], scope: { kind: 'personal' }, revision: 1, mergedInto: 'canonical',
        independent: { name: false, aliases: [] }, evidence: [{ memoryId: 'legacy-entry', revision: 1, name: true, aliases: [] }] },
      { id: 'canonical', name: '规范身份', aliases: [], scope: { kind: 'personal' } },
    ] })
  const { ctx } = await boot(await seed(state)); const before = ctx.atlasMemory.exportBackup()
  const graph = unwrap(ctx.atlasMemory.graph({ scope: { kind: 'personal' }, includeCandidates: false, type: 'unclassified' }))
  expect(graph.entries[0]?.entities).toEqual([entityId('canonical')])
  expect(await ctx.atlasMemory.create({ kind: 'fact', title: '新安排', text: '新安排', source: { text: '新来源', label: '合成来源' },
    scope: { kind: 'personal' }, candidate: false, entities: [entityId('old-identity')] })).toEqual({ ok: false, code: 'conflict' })
  expect(ctx.atlasMemory.exportBackup()).toBe(before)
  expect(await ctx.atlasMemory.edit({ id: brandString<AtlasMemoryId>('legacy-entry'), ifVersion: 'v1', action: 'revise', text: '新安排',
    source: { text: '新来源', label: '合成来源' }, entities: [entityId('old-identity')] })).toEqual({ ok: false, code: 'conflict' })
  expect(ctx.atlasMemory.exportBackup()).toBe(before)
})
