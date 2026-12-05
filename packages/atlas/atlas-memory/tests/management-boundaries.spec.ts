/** 真实 Loader 中的管理 API、完整目录和失效投影边界。 */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { AtlasEntityId, AtlasMemoryId, AtlasPreparationId, AtlasValidationId, MemoryCreateRequest, MemoryEditRequest,
  MemorySnapshot } from '../src/types.ts'
import { boot, freshRoot, remember, unwrap, run, memoryContext } from './harness.ts'

const entityId = (value: string): AtlasEntityId => brandString<AtlasEntityId>(value)
const memoryId = (value: string): AtlasMemoryId => brandString<AtlasMemoryId>(value)
const source = { text: '本人核验的原文', label: '合成来源' }

it('leaves unknown attributes and unrelated natural questions out of actual requests and clears earlier evidence', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const entity = unwrap(await ctx.atlasMemory.entity({ name: '银杏计划', aliases: [], type: 'project', description: '',
    scope: { kind: 'personal' } }))
  await remember(ctx, '银杏计划由陆宁负责。', { entities: [entity.id] })
  await remember(ctx, '银杏计划在周三评审。', { entities: [entity.id] })
  const handle = await ctx.agents.create({ sessionId: SessionId('abstention-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
  for (const query of ['银杏计划的银行账户是多少？', '玛雅博物馆位于哪里？']) {
    await run(handle.agent, query)
    expect(memoryContext(provider.requests.at(-1)).join(''), query).toBe('')
  }
  await run(handle.agent, '银杏计划的评审时间是什么？')
  expect(memoryContext(provider.requests.at(-1)).join('')).toContain('银杏计划在周三评审。')
  expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain('陆宁')
  await run(handle.agent, '银杏计划的银行账户是多少？')
  expect(memoryContext(provider.requests.at(-1)).join('')).toBe('')
  await handle.dispose()
})

it('rejects invalid create, edit and scope requests before changing the library', async () => {
  const { ctx } = await boot(await freshRoot())
  const request: MemoryCreateRequest = { title: '题目', text: '事实', scope: { kind: 'personal' }, kind: 'fact', source, candidate: false }
  for (const change of [{ title: '' }, { scope: { kind: 'project' as const, key: 'relative' } },
    { scope: { kind: 'project' as const, key: '/project/../other' } }, { source: { ...source, text: ' ' } },
    { entities: [entityId('missing')] }, { validFrom: 5, validUntil: 3 }]) {
    expect(await ctx.atlasMemory.create({ ...request, ...change })).toEqual({ ok: false, code: 'invalid' })
  }
  expect(await ctx.atlasMemory.edit({ id: memoryId('missing'), ifVersion: 'v1', action: 'confirm' })).toEqual({ ok: false, code: 'not-found' })
  const entry = await remember(ctx, '初始内容')
  expect(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: '', action: 'confirm' })).toEqual({ ok: false, code: 'invalid' })
  expect(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: 'old', action: 'confirm' })).toEqual({ ok: false, code: 'conflict' })
  const invalid: Partial<MemoryEditRequest>[] = [{ action: 'rollback', revision: 99 }, { action: 'revise' },
    { action: 'revise', text: '新正文' }, { action: 'revise', text: '新正文', source: { ...source, text: ' ' } },
    { action: 'revise', text: '新正文', source, scope: { kind: 'project', key: 'relative' } },
    { action: 'revise', text: '新正文', source, validFrom: 8, validUntil: 2 },
    { action: 'revise', text: '新正文', source, entities: [entityId('missing')] }]
  for (const change of invalid) expect(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'revise', ...change }))
    .toEqual({ ok: false, code: 'invalid' })
  expect(ctx.atlasMemory.catalog().entries[0]?.text).toBe(entry.text)
})

it('preserves selected references, resets validity and restores exact historic title, source and scope', async () => {
  const { ctx } = await boot(await freshRoot())
  const entity = unwrap(await ctx.atlasMemory.entity({ name: '水杉', type: 'project', aliases: [], description: '', scope: { kind: 'personal' } }))
  let entry = await remember(ctx, '水杉周四发布', { entities: [entity.id], validFrom: 1, validUntil: Date.now() + 100000 })
  entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'revise', text: '水杉周五发布',
    title: '新的发布标题', source, entities: [entity.id], validFrom: null, validUntil: null }))
  expect(entry.entities).toEqual([entity.id]); expect(entry.validFrom).toBeNull()
  entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'rollback', revision: 1 }))
  expect(entry).toMatchObject({ title: '水杉周四发布', text: '水杉周四发布', validFrom: 1 })
  entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'withdraw' }))
  expect(entry.status).toBe('withdrawn')
  entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'forget' }))
  expect(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'enable' })).toEqual({ ok: false, code: 'not-found' })
  expect(ctx.atlasMemory.search({ query: '水杉' })).toEqual([])
})

it('lists complete manageable metadata and entity impact independently of graph limits', async () => {
  const { ctx } = await boot(await freshRoot(), false, 'root-native', 64, undefined,
    { graphMaxEntities: 1, graphMaxEvidence: 1, graphMaxRelations: 1 })
  const a = unwrap(await ctx.atlasMemory.entity({ name: '紫藤', type: 'project', aliases: ['Wisteria'], description: '目录中的项目', scope: { kind: 'personal' } }))
  const b = unwrap(await ctx.atlasMemory.entity({ name: '园艺组', type: 'organization', aliases: [], description: '', scope: { kind: 'personal' } }))
  const c = unwrap(await ctx.atlasMemory.entity({ name: '第三方', type: 'person', aliases: [], description: '', scope: { kind: 'personal' } }))
  const foreign = unwrap(await ctx.atlasMemory.entity({ name: '其他项目', type: 'project', aliases: [], description: '', scope: { kind: 'project', key: '/other' } }))
  let first = await remember(ctx, '紫藤上线周一', { entities: [a.id, b.id] })
  await remember(ctx, '紫藤验收周五', { entities: [a.id, c.id] })
  await remember(ctx, '紫藤候选', { entities: [a.id], candidate: true })
  await remember(ctx, '其他范围内容', { scope: foreign.scope })
  for (const request of [
    { from: entityId('missing'), to: b.id, label: '负责', memoryId: first.id },
    { from: a.id, to: entityId('missing'), label: '负责', memoryId: first.id },
    { from: a.id, to: b.id, label: '负责', memoryId: memoryId('missing') },
    { from: foreign.id, to: b.id, label: '负责', memoryId: first.id },
    { from: a.id, to: foreign.id, label: '负责', memoryId: first.id },
    { from: a.id, to: b.id, label: ' ', memoryId: first.id },
  ]) expect(await ctx.atlasMemory.relate(request)).toEqual({ ok: false, code: 'invalid' })
  const relation = { from: a.id, to: b.id, label: '负责', memoryId: first.id }
  unwrap(await ctx.atlasMemory.relate(relation)); unwrap(await ctx.atlasMemory.relate(relation))
  expect(ctx.atlasMemory.catalog().relations).toHaveLength(1)
  expect(ctx.atlasMemory.search({ query: '紫藤', scope: { kind: 'personal' } })).toHaveLength(3)
  expect(ctx.atlasMemory.search({ query: '其他', scope: { kind: 'personal' } })).toEqual([])
  const page = unwrap(ctx.atlasMemory.queryEntities({ scope: { kind: 'personal' }, query: 'Wisteria', type: 'project' }))
  expect(page.items[0]?.entity.id).toBe(a.id)
  expect(unwrap(ctx.atlasMemory.entityImpact({ id: a.id })).memories).toHaveLength(3)
  expect(ctx.atlasMemory.entityImpact({ id: entityId('missing') })).toEqual({ ok: false, code: 'not-found' })
  expect(unwrap(ctx.atlasMemory.graph({ scope: { kind: 'personal' }, includeCandidates: false })).truncated).toBe(true)
  expect(unwrap(ctx.atlasMemory.graph({ scope: { kind: 'personal' }, includeCandidates: true, query: 'Wisteria', type: 'project', entityId: a.id }))
    .matchedEntityIds).toEqual([a.id])
  expect(ctx.atlasMemory.queryEntities({ scope: { kind: 'project', key: 'relative' } })).toEqual({ ok: false, code: 'invalid' })
  expect(ctx.atlasMemory.graph({ scope: { kind: 'project', key: 'relative' }, includeCandidates: false })).toEqual({ ok: false, code: 'invalid' })
  expect(await ctx.atlasMemory.entity({ name: '', type: 'person', aliases: [], description: '', scope: { kind: 'personal' } }))
    .toEqual({ ok: false, code: 'invalid' })
  expect(await ctx.atlasMemory.entityCommand({ action: 'remove', id: entityId(''), ifRevision: 1 })).toEqual({ ok: false, code: 'invalid' })
  first = unwrap(await ctx.atlasMemory.edit({ id: first.id, ifVersion: first.version, action: 'forget' }))
  expect(ctx.atlasMemory.catalog().relations).toEqual([])
  expect((await ctx.atlasMemory.rebuildIndex()).indexedEntries).toBe(3)
})

it('restores legacy history with missing optional title and scope without inventing metadata', async () => {
  const root = await freshRoot(); const sourceCtx = (await boot(root)).ctx
  const item = await remember(sourceCtx, '当前内容')
  const backup = JSON.parse(sourceCtx.atlasMemory.exportBackup()) as { state: MemorySnapshot }
  backup.state.entries[0]!.history.push({ revision: 1, text: '旧原文', source, at: 1 })
  const { ctx } = await boot(await freshRoot())
  await ctx.atlasMemory.restoreBackup(JSON.stringify(backup))
  const restored = unwrap(await ctx.atlasMemory.edit({ id: item.id, ifVersion: item.version, action: 'rollback', revision: 1 }))
  expect(restored.text).toBe('旧原文'); expect(restored.title).toBe('当前内容')
})

it('validates method prerequisites without running a model and reconciles missing cancellations', async () => {
  const { ctx } = await boot(await freshRoot())
  const fact = await remember(ctx, '普通事实')
  const method = await remember(ctx, '可复用方法', { kind: 'method' })
  const request = { id: method.id, ifVersion: method.version, provider: 'controlled', model: 'test', format: 'json' as const }
  expect(await ctx.atlasMemory.validate({ ...request, provider: '' })).toEqual({ ok: false, code: 'invalid' })
  expect(await ctx.atlasMemory.validate({ ...request, id: fact.id })).toEqual({ ok: false, code: 'not-found' })
  expect(await ctx.atlasMemory.validate({ ...request, ifVersion: 'stale' })).toEqual({ ok: false, code: 'conflict' })
  expect(await ctx.atlasMemory.validate(request)).toEqual({ ok: false, code: 'invalid' })
  expect(await ctx.atlasMemory.prepareMethod({ id: method.id, ifVersion: method.version, preparationId: brandString<AtlasPreparationId>('p'),
    instruction: '', scope: { kind: 'personal' }, provider: 'controlled', model: 'test' })).toEqual({ ok: false, code: 'invalid' })
  expect(await ctx.atlasMemory.prepareMethod({ id: fact.id, ifVersion: fact.version, preparationId: brandString<AtlasPreparationId>('p'),
    instruction: '分类', scope: { kind: 'session', key: SessionId('session') }, provider: 'controlled', model: 'test' })).toEqual({ ok: false, code: 'not-found' })
  expect(ctx.atlasMemory.cancelValidation({ id: brandString<AtlasValidationId>('absent') })).toBe(false)
  expect(await ctx.atlasMemory.cancelPreparation({ preparationId: brandString<AtlasPreparationId>('absent') })).toBe(false)
  expect(await ctx.atlasMemory.methodCandidate({ sessionId: SessionId('absent'), messageId: brandString<MessageId>('message'),
    title: '未授权', text: '没有正反馈', scope: { kind: 'personal' } })).toEqual({ ok: false, code: 'feedback-required' })
})

it('does not resurrect capture-disabled session history when permission is restored', async () => {
  const { ctx } = await boot(await freshRoot())
  const handle = await ctx.agents.create({ sessionId: SessionId('capture-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(handle.agent, '这条消息不应在重新许可时补发')
  let catalog = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: catalog.revision, value: { ...catalog.controls,
    sessions: { [handle.agent.id]: { capture: false, recall: true } } } }))
  catalog = ctx.atlasMemory.catalog()
  expect(await ctx.atlasMemory.controls({ ifRevision: catalog.revision - 1, value: catalog.controls })).toEqual({ ok: false, code: 'conflict' })
  unwrap(await ctx.atlasMemory.controls({ ifRevision: catalog.revision, value: { ...catalog.controls, sessions: {} } }))
  expect(ctx.atlasMemory.catalog().governance.conversationExclusions?.some(value => value.sessionId === handle.agent.id)).toBe(true)
  await handle.dispose()
  const missing = SessionId('never-created')
  catalog = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: catalog.revision, value: { ...catalog.controls,
    sessions: { [missing]: { capture: false, recall: true } } } }))
  catalog = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: catalog.revision, value: { ...catalog.controls, sessions: {} } }))
  expect(await ctx.atlasMemory.temporarySession({ sessionId: missing, temporary: false,
    ifPolicyRevision: ctx.atlasMemory.catalog().governance.policyRevision })).toMatchObject({ ok: true })
})

it('reports persistence-list failure while restoring global capture without committing uncertain permission', async () => {
  const { ctx } = await boot(await freshRoot())
  let state = ctx.atlasMemory.catalog()
  unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: false } }))
  state = ctx.atlasMemory.catalog()
  const list = vi.spyOn(ctx.sessionPersistence, 'list').mockRejectedValueOnce(new Error('controlled storage failure'))
  expect(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: true } }))
    .toEqual({ ok: false, code: 'source-unavailable' })
  expect(ctx.atlasMemory.catalog().controls.capture).toBe(false)
  list.mockRestore()
})
