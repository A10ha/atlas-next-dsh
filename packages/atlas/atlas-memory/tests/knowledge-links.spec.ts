/** 真实存储校验关系方向、作用域、证据撤回和备份。 */
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AtlasLearningBatchId, AtlasMemoryMaterialId, AtlasMemoryProposalId, MemoryKnowledgeLinkCommand,
  MemoryLinkEndpoint, MemoryProposalDraft, MemoryScope } from '../src/types.ts'
import { boot, freshRoot, remember, unwrap } from './harness.ts'

it('persists all three pairs, refuses cross-scope or inverse edges, and retracts only the lost evidence', async () => {
  const { ctx } = await boot(await freshRoot())
  const memory = ctx.atlasMemory
  const scope = { kind: 'personal' } as const
  const first = unwrap(await memory.entity({ name: 'North project', aliases: [], scope }))
  const second = unwrap(await memory.entity({ name: 'Monthly report', aliases: [], scope }))
  const foreign = unwrap(await memory.entity({ name: 'Monthly report', aliases: [], scope: { kind: 'project', key: '/elsewhere' } }))
  const makeMethod = async (title: string) => {
    const method = await remember(ctx, title, { title, kind: 'method' })
    return unwrap(await memory.edit({ id: method.id, ifVersion: method.version, action: 'confirm' }))
  }
  const prepare = await makeMethod('Extract transaction details')
  const review = await makeMethod('Verify the refund rate')
  const quote = 'North project adopts the Monthly report, which uses Verify the refund rate after Extract transaction details.'
  const proof = await remember(ctx, quote, { title: 'Refund reporting decision' })
  const corroboration = await remember(ctx, 'Confirmed: ' + quote, { title: 'Meeting conclusion' })
  const entity = (row: typeof first): MemoryLinkEndpoint => ({ kind: 'entity', id: row.id, revision: row.revision ?? 1 })
  const method = (row: typeof review): MemoryLinkEndpoint => ({ kind: 'method', id: row.id, revision: row.revision })
  const save = (from: MemoryLinkEndpoint, to: MemoryLinkEndpoint, predicate: Extract<MemoryKnowledgeLinkCommand, { action: 'save' }>['predicate'],
    source = proof) => memory.knowledgeLink({ action: 'save', scope, from, to, predicate, detail: 'Applies to monthly reporting.',
    evidence: { memoryId: source.id, revision: source.revision, quote } })
  const firstLink = unwrap(await save(entity(first), entity(second), 'adopts'))!
  const confirmed = unwrap(await save(entity(first), entity(second), 'adopts', corroboration))!
  expect(confirmed.id).toBe(firstLink.id)
  expect(confirmed.evidence).toHaveLength(2)
  unwrap(await save(method(review), entity(second), 'applies-to'))
  unwrap(await save(method(review), method(prepare), 'requires'))
  expect(await save(entity(second), method(review), 'applies-to')).toEqual({ ok: false, code: 'invalid' })
  expect(await save(entity(first), entity(foreign), 'adopts')).toEqual({ ok: false, code: 'conflict' })
  const graph = (scope: MemoryScope = { kind: 'personal' }) => unwrap(memory.graph({ scope, includeCandidates: false }))
  expect(graph().knowledgeLinks?.map(link => link.predicate)).toEqual(['adopts', 'applies-to', 'requires'])
  expect(graph({ kind: 'project', key: '/elsewhere' }).knowledgeLinks).toBeUndefined()

  const restored = await boot(await freshRoot())
  await restored.ctx.atlasMemory.restoreBackup(memory.exportBackup())
  expect(unwrap(restored.ctx.atlasMemory.graph({ scope, includeCandidates: false })).knowledgeLinks)
    .toEqual(graph().knowledgeLinks)
  unwrap(await memory.edit({ id: proof.id, ifVersion: proof.version, action: 'forget' }))
  expect(graph().knowledgeLinks).toEqual([expect.objectContaining({ id: confirmed.id, evidence: [
    expect.objectContaining({ memoryId: corroboration.id }),
  ] })])
  unwrap(await memory.edit({ id: corroboration.id, ifVersion: corroboration.version, action: 'forget' }))
  expect(graph().knowledgeLinks).toBeUndefined()
})

it('commits only the selected source-backed relations with an accepted proposal', async () => {
  const { ctx } = await boot(await freshRoot())
  const memory = ctx.atlasMemory
  const scope = { kind: 'personal' } as const
  const project = unwrap(await memory.entity({ name: 'North project', aliases: [], scope }))
  const report = unwrap(await memory.entity({ name: 'Monthly report', type: 'resource', aliases: [], scope }))
  const sameName = unwrap(await memory.entity({ name: 'Monthly report', type: 'product', aliases: [], scope }))
  expect(sameName.id).not.toBe(report.id)
  unwrap(await memory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'review', paused: false, materials: true,
    conversations: false, model: { kind: 'current' } } }))
  const quote = 'North project adopts the Monthly report.'
  const material = { id: brandString<AtlasMemoryMaterialId>('relationship-source'), version: '1', title: 'Decision',
    text: quote, scope, updatedAt: memory.catalog().governance.materialsSince! + 1, allowed: true }
  ctx.effect(() => memory.registerMaterialResolver({ read: async () => material, current: ref => ref.version === material.version }),
    '关系证据测试')
  const frozen = unwrap(await memory.freezeBatch({ id: brandString<AtlasLearningBatchId>(randomUUID()), ifPolicyRevision: 1,
    materials: [{ id: material.id, ifVersion: material.version }] }))
  const sourceId = frozen.sources[0]!.ref.id
  const proposal: MemoryProposalDraft = { id: brandString<AtlasMemoryProposalId>(randomUUID()), change: 'create', kind: 'fact',
    factType: 'conclusion', title: 'Monthly report decision', text: quote, scope, citations: [{ sourceId, quote }], reason: 'Agreed decision',
    entitySuggestions: [{ key: 'report', name: report.name, type: 'unclassified', aliases: [], description: '', sourceId, quote }],
    linkSuggestions: [{ from: { kind: 'entity', name: project.name }, to: { kind: 'entity', name: report.name },
      predicate: 'adopts', detail: 'Monthly reporting.', sourceId, quote }] }
  expect(await memory.submitProposals({ batchId: frozen.batch.id, proposals: [{ ...proposal, linkSuggestions: [{
    ...proposal.linkSuggestions![0]!, predicate: 'uses',
  }] }] })).toEqual({ ok: false, code: 'invalid' })
  unwrap(await memory.submitProposals({ batchId: frozen.batch.id, proposals: [proposal] }))
  const request = { id: proposal.id, ifPolicyRevision: 1, action: 'accept' as const }
  expect(unwrap(memory.graph({ scope, includeCandidates: false })).knowledgeLinks).toBeUndefined()
  expect(await memory.reviewProposal({ ...request, linkSelections: [1] })).toEqual({ ok: false, code: 'invalid' })
  expect(await memory.reviewProposal({ ...request, linkSelections: [0] })).toEqual({ ok: false, code: 'conflict' })
  expect(memory.catalog().entries).toEqual([])
  const adopted = unwrap(await memory.reviewProposal({ ...request, linkSelections: [0],
    entitySelections: [{ key: 'report', entityId: report.id, ifRevision: report.revision ?? 1 }] }))
  expect(memory.catalog().entries[0]?.factType).toBe('conclusion')
  const links = unwrap(memory.graph({ scope, includeCandidates: false })).knowledgeLinks
  expect(links?.[0]?.to.id).toBe(report.id)
  expect(links).toEqual([
    expect.objectContaining({ predicate: 'adopts', fromTitle: project.name, toTitle: report.name,
      evidence: [expect.objectContaining({ memoryId: adopted.resultId, quote })] }),
  ])
})
