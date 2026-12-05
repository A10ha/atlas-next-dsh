/** 原生工具执行接口覆盖主体来源、持久屏障及许可在途变化。 */
import { expect, it, vi } from 'vitest'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { boot, freshRoot, unwrap } from './harness.ts'

function instruction(agent: Agent, text: string): void {
  const turn = agent.session.snapshotEvents().filter(event => event.type === 'turn/start').length + 1
  agent.session.append('turn/start', { turn })
  agent.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }), { surfaceOp: 'append' })
  agent.session.append('turn/end', { turn, reason: { kind: 'completed' } })
}
async function execute(ctx: Context, input: Record<string, unknown>, agent?: Agent): Promise<unknown> {
  const result = await ctx.tools.execute({ ...agent === undefined ? {} : { agent }, signal: new AbortController().signal,
    calls: [{ type: 'tool-call', id: ToolCallId('direct-memory-tool'), name: 'atlas_memory', arguments: JSON.stringify(input) }] })
  return result.results[0]?.result.value
}

it('rejects an absent Agent, subagent authority, temporary sessions and unavailable current source text', async () => {
  const { ctx } = await boot(await freshRoot())
  const raw = await ctx.tools.execute({ signal: new AbortController().signal,
    calls: [{ type: 'tool-call', id: ToolCallId('without-agent'), name: 'atlas_memory', arguments: '{"action":"find","query":""}' }] })
  expect(raw.results[0]?.result).toMatchObject({ isError: true })
  const child = await ctx.agents.create({ sessionId: SessionId('subagent-tool'), meta: { origin: 'subagent' },
    agentOptions: { provider: 'controlled', model: 'test' } })
  instruction(child.agent, '请记住这个安排。')
  const teach = { action: 'teach', kind: 'fact', scope: 'personal', title: '安排', text: '不应被子任务授权' }
  expect(await execute(ctx, teach, child.agent)).toEqual({ ok: false, code: 'permission-denied' })
  const owner = await ctx.agents.create({ sessionId: SessionId('boundary-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
  for (const text of [' ', '请记住' + '字'.repeat(64000)]) {
    instruction(owner.agent, text)
    expect(await execute(ctx, teach, owner.agent)).toEqual({ ok: false, code: 'source-unavailable' })
  }
  instruction(owner.agent, '本人查询')
  unwrap(await ctx.atlasMemory.temporarySession({ sessionId: owner.agent.id, temporary: true, ifPolicyRevision: 0 }))
  expect(await execute(ctx, { action: 'find', query: '' }, owner.agent)).toEqual({ ok: false, code: 'temporary' })
  await child.dispose(); await owner.dispose()
})

it('does not commit teaching or entity changes when the actual owner message cannot be flushed', async () => {
  const { ctx } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('flush-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
  const entity = unwrap(await ctx.atlasMemory.entity({ name: '海杉', aliases: [], type: 'project', description: '', scope: { kind: 'personal' } }))
  const stop = ctx.on('tools/execute', async (_exec, next) => {
    const flush = vi.spyOn(ctx.sessions, 'flush').mockResolvedValue(false)
    try { return await next() } finally { flush.mockRestore() }
  })
  try {
    for (const [text, command] of [
      ['请记住这个安排。', { action: 'teach', kind: 'fact', scope: 'personal', title: '安排', text: '周四完成' }],
      ['请创建海杉实体。', { action: 'entity-create', name: '海杉', aliases: [], description: '', scope: 'personal', type: 'project' }],
      [`请修改实体 ${entity.id}。`, { action: 'entity', command: { action: 'revise', id: entity.id, ifRevision: 1,
        name: '海杉', aliases: [], description: '新说明', type: 'project' } }],
    ] as const) {
      instruction(owner.agent, text)
      expect(await execute(ctx, command, owner.agent)).toEqual({ ok: false, code: 'source-unavailable' })
    }
    expect(ctx.atlasMemory.catalog().entries).toEqual([])
    expect(ctx.atlasMemory.catalog().entities[0]?.description).toBe('')
  } finally { stop(); await owner.dispose() }
})

it('rechecks temporary permission after the real-message flush before entity creation and revision', async () => {
  for (const create of [true, false]) {
    const { ctx } = await boot(await freshRoot())
    const owner = await ctx.agents.create({ sessionId: SessionId(`race-owner-${create}`), agentOptions: { provider: 'controlled', model: 'test' } })
    const entity = unwrap(await ctx.atlasMemory.entity({ name: '海杉', aliases: [], type: 'project', description: '', scope: { kind: 'personal' } }))
    instruction(owner.agent, create ? '请创建海杉实体。' : `请修改实体 ${entity.id}。`)
    const stop = ctx.on('tools/execute', async (_exec, next) => {
      const flush = vi.spyOn(ctx.sessions, 'flush').mockImplementation(async () => {
        unwrap(await ctx.atlasMemory.temporarySession({ sessionId: owner.agent.id, temporary: true, ifPolicyRevision: 0 }))
        return true
      })
      try { return await next() } finally { flush.mockRestore() }
    })
    try {
      const command = create ? { action: 'entity-create', name: '海杉', aliases: [], description: '', type: 'project', scope: 'personal' } :
        { action: 'entity', command: { action: 'revise', id: entity.id, ifRevision: 1, name: '海杉', aliases: [], description: '', type: 'project' } }
      expect(await execute(ctx, command, owner.agent)).toEqual({ ok: false, code: 'temporary' })
      expect(ctx.atlasMemory.catalog().entities).toHaveLength(1)
    } finally { stop(); await owner.dispose() }
  }
})
