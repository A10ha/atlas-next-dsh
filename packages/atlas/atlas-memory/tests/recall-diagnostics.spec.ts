/** 诊断经过真实 Loader 和模型请求，正文、权限与快照保持原有行为。 */
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Context } from '@deepseek-ai/cordis'
import { boot, freshRoot, remember, run, unwrap, memoryContext } from './harness.ts'
import { recallTextHash } from '../src/recall-diagnostics.ts'

const logSchema = z.looseObject({ phase: z.enum(['prepared', 'request-started', 'not-submitted']),
  sessionId: z.string(), turn: z.number(), step: z.number() })
function capture(ctx: Context) {
  const records: z.infer<typeof logSchema>[] = []
  const memory = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:memory')
  if (memory?.fiber === undefined) throw new Error('未找到记忆插件实例')
  const spy = vi.spyOn(memory.fiber.ctx.logger, 'info').mockImplementation((format, ...args) => {
    if (format === 'Atlas memory recall: %s') records.push(logSchema.parse(JSON.parse(String(args[0]))))
  })
  ctx.effect(() => () => { spy.mockRestore() })
  return records
}

it('is opt-in and preserves the same model-visible memory with diagnostic collection enabled', async () => {
  const contexts: string[][] = []
  for (const enabled of [false, true]) {
    const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { recallDiagnostics: enabled })
    const records = capture(ctx)
    await remember(ctx, '星河发布需要保留回滚方案')
    const owner = await ctx.agents.create({ sessionId: SessionId(`diagnostic-${enabled}`),
      agentOptions: { provider: 'controlled', model: 'test' } })
    try {
      await run(owner.agent, '星河发布')
      contexts.push(memoryContext(provider.requests.at(-1)))
      expect(records).toHaveLength(enabled ? 2 : 0)
      if (enabled) expect(records[1]).toMatchObject({ phase: 'request-started', matchesPrepared: true, snapshots: 1 })
    } finally { await owner.dispose() }
  }
  expect(contexts[0]).toEqual(contexts[1])
})

it('reports eligibility and prepares a fresh snapshot after idle without copying source text', async () => {
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { recallDiagnostics: true })
  const records = capture(ctx)
  const fact = await remember(ctx, '星河发布需要保留回滚方案')
  await remember(ctx, '星河发布还有一个未确认条件', { candidate: true })
  await remember(ctx, '星河发布属于其他项目', { scope: { kind: 'project', key: '/different-project' } })
  const disabled = await remember(ctx, '星河发布已经停用')
  unwrap(await ctx.atlasMemory.edit({ id: disabled.id, ifVersion: disabled.version, action: 'disable' }))
  await remember(ctx, '银杏采购预算为三千元')
  const owner = await ctx.agents.create({ sessionId: SessionId('diagnostic-reasons'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  try {
    await run(owner.agent, '星河发布')
    expect(records[0]).toMatchObject({ phase: 'prepared', queryHash: recallTextHash('星河发布'),
      stages: { eligibility: { counts: { eligible: 2, candidate: 1, scope: 1, disabled: 1 } },
        selection: { counts: { selected: 1, 'not-retrieved': 1 } } }, snapshot: { selectedCount: 1 } })
    expect(JSON.stringify(records)).not.toContain(fact.text)
    expect(JSON.stringify(records)).not.toContain('星河发布')
    await run(owner.agent, '星河发布')
    expect(records[2]).toMatchObject({ phase: 'prepared', snapshot: { reused: false, selectedCount: 1 } })
    expect(records[3]).toMatchObject({ phase: 'request-started', matchesPrepared: true })
    await run(owner.agent, '计算十七加四')
    expect(records[4]).toMatchObject({ phase: 'prepared', snapshot: { selectedCount: 0 } })
    const zero = z.object({ retrieval: z.object({ diagnostics: z.object({
      rows: z.array(z.object({ reason: z.string() })),
    }) }) }).parse(records[4])
    expect(zero.retrieval.diagnostics.rows.map(row => row.reason)).toContain('no-candidate')
    expect(records[5]).toMatchObject({ phase: 'request-started', matchesPrepared: true, snapshots: 0 })
    expect(memoryContext(provider.requests.at(-1)).join('')).toBe('')
  } finally { await owner.dispose() }
})

it('separates count and character budgets from retrieval and reports omitted diagnostic rows', async () => {
  const { ctx } = await boot(await freshRoot(), false, 'root-native', 1, undefined,
    { recallDiagnostics: true, recallDiagnosticLimit: 1, maxRecallChars: 1000 })
  const records = capture(ctx)
  await remember(ctx, '发布需要核验健康')
  await remember(ctx, '发布需要核验状态')
  await remember(ctx, '发布需要完整来源' + '正文'.repeat(1000), { title: '发布大正文' })
  const owner = await ctx.agents.create({ sessionId: SessionId('diagnostic-budgets'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  try {
    await run(owner.agent, '发布需要')
    expect(records[0]).toMatchObject({ stages: { eligibility: { total: 3, omitted: 2 },
      selection: { counts: { selected: 1, 'entry-limit': 2 } } },
    retrieval: { diagnostics: { total: 3, omitted: 2 } } })
    const bounded = z.object({ retrieval: z.object({ diagnostics: z.object({ rows: z.array(z.unknown()) }) }) }).parse(records[0])
    expect(bounded.retrieval.diagnostics.rows).toHaveLength(1)
    expect(records[0]).toMatchObject({ snapshot: { selectedCount: 1 } })
  } finally { await owner.dispose() }
  const small = await boot(await freshRoot(), false, 'root-native', 64, undefined,
    { recallDiagnostics: true, maxRecallChars: 256 })
  const shortRecords = capture(small.ctx)
  await remember(small.ctx, '发布需要保留回滚方案')
  const reader = await small.ctx.agents.create({ sessionId: SessionId('diagnostic-characters'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  try {
    await run(reader.agent, '发布需要')
    expect(shortRecords[0]).toMatchObject({ stages: { selection: { counts: { 'character-limit': 1 } } },
      snapshot: { selectedCount: 0 } })
  } finally { await reader.dispose() }
})

it('distinguishes cancellation before request submission from a started model request', async () => {
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { recallDiagnostics: true })
  const records = capture(ctx)
  await remember(ctx, '发布需要回滚')
  const owner = await ctx.agents.create({ sessionId: SessionId('diagnostic-abort'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  const entered = Promise.withResolvers<undefined>(); const release = Promise.withResolvers<undefined>()
  const stop = ctx.on('agent/request', async ({ agent }, next) => {
    if (agent.id === owner.agent.id) { entered.resolve(undefined); await release.promise }
    return next()
  })
  const task = run(owner.agent, '发布需要')
  try {
    await entered.promise
    owner.agent.cancel({ kind: 'user' }); release.resolve(undefined); await task
    expect(records.map(record => record.phase)).toEqual(['prepared', 'not-submitted'])
    expect(provider.requests).toHaveLength(0)
  } finally { release.resolve(undefined); stop(); await task; await owner.dispose() }
  const before = records.length
  await ctx.fiber.dispose()
  expect(records).toHaveLength(before)
})

it('continues the model request and reports independently when a diagnostic exporter fails', async () => {
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { recallDiagnostics: true })
  const stop = ctx.logger.exporter({ export(message) {
    if (message.args[0] === 'Atlas memory recall: %s') throw new Error('受控导出器失败')
  } })
  const original = process.stderr.write.bind(process.stderr)
  const failures: string[] = []
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((chunk, ...args) => {
    if (typeof chunk === 'string' && chunk.startsWith('Atlas memory recall diagnostics unavailable;')) {
      failures.push(chunk); return true
    }
    return original(chunk, ...args)
  })
  const owner = await ctx.agents.create({ sessionId: SessionId('diagnostic-export-failure'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  try {
    await run(owner.agent, '计算十七加四')
    expect(provider.requests).toHaveLength(1)
    expect(failures).toHaveLength(2)
  } finally { await stop(); stderr.mockRestore(); await owner.dispose() }
})
