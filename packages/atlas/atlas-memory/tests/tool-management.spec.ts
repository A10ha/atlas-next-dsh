/** 原生工具经过真实 AgentLoop 执行，验证主体、版本和实体指认。 */
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolResultMessage } from '@deepseek-ai/dsh-llm'
import { boot, freshRoot, remember, run, unwrap, memoryContext } from './harness.ts'

it('authorizes exact owner entity operations and rejects cross-scope, ambiguous and unrelated targets', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('tool-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
  const results: ToolResultMessage[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === owner.agent.id && event.type === 'tool/result') results.push(event.data.message)
  })
  const command = async (input: Record<string, unknown>, text: string): Promise<unknown> => {
    const count = results.length; provider.command = input; await run(owner.agent, text)
    expect(results.length).toBe(count + 1)
    return JSON.parse(results.at(-1)!.content.flatMap(block => block.type === 'text' ? [block.text] : []).join(''))
  }
  const create = { action: 'entity-create', name: '海棠', aliases: ['Begonia'], description: '主项目', type: 'project', scope: 'personal' }
  expect(await command(create, '查看海棠实体。')).toEqual({ ok: false, code: 'authorization-required' })
  expect(await command(create, '请创建海棠实体。')).toEqual({ ok: false, code: 'authorization-required' })
  expect(await command({ ...create, scope: 'project' }, '请创建海棠实体，别名Begonia。')).toEqual({ ok: false, code: 'invalid' })
  expect(await command(create, '请创建海棠实体，别名Begonia。')).toMatchObject({ ok: true })
  const entity = ctx.atlasMemory.catalog().entities[0]!
  expect(await command(create, '请创建海棠实体，别名Begonia。')).toMatchObject({ ok: true })
  const other = unwrap(await ctx.atlasMemory.entity({ name: '海棠', aliases: [], type: 'project', description: '旁支项目', scope: { kind: 'personal' } }))
  const foreign = unwrap(await ctx.atlasMemory.entity({ name: '远端', aliases: [], type: 'project', description: '', scope: { kind: 'project', key: '/other' } }))
  const item = await remember(ctx, '海棠发布前先核验', { candidate: true })
  expect(await command({ action: 'entities', query: '', scope: 'project' }, '查看当前项目实体。')).toEqual({ ok: false, code: 'invalid' })
  expect(await command({ action: 'entities', query: '海棠', scope: 'personal', type: 'project' }, '查看海棠实体。')).toHaveLength(3)
  expect(await command({ action: 'entity', command: { action: 'references', memoryId: item.id, ifVersion: item.version, entities: [foreign.id] } },
    '请关联到远端实体。')).toEqual({ ok: false, code: 'not-found' })
  const link = { action: 'entity', command: { action: 'references', memoryId: item.id, ifVersion: item.version, entities: [entity.id] } }
  expect(await command(link, '请关联到其他实体。')).toEqual({ ok: false, code: 'authorization-required' })
  expect(await command(link, '请关联到海棠实体。')).toEqual({ ok: false, code: 'authorization-required' })
  expect(await command(link, `请关联到实体 ${entity.id}。`)).toMatchObject({ ok: true })
  expect(memoryContext(provider.requests.at(-1)).join('')).toContain(item.text)
  const revise = { action: 'entity', command: { action: 'revise', id: entity.id,
    ifRevision: ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)!.revision,
    name: '海棠', aliases: ['Begonia'], description: '主项目', type: 'project' } }
  expect(await command(revise, '请修改实体。')).toEqual({ ok: false, code: 'authorization-required' })
  expect(await command(revise, `请修改实体 ${entity.id}。`)).toMatchObject({ ok: true })
  expect(await command({ action: 'entity', command: { action: 'remove', id: foreign.id, ifRevision: 1 } }, '请删除远端实体。'))
    .toEqual({ ok: false, code: 'not-found' })
  const current = ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)!
  expect(await command({ action: 'entity', command: { action: 'merge', id: entity.id, targetId: other.id,
    ifRevision: current.revision, ifTargetRevision: other.revision } }, `请合并实体 ${entity.id} 和 ${other.id}。`)).toMatchObject({ ok: true })
  const merged = ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)!
  expect(await command({ action: 'entity', command: { action: 'undo-merge', id: entity.id, ifRevision: merged.revision } },
    '请撤销这次实体合并。')).toMatchObject({ ok: true })
  await owner.dispose()
})

it('keeps management reads separate from recall and binds receipts to accessible current records', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('read-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
  const results: ToolResultMessage[] = []
  ctx.on('session/event', (session, event) => { if (session.id === owner.agent.id && event.type === 'tool/result') results.push(event.data.message) })
  const command = async (input: Record<string, unknown>, text: string): Promise<unknown> => {
    provider.command = input; await run(owner.agent, text)
    return JSON.parse(results.at(-1)!.content.flatMap(block => block.type === 'text' ? [block.text] : []).join(''))
  }
  const foreign = await remember(ctx, '仅其他项目', { scope: { kind: 'project', key: '/other' } })
  expect(await command({ action: 'read', id: foreign.id }, '查看那条知识。')).toEqual({ ok: false, code: 'not-found' })
  expect(await command({ action: 'disable', id: foreign.id, ifVersion: foreign.version }, '请停用那条知识。'))
    .toEqual({ ok: false, code: 'not-found' })
  expect(await command({ action: 'teach', kind: 'fact', scope: 'project', title: '项目安排', text: '只在项目里' }, '请记住项目安排。'))
    .toEqual({ ok: false, code: 'invalid' })
  expect(await command({ action: 'teach', kind: 'fact', scope: 'session', title: '会话安排', text: '仅此会话内' }, '请记住会话安排。'))
    .toMatchObject({ ok: true })
  const receipt = ctx.atlasMemory.catalog().governance.changes.at(-1)!
  expect(await command({ action: 'status', requestId: receipt.id }, '核对上次修改。')).toMatchObject({ ok: true, value: { id: receipt.id } })
  expect(await command({ action: 'status', requestId: 'missing' }, '核对未知修改。')).toEqual({ ok: false, code: 'not-found' })
  expect(await command({ action: 'find', query: '会话' }, '查找会话安排。')).toHaveLength(1)
  expect(memoryContext(provider.requests.at(-1)).join('')).toContain('会话安排')
  const catalog = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: catalog.revision, value: { ...catalog.controls, recall: false } }))
  expect(await command({ action: 'search', query: '会话' }, '会话安排是什么？')).toEqual([])
  provider.command = { action: 'find', query: '' }
  owner.agent.followup(createUserMessage({ content: [{ type: 'text', text: '检索主人知识' }],
    source: { kind: 'atlas-memory-task', task: 'prepare', memoryId: foreign.id } }))
  await owner.agent.whenIdle()
  expect(JSON.parse(results.at(-1)!.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')))
    .toEqual({ ok: false, code: 'permission-denied' })
  await owner.dispose()
})
