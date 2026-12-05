/** 稳定偏好、旧关系与并发验证通过公开持久恢复和实际模型请求验收。 */
import { expect, it } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry, MemorySnapshot } from '../src/types.ts'
import { boot, freshRoot, remember, unwrap, run, memoryContext } from './harness.ts'

function profile(id: string, text: string, updatedAt: number): MemoryEntry {
  return { id: brandString<AtlasMemoryId>(id), title: text, text, kind: 'profile', scope: { kind: 'personal' },
    source: { text, label: '本人偏好' }, version: 'v1', revision: 1, status: 'confirmed', enabled: true,
    entities: [], history: [], validations: [], reusedSessions: [], createdAt: 1, updatedAt }
}
function snapshot(entries: MemoryEntry[]): MemorySnapshot {
  return { revision: 0, entries, entities: [], relations: [], controls: { capture: true, recall: true, sessions: {} } }
}
function recalled(request: GenerateOptions | undefined): { id: string; text: string }[] {
  const text = memoryContext(request).join('')
  if (text === '') return []
  return z.array(z.object({ id: z.string(), text: z.string() })).parse(JSON.parse(text.slice(text.indexOf('\n') + 1)))
}
const broadQuery = 'tea coffee budget volcano orbit plasma archive cobalt canoe velvet'

it('orders nonmatching stable profiles by lexical relevance before recency and applies the explicit fallback quota', async () => {
  const higher = profile('profile-higher', 'Tea coffee preferences', 1)
  const newer = profile('profile-newer', 'Tea preferences', 5)
  for (const limit of [0, 1]) {
    const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { profileRecallLimit: limit })
    await ctx.atlasMemory.restoreBackup(JSON.stringify({ format: 'atlas-memory', version: 2, state: snapshot([newer, higher]) }))
    const owner = await ctx.agents.create({ sessionId: SessionId(`profile-relevance-${limit}`),
      agentOptions: { provider: 'controlled', model: 'test' } })
    await run(owner.agent, broadQuery)
    expect(recalled(provider.requests.at(-1)).map(value => value.id)).toEqual(limit === 0 ? [] : [higher.id])
    await owner.dispose()
  }
})

it('orders equal-relevance nonmatching profiles by their saved update times', async () => {
  const older = profile('profile-older', 'Tea preference from an earlier statement', 1)
  const newer = profile('profile-newer', 'Tea preference from a later statement', 5)
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, { profileRecallLimit: 1 })
  await ctx.atlasMemory.restoreBackup(JSON.stringify({ format: 'atlas-memory', version: 2, state: snapshot([older, newer]) }))
  const owner = await ctx.agents.create({ sessionId: SessionId('profile-recency'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, broadQuery)
  expect(recalled(provider.requests.at(-1)).map(value => value.id)).toEqual([newer.id])
  await owner.dispose()
})

it('defaults a minimally configured native composition to eight stable profiles without filling past that quota', async () => {
  const entries = Array.from({ length: 10 }, (_, index) => profile(`profile-${index}`, `阅读偏好${index}`, index + 1))
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined, {}, true)
  await ctx.atlasMemory.restoreBackup(JSON.stringify({ format: 'atlas-memory', version: 2, state: snapshot(entries) }))
  const owner = await ctx.agents.create({ sessionId: SessionId('profile-default-quota'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, 'volcano uranium meadow')
  expect(recalled(provider.requests.at(-1)).map(value => value.id)).toEqual(entries.toReversed().slice(0, 8).map(entry => entry.id))
  await owner.dispose()
})

it('treats a legacy relation without a revision as supporting only the first memory revision', async () => {
  const first = { ...profile('first-knowledge', '原始负责人关系', 1), kind: 'fact' as const }
  const revised = { ...profile('revised-knowledge', '已修订负责人关系', 2), kind: 'fact' as const, revision: 2 }
  const from = brandString<AtlasEntityId>('legacy-project'); const to = brandString<AtlasEntityId>('legacy-owner')
  first.entities = [from]; revised.entities = [from]
  const state = snapshot([first, revised])
  state.entities = [{ id: from, name: '雪松计划', aliases: [], scope: { kind: 'personal' } },
    { id: to, name: '宋宁', aliases: [], scope: { kind: 'personal' } }]
  state.relations = [{ from, to, memoryId: first.id, label: '当前第一版依据' },
    { from, to, memoryId: revised.id, label: '不能沿用到第二版' }]
  const { ctx } = await boot(await freshRoot())
  await ctx.atlasMemory.restoreBackup(JSON.stringify({ format: 'atlas-memory', version: 2, state }))
  const graph = unwrap(ctx.atlasMemory.graph({ scope: { kind: 'personal' }, includeCandidates: false, entityId: from }))
  expect(graph.relations.map(relation => relation.label)).toEqual(['当前第一版依据'])
  expect(graph.entities.map(entity => entity.id)).toEqual([from, to])
})

it('keeps another memory validation active when an unrelated record is forgotten', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const unrelated = await remember(ctx, '独立知识A')
  const method = await remember(ctx, '独立方法B', { kind: 'method' })
  const checking = unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version,
    prompt: 'HANG_PROBE', expected: '不会自然完成', provider: 'controlled', model: 'test' }))
  const validation = checking.validations.at(-1)
  if (validation === undefined) throw new Error('缺少公开验证记录')
  await expect.poll(() => provider.requests.some(request => JSON.stringify(request.messages).includes('HANG_PROBE'))).toBe(true)
  const request = provider.requests.find(request => JSON.stringify(request.messages).includes('HANG_PROBE'))
  try {
    unwrap(await ctx.atlasMemory.edit({ id: unrelated.id, ifVersion: unrelated.version, action: 'forget' }))
    expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === unrelated.id)?.status).toBe('forgotten')
    expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.validations.at(-1)?.status).toBe('running')
    expect(request?.signal?.aborted).toBe(false)
  } finally { expect(ctx.atlasMemory.cancelValidation({ id: validation.id })).toBe(true) }
  await expect.poll(() => ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.validations.at(-1)?.status)
    .toBe('interrupted')
})
