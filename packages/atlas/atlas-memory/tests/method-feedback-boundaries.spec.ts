/** 方法候选只复制实际持久正反馈回答，失败不生成半份知识。 */
import { expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { MessageId } from '@deepseek-ai/dsh-llm/brand'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageFeedbackVersion } from '@deepseek-ai/dsh-message-feedback/types'
import { boot, freshRoot, unwrap, run } from './harness.ts'

it('copies the actual positively rated answer when no rewritten method text is supplied', async () => {
  const { ctx } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('positive-method'), agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, '回答这个独立问题')
  await ctx.sessions.flush(owner.agent.session)
  const handle = await ctx.sessionPersistence.open(owner.agent.id, 'read')
  let messageId
  try {
    const { events } = await handle.read()
    const answer = events.find(event => event.type === 'assistant/message')
    if (answer?.type !== 'assistant/message') throw new Error('缺少真实助手回答')
    messageId = answer.data.message.id
  } finally { await handle.close() }
  expect((await ctx.messageFeedback.put({ sessionId: owner.agent.id, messageId, rating: 'positive', ifVersion: null })).ok).toBe(true)
  const request = { sessionId: owner.agent.id, messageId, title: '可复用回答', text: '', scope: { kind: 'personal' as const } }
  const flush = vi.spyOn(ctx.sessions, 'flush').mockResolvedValueOnce(false)
  try { await expect(ctx.atlasMemory.methodCandidate(request)).rejects.toThrow('not durable') }
  finally { flush.mockRestore() }
  const entry = unwrap(await ctx.atlasMemory.methodCandidate(request))
  expect(entry).toMatchObject({ kind: 'method', status: 'candidate', text: 'acknowledged', source: { text: 'acknowledged' } })
  await owner.dispose()
  expect(unwrap(await ctx.atlasMemory.methodCandidate(request)).text).toBe('acknowledged')
})

it('refuses a positively rated assistant message that contains no source text', async () => {
  const { ctx } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('empty-positive-answer'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  const session = owner.agent.session
  session.append('turn/start', { turn: 1 }); session.append('step/start', { turn: 1, step: 1 })
  const message = createAssistantMessage({ content: [{ type: 'reasoning', text: '仅推理记录，没有可提炼的回答正文' }],
    source: { provider: 'controlled', model: 'test' } })
  session.append('assistant/message', { turn: 1, step: 1, stream: [], message }, { surfaceOp: 'append' })
  session.append('step/end', { turn: 1, step: 1 }); session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  expect((await ctx.messageFeedback.put({ sessionId: session.id, messageId: message.id, rating: 'positive', ifVersion: null })).ok).toBe(true)
  expect(await ctx.atlasMemory.methodCandidate({ sessionId: session.id, messageId: message.id, title: '空回答', text: '',
    scope: { kind: 'personal' } })).toEqual({ ok: false, code: 'not-found' })
  expect(ctx.atlasMemory.catalog().entries).toEqual([])
  await owner.dispose()
})

it('does not turn an orphaned persisted positive rating into a method without its actual answer', async () => {
  const { ctx } = await boot(await freshRoot())
  const owner = await ctx.agents.create({ sessionId: SessionId('orphan-positive-rating'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  const session = owner.agent.session; const messageId = MessageId('missing-historic-answer')
  session.append('feedback/message-put', { sessionId: session.id, item: { messageId, rating: 'positive',
    version: brandString<MessageFeedbackVersion>('2ca2c3dd-f838-4124-840a-d9b709c986c7'), createdAt: 1, updatedAt: 1 } })
  expect(await ctx.sessions.flush(session)).toBe(true)
  expect(await ctx.atlasMemory.methodCandidate({ sessionId: session.id, messageId, title: '历史孤立评分', text: '不可信草稿',
    scope: { kind: 'personal' } })).toEqual({ ok: false, code: 'not-found' })
  expect(ctx.atlasMemory.catalog().entries).toEqual([])
  await owner.dispose()
})
