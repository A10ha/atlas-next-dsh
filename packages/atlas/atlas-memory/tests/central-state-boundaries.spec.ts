/** 配置缺省、旧备份恢复和并发任务按公开操作保留完整状态。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import AtlasMemory from '../src/index.ts'
import { initialMemoryGovernance } from '../src/governance.ts'
import type { AtlasPreparationId, AtlasMemoryId, AtlasLearningBatchId, AtlasMemoryProposalId, MemorySnapshot } from '../src/types.ts'
import { boot, freshRoot, remember, run, unwrap } from './harness.ts'

it('supports a native service mount without a Loader entry and reports unavailable writable settings', async () => {
  const { ctx } = await boot(await freshRoot(), false, 'root-native', 64, undefined, {}, true, true)
  const memory = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:memory')
  if (memory?.fiber === undefined) throw new Error('缺少 Loader 记忆实例')
  await memory.fiber.dispose()
  const mounted = ctx.plugin(AtlasMemory, { maxRecallEntries: 64, maxRecallChars: 16000, validationTimeoutMs: 1000 })
  await mounted
  expect(ctx.atlasMemory.embeddingStatus()).toMatchObject({ revision: 0, writable: false, value: { enabled: false } })
  await remember(ctx, '原生直接挂载的独立知识')
  expect(ctx.atlasMemory.catalog().entries).toHaveLength(1)
})

it('refuses method plans on facts and enables an explicitly disabled record without changing its content', async () => {
  const { ctx } = await boot(await freshRoot())
  let entry = await remember(ctx, '松林计划在周二交付。')
  const before = ctx.atlasMemory.exportBackup()
  expect(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'revise', text: entry.text,
    source: entry.source, methodPlan: { preparationId: brandString<AtlasPreparationId>('invalid-fact-plan'), instruction: '分类',
      purpose: '分类', steps: ['读入'], boundaries: [], task: '分类408', expectedJson: '{}' } })).toEqual({ ok: false, code: 'invalid' })
  expect(ctx.atlasMemory.exportBackup()).toBe(before)
  entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'disable' }))
  entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'enable' }))
  expect(entry).toMatchObject({ enabled: true, text: '松林计划在周二交付。' })
})

it('forgets an unrelated record while preparation continues under its own identity', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const unrelated = await remember(ctx, '与正在配置方法无关的知识')
  const preparationId = brandString<AtlasPreparationId>('pending-independent')
  const pending = ctx.atlasMemory.prepareMethod({ id: brandString<AtlasMemoryId>('independent-method'), ifVersion: null,
    preparationId, instruction: 'HANG_PROBE', scope: { kind: 'personal' }, provider: 'controlled', model: 'test' })
  await expect.poll(() => provider.requests.length).toBe(1)
  unwrap(await ctx.atlasMemory.edit({ id: unrelated.id, ifVersion: unrelated.version, action: 'forget' }))
  expect(await ctx.atlasMemory.cancelPreparation({ preparationId })).toBe(true)
  expect(await pending).toEqual({ ok: false, code: 'cancelled' })
})

it('extends an existing capture exclusion when the per-session override is removed', async () => {
  const { ctx } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('repeat-capture-boundary'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, '第一段不回填内容')
  for (let index = 0; index < 2; index++) {
    let state = ctx.atlasMemory.catalog()
    unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls,
      sessions: { [owner.agent.id]: { capture: false, recall: true } } } }))
    await run(owner.agent, `暂停期间的内容${index}`)
    state = ctx.atlasMemory.catalog()
    unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, sessions: {} } }))
  }
  expect(ctx.atlasMemory.catalog().governance.conversationExclusions).toEqual([
    { sessionId: owner.agent.id, throughSeq: owner.agent.session.seq - 1, captureOnly: true },
  ])
  await owner.dispose()
})

it.each(['waiting', 'running', 'pending', 'none'] as const)('restores an already paused backup with %s work conservatively', async (kind) => {
  const { ctx } = await boot(await freshRoot())
  const governance = initialMemoryGovernance(); governance.learning.paused = true
  if (kind === 'waiting' || kind === 'running') governance.batches.push({ id: brandString<AtlasLearningBatchId>('paused-work'), status: kind,
    policyRevision: 0, exclusionRevision: 0, sources: [], scope: { kind: 'personal' }, targets: [], at: 1, updatedAt: 1 })
  if (kind === 'pending') governance.proposals.push({ id: brandString<AtlasMemoryProposalId>('pending-work'),
    batchId: brandString<AtlasLearningBatchId>('batch'),
    change: 'create', kind: 'fact', title: '未审阅知识', text: '未审阅正文', reason: '来源', scope: { kind: 'personal' },
    citations: [], status: 'pending', at: 1 })
  const state: MemorySnapshot = { revision: 0, entries: [], entities: [], relations: [], governance,
    controls: { recall: true, capture: true, sessions: {} } }
  await ctx.atlasMemory.restoreBackup(JSON.stringify({ format: 'atlas-memory', version: 2, state }))
  const restored = ctx.atlasMemory.catalog().governance
  expect(restored.policyRevision).toBe(kind === 'none' ? 0 : 1)
  expect(restored.batches.every(batch => batch.status === 'paused')).toBe(true)
  expect(restored.proposals.every(proposal => proposal.status === 'stale')).toBe(true)
})
