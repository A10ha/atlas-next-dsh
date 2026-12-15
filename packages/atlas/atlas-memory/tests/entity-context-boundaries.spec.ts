/** 实体工具通过真实 Agent 检查范围、旧数据默认、同名授权和上下文替换。 */
import { expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSystemMessage, createUserMessage, type ToolResultMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type SessionSeq } from '@deepseek-ai/dsh-session'
import type { AtlasEntityId, MemoryEntity, MemorySnapshot } from '../src/types.ts'
import { memorySourceId, memorySourceVersion } from '../src/sources.ts'
import { boot, freshRoot, memoryContext, remember, run, unwrap, type ControlledProvider } from './harness.ts'

const personal = { kind: 'personal' as const }
const id = (value: string): AtlasEntityId => brandString<AtlasEntityId>(value)
function entity(value: string, name = value, extra: Partial<MemoryEntity> = {}): MemoryEntity {
  return { id: id(value), name, aliases: [], scope: personal, ...extra }
}
async function restoreEntities(ctx: Context, entities: MemoryEntity[]): Promise<void> {
  const backup = JSON.parse(ctx.atlasMemory.exportBackup()) as { state: MemorySnapshot }
  backup.state.entities = entities
  await ctx.atlasMemory.restoreBackup(JSON.stringify(backup))
}
async function manager(ctx: Context, provider: ControlledProvider, cwd?: string) {
  const owner = await ctx.agents.create({ sessionId: SessionId('entity-context-owner'),
    ...cwd === undefined ? {} : { meta: { cwd } }, agentOptions: { provider: 'controlled', model: 'test' } })
  const results: ToolResultMessage[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === owner.agent.id && event.type === 'tool/result') results.push(event.data.message)
  })
  return { owner, results,
    command: async (input: Record<string, unknown>, text = '查看可访问的实体。'): Promise<unknown> => {
      const before = results.length; provider.command = input; await run(owner.agent, text)
      expect(results).toHaveLength(before + 1)
      return JSON.parse(results.at(-1)!.content.flatMap(block => block.type === 'text' ? [block.text] : []).join(''))
    },
  }
}

it('reads legacy entities from explicit scopes and defaults omitted scopes to accessible personal, session and project records', async () => {
  const root = await freshRoot(); const { ctx, provider } = await boot(root)
  const session = { kind: 'session' as const, key: SessionId('entity-context-owner') }
  const project = { kind: 'project' as const, key: root }
  const rows = [entity('personal', '旧个人实体', { aliases: ['Ancient'] }), entity('session', '旧会话实体', { scope: session }),
    entity('project', '旧项目实体', { scope: project }),
    entity('foreign', '其他项目实体', { scope: { kind: 'project', key: '/foreign-project' } })]
  await restoreEntities(ctx, rows)
  expect(ctx.atlasMemory.catalog().entities.every(value => value.type === undefined && value.revision === undefined)).toBe(true)
  const { owner, command, results } = await manager(ctx, provider, root)
  try {
    expect(await command({ action: 'entities', query: '' })).toEqual([
      { id: rows[0]!.id, revision: 1, type: 'unclassified', scope: personal },
      { id: rows[1]!.id, revision: 1, type: 'unclassified', scope: session },
      { id: rows[2]!.id, revision: 1, type: 'unclassified', scope: project },
    ])
    expect(await command({ action: 'entities', query: '', scope: 'project' })).toEqual([
      { id: rows[2]!.id, revision: 1, type: 'unclassified', scope: project },
    ])
    expect(await command({ action: 'entities', query: '', scope: 'session' })).toEqual([
      { id: rows[1]!.id, revision: 1, type: 'unclassified', scope: session },
    ])
    expect(await command({ action: 'entities', query: 'Ancient', scope: 'personal', type: 'unclassified' })).toEqual([
      { id: rows[0]!.id, revision: 1, type: 'unclassified', scope: personal },
    ])
    expect(JSON.stringify(results.at(-1))).not.toContain('旧个人实体')
    const context = memoryContext(provider.requests.at(-1)).join('')
    const inspection = JSON.parse(context.slice(context.indexOf('\n') + 1)) as {
      entities: { id: string; revision: number; type: string; name: string }[]
    }
    expect(inspection.entities).toEqual([{ id: rows[0]!.id, revision: 1, type: 'unclassified',
      name: '旧个人实体', aliases: ['Ancient'], scope: personal, memories: [] }])
  } finally { await owner.dispose() }
})

it.each([undefined, '/controlled/../noncanonical-project'])('refuses project queries with an unavailable or noncanonical path %s', async (cwd) => {
  const { ctx, provider } = await boot(await freshRoot()); const { owner, command } = await manager(ctx, provider, cwd)
  try { expect(await command({ action: 'entities', query: '', scope: 'project' })).toEqual({ ok: false, code: 'invalid' }) }
  finally { await owner.dispose() }
})

it('reads back a legacy entity idempotently when the same owner message creates its stable identity', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const args = { action: 'entity-create', name: '旧海棠实体', type: 'unclassified', aliases: [], description: '', scope: 'personal' }
  const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '请创建旧海棠实体。' }] })
  const stableId = id(memorySourceVersion(JSON.stringify([memorySourceId('conversation', message.id), args])))
  await restoreEntities(ctx, [entity(stableId, args.name)])
  const { owner, results } = await manager(ctx, provider)
  try {
    provider.command = args; owner.agent.followup(message); await owner.agent.whenIdle()
    expect(results).toHaveLength(1)
    expect(JSON.parse(results[0]!.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')))
      .toEqual({ ok: true, value: { id: stableId, revision: 1, type: 'unclassified', scope: personal } })
    expect(ctx.atlasMemory.catalog().entities).toEqual([entity(stableId, args.name)])
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain('旧海棠实体')
  } finally { await owner.dispose() }
})

it('requires the unique current description to revise one of several same-name entities', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const main = entity('main', '海棠', { description: '主站项目' })
  await restoreEntities(ctx, [main, entity('side', '海棠', { description: '旁支项目' }),
    entity('empty', '海棠', { description: '' }), entity('legacy', '海棠')])
  const { owner, command } = await manager(ctx, provider)
  const revise = { action: 'entity', command: { action: 'revise', id: main.id, ifRevision: 1,
    name: '海棠', aliases: [], description: '主站项目的新说明', type: 'project' } }
  try {
    expect(await command(revise, '请修改海棠实体。')).toEqual({ ok: false, code: 'authorization-required' })
    expect(await command(revise, '请修改海棠的旁支项目实体。')).toEqual({ ok: false, code: 'authorization-required' })
    expect(await command(revise, '请修改海棠的主站项目实体说明。')).toEqual({ ok: true, value: true })
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === main.id)).toMatchObject({
      revision: 2, type: 'project', description: '主站项目的新说明',
    })
    expect(ctx.atlasMemory.catalog().entities.filter(value => value.id !== main.id).every(value => value.revision === undefined)).toBe(true)
  } finally { await owner.dispose() }
})

it('refuses mutation of removed, merged and unresolved legacy identities even when an owner supplies the exact id', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const removed = entity('removed', '已移除实体', { revision: 2, removed: true })
  const target = entity('target', '规范实体', { revision: 2, type: 'project' })
  const merged = entity('merged', '合并来源实体', { revision: 2, mergedInto: target.id })
  const dangling = entity('dangling', '失效映射实体', { mergedInto: id('missing-target') })
  await restoreEntities(ctx, [removed, target, merged, dangling])
  const { owner, command } = await manager(ctx, provider)
  const before = ctx.atlasMemory.exportBackup()
  try {
    for (const value of [removed, merged, dangling]) {
      expect(await command({ action: 'entity', command: { action: 'revise', id: value.id, ifRevision: value.revision ?? 1,
        name: value.name, type: 'project', aliases: [], description: '不得写入' } }, `请修改实体 ${value.id}。`))
        .toEqual({ ok: false, code: value.id === merged.id ? 'invalid' : 'authorization-required' })
    }
    expect(ctx.atlasMemory.exportBackup()).toBe(before)
  } finally { await owner.dispose() }
})

it.each(['service', 'agent'] as const)('forgets the complete entity impact through the public %s path', async (path) => {
  const { ctx, provider } = await boot(await freshRoot())
  const target = unwrap(await ctx.atlasMemory.entity({ name: '需遗忘的项目', aliases: [], type: 'project', description: '', scope: personal }))
  const neighbor = unwrap(await ctx.atlasMemory.entity({ name: '保留的组织', aliases: [], type: 'organization', description: '', scope: personal }))
  const first = await remember(ctx, '待遗忘项目的发布日为周四。', { entities: [target.id, neighbor.id] })
  const second = await remember(ctx, '待遗忘项目的候选负责人。', { entities: [target.id], candidate: true })
  const retained = await remember(ctx, '独立知识继续保留。')
  unwrap(await ctx.atlasMemory.relate({ from: target.id, to: neighbor.id, label: '归属', memoryId: first.id }))
  const impact = unwrap(ctx.atlasMemory.entityImpact({ id: target.id }))
  expect(impact.memories).toHaveLength(2)
  const command = { action: 'forget-related' as const, id: target.id, ifRevision: impact.entity.revision ?? 1,
    memories: impact.memories.map(({ id, version }) => ({ id, version })) }
  let owner: Awaited<ReturnType<typeof manager>>['owner'] | undefined
  try {
    if (path === 'service') expect(unwrap(await ctx.atlasMemory.entityCommand(command))).toBe(true)
    else {
      const agent = await manager(ctx, provider); owner = agent.owner
      expect(await agent.command({ action: 'entity', command }, `请忘记实体 ${target.id} 的全部关联知识。`))
        .toEqual({ ok: true, value: true })
      expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain(first.text)
    }
    const state = ctx.atlasMemory.catalog()
    for (const record of [first, second]) expect(state.entries.find(value => value.id === record.id))
      .toMatchObject({ status: 'forgotten', text: '', title: '', source: { text: '', label: 'Forgotten' }, entities: [] })
    expect(state.entries.find(value => value.id === retained.id)?.text).toBe(retained.text)
    expect(state.entities.find(value => value.id === target.id)?.removed).toBe(true)
    expect(state.entities.find(value => value.id === neighbor.id)?.removed).not.toBe(true)
    expect(state.relations).toEqual([])
    expect(ctx.atlasMemory.exportBackup()).not.toContain(first.text)
    expect(ctx.atlasMemory.exportBackup()).not.toContain(second.text)
  } finally { await owner?.dispose() }
})

it('rebuilds one active recall after idle cleanup and unrelated or memory surface replacements', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const record = await remember(ctx, '银杏计划在周三评审。')
  const { owner } = await manager(ctx, provider)
  const session = owner.agent.session
  const memories = () => session.snapshotEvents().filter(event =>
    event.type === 'user/message' && event.data.source.kind === 'atlas-memory')
  const replace = (source: SessionSeq, label: string): void => {
    const step = session.snapshotEvents().findLast(event => event.type === 'step/start')
    if (step === undefined) throw new Error('缺少实际模型步骤')
    session.append('system/message', { turn: step.data.turn, step: step.data.step,
      message: createSystemMessage(`其他插件保留的中性上下文：${label}`) }, {
      surfaceOp: { op: 'replace', startSeq: source, endSeq: source }, sourceEventSeqs: [source],
    })
  }
  try {
    await run(owner.agent, '银杏计划何时评审？')
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain(record.text)
    const memory = memories().at(-1)
    const expectOneRecall = (turns: number): void => {
      const rows = memories().flatMap(event => event.type === 'user/message' && event.data.source.kind === 'atlas-memory'
        ? [event.data.source.entryIds] : [])
      expect(rows).toEqual(Array.from({ length: turns }, () => [[record.id], []]).flat())
      const current = memoryContext(provider.requests.at(-1)).filter(Boolean)
      expect(current).toHaveLength(1)
      expect(current[0]).toContain(record.text)
    }
    expectOneRecall(1)
    const question = session.snapshotEvents().find(event => event.type === 'user/message' && event.data.source.kind === 'user')
    if (memory === undefined || question === undefined) throw new Error('缺少真实召回或主人问题事件')
    replace(question.seq, 'replace-question')
    await run(owner.agent, '银杏计划何时评审？')
    expectOneRecall(2)
    replace(memory.seq, 'replace-memory')
    await run(owner.agent, '银杏计划何时评审？')
    expectOneRecall(3)
  } finally { await owner.dispose() }
})
