/** 真实组合中用户采纳与样例实测分离，候选和失效依据仍不能生效。 */
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { isActiveMemory, methodCheckState } from '../src/entry-state.ts'
import { boot, contexts, freshRoot, memoryContext, remember, run, unwrap } from './harness.ts'

const text = '先按对象归组反馈，再合并相同问题并保留来源，最后回查原文。'

it('remembers the native previous procedure without asking the model to repeat its body', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('whole-previous-procedure'), meta: { cwd: '/synthetic-project' },
    agentOptions: { provider: 'controlled', model: 'test' } })
  const original = '**适用**：整理反馈。\n\n1. 先保留来源编号。\n2. 合并相同问题。\n3. 对照原文回查遗漏。'
  provider.normalOutput = original
  await run(owner.agent, '给出整理反馈并核对来源的完整做法。')
  provider.command = { action: 'remember-answer' }
  await run(owner.agent, '记住上一条回答中的完整做法，只用于本项目，不改写原文。')
  const candidate = ctx.atlasMemory.catalog().entries[0]
  expect(candidate).toMatchObject({ kind: 'method', text: original, status: 'candidate', source: { text: original },
    scope: { kind: 'project', key: '/synthetic-project' }, validations: [] })
  expect(candidate?.source.refs).toHaveLength(3)
  expect(candidate?.methodAdoption).toBeUndefined()
  const adopted = unwrap(await ctx.atlasMemory.edit({ id: candidate!.id, ifVersion: candidate!.version, action: 'confirm' }))
  expect(isActiveMemory(adopted)).toBe(true)
  await owner.dispose()
})

it('recalls adopted task guidance for new input IDs without recalling unrelated facts or unrelated procedures', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const procedure = '整理用户反馈时，先按对象归组，合并时保留来源编号，最后回查原文。'
  unwrap(await ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: '整理反馈', text: procedure,
    source: { label: '本人原文', text: procedure }, candidate: false }))
  await remember(ctx, '反馈编号 S99 的搜索问题已解决。')
  const owner = await ctx.agents.create({ sessionId: SessionId('procedure-consumer'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, '整理用户反馈：S1 搜索很慢；S2 搜索要等很久；S3 设置页找不到开关。')
  const recalled = memoryContext(provider.requests.at(-1)).join('\n')
  expect(recalled).toContain(procedure)
  expect(recalled).toContain('unverified')
  expect(recalled).not.toContain('S99')
  await run(owner.agent, '计算 7 乘 8 的结果。')
  expect(memoryContext(provider.requests.at(-1)).join('\n')).not.toContain(procedure)
  await owner.dispose()
})

it('remembers an explicitly taught procedure without a model probe and preserves its adoption after cold recovery', async () => {
  const root = await freshRoot(), { ctx, provider } = await boot(root)
  const entry = unwrap(await ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: '整理反馈', text,
    source: { label: '本人教学', text }, candidate: false }))
  expect(entry.status).toBe('confirmed')
  expect(entry.validations).toEqual([])
  expect(entry.methodAdoption).toMatchObject({ revision: 1, origin: 'teaching' })
  expect(isActiveMemory(entry)).toBe(true)
  expect(provider.requests).toEqual([])
  await ctx.fiber.dispose(); contexts.splice(contexts.indexOf(ctx), 1)
  const next = await boot(root)
  expect(isActiveMemory(next.ctx.atlasMemory.catalog().entries[0]!)).toBe(true)
  expect(next.provider.requests).toEqual([])
})

it('keeps a generated candidate out of recall until the owner adopts its exact version', async () => {
  const { ctx } = await boot(await freshRoot())
  const candidate = unwrap(await ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: '整理反馈', text,
    source: { label: '待审阅的原文', text }, candidate: true }))
  expect(isActiveMemory(candidate)).toBe(false)
  const adopted = unwrap(await ctx.atlasMemory.edit({ id: candidate.id, ifVersion: candidate.version, action: 'confirm' }))
  expect(adopted.methodAdoption).toMatchObject({ revision: 1, origin: 'review' })
  expect(adopted.validations).toEqual([])
  expect(isActiveMemory(adopted)).toBe(true)
  expect(await ctx.atlasMemory.edit({ id: candidate.id, ifVersion: candidate.version, action: 'confirm' }))
    .toEqual({ ok: false, code: 'conflict' })
})

it('does not let owner adoption bypass a known failed check on the same revision', async () => {
  const { ctx } = await boot(await freshRoot())
  const candidate = unwrap(await ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: '整理反馈', text,
    source: { label: '本人原文', text }, candidate: true }))
  unwrap(await ctx.atlasMemory.validate({ id: candidate.id, ifVersion: candidate.version, provider: 'controlled', model: 'test',
    prompt: '独立检查', expected: '不会出现的结果' }))
  await expect.poll(() => ctx.atlasMemory.catalog().entries[0]?.validations.at(-1)?.status).toBe('failed')
  const current = ctx.atlasMemory.catalog().entries[0]!
  expect(await ctx.atlasMemory.edit({ id: current.id, ifVersion: current.version, action: 'confirm' }))
    .toEqual({ ok: false, code: 'validation-required' })
  expect(isActiveMemory(ctx.atlasMemory.catalog().entries[0]!)).toBe(false)
})

it('invalidates old checks when an owner saves a new adopted procedure and preserves the old revision for review', async () => {
  const { ctx } = await boot(await freshRoot())
  const entry = unwrap(await ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: '整理反馈', text,
    source: { label: '本人原文', text }, candidate: false }))
  const revised = unwrap(await ctx.atlasMemory.edit({ id: entry.id, ifVersion: entry.version, action: 'revise',
    text: text + '最后按来源编号排序。', source: entry.source, adoptMethod: true }))
  expect(revised.revision).toBe(2)
  expect(revised.methodAdoption).toMatchObject({ revision: 2, origin: 'review' })
  expect(revised.history[0]?.methodAdoption).toMatchObject({ revision: 1, origin: 'teaching' })
  expect(isActiveMemory(revised)).toBe(true)
  const rolled = unwrap(await ctx.atlasMemory.edit({ id: revised.id, ifVersion: revised.version, action: 'rollback', revision: 1 }))
  expect(rolled.methodAdoption).toBeUndefined()
  expect(isActiveMemory(rolled)).toBe(false)
})

it('accepts faithful method teaching through the owner tool and refuses model-added procedure steps', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const handle = await ctx.agents.create({ sessionId: SessionId('explicit-procedure'), meta: { cwd: '/synthetic-project' },
    agentOptions: { provider: 'controlled', model: 'test' } })
  provider.command = { action: 'teach', kind: 'method', title: '整理反馈', text }
  await run(handle.agent, '记住这个做法：' + text)
  const taught = ctx.atlasMemory.catalog().entries[0]!
  expect(taught).toMatchObject({ kind: 'method', status: 'confirmed', scope: { kind: 'project', key: '/synthetic-project' } })
  expect(isActiveMemory(taught)).toBe(true)
  provider.command = { action: 'teach', kind: 'method', title: '不能捏造的步骤', text: '还要删除全部源文件。' }
  await run(handle.agent, '记住这个做法：' + text)
  expect(ctx.atlasMemory.catalog().entries).toHaveLength(1)
  await handle.dispose()
})

it('keeps teaching based on the previous assistant answer pending and binds both native sources', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('procedure-from-answer'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  provider.normalOutput = text
  await run(owner.agent, '怎么整理反馈并核对来源？')
  provider.command = { action: 'teach', kind: 'method', title: '整理反馈', text }
  await run(owner.agent, '记住上一条回答里的做法，以后用于本会话。')
  const candidate = ctx.atlasMemory.catalog().entries[0]!
  expect(candidate).toMatchObject({ status: 'candidate', source: { text }, scope: { kind: 'session', key: owner.agent.id } })
  expect(candidate.source.refs).toHaveLength(3)
  expect(candidate.methodAdoption).toBeUndefined()
  expect(isActiveMemory(candidate)).toBe(false)
  const adopted = unwrap(await ctx.atlasMemory.edit({ id: candidate.id, ifVersion: candidate.version, action: 'confirm' }))
  expect(isActiveMemory(adopted)).toBe(true)
  const backup = ctx.atlasMemory.exportBackup()
  const next = await boot(await freshRoot())
  await next.ctx.atlasMemory.restoreBackup(backup)
  expect(next.ctx.atlasMemory.catalog().entries[0]?.methodAdoption).toEqual(adopted.methodAdoption)
  await owner.dispose()
})

it('refuses adoption after its actual owner source becomes temporary', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('temporary-procedure-source'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  provider.command = { action: 'capture', kind: 'method', title: '整理反馈', text }
  await run(owner.agent, text)
  const candidate = ctx.atlasMemory.catalog().entries[0]!
  unwrap(await ctx.atlasMemory.temporarySession({ sessionId: owner.agent.id, temporary: true, ifPolicyRevision: 0 }))
  expect(await ctx.atlasMemory.edit({ id: candidate.id, ifVersion: candidate.version, action: 'confirm' }))
    .toEqual({ ok: false, code: 'source-unavailable' })
  expect(isActiveMemory(ctx.atlasMemory.catalog().entries[0]!)).toBe(false)
  await owner.dispose()
})

it('keeps taught steps and their source when the owner explicitly narrows an adopted practice scope', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('procedure-scope'), meta: { cwd: '/synthetic-project' },
    agentOptions: { provider: 'controlled', model: 'test' } })
  provider.command = { action: 'teach', kind: 'method', title: '反馈归组', text }
  await run(owner.agent, '记住这个做法：' + text)
  const original = ctx.atlasMemory.catalog().entries[0]!
  provider.command = { action: 'scope', id: original.id, ifVersion: original.version, scope: 'session' }
  await run(owner.agent, '把这个做法的范围只限本会话。')
  const narrowed = ctx.atlasMemory.catalog().entries[0]!
  expect(narrowed).toMatchObject({ status: 'confirmed', scope: { kind: 'session', key: owner.agent.id },
    methodAdoption: { revision: 2, origin: 'review' } })
  expect(narrowed.source.text).toBe(original.source.text)
  expect(narrowed.source.refs).toHaveLength(2)
  expect(isActiveMemory(narrowed)).toBe(true)
  await owner.dispose()
})

it('retains known sample failures across cosmetic revisions and interrupted retries without reusing old passes', async () => {
  const { ctx } = await boot(await freshRoot())
  const candidate = unwrap(await ctx.atlasMemory.create({ kind: 'method', scope: { kind: 'personal' }, title: '整理反馈', text,
    source: { label: '本人原文', text }, candidate: true }))
  unwrap(await ctx.atlasMemory.validate({ id: candidate.id, ifVersion: candidate.version, provider: 'controlled', model: 'test', prompt: '检查', expected: '不匹配' }))
  await expect.poll(() => ctx.atlasMemory.catalog().entries[0]?.validations.at(-1)?.status).toBe('failed')
  const failed = ctx.atlasMemory.catalog().entries[0]!
  const revised = unwrap(await ctx.atlasMemory.edit({ id: failed.id, ifVersion: failed.version, action: 'revise', title: '新标题', text, source: failed.source }))
  expect(methodCheckState(revised)).toBe('failed')
  expect(await ctx.atlasMemory.edit({ id: revised.id, ifVersion: revised.version, action: 'confirm' })).toEqual({ ok: false, code: 'validation-required' })
})

it('runs an owner holdout without revealing its answer and keeps an independent failing case blocking recall', async () => {
  const { ctx, provider } = await boot(await freshRoot())
  const memory = ctx.atlasMemory
  const entry = unwrap(await memory.create({ kind: 'method', scope: { kind: 'personal' }, title: '分类', text,
    source: { label: '本人原文', text }, candidate: false }))
  const request = () => ({ id: entry.id, ifVersion: memory.catalog().entries[0]!.version, format: 'json' as const,
    provider: 'controlled', model: 'test' })
  expect(await memory.validate({ ...request(), sample: { task: '检查退货', expectedJson: 'invalid' } })).toEqual({ ok: false, code: 'invalid' })
  const expectedJson = '{"category":"RETURN_ONLY_OWNER_KNOWS"}'
  unwrap(await memory.validate({ ...request(), sample: { task: '检查退货异常', expectedJson } }))
  await expect.poll(() => memory.catalog().entries[0]?.validations.at(-1)?.status).toBe('failed')
  const messages = JSON.stringify(provider.requests.at(-1)?.messages)
  expect(messages).toContain('检查退货异常')
  expect(messages).not.toContain('RETURN_ONLY_OWNER_KNOWS')
  unwrap(await memory.validate({ ...request(), sample: { task: '检查超时异常', expectedJson: '{"category":"timeout"}' } }))
  await expect.poll(() => memory.catalog().entries[0]?.validations.at(-1)?.status).toBe('passed')
  const checked = memory.catalog().entries[0]!
  expect(checked.revision).toBe(entry.revision)
  expect(methodCheckState(checked)).toBe('failed')
  expect(isActiveMemory(checked)).toBe(false)
})
