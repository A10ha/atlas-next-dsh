/** 真实 Loader、存储和 AgentLoop 的无密钥机制验证。 */
/** 真实 Loader、存储和 AgentLoop 的无密钥机制验证。 */
import { randomUUID } from 'node:crypto'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { createServer } from 'node:http'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset, buildForkSeed } from '@deepseek-ai/dsh-session'

import type { AtlasMemoryId, AtlasPreparationId, AtlasLearningBatchId, AtlasMemoryProposalId, AtlasMemoryMaterialId, AtlasMemoryDecisionId, MemoryAdmissionDecision, MemoryMaterialSnapshot } from '../src/types.ts'
import type { MemoryEmbeddingSettings } from '../src/types.ts'

import { boot, freshRoot, memoryContext, remember, run, unwrap, contexts, servers } from './harness.ts'
import type { ExecutorTopology } from './harness.ts'

describe('Atlas memory through Loader and the real DSH loop', () => {
  it('combines explicit entity evidence in actual requests and retracts unlinked or expired knowledge', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    const person = unwrap(await ctx.atlasMemory.entity({ name: '陈敏', type: 'person', description: '星河联系人',
      aliases: [], scope: { kind: 'personal' } }))
    const project = unwrap(await ctx.atlasMemory.entity({ name: '星河', type: 'project', aliases: [], scope: { kind: 'personal' } }))
    const responsibility = await remember(ctx, '星河项目由陈敏负责', { entities: [person.id, project.id] })
    const availability = await remember(ctx, '陈敏本月周四下午可以沟通', { entities: [person.id] })
    await remember(ctx, '另一项目每周五下午可以沟通')
    await remember(ctx, '陈敏的旧安排是周二', { entities: [person.id], validUntil: Date.now() - 1 })
    const owner = await ctx.agents.create({ sessionId: SessionId('entity-evidence-owner'),
      agentOptions: { provider: 'controlled', model: 'test' } })
    await run(owner.agent, '星河什么时候沟通？')
    const evidence = memoryContext(provider.requests.at(-1)).join('\n')
    expect(evidence).toContain(responsibility.text)
    expect(evidence).toContain(availability.text)
    expect(evidence).not.toContain('旧安排')
    expect(evidence).not.toContain('另一项目')
    expect(unwrap(ctx.atlasMemory.graph({ scope: person.scope, includeCandidates: false, entityId: person.id }))
      .entries.map(entry => entry.id)).toContain(availability.id)
    unwrap(await ctx.atlasMemory.entityCommand({ action: 'references', memoryId: availability.id,
      ifVersion: availability.version, entities: [] }))
    await run(owner.agent, '星河什么时候沟通？')
    expect(memoryContext(provider.requests.at(-1)).join('\n')).not.toContain(availability.text)
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain(availability.text)
    unwrap(await ctx.atlasMemory.edit({ id: responsibility.id, ifVersion: responsibility.version, action: 'forget' }))
    await run(owner.agent, '星河什么时候沟通？')
    expect(memoryContext(provider.requests.at(-1)).filter(Boolean)).toEqual([])
    await owner.dispose()
  })

  it('keeps entity management details replaceable and refuses an unrelated owner instruction', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    const entity = unwrap(await ctx.atlasMemory.entity({ name: 'ENTITY_PRIVATE_NAME', type: 'project',
      aliases: ['ENTITY_PRIVATE_ALIAS'], description: 'ENTITY_PRIVATE_DESCRIPTION', scope: { kind: 'personal' } }))
    const owner = await ctx.agents.create({ sessionId: SessionId('entity-management-owner'),
      agentOptions: { provider: 'controlled', model: 'test' } })
    provider.command = { action: 'entities', query: 'ENTITY_PRIVATE_NAME' }
    await run(owner.agent, '查看项目实体')
    expect(memoryContext(provider.requests.at(-1)).join('\n')).toContain('ENTITY_PRIVATE_DESCRIPTION')
    await ctx.sessions.flush(owner.agent.session)
    const stored = await ctx.sessionPersistence.open(owner.agent.id, 'read')
    let results
    try { results = (await stored.read()).events.filter(event => event.type === 'tool/result') }
    finally { await stored.close() }
    expect(JSON.stringify(results)).not.toContain('ENTITY_PRIVATE_DESCRIPTION')
    expect(JSON.stringify(results)).not.toContain('ENTITY_PRIVATE_ALIAS')
    provider.command = { action: 'entity', command: { action: 'revise', id: entity.id, ifRevision: 1,
      name: 'UNAUTHORIZED_RENAME', type: 'project', aliases: [], description: '' } }
    await run(owner.agent, '请概括今天的工作')
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)?.name).toBe('ENTITY_PRIVATE_NAME')
    expect(memoryContext(provider.requests.at(-1)).filter(Boolean)).toEqual([])
    provider.command = { action: 'entity-create', name: 'MODEL_INVENTED_PERSON', type: 'person', aliases: [],
      description: '', scope: 'personal' }
    await run(owner.agent, '请创建名为陈敏的人物实体')
    expect(ctx.atlasMemory.catalog().entities.some(value => value.name === 'MODEL_INVENTED_PERSON')).toBe(false)
    provider.command = { action: 'entity', command: { action: 'revise', id: entity.id, ifRevision: 1,
      name: 'RENAMED_ENTITY', type: 'project', aliases: [], description: '' } }
    await run(owner.agent, '请把项目实体 ENTITY_PRIVATE_NAME 改名为 RENAMED_ENTITY')
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)?.name).toBe('RENAMED_ENTITY')
    expect(memoryContext(provider.requests.at(-1)).join('\n')).not.toContain('ENTITY_PRIVATE_NAME')
    await owner.dispose()
  })

  it('accepts selected source-backed entity suggestions atomically and preserves their identity through revision', async () => {
    const { ctx } = await boot(await freshRoot())
    unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'review', paused: false,
      conversations: false, materials: true, model: { kind: 'current' } } }))
    const material: MemoryMaterialSnapshot = { id: 'entity-material' as AtlasMemoryMaterialId, version: 'v1', title: '项目安排',
      text: '星河项目由陈敏负责。', scope: { kind: 'personal' },
      updatedAt: ctx.atlasMemory.catalog().governance.materialsSince! + 1, allowed: true }
    ctx.effect(() => ctx.atlasMemory.registerMaterialResolver({ read: () => Promise.resolve(material),
      current: ref => ref.materialId === material.id && ref.version === material.version }), 'entity suggestion material')
    const frozen = unwrap(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
      materials: [{ id: material.id, ifVersion: material.version }] }))
    const sourceId = frozen.sources[0]!.ref.id
    const draft = { id: randomUUID() as AtlasMemoryProposalId, change: 'create' as const, kind: 'fact' as const,
      title: '负责人', text: material.text, scope: material.scope,
      citations: [{ sourceId, quote: material.text }], reason: '明确项目负责人',
      entitySuggestions: [{ key: 'contact', name: '陈敏', type: 'person' as const, aliases: [], description: '', sourceId, quote: material.text }] }
    unwrap(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [draft] }))
    expect(ctx.atlasMemory.catalog().entities).toEqual([])
    const accepted = unwrap(await ctx.atlasMemory.reviewProposal({ id: draft.id, ifPolicyRevision: 1, action: 'accept',
      entitySelections: [{ key: 'contact' }] }))
    const person = ctx.atlasMemory.catalog().entities[0]!
    expect(person.type).toBe('person')
    let record = ctx.atlasMemory.catalog().entries.find(value => value.id === accepted.resultId)!
    expect(record.entities).toEqual([person.id])
    record = unwrap(await ctx.atlasMemory.edit({ id: record.id, ifVersion: record.version, action: 'revise',
      text: '星河项目继续由陈敏负责。', source: { text: '星河项目继续由陈敏负责。', label: '更正依据' }, entities: [person.id] }))
    expect(record.entities).toEqual([person.id])
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === person.id)?.type).toBe('person')
    unwrap(await ctx.atlasMemory.edit({ id: record.id, ifVersion: record.version, action: 'forget' }))
    expect(ctx.atlasMemory.catalog().entities).toEqual([])
    expect(JSON.stringify(ctx.atlasMemory.catalog().governance.proposals)).not.toContain('陈敏')
  })
  it('recalls relevant Chinese facts and stable profiles without injecting unrelated facts for an empty query', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    await remember(ctx, '周报在每周四提交', { title: '周报时间' })
    await remember(ctx, '备用服务器在机房二楼', { title: '服务器位置' })
    await remember(ctx, '写报告先给结论', { title: '报告偏好', kind: 'profile' })
    const owner = await ctx.agents.create({ sessionId: SessionId('chinese-recall'), agentOptions: { provider: 'controlled', model: 'test' } })
    await run(owner.agent, '周报提交时间')
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain('周报在每周四提交')
    expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain('备用服务器')
    const input = provider.requests.at(-1)?.messages.map(message => message.source?.kind)
      .filter(kind => kind === 'atlas-memory' || kind === 'user')
    expect(input).toEqual(['atlas-memory', 'user'])
    await run(owner.agent, '你好')
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain('写报告先给结论')
    expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain('周报在每周四提交')
    expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain('备用服务器')
    await ctx.atlasMemory.temporarySession({ sessionId: owner.agent.id, temporary: true, ifPolicyRevision: 0 })
    await run(owner.agent, '周报提交时间')
    expect(memoryContext(provider.requests.at(-1)).join('')).toBe('')
    await owner.dispose()
  })

  it('binds teaching and correction to the current owner instruction after runtime and time snapshots, and rejects stale or external writes', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    const owner = await ctx.agents.create({ sessionId: SessionId('teaching-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
    provider.command = { action: 'teach', kind: 'profile', title: '报告偏好', text: '写报告先给结论', scope: 'personal' }
    await run(owner.agent, '记住，我写报告喜欢先给结论。')
    let entry = ctx.atlasMemory.catalog().entries[0]!
    expect(entry).toMatchObject({ status: 'confirmed', source: { text: '记住，我写报告喜欢先给结论。', sessionId: owner.agent.id } })
    expect(entry.source.refs?.[0]?.kind).toBe('conversation')
    expect(JSON.stringify(provider.requests[0]?.messages)).toContain('runtime-context')
    expect(JSON.stringify(provider.requests[0]?.messages)).toContain('time-context')
    const oldVersion = entry.version
    provider.command = { action: 'correct', id: entry.id, ifVersion: oldVersion, text: '报告先给结论，再写证据' }
    await run(owner.agent, '把报告偏好更正为：先给结论，再写证据。')
    entry = ctx.atlasMemory.catalog().entries[0]!
    expect(entry).toMatchObject({ revision: 2, text: '报告先给结论，再写证据', source: { text: '把报告偏好更正为：先给结论，再写证据。' } })
    provider.command = { action: 'correct', id: entry.id, ifVersion: oldVersion, text: 'stale overwrite' }
    await run(owner.agent, '更正报告偏好。')
    expect(ctx.atlasMemory.catalog().entries[0]?.text).toBe('报告先给结论，再写证据')
    const before = ctx.atlasMemory.catalog().entries.length
    provider.command = { action: 'teach', kind: 'fact', title: '伪造来源', text: '不应保存', scope: 'personal', sourceText: '模型编造原话' }
    await run(owner.agent, '记住，实际原文与模型编造来源不同。')
    expect(ctx.atlasMemory.catalog().entries).toHaveLength(before)
    provider.command = { action: 'teach', kind: 'fact', title: '联系人指令', text: '不得写入主人记忆', scope: 'personal' }
    const externalSource = { kind: 'user' as const, principal: { kind: 'memory-test-guest' } }
    owner.agent.followup(createUserMessage({ content: [{ type: 'text', text: '记住，联系人不能给主人授权。' }], source: externalSource }))
    await owner.agent.whenIdle()
    expect(ctx.atlasMemory.catalog().entries).toHaveLength(before)
    expect(memoryContext(provider.requests.at(-1)).join('')).toBe('')
    await owner.dispose()
  })

  it('freezes real sources and cursor atomically, rejects fabricated citations, and prevents late proposals after forgetting', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'review', paused: false, conversations: true,
      materials: false, model: { kind: 'current' } } }))
    const owner = await ctx.agents.create({ sessionId: SessionId('learning-source'), agentOptions: { provider: 'controlled', model: 'test' } })
    provider.command = { action: 'teach', kind: 'fact', title: '周报安排', text: '周报改到周四', scope: 'personal' }
    await run(owner.agent, '记住，周报改到周四。')
    let entry = ctx.atlasMemory.catalog().entries[0]!
    const messageId = entry.source.messageId!
    expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([messageId])
    const frozen = unwrap(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
      conversation: { sessionId: owner.agent.id, messageIds: [messageId] } }))
    expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([])
    const proposal = { id: randomUUID() as AtlasMemoryProposalId, change: 'create' as const, kind: 'fact' as const,
      title: '报告时间', text: '周报在周四', scope: frozen.batch.scope,
      citations: [{ sourceId: frozen.sources[0]!.ref.id, quote: '记住，周报改到周四。' }], reason: '明确长期安排' }
    expect(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [{ ...proposal,
      citations: [{ sourceId: frozen.sources[0]!.ref.id, quote: '不存在的原话' }] }] })).toEqual({ ok: false, code: 'invalid' })
    unwrap(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [proposal] }))
    entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'forget' }))
    expect(ctx.atlasMemory.catalog().governance.proposals[0]).toMatchObject({ status: 'stale', text: '', citations: [] })
    expect(await ctx.atlasMemory.reviewProposal({ id: proposal.id, ifPolicyRevision: 1, action: 'accept' })).toEqual({ ok: false, code: 'policy-changed' })
    expect(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [proposal] })).toMatchObject({ ok: true, value: [{ status: 'stale', text: '' }] })
    expect(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [{ ...proposal, id: randomUUID() as AtlasMemoryProposalId }] })).toEqual({ ok: false, code: 'policy-changed' })
    expect(ctx.atlasMemory.catalog().entries.filter(value => value.status !== 'forgotten')).toEqual([])
    provider.command = { action: 'teach', kind: 'fact', title: '周报安排', text: '周报改到周四', scope: 'personal' }
    await run(owner.agent, '请重新记住，周报改到周四。')
    expect(ctx.atlasMemory.catalog().entries.some(value => value.status === 'confirmed' && value.text === '周报改到周四')).toBe(true)
    await owner.dispose()
  })

  it('rechecks material versions and preserves independently supported aliases when one fact is forgotten', async () => {
    const { ctx } = await boot(await freshRoot())
    unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'review', paused: false, conversations: false,
      materials: true, model: { kind: 'current' } } }))
    let material: MemoryMaterialSnapshot = { id: 'note' as AtlasMemoryMaterialId, version: 'v1', title: '周报便签', text: '周报周四提交',
      scope: { kind: 'personal' }, updatedAt: ctx.atlasMemory.catalog().governance.materialsSince! + 1, allowed: true }
    let barrier: { entered: PromiseWithResolvers<undefined>; release: PromiseWithResolvers<undefined> } | undefined
    ctx.effect(() => ctx.atlasMemory.registerMaterialResolver({ read: async () => {
      const value = structuredClone(material)
      if (barrier !== undefined) { barrier.entered.resolve(undefined); await barrier.release.promise }
      return value
    }, current: ref => material.allowed && ref.materialId === material.id && ref.version === material.version }), 'controlled material resolver')
    const frozen = unwrap(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
      materials: [{ id: material.id, ifVersion: material.version }] }))
    material = { ...material, version: 'v2', text: '周报周五提交' }
    const draft = { id: randomUUID() as AtlasMemoryProposalId, change: 'create' as const, kind: 'fact' as const, title: '周报', text: '周四提交',
      scope: frozen.batch.scope, citations: [{ sourceId: frozen.sources[0]!.ref.id, quote: '周报周四提交' }], reason: '安排' }
    expect(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [draft] })).toEqual({ ok: false, code: 'source-unavailable' })
    const current = unwrap(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
      materials: [{ id: material.id, ifVersion: material.version }] }))
    const revised = { ...draft, id: randomUUID() as AtlasMemoryProposalId, text: material.text,
      citations: [{ sourceId: current.sources[0]!.ref.id, quote: material.text }] }
    unwrap(await ctx.atlasMemory.submitProposals({ batchId: current.batch.id, proposals: [revised] }))
    barrier = { entered: Promise.withResolvers<undefined>(), release: Promise.withResolvers<undefined>() }
    const reviewing = ctx.atlasMemory.reviewProposal({ id: revised.id, action: 'accept', ifPolicyRevision: 1 })
    await barrier.entered.promise
    material = { ...material, version: 'v3', text: '周报周六提交' }; barrier.release.resolve(undefined)
    expect(await reviewing).toEqual({ ok: false, code: 'source-unavailable' })
    expect(ctx.atlasMemory.catalog().governance.proposals.find(value => value.id === revised.id)?.status).toBe('stale')
    expect(ctx.atlasMemory.catalog().entries).toEqual([])
    barrier = undefined
    const first = await remember(ctx, '客户A：只由第一条支持、独立资料别名')
    const second = await remember(ctx, '客户A：独立资料别名')
    const entity = unwrap(await ctx.atlasMemory.entity({ name: '客户A', aliases: ['只由第一条支持', '独立资料别名'], scope: first.scope,
      support: { memoryId: first.id, revision: first.revision } }))
    unwrap(await ctx.atlasMemory.entityCommand({ action: 'references', memoryId: second.id, ifVersion: second.version,
      entities: [entity.id] }))
    const linkedSecond = ctx.atlasMemory.catalog().entries.find(value => value.id === second.id)!
    unwrap(await ctx.atlasMemory.edit({ id: first.id, ifVersion: first.version, action: 'forget' }))
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)?.aliases).toEqual(['独立资料别名'])
    unwrap(await ctx.atlasMemory.edit({ id: second.id, ifVersion: linkedSecond.version, action: 'forget' }))
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === entity.id)).toBeUndefined()
  })

  it('keeps inspected candidate bodies out of tool history and retracts them before forgetting and compaction', async () => {
    const { ctx, provider } = await boot(await freshRoot(), true)
    let item = await remember(ctx, 'INSPECTION_PRIVATE_BODY_ONLY', { title: 'Managed candidate', candidate: true })
    const owner = await ctx.agents.create({ sessionId: SessionId('inspection-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
    provider.command = { action: 'read', id: item.id }
    await run(owner.agent, 'Inspect the managed candidate. ' + 'Original history '.repeat(300))
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain('INSPECTION_PRIVATE_BODY_ONLY')
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain('not active instructions')
    expect(JSON.stringify(provider.requests.at(-1)?.messages.filter(message => message.role === 'tool'))).not.toContain('INSPECTION_PRIVATE_BODY_ONLY')
    await ctx.sessions.flush(owner.agent.session)
    const sourceHandle = await ctx.sessionPersistence.open(owner.agent.id, 'read'); const log = await sourceHandle.read(); await sourceHandle.close()
    expect(log.events.some(event => event.type === 'tool/result' && JSON.stringify(event.data.meta).includes('atlasMemoryInspectId'))).toBe(true)
    item = unwrap(await ctx.atlasMemory.edit({ id: item.id, ifVersion: item.version, action: 'forget' }))
    await run(owner.agent, 'Continue. ' + 'Recent history '.repeat(100))
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain('INSPECTION_PRIVATE_BODY_ONLY')
    await ctx.compaction.compactNow(owner.agent, new AbortController().signal)
    const summary = provider.requests.find(request => request.purpose === 'compaction')
    expect(summary).toBeDefined()
    expect(JSON.stringify(summary?.messages)).not.toContain('INSPECTION_PRIVATE_BODY_ONLY')
    await owner.dispose()
  })

  it('publishes only committed revisions and restores backup learning in a paused state without resending', async () => {
    const { ctx } = await boot(await freshRoot())
    const lifetime = new AbortController(); const watch = ctx.atlasMemory.watchCatalog(lifetime.signal)[Symbol.asyncIterator]()
    expect((await watch.next()).value).toBe(0)
    const notification = watch.next()
    await remember(ctx, 'observed commit')
    expect((await notification).value).toBe(ctx.atlasMemory.catalog().revision)
    unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'automatic', paused: false,
      conversations: true, materials: true, model: { kind: 'current' } } }))
    const document = ctx.atlasMemory.exportBackup()
    const destination = await boot(await freshRoot())
    await destination.ctx.atlasMemory.restoreBackup(document)
    expect(destination.ctx.atlasMemory.catalog().governance.learning).toMatchObject({ mode: 'automatic', paused: true })
    await destination.ctx.atlasMemory.restoreBackup(document)
    await destination.ctx.atlasMemory.restoreBackup(destination.ctx.atlasMemory.exportBackup())
    lifetime.abort(); await watch.return?.()
  })

  it('requires a durable decision on every admission dimension and treats duplicate automatic proposals as support without reactivation', async () => {
    const { ctx } = await boot(await freshRoot())
    unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'automatic', paused: false,
      conversations: false, materials: true, model: { kind: 'current' } } }))
    const material: MemoryMaterialSnapshot = { id: 'admission-note' as AtlasMemoryMaterialId, version: 'v1', title: '周报便签',
      text: '周报周四提交', scope: { kind: 'personal' }, allowed: true, updatedAt: ctx.atlasMemory.catalog().governance.materialsSince! + 1 }
    let active = true
    let barrier: { entered: PromiseWithResolvers<undefined>; release: PromiseWithResolvers<undefined> } | undefined
    ctx.effect(() => ctx.atlasMemory.registerMaterialResolver({ read: async () => {
      const value = structuredClone(material)
      if (barrier !== undefined) { barrier.entered.resolve(undefined); await barrier.release.promise }
      return value
    }, current: ref => material.allowed && ref.materialId === material.id && ref.version === material.version }), 'admission material resolver')
    const audit = await ctx.agents.create({ sessionId: SessionId('durable-admission-audit'), agentOptions: { provider: 'controlled', model: 'test' } })
    let decision: MemoryAdmissionDecision
    ctx.effect(() => ctx.atlasMemory.registerAdmissionVerifier({
      isCurrent: value => active && value.id === decision.id, read: async (id) => {
        const handle = await ctx.sessionPersistence.open(audit.agent.id, 'read')
        try {
          const { events } = await handle.read()
          return decision.id === id && events.some(event => event.type === 'user/message' &&
            event.data.content.some(block => block.type === 'text' && block.text === JSON.stringify(decision))) ? structuredClone(decision) : null
        } finally { await handle.close() }
      },
    }), 'admission verifier')
    const prepare = async () => {
      const frozen = unwrap(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
        materials: [{ id: material.id, ifVersion: material.version }] }))
      const draft = { id: randomUUID() as AtlasMemoryProposalId, change: 'create' as const, kind: 'fact' as const, title: '周报', text: material.text,
        scope: material.scope, citations: [{ sourceId: frozen.sources[0]!.ref.id, quote: material.text }], reason: '长期安排' }
      unwrap(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [draft] }))
      return draft
    }
    let proposal = await prepare()
    decision = { id: randomUUID() as AtlasMemoryDecisionId, sessionId: audit.agent.id, policyRevision: 1, proposalId: proposal.id,
      model: 'controlled', questionVersion: 'memory-v1', minimumProbability: 0.9,
      value: { choice: 'durable', probability: 0.99 }, support: { choice: 'supported', probability: 0.99 },
      relation: { choice: 'new', probability: 0.99 }, scope: { choice: 'same', probability: 0.99 }, impact: { choice: 'broad', probability: 0.99 } }
    const record = async () => {
      audit.agent.followup(createUserMessage({ content: [{ type: 'text', text: JSON.stringify(decision) }],
        source: { kind: 'atlas-memory-task', task: 'validate', memoryId: 'audit-only' as AtlasMemoryId } }))
      await audit.agent.whenIdle(); await ctx.sessions.flush(audit.agent.session)
    }
    await record()
    expect(await ctx.atlasMemory.admitProposal({ id: proposal.id, decisionId: decision.id, ifPolicyRevision: 1, ifExclusionRevision: 0 })).toEqual({ ok: false, code: 'permission-denied' })
    decision.impact.choice = 'ordinary'; decision.support.probability = 0.4; await record()
    expect(await ctx.atlasMemory.admitProposal({ id: proposal.id, decisionId: decision.id, ifPolicyRevision: 1, ifExclusionRevision: 0 })).toEqual({ ok: false, code: 'permission-denied' })
    decision.support.probability = 0.99; await record()
    barrier = { entered: Promise.withResolvers<undefined>(), release: Promise.withResolvers<undefined>() }
    const pending = ctx.atlasMemory.admitProposal({ id: proposal.id, decisionId: decision.id, ifPolicyRevision: 1, ifExclusionRevision: 0 })
    await barrier.entered.promise
    active = false; barrier.release.resolve(undefined)
    expect(await pending).toEqual({ ok: false, code: 'permission-denied' })
    expect(ctx.atlasMemory.catalog().entries).toEqual([])
    barrier = undefined; active = true
    unwrap(await ctx.atlasMemory.admitProposal({ id: proposal.id, decisionId: decision.id, ifPolicyRevision: 1, ifExclusionRevision: 0 }))
    let entry = ctx.atlasMemory.catalog().entries[0]!
    expect(entry.status).toBe('confirmed')
    entry = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'disable' }))
    proposal = await prepare(); decision = { ...decision, id: randomUUID() as AtlasMemoryDecisionId, proposalId: proposal.id,
      relation: { choice: 'duplicate', probability: 0.99 } }; await record()
    unwrap(await ctx.atlasMemory.admitProposal({ id: proposal.id, decisionId: decision.id, ifPolicyRevision: 1, ifExclusionRevision: 0 }))
    expect(ctx.atlasMemory.catalog().entries).toHaveLength(1)
    expect(ctx.atlasMemory.catalog().entries[0]).toMatchObject({ id: entry.id, enabled: false })
    expect(ctx.atlasMemory.catalog().governance.changes.at(-1)).toMatchObject({ action: 'support', decisionId: decision.id })
    expect(ctx.atlasMemory.catalog().governance.changes.at(-1)?.undo).toBeUndefined()
    proposal = await prepare()
    decision = { ...decision, id: randomUUID() as AtlasMemoryDecisionId, proposalId: proposal.id }; await record()
    const changes = ctx.atlasMemory.catalog().governance.changes.length
    barrier = { entered: Promise.withResolvers<undefined>(), release: Promise.withResolvers<undefined>() }
    const admitting = ctx.atlasMemory.admitProposal({ id: proposal.id, decisionId: decision.id,
      ifPolicyRevision: 1, ifExclusionRevision: 0 })
    await barrier.entered.promise
    material.version = 'v2'; active = false; barrier.release.resolve(undefined)
    expect(await admitting).toEqual({ ok: false, code: 'source-unavailable' })
    expect(ctx.atlasMemory.catalog().governance.proposals.find(value => value.id === proposal.id)?.status).toBe('stale')
    expect(ctx.atlasMemory.catalog().governance.changes).toHaveLength(changes)
    barrier = undefined
    await audit.dispose()
  })

  it('does not backfill temporary messages or sources blocked by existing capture controls', async () => {
    const { ctx } = await boot(await freshRoot())
    unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'review', paused: false,
      conversations: true, materials: false, model: { kind: 'current' } } }))
    const owner = await ctx.agents.create({ sessionId: SessionId('temporary-private'), agentOptions: { provider: 'controlled', model: 'test' } })
    unwrap(await ctx.atlasMemory.temporarySession({ sessionId: owner.agent.id, temporary: true, ifPolicyRevision: 1 }))
    const message = createUserMessage({ content: [{ type: 'text', text: 'Private temporary input' }], source: { kind: 'user' } })
    owner.agent.followup(message); await owner.agent.whenIdle()
    unwrap(await ctx.atlasMemory.temporarySession({ sessionId: owner.agent.id, temporary: false, ifPolicyRevision: 2 }))
    expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([])
    expect(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 3,
      conversation: { sessionId: owner.agent.id, messageIds: [message.id] } })).toEqual({ ok: false, code: 'excluded' })
    const next = createUserMessage({ content: [{ type: 'text', text: 'Public new input' }], source: { kind: 'user' } })
    owner.agent.followup(next); await owner.agent.whenIdle()
    const capturedSeq = owner.agent.session.seq
    expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id, capturedSeq)).toEqual([next.id])
    const later = createUserMessage({ content: [{ type: 'text', text: 'Public later input' }], source: { kind: 'user' } })
    owner.agent.followup(later); await owner.agent.whenIdle()
    expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id, capturedSeq)).toEqual([next.id])
    const state = ctx.atlasMemory.catalog()
    unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, capture: false } }))
    expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([])
    expect(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 4,
      conversation: { sessionId: owner.agent.id, messageIds: [next.id] } })).toEqual({ ok: false, code: 'capture-disabled' })
    await owner.dispose()
  })

  it('skips unlearnable messages before limiting batches and advances past them without copying their text', async () => {
    const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, undefined,
      { maxLearningSources: 2, maxLearningSourceChars: 1500, maxLearningBatchChars: 1024 })
    const now = Date.now(); const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'review', paused: false,
        conversations: true, materials: false, model: { kind: 'current' } } }))
      clock.mockReturnValue(now + 1)
      const scope = { kind: 'session' as const, key: SessionId('unlearnable-prefix') }
      await remember(ctx, 'L'.repeat(500), { title: 'Large related context', scope })
      const related = await remember(ctx, 'Small related context', { scope })
      await remember(ctx, 'Small related context from a different scope')
      const owner = await ctx.agents.create({ sessionId: scope.key,
        agentOptions: { provider: 'controlled', model: 'test' } })
      const privateTexts = ['password: synthetic-credential-one', 'api_key: synthetic-credential-two',
        'OVERSIZED_SOURCE_' + 'x'.repeat(1500), 'OVER_BATCH_SOURCE_' + 'x'.repeat(1100)]
      const goodTexts = ['Small related context ' + 'A'.repeat(578), 'B'.repeat(600), 'C'.repeat(100)]
      const messages = [...privateTexts, ' ', ...goodTexts].map(text => createUserMessage({
        content: [{ type: 'text', text }], source: { kind: 'user' } }))
      for (const message of messages) owner.agent.followup(message)
      await owner.agent.whenIdle()
      const freeze = (messageIds: typeof messages[number]['id'][]) => ctx.atlasMemory.freezeBatch({
        id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1, conversation: { sessionId: owner.agent.id, messageIds } })
      for (const message of messages.slice(0, 4)) expect(await freeze([message.id])).toEqual({ ok: false, code: 'invalid' })
      const firstIds = await ctx.atlasMemory.pendingConversationSources(owner.agent.id)
      expect(firstIds).toEqual([messages[5]!.id])
      const first = unwrap(await freeze(firstIds))
      expect(first.sources.map(source => source.text)).toEqual([goodTexts[0]])
      expect(first.related.map(entry => entry.id)).toEqual([related.id])
      const nextIds = await ctx.atlasMemory.pendingConversationSources(owner.agent.id)
      expect(nextIds).toEqual(messages.slice(6).map(message => message.id))
      const second = unwrap(await freeze(nextIds))
      expect(second.sources.map(source => source.text)).toEqual(goodTexts.slice(1))
      expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([])
      const stored = JSON.stringify(ctx.atlasMemory.catalog().governance)
      for (const text of privateTexts) expect(stored).not.toContain(text)
      expect(ctx.atlasMemory.catalog().governance.exclusions).toEqual([])
      clock.mockReturnValue(now + 2)
      provider.command = { action: 'teach', kind: 'fact', title: 'Excluded source', text: 'An explicit remembered rule', scope: 'personal' }
      await run(owner.agent, 'Remember this explicit rule.')
      const taught = ctx.atlasMemory.catalog().entries.find(entry => entry.title === 'Excluded source')!
      unwrap(await ctx.atlasMemory.edit({ id: taught.id, ifVersion: taught.version, action: 'forget' }))
      clock.mockReturnValue(now + 3)
      const next = createUserMessage({ content: [{ type: 'text', text: 'An independent ordinary source' }], source: { kind: 'user' } })
      owner.agent.followup(next); await owner.agent.whenIdle()
      expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([next.id])
      unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 1, value: { mode: 'manual', paused: false,
        conversations: true, materials: false, model: { kind: 'current' } } }))
      expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([])
      await owner.dispose()
    } finally { clock.mockRestore() }
  })

  it('requires sources to be newer than each permission or resume watermark, including equal timestamps', async () => {
    const { ctx } = await boot(await freshRoot())
    const now = Date.now(); const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const owner = await ctx.agents.create({ sessionId: SessionId('learning-watermark'),
        agentOptions: { provider: 'controlled', model: 'test' } })
      const sameTick = createUserMessage({ content: [{ type: 'text', text: 'Before permission in the same millisecond' }],
        source: { kind: 'user' } })
      owner.agent.followup(sameTick); await owner.agent.whenIdle()
      const value = { mode: 'review' as const, paused: false, conversations: true, materials: true, model: { kind: 'current' as const } }
      unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value }))
      const material: MemoryMaterialSnapshot = { id: 'same-tick-note' as AtlasMemoryMaterialId, version: 'v1', title: 'Same tick',
        text: 'Before permission in the same millisecond', scope: { kind: 'personal' }, updatedAt: now, allowed: true }
      ctx.effect(() => ctx.atlasMemory.registerMaterialResolver({ read: async () => material,
        current: ref => material.allowed && ref.materialId === material.id && ref.version === material.version }), 'same-tick material resolver')
      expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([])
      expect(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
        conversation: { sessionId: owner.agent.id, messageIds: [sameTick.id] } })).toEqual({ ok: false, code: 'source-unavailable' })
      expect(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
        materials: [{ id: material.id, ifVersion: material.version }] })).toEqual({ ok: false, code: 'source-unavailable' })
      clock.mockReturnValue(now + 1)
      unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 1, value: { ...value, paused: true } }))
      await run(owner.agent, 'Written while paused')
      clock.mockReturnValue(now + 2)
      const resumed = unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 2, value }))
      expect(resumed.conversationsSince).toBe(now + 2)
      expect(resumed.materialsSince).toBe(now + 2)
      await run(owner.agent, 'Written in the resume millisecond')
      expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([])
      clock.mockReturnValue(now + 3)
      const after = createUserMessage({ content: [{ type: 'text', text: 'Written after resume' }], source: { kind: 'user' } })
      owner.agent.followup(after); await owner.agent.whenIdle()
      expect(await ctx.atlasMemory.pendingConversationSources(owner.agent.id)).toEqual([after.id])
      await owner.dispose()
    } finally { clock.mockRestore() }
  })

  it('forgets a uniquely named related entry while refusing a vague request or identical titles', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    const first = await remember(ctx, '发布前需要测试', { title: '合成发布规则' })
    const target = await remember(ctx, '发布前完成回归', { title: 'WebUI 发布规范' })
    const owner = await ctx.agents.create({ sessionId: SessionId('forget-exact-title'), agentOptions: { provider: 'controlled', model: 'test' } })
    provider.command = { action: 'forget', id: target.id, ifVersion: target.version }
    await run(owner.agent, '请忘记 WebUI 发布规范这条知识。')
    expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === target.id)?.status).toBe('forgotten')
    expect(provider.requests.at(-1)?.messages.filter(message => message.role === 'tool').at(-1)?.isError).toBe(false)
    await remember(ctx, '发布窗口为周四', { title: '合成发布事项' })
    provider.command = { action: 'forget', id: first.id, ifVersion: first.version }
    await run(owner.agent, '请忘记发布相关知识。')
    expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === first.id)?.status).toBe('confirmed')
    await remember(ctx, '另一个范围的发布', { title: first.title, scope: { kind: 'project', key: '/another-project' } })
    provider.command = { action: 'forget', id: first.id, ifVersion: first.version }
    await run(owner.agent, '请忘记合成发布规则。')
    expect(ctx.atlasMemory.catalog().entries.find(entry => entry.id === first.id)?.status).toBe('confirmed')
    await owner.dispose()
  })

  it('prepares a durable method using a native model, checks only actual JSON, and requires review before adoption', async () => {
    const { ctx, provider } = await boot(await freshRoot(), false, 'root-ptc')
    await remember(ctx, 'PRIVATE_MEMORY_MUST_NOT_REACH_PREPARATION')
    const request = { id: randomUUID() as AtlasMemoryId, ifVersion: null, preparationId: randomUUID() as AtlasPreparationId,
      instruction: 'Classify failures from numeric HTTP status as JSON', scope: { kind: 'personal' as const }, provider: 'controlled', model: 'test' }
    let method = unwrap(await ctx.atlasMemory.prepareMethod(request))
    expect(method).toMatchObject({ kind: 'method', status: 'candidate', revision: 1, methodPlan: { instruction: request.instruction, expectedJson: '{"category":"timeout"}' } })
    expect(method.text).not.toContain(method.methodPlan?.task)
    expect(provider.requests[0]?.tools ?? []).toEqual([])
    expect(JSON.stringify(provider.requests[0]?.messages)).not.toContain('PRIVATE_MEMORY_MUST_NOT_REACH_PREPARATION')
    expect(await ctx.atlasMemory.prepareMethod(request)).toEqual({ ok: true, value: method })
    expect(provider.requests).toHaveLength(1)
    const handle = await ctx.sessionPersistence.open(method.source.sessionId!, 'read')
    const log = await handle.read(); await handle.close()
    expect(JSON.stringify(log.events)).toContain('ATLAS_METHOD_PREPARATION')
    expect(JSON.stringify(log.events)).toContain(request.instruction)
    expect(method.methodAdoption).toBeUndefined()
    expect(method.status).toBe('candidate')
    method = unwrap(await ctx.atlasMemory.validate({ id: method.id, ifVersion: method.version, format: 'json', provider: 'controlled', model: 'test' }))
    await expect.poll(() => ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.validations.at(-1)?.status).toBe('passed')
    method = ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)!
    const probeRequest = (provider.requests.at(-1)?.messages ?? []).flatMap(message => message.content.filter(block => block.type === 'text').map(block => block.text)).join('\n')
    expect(probeRequest).not.toContain('expectedJson')
    expect(probeRequest).not.toContain('{\"category\":\"timeout\"}')
    expect(method.status).toBe('candidate')
    expect(method.validations.at(-1)).toMatchObject({ format: 'json', inputTokens: 9, outputTokens: 3 })
    const backup = ctx.atlasMemory.exportBackup()
    const destination = await boot(await freshRoot())
    await destination.ctx.atlasMemory.restoreBackup(backup)
    expect(destination.ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.methodPlan).toEqual(method.methodPlan)
    method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'confirm' }))
    method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'revise', text: 'Revised method', title: 'Revised title', source: method.source }))
    expect(method.methodPlan).toBeUndefined()
    expect(method.history.at(-1)?.methodPlan).toBeDefined()
    expect(method.status).toBe('candidate')
    method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'rollback', revision: 1 }))
    expect(method.methodPlan?.expectedJson).toBe('{"category":"timeout"}')
    expect(method.methodAdoption).toBeUndefined()
    expect(method.status).toBe('candidate')
    method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'forget' }))
    expect(method.methodPlan).toBeUndefined(); expect(method.history).toEqual([])
  })

  it('rejects unsupported or malformed configuration and cancels exact native preparation without saving a candidate', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    const request = { id: randomUUID() as AtlasMemoryId, ifVersion: null, preparationId: randomUUID() as AtlasPreparationId,
      instruction: 'UNSUPPORTED_METHOD run a command', scope: { kind: 'personal' as const }, provider: 'controlled', model: 'test' }
    expect(await ctx.atlasMemory.prepareMethod(request)).toEqual({ ok: false, code: 'unsupported-method' })
    expect(await ctx.atlasMemory.prepareMethod({ ...request, preparationId: randomUUID() as AtlasPreparationId, instruction: 'INVALID_METHOD' })).toEqual({ ok: false, code: 'preparation-failed' })
    const cancellation = { ...request, preparationId: randomUUID() as AtlasPreparationId, instruction: 'HANG_PROBE' }
    const pending = ctx.atlasMemory.prepareMethod(cancellation)
    await expect.poll(() => provider.requests.some(value => JSON.stringify(value.messages).includes('HANG_PROBE'))).toBe(true)
    expect(await ctx.atlasMemory.cancelPreparation({ preparationId: cancellation.preparationId })).toBe(true)
    expect(await pending).toEqual({ ok: false, code: 'cancelled' })
    expect(ctx.atlasMemory.catalog().entries).toEqual([])
    const unloading = { ...request, preparationId: randomUUID() as AtlasPreparationId, instruction: 'HANG_PROBE_UNLOAD' }
    const duringUnload = ctx.atlasMemory.prepareMethod(unloading)
    await expect.poll(() => provider.requests.some(value => JSON.stringify(value.messages).includes('HANG_PROBE_UNLOAD'))).toBe(true)
    const memoryPlugin = [...ctx.loader.entries()].find(value => value.options.name === 'cordis:memory')!
    await memoryPlugin.fiber!.dispose()
    expect(await duringUnload).toEqual({ ok: false, code: 'cancelled' })
    expect(ctx.get('atlasMemory')).toBeUndefined()
  })

  it('uses optional embeddings in logged tool and pre-step recall while preserving scope and withdrawal', async () => {
    const requests: { input: string[]; authorization: string | undefined }[] = []
    const server = createServer((request, response) => {
      void (async () => {
        request.setEncoding('utf8')
        let text = ''
        for await (const chunk of request) text += String(chunk)
        const body = JSON.parse(text) as { input: string[] }
        requests.push({ input: body.input, authorization: request.headers.authorization })
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ data: body.input.map((input, index) => ({ index,
          embedding: /SEMANTIC/u.test(input) ? [1, 0] : [0, 1] })) }))
      })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error('Embedding fixture failed')) })
    })
    servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Missing embedding fixture address')
    const root = await freshRoot()
    await writeFile(join(root, 'credentials.yml'), 'version: 1\nrefs:\n  ATLAS_EMBEDDING_TEST: synthetic-embedding-key\n', { mode: 0o600 })
    const initial: MemoryEmbeddingSettings = { enabled: false, endpoint: `http://127.0.0.1:${address.port}/embeddings`,
      model: 'controlled-embedding', credentialRef: 'ATLAS_EMBEDDING_TEST', minSimilarity: 0.5 }
    const { ctx, provider } = await boot(root, false, 'root-native', 1, initial)
    expect(ctx.atlasMemory.embeddingStatus()).toMatchObject({ state: 'disabled', writable: true, cachedEntries: 0 })
    const target = await remember(ctx, 'SEMANTIC_TARGET')
    await remember(ctx, 'SEMANTIC_PRIVATE', { scope: { kind: 'project', key: join(root, 'another-project') } })
    await remember(ctx, 'SEMANTIC_CANDIDATE', { candidate: true })
    await remember(ctx, 'RECENT_UNRELATED')
    expect(requests).toHaveLength(0)
    const test = await ctx.atlasMemory.testEmbedding()
    expect(test).toMatchObject({ state: 'ready', dimensions: 2, cachedEntries: 0 })
    expect(requests[0]?.input).toEqual(['Atlas embedding connection test'])
    const before = ctx.atlasMemory.embeddingStatus()
    await ctx.atlasMemory.configureEmbedding({ ifRevision: before.revision, value: { ...initial, enabled: true } })
    await expect(ctx.atlasMemory.configureEmbedding({ ifRevision: before.revision, value: initial })).rejects.toThrow()
    await expect.poll(() => ctx.atlasMemory.activitySummary().semanticState).toBe('ready')
    expect(requests.map(request => request.input)).toEqual(Array(2).fill(['Atlas embedding connection test']))
    expect(ctx.atlasMemory.activitySummary().coverage).toEqual({ covered: 0, total: 2 })
    const controller = new AbortController()
    const stream = ctx.atlasMemory.watchEmbeddingIndex(controller.signal)
    const started = unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: { kind: 'personal' },
      ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
    try {
      for await (const status of stream) {
        if (status?.id !== started.id || status.state === 'running') continue
        expect(status.state).toBe('completed'); expect(status.prepared).toBe(2); break
      }
    } finally { controller.abort() }
    const owner = await ctx.agents.create({ sessionId: SessionId('semantic-owner'), agentOptions: { provider: 'controlled', model: 'test' } })
    await run(owner.agent, 'SEMANTIC_TRIGGER')
    expect(JSON.stringify(provider.requests[0]?.messages)).toContain('SEMANTIC_TARGET')
    expect(JSON.stringify(provider.requests[0]?.messages)).not.toContain('RECENT_UNRELATED')
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).toContain('SEMANTIC_TARGET')
    const inputs = requests.flatMap(request => request.input).join('\n')
    expect(inputs).not.toContain('SEMANTIC_PRIVATE')
    expect(inputs).not.toContain('SEMANTIC_CANDIDATE')
    expect(requests.every(request => request.authorization === 'Bearer synthetic-embedding-key')).toBe(true)
    expect(ctx.atlasMemory.exportBackup()).not.toContain('controlled-embedding')
    const patch = await readFile(join(root, 'profile', 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain('ATLAS_EMBEDDING_TEST')
    expect(patch).not.toContain('synthetic-embedding-key')
    const current = ctx.atlasMemory.catalog().entries.find(entry => entry.id === target.id)!
    unwrap(await ctx.atlasMemory.edit({ id: current.id, ifVersion: current.version, action: 'withdraw' }))
    expect(ctx.atlasMemory.embeddingStatus().cachedEntries).toBe(1)
    await run(owner.agent, 'Continue')
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain('SEMANTIC_TARGET')
    await owner.dispose()
  })

  it('projects scoped entities with only current evidence and invalidates withdrawn or forgotten sources', async () => {
    const root = await freshRoot(); const { ctx } = await boot(root)
    const scope = { kind: 'personal' } as const
    const from = unwrap(await ctx.atlasMemory.entity({ name: 'Atlas', aliases: ['Project A'], scope }))
    const to = unwrap(await ctx.atlasMemory.entity({ name: 'DSH', aliases: [], scope }))
    await ctx.atlasMemory.entity({ name: 'Private project', aliases: [], scope: { kind: 'project', key: root } })
    let fact = await remember(ctx, 'CURRENT_GRAPH_SOURCE', { entities: [from.id] })
    const candidate = await remember(ctx, 'CANDIDATE_GRAPH_SOURCE', { candidate: true, entities: [to.id] })
    unwrap(await ctx.atlasMemory.relate({ from: from.id, to: to.id, label: 'built on', memoryId: fact.id }))
    const graph = unwrap(ctx.atlasMemory.graph({ scope, includeCandidates: false }))
    expect(graph.revision).toBe(ctx.atlasMemory.catalog().revision)
    expect(graph.entities.map(entity => entity.name)).toEqual(['Atlas', 'DSH'])
    expect(graph.entries.map(entry => entry.id)).toEqual([fact.id])
    expect(graph.relations).toHaveLength(1)
    expect(unwrap(ctx.atlasMemory.graph({ scope, includeCandidates: true })).entries.map(entry => entry.id)).toContain(candidate.id)
    fact = unwrap(await ctx.atlasMemory.edit({ id: fact.id, ifVersion: fact.version, action: 'revise', text: 'REVISED_GRAPH_SOURCE', source: { text: 'REVISED_EVIDENCE', label: 'v2' } }))
    expect(unwrap(ctx.atlasMemory.graph({ scope, includeCandidates: false })).entries).toEqual([])
    expect(unwrap(ctx.atlasMemory.graph({ scope, includeCandidates: false })).relations).toEqual([])
    fact = unwrap(await ctx.atlasMemory.edit({ id: fact.id, ifVersion: fact.version, action: 'withdraw' }))
    expect(unwrap(ctx.atlasMemory.graph({ scope, includeCandidates: false })).relations).toEqual([])
    unwrap(await ctx.atlasMemory.edit({ id: fact.id, ifVersion: fact.version, action: 'forget' }))
    expect(JSON.stringify(ctx.atlasMemory.graph({ scope, includeCandidates: true }))).not.toContain('REVISED_EVIDENCE')
    expect(unwrap(ctx.atlasMemory.graph({ scope: { kind: 'project', key: root }, includeCandidates: true })).entries).toEqual([])
  })

  it('uses confirmed handover dates in requests and graphs, with late evidence and forgetting', async () => {
    const root = await freshRoot(); const { ctx, provider } = await boot(root)
    const scope = { kind: 'project', key: root } as const
    const other = { kind: 'project', key: join(root, 'other') } as const
    const project = unwrap(await ctx.atlasMemory.entity({ name: '星河', type: 'project', aliases: [], scope }))
    const chen = unwrap(await ctx.atlasMemory.entity({ name: '陈敏', type: 'person', aliases: [], scope }))
    const lin = unwrap(await ctx.atlasMemory.entity({ name: '林晗', type: 'person', aliases: [], scope }))
    const yuan = unwrap(await ctx.atlasMemory.entity({ name: '袁昕', type: 'person', aliases: [], scope }))
    const from = (day: string) => Date.parse(`${day}T00:00:00`)
    const original = await remember(ctx, '星河项目负责人是陈敏', { scope, entities: [project.id, chen.id], validFrom: from('2025-01-01') })
    const undated = await remember(ctx, '星河项目负责人同时负责没有生效记录的试验项目', { scope, entities: [project.id] })
    await remember(ctx, '星河项目负责人是其他项目成员', { scope: other })
    unwrap(await ctx.atlasMemory.relate({ from: project.id, to: chen.id, label: '负责人', memoryId: original.id }))
    unwrap(await ctx.atlasMemory.learningSettings({ ifPolicyRevision: 0, value: { mode: 'review', paused: false,
      conversations: false, materials: true, model: { kind: 'current' } } }))
    const material: MemoryMaterialSnapshot = { id: 'handover' as AtlasMemoryMaterialId, version: 'v1', title: '星河项目负责人',
      text: '星河项目从 2025-06-01 起由林晗负责。', scope,
      updatedAt: ctx.atlasMemory.catalog().governance.materialsSince! + 1, allowed: true }
    ctx.effect(() => ctx.atlasMemory.registerMaterialResolver({ read: async () => ({ ...material }),
      current: ref => ref.materialId === material.id && ref.version === material.version }), 'temporal test source')
    const propose = async (day: string, person: typeof chen, priorId = original.id) => {
      const frozen = unwrap(await ctx.atlasMemory.freezeBatch({ id: randomUUID() as AtlasLearningBatchId, ifPolicyRevision: 1,
        materials: [{ id: material.id, ifVersion: material.version }] }))
      const prior = frozen.related.find(entry => entry.id === priorId)!
      const sourceId = frozen.sources[0]!.ref.id
      const id = randomUUID() as AtlasMemoryProposalId
      const text = `星河项目负责人是${person.name}`
      unwrap(await ctx.atlasMemory.submitProposals({ batchId: frozen.batch.id, proposals: [{ id, targetId: prior.id,
        ifVersion: prior.version, change: 'revise', kind: 'fact', title: '星河项目负责人', text, scope, effectiveDate: day,
        citations: [{ sourceId, quote: material.text }], reason: '长期交接',
        entitySuggestions: [project, person].map(entity => ({ key: entity.id, name: entity.name, type: entity.type!,
          aliases: [], description: '', sourceId, quote: material.text })) }] }))
      const request = { id, ifPolicyRevision: 1, action: 'accept' as const,
        entitySelections: [project, person].map(entity => ({ key: entity.id, entityId: entity.id, ifRevision: entity.revision ?? 1 })) }
      expect(await ctx.atlasMemory.reviewProposal(request)).toEqual({ ok: false, code: 'invalid' })
      const accepted = unwrap(await ctx.atlasMemory.reviewProposal({ ...request, entitySelections: request.entitySelections.map(
        value => ({ ...value,
          ifRevision: ctx.atlasMemory.catalog().entities.find(entity => entity.id === value.entityId)?.revision ?? 1 })),
      effectiveFrom: from(day) }))
      expect(unwrap(await ctx.atlasMemory.reviewProposal({ ...request, effectiveFrom: from(day) })).resultId).toBe(accepted.resultId)
      unwrap(await ctx.atlasMemory.relate({ from: project.id, to: person.id, label: '负责人', memoryId: accepted.resultId! }))
      return accepted.resultId!
    }
    const next = await propose('2025-06-01', lin)
    const earlierKnowledge = ctx.atlasMemory.catalog().entries.find(entry => entry.id === next)!.recordedFrom!
    material.text = '补录：星河项目从 2025-04-01 起由袁昕负责。'; material.version = 'v2'
    const middle = await propose('2025-04-01', yuan)
    const graphAt = (day: string) => unwrap(ctx.atlasMemory.graph({ scope, asOf: from(day), includeCandidates: false }))
    const historical = unwrap(ctx.atlasMemory.graph({ scope, asOf: from('2025-04-01'), knownAt: earlierKnowledge, includeCandidates: false }))
    expect(historical.entries.map(entry => entry.id)).toEqual([original.id])
    expect(historical.relations.map(edge => edge.to)).toEqual([chen.id])
    expect(JSON.stringify(historical.timeline)).not.toContain('袁昕')
    const comparison = unwrap(ctx.atlasMemory.graph({ scope, asOf: from('2025-03-31'), compareAt: from('2025-04-01'), includeCandidates: false }))
    expect(comparison.comparison?.before.map(entry => entry.id)).toEqual([original.id])
    expect(comparison.comparison?.after.map(entry => entry.id)).toEqual([middle])
    const range = unwrap(ctx.atlasMemory.graph({ scope, asOf: from('2025-03-31'), until: from('2025-06-01'), includeCandidates: false }))
    expect(range.entries.map(entry => entry.id)).toEqual([original.id, middle])
    expect(ctx.atlasMemory.graph({ scope, asOf: from('2025-06-01'), until: from('2025-03-31'), includeCandidates: false }))
      .toEqual({ ok: false, code: 'invalid' })
    const names = ['2025-03-31', '2025-04-01', '2025-06-01'].map((day) => {
      const graph = graphAt(day)
      expect(graph.relations).toHaveLength(1)
      expect(graph.timeline).toHaveLength(2)
      expect(graph.entries.map(entry => entry.id)).not.toContain(undated.id)
      return graph.entities.find(entity => entity.id === graph.relations[0]!.to)?.name
    })
    expect(names).toMatchInlineSnapshot(`
      [
        "陈敏",
        "袁昕",
        "林晗",
      ]
    `)
    expect(unwrap(ctx.atlasMemory.queryEntities({ scope, asOf: from('2025-04-01') })).items.map(row => row.entity.id))
      .toEqual(expect.arrayContaining([project.id, yuan.id]))
    const agent = await ctx.agents.create({ sessionId: SessionId('handover-owner'), meta: { cwd: root },
      agentOptions: { provider: 'controlled', model: 'test' } })
    const read = async (text: string) => { await run(agent.agent, text); return memoryContext(provider.requests.at(-1)).join('\n') }
    expect(await read('星河项目负责人是谁？')).toContain('负责人是林晗')
    for (const [day, expected, unwanted] of [['2025-03-31', '陈敏', '袁昕'], ['2025-04-01', '袁昕', '林晗'],
      ['2025-06-01', '林晗', '袁昕']] as const) {
      const recall = await read(`截至 ${day}，星河项目负责人是谁？`)
      expect(recall).toContain(`负责人是${expected}`)
      expect(recall).not.toContain(`负责人是${unwanted}`)
      expect(recall).not.toContain('其他项目成员')
      expect(recall).not.toContain('没有生效记录')
    }
    provider.command = { action: 'search', query: '星河项目负责人', asOf: '2025-04-01' }
    expect(await read('请核对去年四月的星河项目归属')).toContain('负责人是袁昕')
    const compared = await read('对比 2025-03-31 和 2025-04-01，星河项目负责人是谁？')
    expect(compared).toContain('负责人是陈敏'); expect(compared).toContain('负责人是袁昕')
    expect(compared).not.toContain('负责人是林晗')
    provider.command = { action: 'search', query: '星河项目负责人', asOf: '2025-03-31', until: '2025-06-01' }
    const during = await read('请查明交接期间星河项目负责人')
    expect(during).toContain('负责人是陈敏'); expect(during).toContain('负责人是袁昕')
    expect(during).not.toContain('负责人是林晗')
    const edited = ctx.atlasMemory.catalog().entries.find(entry => entry.id === middle)!
    expect(await ctx.atlasMemory.edit({ id: middle, ifVersion: edited.version, action: 'revise', text: edited.text,
      source: edited.source, validUntil: from('2025-07-01') })).toEqual({ ok: false, code: 'conflict' })
    unwrap(await ctx.atlasMemory.edit({ id: middle, ifVersion: edited.version, action: 'forget' }))
    expect(graphAt('2025-04-01').entries).toEqual([])
    expect(graphAt('2025-06-01').relations[0]?.memoryId).toBe(next)
    expect(JSON.stringify(graphAt('2025-06-01').timeline)).not.toContain('袁昕')
    expect(await read('截至 2025-04-01，星河项目负责人是谁？')).not.toContain('负责人是袁昕')
    await agent.dispose()
  })

  it('reuses confirmed memory across sessions, replaces corrected evidence and excludes withdrawn sources after cold resume', async () => {
    const root = await freshRoot(); let { ctx, provider } = await boot(root)
    let item = await remember(ctx, 'Preferred tea: black. TEA_BLACK_ONLY')
    await remember(ctx, 'UNCONFIRMED_ONLY', { candidate: true })
    await remember(ctx, 'OTHER_PROJECT_ONLY', { scope: { kind: 'project', key: '/another-project' } })
    await remember(ctx, 'OTHER_SESSION_ONLY', { scope: { kind: 'session', key: SessionId('other-session') } })
    const handle = await ctx.agents.create({ sessionId: SessionId('alice'),
      meta: { cwd: root },
      agentOptions: { provider: 'controlled',
        model: 'test' } })
    await run(handle.agent, 'tea')
    const first = memoryContext(provider.requests.at(-1))
    let request = JSON.stringify(provider.requests.at(-1)?.messages)
    expect(request).toContain('TEA_BLACK_ONLY')
    expect(request).not.toContain('UNCONFIRMED_ONLY')
    expect(request).not.toContain('OTHER_PROJECT_ONLY')
    expect(request).not.toContain('OTHER_SESSION_ONLY')
    item = unwrap(await ctx.atlasMemory.edit({ id: item.id,
      ifVersion: item.version,
      action: 'revise',
      text: 'Preferred tea: green. TEA_GREEN_ONLY',
      source: { text: 'Preferred tea: green. TEA_GREEN_EVIDENCE',
        label: 'Correction' } }))
    await run(handle.agent, 'tea')
    request = JSON.stringify(provider.requests.at(-1)?.messages)
    expect(request).toContain('TEA_GREEN_ONLY'); expect(request).not.toContain('TEA_BLACK_ONLY')
    const corrected = memoryContext(provider.requests.at(-1))
    expect(await ctx.atlasMemory.edit({ id: item.id, ifVersion: 'stale', action: 'withdraw' })).toEqual({ ok: false, code: 'conflict' })
    const newSession = await ctx.agents.create({
      sessionId: SessionId('bob'), agentOptions: { provider: 'controlled', model: 'test' },
    })
    await run(newSession.agent, 'tea')
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).toContain('TEA_GREEN_ONLY')
    await newSession.dispose()
    await handle.dispose()
    await ctx.fiber.dispose(); contexts.splice(contexts.indexOf(ctx), 1)
    ;({ ctx, provider } = await boot(root))
    const resumed = await ctx.agents.resume({ resumeSessionId: SessionId('alice'),
      agentOptions: { provider: 'controlled',
        model: 'test' } })
    await run(resumed.agent, 'tea')
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).toContain('TEA_GREEN_ONLY')
    const resumedContext = memoryContext(provider.requests.at(-1))
    item = unwrap(await ctx.atlasMemory.edit({ id: item.id, ifVersion: item.version, action: 'withdraw' }))
    await run(resumed.agent, 'tea')
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain('TEA_GREEN_ONLY')
    const withdrawn = memoryContext(provider.requests.at(-1))
    await expect(JSON.stringify({ first, corrected, resumed: resumedContext, withdrawn }, null, 2) + '\n')
      .toMatchFileSnapshot('./expected/memory-context.json')
    item = unwrap(await ctx.atlasMemory.edit({ id: item.id, ifVersion: item.version, action: 'forget' }))
    expect(item.history).toEqual([])
    const file = await readFile(join(root, 'storage', 'atlas_memory.json'), 'utf8')
    expect(file).not.toContain('TEA_GREEN_ONLY')
    expect(file).not.toContain('TEA_GREEN_EVIDENCE')
    expect(file).not.toContain('TEA_BLACK_ONLY')
    await resumed.dispose()
  })

  it('keeps candidate confirmation, global controls and evidence relations durable and scope-safe', async () => {
    const root = await freshRoot(); const { ctx, provider } = await boot(root)
    let item = await remember(ctx, 'Alice uses Atlas for purchase reviews. CANDIDATE_EVIDENCE', { candidate: true })
    const handle = await ctx.agents.create({ sessionId: SessionId('controls'), agentOptions: { provider: 'controlled', model: 'test' } })
    await run(handle.agent, 'purchase reviews'); expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain('CANDIDATE_EVIDENCE')
    item = unwrap(await ctx.atlasMemory.edit({ id: item.id, ifVersion: item.version, action: 'confirm' }))
    await run(handle.agent, 'purchase reviews'); expect(JSON.stringify(provider.requests.at(-1)?.messages)).toContain('CANDIDATE_EVIDENCE')
    let state = ctx.atlasMemory.catalog()
    unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls, recall: false } }))
    await run(handle.agent, 'purchase reviews'); expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain('CANDIDATE_EVIDENCE')
    const left = unwrap(await ctx.atlasMemory.entity({ name: 'Alice', aliases: ['A'], scope: { kind: 'personal' } }))
    const right = unwrap(await ctx.atlasMemory.entity({ name: 'Atlas', aliases: [], scope: { kind: 'personal' } }))
    const foreign = unwrap(await ctx.atlasMemory.entity({ name: 'Private',
      aliases: [],
      scope: { kind: 'project',
        key: '/another-project' } }))
    unwrap(await ctx.atlasMemory.relate({ from: left.id, to: right.id, label: 'uses', memoryId: item.id }))
    expect(await ctx.atlasMemory.relate({ from: left.id,
      to: foreign.id,
      label: 'leaks',
      memoryId: item.id })).toEqual({ ok: false,
      code: 'invalid' })
    state = ctx.atlasMemory.catalog(); expect(state.relations).toHaveLength(1)
    unwrap(await ctx.atlasMemory.edit({ id: item.id, ifVersion: item.version, action: 'forget' }))
    expect(ctx.atlasMemory.catalog().relations).toEqual([])
    await handle.dispose()
  })

  it('retracts recalled bytes when a cancelled request returns the Agent to idle', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    const marker = 'RETRACTABLE_CANCELLED_CONTEXT'
    const title = 'Cancellation fixture preference'
    await remember(ctx, `${title}. ${marker}`, { title })
    const handle = await ctx.agents.create({ sessionId: SessionId('cancelled-recall'),
      agentOptions: { provider: 'controlled', model: 'test' } })
    const streamed = Promise.withResolvers<undefined>()
    const detach = ctx.on('agent/assistant-stream', ({ agent, frame }) => {
      if (agent === handle.agent && frame.type === 'chunk') streamed.resolve(undefined)
    })
    try {
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: `${title}. HANG_PROBE` }], source: { kind: 'user' } }))
      await streamed.promise
      expect(memoryContext(provider.requests.at(-1)).join('\n')).toContain(marker)
      handle.agent.cancel({ kind: 'user' })
      await handle.agent.whenIdle()
      expect(JSON.stringify(handle.agent.session.deriveMessages())).not.toContain(marker)
    } finally {
      detach()
      await handle.dispose()
    }
  })

  it('filters retractable evidence from real compaction and refreshes inherited context in a fork', async () => {
    const root = await freshRoot(); const { ctx, provider } = await boot(root, true)
    let item = await remember(ctx, 'RETRACTABLE_COMPACTION_ONLY', { title: 'Withdrawable evidence' })
    await remember(ctx, 'PARENT_SESSION_PRIVATE', { scope: { kind: 'session', key: SessionId('compaction-parent') } })
    const parent = await ctx.agents.create({ sessionId: SessionId('compaction-parent'),
      meta: { cwd: root },
      agentOptions: { provider: 'controlled',
        model: 'test' } })
    await run(parent.agent, 'Withdrawable evidence. ' + 'Original task history '.repeat(300))
    await run(parent.agent, 'Recent history '.repeat(80))
    const compacted = await ctx.compaction.compactNow(parent.agent, new AbortController().signal)
    expect(compacted).not.toBeNull()
    const summaryRequest = provider.requests.find(request => request.purpose === 'compaction')!
    expect(JSON.stringify(summaryRequest.messages)).toContain('Original task history')
    expect(JSON.stringify(summaryRequest.messages)).not.toContain('RETRACTABLE_COMPACTION_ONLY')
    await run(parent.agent, 'Withdrawable evidence')
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).toContain('RETRACTABLE_COMPACTION_ONLY')
    await ctx.sessions.flush(parent.agent.session)
    const source = await ctx.sessionPersistence.open(parent.agent.id, 'read'); const { events } = await source.read(); await source.close()
    item = unwrap(await ctx.atlasMemory.edit({ id: item.id, ifVersion: item.version, action: 'withdraw' }))
    const seed = buildForkSeed(events, events.at(-1)!.seq)
    const fork = await ctx.agents.create({ sessionId: SessionId('compaction-fork'),
      seed,
      inheritedEventCount: SessionLogOffset(events.length),
      meta: { cwd: root,
        parentSession: parent.agent.id,
        isSeeded: true },
      agentOptions: { provider: 'controlled',
        model: 'test' } })
    await run(fork.agent)
    const next = JSON.stringify(provider.requests.at(-1)?.messages)
    expect(next).not.toContain('RETRACTABLE_COMPACTION_ONLY'); expect(next).not.toContain('PARENT_SESSION_PRIVATE'); expect(next).toContain('SUMMARY_WITHOUT_MEMORY')
    await fork.dispose(); await parent.dispose()
  })

  it('exports only independent data and restores atomically into an empty library with idempotent retries', async () => {
    const root = await freshRoot(); const { ctx } = await boot(root)
    await remember(ctx, 'BACKUP_SOURCE_ONLY')
    const document = ctx.atlasMemory.exportBackup()
    expect(document).toContain('BACKUP_SOURCE_ONLY')
    expect(document).not.toContain('session.jsonl')
    expect(() =>{  ctx.atlasMemory.validateBackup(document) }).not.toThrow()
    expect(document).toContain('\"version\":3')
    expect(() =>{  ctx.atlasMemory.validateBackup(document.replace('\"version\":3', '\"version\":999')) }).toThrow()
    const destination = await boot(await freshRoot())
    await destination.ctx.atlasMemory.restoreBackup(document)
    expect(destination.ctx.atlasMemory.exportBackup()).toBe(document)
    expect(destination.ctx.atlasMemory.retrievalStatus().indexedEntries).toBe(1)
    const restored = await destination.ctx.agents.create({ sessionId: SessionId('restored-library'),
      agentOptions: { provider: 'controlled', model: 'test' } })
    await run(restored.agent, 'BACKUP_SOURCE_ONLY')
    expect(JSON.stringify(destination.provider.requests.at(-1)?.messages)).toContain('BACKUP_SOURCE_ONLY')
    await restored.dispose()
    await destination.ctx.atlasMemory.restoreBackup(document)
    await remember(destination.ctx, 'KEEP_EXISTING_DATA')
    await expect(destination.ctx.atlasMemory.restoreBackup(document)).rejects.toThrow('empty library')
    expect(destination.ctx.atlasMemory.exportBackup()).toContain('KEEP_EXISTING_DATA')
  })

  it.each([1, 2])('reads version %s memory data and backups while stamping new writes with version three', async (version) => {
    const root = await freshRoot(); const legacy = await boot(root)
    await remember(legacy.ctx, 'LEGACY_UNTYPED_MEMORY')
    const backup = legacy.ctx.atlasMemory.exportBackup().replace('\"version\":3', JSON.stringify({ version }).slice(1, -1))
    const state = legacy.ctx.atlasMemory.catalog()
    await legacy.ctx.fiber.dispose(); contexts.splice(contexts.indexOf(legacy.ctx), 1)
    await writeFile(join(root, 'storage', 'atlas_memory.json'), JSON.stringify({ unit: { name: 'atlas_memory', version },
      global: state, tables: {} }))
    const upgraded = await boot(root)
    expect(upgraded.ctx.atlasMemory.catalog().entries[0]?.text).toBe('LEGACY_UNTYPED_MEMORY')
    await remember(upgraded.ctx, 'FIRST_VERSION_THREE_WRITE')
    expect(await readFile(join(root, 'storage', 'atlas_memory.json'), 'utf8')).toMatch(/"version": 3/u)
    const destination = await boot(await freshRoot())
    await destination.ctx.atlasMemory.restoreBackup(backup)
    expect(destination.ctx.atlasMemory.catalog().entries[0]?.text).toBe('LEGACY_UNTYPED_MEMORY')
    expect(destination.ctx.atlasMemory.exportBackup()).toContain('\"version\":3')
  })

  it('restores temporal validity on rollback and preserves explicit AI entity references when creating knowledge', async () => {
    const { ctx, provider } = await boot(await freshRoot())
    const first = await remember(ctx, '陈敏负责星河项目')
    const person = unwrap(await ctx.atlasMemory.entity({ name: '陈敏', type: 'person', aliases: ['小陈'],
      scope: { kind: 'personal' }, support: { memoryId: first.id, revision: first.revision } }))
    let second = await remember(ctx, '陈敏周四有空', { entities: [person.id], validUntil: Date.now() - 1000 })
    unwrap(await ctx.atlasMemory.edit({ id: first.id, ifVersion: first.version, action: 'forget' }))
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === person.id)?.name).toBe('陈敏')
    expect(ctx.atlasMemory.catalog().entities.find(value => value.id === person.id)?.aliases).toEqual([])
    second = unwrap(await ctx.atlasMemory.edit({ id: second.id, ifVersion: second.version, action: 'revise',
      text: second.text, source: second.source, entities: second.entities, validUntil: null }))
    const owner = await ctx.agents.create({ sessionId: SessionId('valid-period'), agentOptions: { provider: 'controlled', model: 'test' } })
    await run(owner.agent, '陈敏')
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).toContain('陈敏周四有空')
    second = unwrap(await ctx.atlasMemory.edit({ id: second.id, ifVersion: second.version, action: 'rollback', revision: 1 }))
    await run(owner.agent, '陈敏')
    expect(second.validUntil).toBeLessThan(Date.now())
    expect(memoryContext(provider.requests.at(-1)).filter(Boolean)).toEqual([])
    await owner.dispose()
  })

  it('uses successful native tool query metadata to select older memory without leaving bodies in tool history', async () => {
    const root = await freshRoot()
    const { ctx, provider } = await boot(root, false, 'root-native', 2)
    await remember(ctx, 'OLDER_ONLY')
    for (let index = 0; index < 2; index++) await remember(ctx, `RECENT_${index}`)
    const owner = await ctx.agents.create({
      sessionId: SessionId('lexical-owner'), agentOptions: { provider: 'controlled', model: 'test' },
    })
    await run(owner.agent, 'SEARCH_TRIGGER')
    expect(JSON.stringify(provider.requests[0]?.messages)).not.toContain('OLDER_ONLY')
    const last = provider.requests.at(-1)
    expect(JSON.stringify(last?.messages)).toContain('OLDER_ONLY')
    expect(JSON.stringify(last?.messages.filter(message => message.role === 'tool'))).not.toContain('OLDER_ONLY')
    await owner.dispose()
  })

  it('unregisters tools and callbacks when its Loader fiber is released', async () => {
    const root = await freshRoot(); const { ctx } = await boot(root)
    expect(ctx.tools.definitions().some(tool => tool.name === 'atlas_memory')).toBe(true)
    const entry = [...ctx.loader.entries()].find(value => value.options.name === 'cordis:memory')!
    await entry.fiber!.dispose()
    expect(ctx.get('atlasMemory')).toBeUndefined()
    expect(ctx.tools.definitions().some(tool => tool.name === 'atlas_memory')).toBe(false)
  })

  it.each<ExecutorTopology>(['root-native', 'preset-native', 'root-ptc'])('keeps isolated tool-free checks independent of adoption with %s; supports disabling and cancellation',
    async (topology) =>
    {
      const root = await freshRoot(); const { ctx, provider } = await boot(root, false, topology)
      const setup = async (agentCtx: Context): Promise<void> => {
        if (topology === 'preset-native') await ctx.agentPresets.mount(agentCtx)
      }
      if (topology === 'preset-native') {
        await expect(ctx.systemPrompt.assemble({})).rejects.toThrow('tool executor is unavailable')
      }
      const parent = await ctx.agents.create({ sessionId: SessionId('method-source'), setup,
        agentOptions: { provider: 'controlled',
          model: 'test' } })
      await run(parent.agent, 'Produce a useful method')
      expect(provider.requests[0]?.tools?.map(tool => tool.name)).toContain(topology === 'root-ptc' ? 'run_code' : 'atlas_memory')
      await ctx.sessions.flush(parent.agent.session)
      const source = await ctx.sessionPersistence.open(parent.agent.id, 'read'); const { events } = await source.read(); await source.close()
      const answer = events.find(event => event.type === 'assistant/message')
      if (answer?.type !== 'assistant/message') throw new Error('missing real assistant answer')
      const request = { sessionId: parent.agent.id,
        messageId: answer.data.message.id,
        title: 'Two checks',
        text: 'METHOD_REUSE_ONLY',
        scope: { kind: 'personal' as const } }
      expect(await ctx.atlasMemory.methodCandidate(request)).toEqual({ ok: false, code: 'feedback-required' })
      const feedback = await ctx.messageFeedback.put({ sessionId: parent.agent.id,
        messageId: request.messageId,
        rating: 'positive',
        ifVersion: null })
      expect(feedback.ok).toBe(true)
      let method = unwrap(await ctx.atlasMemory.methodCandidate(request))
      expect(method.status).toBe('candidate')
      expect(method.methodAdoption).toBeUndefined()
      method = unwrap(await ctx.atlasMemory.validate({ id: method.id,
        ifVersion: method.version,
        prompt: 'Independent task',
        expected: 'PROBE_PASS',
        provider: 'controlled',
        model: 'test' }))
      await expect.poll(() => ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.validations[0]?.status).toBe('passed')
      method = ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)!
      const validationRequest = provider.requests.find(value => JSON.stringify(value.messages).includes('Independent task:'))!
      expect(validationRequest.tools ?? []).toEqual([])
      expect(JSON.stringify(validationRequest.messages)).not.toContain('run_code')
      expect(JSON.stringify(validationRequest.messages)).not.toContain('Produce a useful method')
      expect(method.validations[0]?.inputTokens).toBe(9)
      method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'confirm' }))
      const user = await ctx.agents.create({ sessionId: SessionId('method-consumer'), setup,
        agentOptions: { provider: 'controlled',
          model: 'test' } })
      await run(user.agent, 'two checks')
      expect(JSON.stringify(provider.requests.at(-1)?.messages)).toContain('METHOD_REUSE_ONLY')
      await expect.poll(() => ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)?.reusedSessions.length).toBe(1)
      method = ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)!
      method = unwrap(await ctx.atlasMemory.edit({ id: method.id, ifVersion: method.version, action: 'disable' }))
      await run(user.agent, 'two checks')
      expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain('METHOD_REUSE_ONLY')
      method = unwrap(await ctx.atlasMemory.validate({ id: method.id,
        ifVersion: method.version,
        prompt: 'MAX_TOKENS_PROBE',
        expected: 'PROBE_PASS',
        provider: 'controlled',
        model: 'test' }))
      await expect.poll(() =>
        ctx.atlasMemory.catalog().entries.find(entry =>
          entry.id === method.id)?.validations.at(-1)?.status).toBe('failed')
      method = ctx.atlasMemory.catalog().entries.find(entry => entry.id === method.id)!
      method = unwrap(await ctx.atlasMemory.validate({ id: method.id,
        ifVersion: method.version,
        prompt: 'HANG_PROBE',
        expected: 'never',
        provider: 'controlled',
        model: 'test' }))
      const probe = method.validations.at(-1)!
      await expect.poll(() => provider.requests.some(value => JSON.stringify(value.messages).includes('HANG_PROBE'))).toBe(true)
      expect(ctx.atlasMemory.cancelValidation({ id: probe.id })).toBe(true)
      await expect.poll(() =>
        ctx.atlasMemory.catalog().entries.find(entry =>
          entry.id === method.id)?.validations.at(-1)?.status).toBe('interrupted')
      await user.dispose(); await parent.dispose()
    })
})
