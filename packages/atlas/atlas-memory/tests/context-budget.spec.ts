/** 多步骤检查与召回始终遵守完整上下文预算，不截断来源正文。 */
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { boot, freshRoot, remember, unwrap, run, memoryContext } from './harness.ts'

it('bounds accumulated inspections, management matches and entity details within one real tool turn', async () => {
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { maxRecallChars: 1200 })
  const entries = []
  for (let index = 0; index < 3; index++) entries.push(await remember(ctx, `候选正文${index}：` + '需审阅事实。'.repeat(12),
    { title: `候选标题${index}：` + '完整名称'.repeat(12), candidate: true }))
  for (let index = 3; index < 5; index++) await remember(ctx, `未读候选正文${index}`, { title: `候选标题${index}：` + '完整名称'.repeat(12),
    candidate: true })
  await remember(ctx, '偏好先给结论', { kind: 'profile' })
  const entity = unwrap(await ctx.atlasMemory.entity({ name: '长说明实体', type: 'project', aliases: [],
    description: '独立说明'.repeat(400), scope: { kind: 'personal' } }))
  provider.commands = [...entries.map(entry => ({ action: 'read', id: entry.id })), { action: 'find', query: '候选' },
    { action: 'entities', query: entity.name }]
  const owner = await ctx.agents.create({ sessionId: SessionId('budget-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, '请连续检查这些知识。')
  expect(provider.requests).toHaveLength(6)
  for (const request of provider.requests) {
    for (const text of memoryContext(request)) expect(text.length).toBeLessThanOrEqual(1200)
  }
  expect(memoryContext(provider.requests[1]).join('')).toContain(entries[0]!.text)
  expect(memoryContext(provider.requests[3]).join('')).not.toContain(entries[0]!.text)
  expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain(entity.description)
  await owner.dispose()
})

it('keeps stable profiles and complete evidence within their explicit count and character budgets', async () => {
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 1, undefined,
    { maxRecallChars: 1000, profileRecallLimit: 0 })
  await remember(ctx, '永远偏好西班牙语', { kind: 'profile' })
  await remember(ctx, '永远偏好先给结论', { kind: 'profile' })
  await remember(ctx, '永远偏好完整来源', { kind: 'profile' })
  await remember(ctx, '热更新发布需要核验状态码。')
  await remember(ctx, '热更新发布需要核验服务健康。')
  const owner = await ctx.agents.create({ sessionId: SessionId('recall-budget'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, '完全不同的问题')
  expect(memoryContext(provider.requests.at(-1)).join('')).toBe('')
  await run(owner.agent, '热更新发布')
  const text = memoryContext(provider.requests.at(-1)).join('')
  expect(text).toContain('热更新发布')
  expect((text.match(/"revision":1/gu) ?? [])).toHaveLength(1)
  await owner.dispose()
  const small = await boot(await freshRoot(), false, 'root-native', 1, undefined, { maxRecallChars: 256 })
  const large = await remember(small.ctx, '候选大正文'.repeat(60), { title: '大正文候选', candidate: true })
  const reader = await small.ctx.agents.create({ sessionId: SessionId('oversize-reader'), agentOptions: { provider: 'controlled', model: 'test' } })
  small.provider.command = { action: 'read', id: large.id }
  await run(reader.agent, '检查来源')
  expect(memoryContext(small.provider.requests.at(-1)).join('')).toBe('')
  expect(JSON.stringify(small.provider.requests.at(-1)?.messages)).toContain('invalid')
  await reader.dispose()
})
