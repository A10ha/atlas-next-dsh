/** 原生领域冷读取、备份预检和许可恢复不会补发旧任务或旧消息。 */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { join } from 'node:path'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import { memoryDomain } from '../src/schema.ts'
import { boot, freshRoot, remember, unwrap, run } from './harness.ts'
import { initialMemoryGovernance } from '../src/governance.ts'
import type { AtlasLearningBatchId, AtlasMemoryId, AtlasMemoryProposalId, AtlasValidationId, MemorySnapshot } from '../src/types.ts'

function snapshot(): MemorySnapshot {
  const governance = initialMemoryGovernance()
  governance.batches = ['waiting', 'running', 'review', 'completed'].map((status, index) => ({
    id: brandString<AtlasLearningBatchId>(`batch-${index}`), status: status as 'waiting' | 'running' | 'review' | 'completed',
    policyRevision: 0, exclusionRevision: 0, sources: [], scope: { kind: 'personal' }, targets: [], at: 1, updatedAt: 1 }))
  governance.proposals = ['pending', 'ignored'].map((status, index) => ({ id: brandString<AtlasMemoryProposalId>(`proposal-${index}`),
    batchId: governance.batches[0]!.id, change: 'create', kind: 'fact', title: '历史提案', text: '已有来源', reason: '历史安排',
    scope: { kind: 'personal' }, citations: [], status: status as 'pending' | 'ignored', at: 1 }))
  return { revision: 1, controls: { capture: true, recall: true, sessions: {} }, entities: [], relations: [], governance,
    entries: [{ id: brandString<AtlasMemoryId>('historic-method'), kind: 'method', title: '历史方法', text: '历史方法正文',
      scope: { kind: 'personal' }, source: { text: '明确来源', label: '历史来源' }, revision: 1, version: 'v1', status: 'confirmed',
      enabled: true, history: [], entities: [], reusedSessions: [], createdAt: 1, updatedAt: 1,
      validations: ['running', 'passed'].map((status, index) => ({ id: brandString<AtlasValidationId>(`probe-${index}`),
        sessionId: SessionId(`probe-session-${index}`), revision: 1, prompt: '独立问题', expected: '答案', status: status as 'running' | 'passed',
        output: '', inputTokens: 0, outputTokens: 0, at: 1 })) }] }
}

it('interrupts unfinished probes and pauses unfinished learning on a real cold domain load', async () => {
  const root = await freshRoot()
  const backend = new JsonStorageBackend(join(root, 'storage'))
  try {
    const unit = await backend.kv.open({ name: memoryDomain.name, version: memoryDomain.version, tables: [], hasGlobal: true })
    try { await unit.setGlobal(snapshot()) } finally { await unit.close() }
  } finally { await backend.close() }
  const { ctx, provider } = await boot(root)
  const state = ctx.atlasMemory.catalog()
  expect(state.entries[0]?.validations.map(probe => probe.status)).toEqual(['interrupted', 'passed'])
  expect(state.governance.batches.map(batch => batch.status)).toEqual(['paused', 'paused', 'review', 'completed'])
  expect(provider.requests).toEqual([])
})

it('preflights empty-library restoration and marks imported activity stale without outbound calls', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const document = JSON.stringify({ format: 'atlas-memory', version: 2, state: snapshot() })
  expect(() =>{  ctx.atlasMemory.validateBackup(document, true) }).not.toThrow()
  await ctx.atlasMemory.restoreBackup(document)
  const state = ctx.atlasMemory.catalog()
  expect(state.entries[0]?.validations.map(probe => probe.status)).toEqual(['interrupted', 'passed'])
  expect(state.governance.batches.map(batch => batch.status)).toEqual(['paused', 'paused', 'paused', 'completed'])
  expect(state.governance.proposals.map(proposal => proposal.status)).toEqual(['stale', 'ignored'])
  expect(state.governance.learning.paused).toBe(true)
  await remember(ctx, '恢复后的独立新知识')
  expect(() =>{  ctx.atlasMemory.validateBackup(document, true) }).toThrow('empty library')
  expect(provider.requests).toEqual([])
})

it('keeps both cold and live session prefixes excluded when capture is resumed globally', async () => {
  const { ctx } = await boot(await freshRoot())
  const cold = await ctx.agents.create({ sessionId: SessionId('cold-prefix'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(cold.agent, '冷会话中不回填的旧消息'); await cold.dispose()
  const live = await ctx.agents.create({ sessionId: SessionId('live-prefix'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(live.agent, '活动会话中不回填的旧消息')
  let state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: false } }))
  state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: true } }))
  expect(ctx.atlasMemory.catalog().governance.conversationExclusions?.map(value => value.sessionId).sort())
    .toEqual([cold.agent.id, live.agent.id].sort())
  state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.temporarySession({ sessionId: cold.agent.id, temporary: true,
    ifPolicyRevision: state.governance.policyRevision }))
  state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.temporarySession({ sessionId: cold.agent.id, temporary: false,
    ifPolicyRevision: state.governance.policyRevision }))
  await live.dispose()
})

it('reports uncertain cold-session reads without changing temporary or capture permissions', async () => {
  const { ctx } = await boot(await freshRoot())
  const cold = await ctx.agents.create({ sessionId: SessionId('unreadable-prefix'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(cold.agent, '保留的冷消息'); await cold.dispose()
  const open = vi.spyOn(ctx.sessionPersistence, 'open').mockRejectedValueOnce(new Error('controlled persistence read failure'))
  expect(await ctx.atlasMemory.temporarySession({ sessionId: cold.agent.id, temporary: false, ifPolicyRevision: 0 }))
    .toEqual({ ok: false, code: 'source-unavailable' })
  open.mockRestore()
  let state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: false } }))
  state = ctx.atlasMemory.catalog()
  const again = vi.spyOn(ctx.sessionPersistence, 'open').mockRejectedValueOnce(new Error('controlled persistence read failure'))
  expect(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: true } }))
    .toEqual({ ok: false, code: 'source-unavailable' })
  expect(ctx.atlasMemory.catalog().controls.capture).toBe(false)
  again.mockRestore()
})
