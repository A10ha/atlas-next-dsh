/** 验证选中范围、生命周期、原生评分改选与持久记忆写入。 */
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { answerLearningPrompt, readAnswerLearning, reviewedAnswerPoints } from '../src/answer-learning.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { boot, freshRoot, memoryContext, remember, run, unwrap } from './harness.ts'

const model = { provider: 'controlled', model: 'feedback-model' }
const fact = 'The permanent receiving dock for Shoreleaf is Bay 16.'
const output = JSON.stringify({ items: [{ index: 0, kind: 'fact', title: 'Shoreleaf receiving dock', entities: [] }] })

async function fixture(reply?: string, ownerMessage = fact) {
  const root = await freshRoot()
  const { ctx, provider } = await boot(root)
  if (reply) provider.normalOutput = reply
  const owner = await ctx.agents.create({ sessionId: SessionId('answer-feedback-owner'), agentOptions: model })
  await run(owner.agent, ownerMessage)
  await ctx.sessions.flush(owner.agent.session)
  const handle = await ctx.sessionPersistence.open(owner.agent.id, 'read')
  let answer
  try { answer = (await handle.read()).events.find(event => event.type === 'assistant/message') }
  finally { await handle.close() }
  if (answer?.type !== 'assistant/message') throw Error('回答未落盘')
  const address = { sessionId: owner.agent.id, messageId: answer.data.message.id }
  const memory = ctx.atlasMemory
  const row = () => memory.catalog().answerFeedback?.[0]
  const mark = (action: 'positive' | 'negative' | 'clear' | 'retry', selection = model) =>
    memory.markAnswer({ ...address, action, ifVersion: row()?.version ?? null }, selection)
  return { root, ctx, provider, owner, address, memory, row, mark }
}

it('accepts a verbatim proposed procedure as an unverified method and rejects invented quotations and out-of-range facts', () => {
  const answer = '先称空杯，再称装水的杯子，对照标准砝码复读两次。'
  expect(answerLearningPrompt(answer, ['怎样复核水样重量？'])).toContain(answer)
  expect(readAnswerLearning(JSON.stringify({ items: [], methodQuote: answer, methodTitle: '水样称重复核', methodEntities: [] }), ['怎样复核水样重量？'], answer))
    .toEqual([{ kind: 'method', text: answer, title: '水样称重复核', entities: [] }])
  expect(readAnswerLearning('{"items":[{"index":0,"kind":"fact"}]}', [fact], fact))
    .toEqual([{ text: fact, kind: 'fact', title: fact, entities: [] }])
  expect(() => readAnswerLearning('{"items":[],"methodQuote":"不存在的原文"}', ['试试看'], answer)).toThrow()
  expect(() => readAnswerLearning('{"items":[{"index":1,"kind":"fact"}]}', ['试试看'], answer)).toThrow()
})

it('keeps a standing rule, corrects a checked procedure and drops a separately qualified reschedule', () => {
  const standing = 'The regular inspection room is Cedar.'
  const temporary = 'Availability for the review moves to Tuesday.'
  const qualifier = 'This is a one-time change.'
  const method = 'Before closing the monthly review, first compare the confirmed slips, then verify every slip matches the ledger.'
  const source = [standing, temporary, qualifier, method].join(' ')
  const output = JSON.stringify({ items: [0, 1, 3].map(index => ({ index, kind: 'fact' })) })
  expect(readAnswerLearning(output, [standing, temporary, qualifier, method], source, source)
    .map(value => ({ kind: value.kind, text: value.text }))).toEqual([
    { kind: 'fact', text: standing },
    { kind: 'method', text: method },
  ])
})

it('rejects a stale writer, keeps candidates out of real recall, and retains an adopted record after undo', async () => {
  const { ctx, provider, owner, address, memory, row, mark } = await fixture()
  try {
    provider.feedbackOutput = async () => output
    await ctx.messageFeedback.put({ ...address, ifVersion: null, rating: 'positive' })
    expect(row()).toBeUndefined()
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('ready')
    const extraction = provider.requests.flatMap(request => request.messages).find(message => message.source?.kind === 'atlas-memory-task')
    expect(extraction?.source).toEqual({ kind: 'atlas-memory-task', task: 'feedback', ...address, version: row()!.version })
    const candidate = memory.catalog().entries[0]!
    expect(candidate).toMatchObject({ text: fact, status: 'candidate', source: { text: fact, sessionId: address.sessionId } })
    await run(owner.agent, 'Which bay receives Shoreleaf?')
    expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain(fact)
    unwrap(await memory.edit({ id: candidate.id, ifVersion: candidate.version, action: 'confirm' }))
    const obsolete = row()!.version
    unwrap(await mark('negative'))
    expect(await memory.markAnswer({ ...address, ifVersion: obsolete, action: 'positive' }, model)).toEqual({ ok: false, code: 'conflict' })
    unwrap(await mark('clear'))
    expect(memory.catalog().entries[0]?.status).toBe('confirmed')
    let reviews = 0
    provider.feedbackReview = async () => { reviews++; return '{"approved":[]}' }
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('ready')
    const stored = memory.catalog().entries[0]!
    expect(reviews).toBe(0)
    expect(row()?.entries).toEqual([{ id: candidate.id, version: stored.version, revision: stored.revision, created: false }])
    expect(memory.catalog().entries).toHaveLength(1)
  } finally { await owner.dispose() }
})

it('saves a summarized title and sourced entities that remain linked after the owner confirms the knowledge', async () => {
  const { provider, owner, memory, row, mark } = await fixture()
  try {
    provider.feedbackOutput = async () => JSON.stringify({ items: [{ index: 0, kind: 'fact',
      title: 'Shoreleaf receiving dock', entities: [{ name: 'Shoreleaf', type: 'organization', aliases: [],
        description: '', quote: fact }] }] })
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('ready')
    const candidate = memory.catalog().entries[0]!
    expect(candidate.title).toBe('Shoreleaf receiving dock')
    expect(candidate.title).not.toBe(candidate.text)
    expect(candidate.entities).toHaveLength(1)
    const linkedEntity = memory.catalog().entities[0]!
    unwrap(await mark('retry'))
    await expect.poll(() => row()?.state).toBe('ready')
    expect(memory.catalog().entities).toHaveLength(1)
    expect(memory.catalog().entities[0]?.revision).toBe(linkedEntity.revision)
    unwrap(await memory.edit({ id: candidate.id, ifVersion: candidate.version, action: 'confirm' }))
    const confirmed = memory.catalog().entries[0]!
    expect(confirmed.entities).toEqual(candidate.entities)
    expect(memory.catalog().entities).toMatchObject([{ id: confirmed.entities[0], name: 'Shoreleaf', type: 'organization',
      evidence: [{ memoryId: confirmed.id, revision: confirmed.revision }] }])
    expect(() => readAnswerLearning(JSON.stringify({ items: [{ index: 0, kind: 'fact', title: 'Dock',
      entities: [{ name: 'Invented company', type: 'organization', aliases: [], description: '', quote: fact }] }] }), [fact], fact)).toThrow()
  } finally { await owner.dispose() }
})

it('recalls an automatic preference for a matching question while keeping unrelated turns clear', async () => {
  const preference = 'I always prefer captions beneath diagrams.'
  const { owner, provider, row, mark, memory } = await fixture(preference, preference)
  try {
    provider.feedbackOutput = async () => '{"items":[{"index":0,"kind":"profile","title":"Caption placement","entities":[]}]}'
    provider.feedbackReview = async () => '{"approved":[{"index":0,"kind":"profile"}]}'
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('ready')
    expect(memory.catalog().entries[0]?.status).toBe('confirmed')
    await run(owner.agent, 'Where do I prefer captions?')
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain(preference)
    await run(owner.agent, 'Who translates my captions?')
    expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain(preference)
  } finally { await owner.dispose() }
})

it('reviews previous candidates together and only retracts an unchanged automatic adoption', async () => {
  const { provider, owner, memory, row, mark } = await fixture(fact)
  try {
    provider.feedbackOutput = async () => output
    provider.feedbackReview = async () => 'invalid JSON'
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('ready')
    const first = memory.catalog().entries[0]!
    expect(first.status).toBe('candidate')
    provider.feedbackReview = async () => '{"approved":[{"index":0,"kind":"fact"}]}'
    unwrap(await mark('retry'))
    await expect.poll(() => row()?.state).toBe('ready')
    const adopted = memory.catalog().entries[0]!
    expect(adopted.id).toBe(first.id)
    expect(adopted.status).toBe('confirmed')
    expect(adopted.version).not.toBe(first.version)
    await run(owner.agent, 'Shoreleaf receiving dock')
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain(fact)
    unwrap(await mark('clear'))
    expect(memory.catalog().entries[0]?.status).toBe('withdrawn')
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('ready')
    const current = memory.catalog().entries.find(e => e.status === 'confirmed')!
    unwrap(await memory.edit({ id: current.id, ifVersion: current.version, action: 'confirm' }))
    unwrap(await mark('negative'))
    expect(memory.catalog().entries.find(e => e.id === current.id)?.status).toBe('confirmed')
    expect(reviewedAnswerPoints('{"approved":[{"index":0,"kind":"profile"}]}', [{ text: fact, kind:'fact' }]).size).toBe(0)
  } finally { await owner.dispose() }
})

it('respects a manually withdrawn personal fact when a project or session later endorses the same text', async () => {
  const { ctx, provider, memory, row, mark, owner } = await fixture(fact)
  try {
    const existing = await remember(ctx, fact)
    const removed = unwrap(await memory.edit({ id: existing.id, action: 'withdraw', ifVersion: existing.version }))
    provider.feedbackOutput = async () => output
    provider.feedbackReview = async () => '{"approved":[{"index":0,"kind":"fact"}]}'
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('empty')
    expect(memory.catalog().entries).toHaveLength(1)
    expect(memory.catalog().entries[0]).toMatchObject({ id: removed.id, version: removed.version, status: 'withdrawn' })
  } finally { await owner.dispose() }
})

it('restricts a recall correction to an observed record version, question and session, and reverses the reason', async () => {
  const { ctx, owner, memory, provider } = await fixture()
  const protectedMemory = await remember(ctx, 'The Cinderhook register has ivory tabs.')
  const savedManual = memory.catalog().entries.find(entry => entry.id === protectedMemory.id)
  const bystander = await remember(ctx, 'Ashfern office opens at dawn.')
  const query = 'Cinderhook register tabs'
  const another = await ctx.agents.create({ sessionId: SessionId('recall-other'), agentOptions: model })
  try {
    await run(owner.agent, query)
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain(protectedMemory.text)
    await ctx.sessions.flush(owner.agent.session)
    const handle = await ctx.sessionPersistence.open(owner.agent.id, 'read')
    let answer
    try { answer = (await handle.read()).events.findLast(event => event.type === 'assistant/message') } finally { await handle.close() }
    if (answer?.type !== 'assistant/message') throw Error('缺失召回回答')
    const address = { sessionId: owner.agent.id, messageId: answer.data.message.id }
    const mark = () => memory.catalog().answerFeedback?.[0]
    expect(await memory.markAnswer({ ...address, action:'negative', ifVersion:null, recallId:protectedMemory.id, recallVersion:'stale' }, model)).toEqual({ ok:false, code:'conflict' })
    expect(await memory.markAnswer({ ...address, action:'negative', ifVersion:null, recallId:bystander.id, recallVersion:bystander.version }, model)).toEqual({ ok:false, code:'conflict' })
    expect(mark()).toBeUndefined()
    unwrap(await memory.markAnswer({ ...address, action:'negative', ifVersion:null }, model))
    const first = mark()!.version
    expect(mark()?.recalled?.map(link => link.id)).toContain(protectedMemory.id)
    expect(await memory.markAnswer({ ...address, action:'negative', recallId:bystander.id, ifVersion:first }, model)).toEqual({ ok: false, code: 'conflict' })
    unwrap(await memory.markAnswer({ ...address, action:'negative', recallId:protectedMemory.id, ifVersion:first }, model))
    expect(mark()!.version).not.toBe(first)
    await run(owner.agent, query)
    expect(memoryContext(provider.requests.at(-1)).join('')).not.toContain(protectedMemory.text)
    await run(another.agent, query)
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain(protectedMemory.text)
    await run(owner.agent, 'Cinderhook ivory')
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain(protectedMemory.text)
    expect(await memory.markAnswer({ ...address, action:'clear', ifVersion:first }, model)).toEqual({ ok: false, code: 'conflict' })
    unwrap(await memory.markAnswer({ ...address, action:'negative', ifVersion:mark()!.version }, model))
    await run(owner.agent, query)
    expect(memoryContext(provider.requests.at(-1)).join('')).toContain(protectedMemory.text)
    expect(memory.catalog().entries.find(entry => entry.id === protectedMemory.id)).toEqual(savedManual)
  } finally { await another.dispose(); await owner.dispose() }
})

it('refreshes recalled evidence after idle and only offers correction for the current answer', async () => {
  const { ctx, owner, memory } = await fixture()
  const record = await remember(ctx, 'The Cinderhook register has ivory tabs.')
  const query = 'Cinderhook register tabs'
  const markLatest = async () => {
    const last = owner.agent.session.snapshotEvents().findLast(e => e.type === 'assistant/message')
    if (last?.type !== 'assistant/message') throw Error('缺失回答')
    return memory.markAnswer({ sessionId: owner.agent.id, messageId: last.data.message.id,
      ifVersion: null, action: 'negative', recallId: record.id, recallVersion: record.version }, model)
  }
  try {
    await run(owner.agent, query)
    const injections = () => owner.agent.session.snapshotEvents().filter(e => e.type === 'user/message' && e.data.source.kind === 'atlas-memory' &&
      e.data.source.entryIds.includes(record.id)).length
    expect(injections()).toBe(1)
    await run(owner.agent, query)
    expect(injections()).toBe(2)
    expect(owner.agent.session.deriveMessages().filter(message => message.source.kind === 'atlas-memory')
      .flatMap(message => message.content.map(block => block.type === 'text' ? block.text : '')).join('\n')).not.toContain(record.text)
    expect((await markLatest()).ok).toBe(true)
    await run(owner.agent, 'How heavy is the lunar module?')
    expect(await markLatest()).toEqual({ ok: false, code: 'conflict' })
    expect(memory.catalog().entries.find(e => e.id === record.id)?.status).toBe('confirmed')
  } finally { await owner.dispose() }
})

it('supports retry after missing configuration, excludes temporary prefixes and invalidates external rating changes', async () => {
  const { ctx, provider, owner, address, memory, row, mark } = await fixture()
  try {
    provider.feedbackOutput = async () => output
    unwrap(await mark('positive', { provider: '', model: '' }))
    await expect.poll(() => row()?.state).toBe('unconfigured')
    unwrap(await mark('retry'))
    await expect.poll(() => row()?.state).toBe('ready')
    const native = await ctx.messageFeedback.list({ sessionId: address.sessionId })
    if (!native.ok) throw Error('原生评分缺失')
    await ctx.messageFeedback.delete({ ...address, ifVersion: native.value.items[0]!.version })
    await expect.poll(() => row()).toBeUndefined()
    expect(memory.catalog().entries[0]?.status).toBe('withdrawn')
    const temporary = (value: boolean) => memory.temporarySession({ sessionId: address.sessionId, temporary: value,
      ifPolicyRevision: memory.catalog().governance.policyRevision })
    unwrap(await temporary(true))
    expect(await mark('positive')).toEqual({ ok: false, code: 'temporary' })
    unwrap(await temporary(false))
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('excluded')
    expect(await mark('retry')).toEqual({ ok: false, code: 'conflict' })
    expect(provider.requests.filter(request => request.messages.some(message => message.source?.kind === 'atlas-memory-task'))).toHaveLength(2)
  } finally { await owner.dispose() }
})

it('learns only the selected old answer after capture resumes, even with background learning paused', async () => {
  const { memory, provider, owner, row, mark, address } = await fixture()
  try {
    const capture = async (enabled: boolean) => {
      const { revision, controls } = memory.catalog()
      unwrap(await memory.controls({ ifRevision: revision, value: { ...controls, sessions: {
        [address.sessionId]: { recall: true, capture: enabled } } } }))
    }
    await capture(false)
    await capture(true)
    unwrap(await memory.learningSettings({ ifPolicyRevision: memory.catalog().governance.policyRevision,
      value: { ...memory.learningPolicy(), mode: 'automatic', conversations: true, paused: true } }))
    expect(memory.catalog().answerFeedback ?? []).toEqual([])
    provider.feedbackOutput = async () => output
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('ready')
    expect(memory.learningPolicy().paused).toBe(true)
    expect(memory.catalog().entries.map(entry => entry.text)).toEqual([fact])
    unwrap(await mark('clear'))
    const temporary = (value: boolean) => memory.temporarySession({ sessionId: address.sessionId, temporary: value,
      ifPolicyRevision: memory.catalog().governance.policyRevision })
    unwrap(await temporary(true)); unwrap(await temporary(false))
    await capture(false); await capture(true)
    unwrap(await mark('positive'))
    await expect.poll(() => row()?.state).toBe('excluded')
    expect(memory.catalog().entries.every(entry => entry.status === 'withdrawn')).toBe(true)
  } finally { await owner.dispose() }
})

it('restores a legacy protected like without retrying, changing its version or sending source text', async () => {
  const { root, ctx, owner, memory, row, mark, address } = await fixture()
  unwrap(await memory.temporarySession({ sessionId: address.sessionId, temporary: true, ifPolicyRevision: 0 }))
  unwrap(await memory.temporarySession({ sessionId: address.sessionId, temporary: false, ifPolicyRevision: 1 }))
  unwrap(await mark('positive'))
  await expect.poll(() => row()?.state).toBe('excluded')
  const state = memory.catalog()
  const legacy = state.answerFeedback![0]!
  legacy.state = 'paused'
  await owner.dispose()
  await ctx.fiber.dispose()
  await writeFile(join(root, 'storage', 'atlas_memory.json'), JSON.stringify({ unit: { name: 'atlas_memory', version: 2 },
    global: state, tables: {} }))
  const restarted = await boot(root)
  expect(restarted.ctx.atlasMemory.catalog().answerFeedback).toEqual([{ ...legacy, state: 'excluded' }])
  expect(restarted.provider.requests).toHaveLength(0)
})

it('rejects a delayed result even across like, dislike, then like again', async () => {
  const { memory, provider, owner, mark, row } = await fixture()
  const entered = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  let attempts = 0
  provider.feedbackOutput = async () => {
    if (++attempts === 1) { entered.resolve(undefined); await release.promise; return output }
    return '{"items":[]}'
  }
  try {
    unwrap(await mark('positive'))
    await entered.promise
    const original = row()!.version
    unwrap(await mark('negative'))
    unwrap(await mark('positive'))
    expect(row()!.version).not.toBe(original)
    release.resolve(undefined)
    await expect.poll(() => row()?.state).toBe('empty')
    expect(attempts).toBe(2)
    expect(memory.catalog().entries).toEqual([])
    unwrap(await mark('clear'))
  } finally { release.resolve(undefined); await owner.dispose() }
})
