/** 使用原生 Agent 和会话验证并行读取、取消与模型输出。 @module */
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import Access from '@deepseek-ai/dsh-api-remote-access'
import { LlmAdapter, ReasoningEffortId, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId, type SessionEvent, type SessionHeader } from '@deepseek-ai/dsh-session'
import Query from '@deepseek-ai/dsh-session-query'
import { expect, it, onTestFinished, vi } from 'vitest'
import { Config } from '../src/config.ts'
import { AtlasSuggestions } from '../src/suggestions.ts'

class Observations extends Query {
  override searchSessions(): never { throw new Error('Unexpected search') }
  override searchEvents(): never { throw new Error('Unexpected search') }
}

class Adapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  text = 'Can you compare the two trail routes?'
  finish: 'stop' | 'max-tokens' = 'stop'
  gate = Promise.withResolvers<null>()

  override async resolveModel(provider: string, id: string) {
    const low = ReasoningEffortId('low')
    const high = ReasoningEffortId('high')
    return { provider, id, name: id, reasoning: { efforts: [{ id: low, name: 'low' }, { id: high, name: 'high' }], defaultEffort: high } }
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const suggestion = options.messages.some(message => 'source' in message && message.role === 'user'
      && message.source.kind === 'atlas-input-suggestion')
    if (suggestion) {
      this.requests.push(options)
      const signal = options.signal
      await Promise.race([this.gate.promise, new Promise<void>((resolve) => {
        if (signal?.aborted) resolve()
        else signal?.addEventListener('abort', () => { resolve() }, { once: true })
      })])
    }
    const text = suggestion ? this.text : 'There are two trail routes.'
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'usage', usage: { inputTokens: 30, outputTokens: 10 } }
    yield { type: 'finish', reason: { kind: suggestion ? this.finish : 'stop' } }
  }
}

async function fixture() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  const harness = await mountAgentLoopTestHarness(ctx)
  const adapter = new Adapter()
  ctx.llm.registerAdapter(['hiking'], adapter)
  await ctx.plugin(Access)
  await ctx.plugin(Observations)
  await ctx.plugin(AtlasSuggestions, Config({ managedSkillDirectory: '/example' }))
  const audit: SessionEvent[] = []
  const headers: SessionHeader[] = []
  ctx.on('session/created', (session) => { if (session.header.origin === 'subagent') headers.push(session.header) })
  ctx.on('session/flush', () => {})
  ctx.on('session/event', (session, event) => {
    if (session.header.origin === 'subagent') audit.push(event)
  })
  const id = SessionId('itinerary')
  const agent = await harness.create(id, { provider: 'hiking', model: 'routes' })
  const ask = async (text: string) => {
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }))
    await agent.whenIdle()
  }
  await ask('Plan a hike.')
  await ask('Which route climbs higher?')
  const generate = (turn: number, signal = new AbortController().signal) => ctx.atlasSuggestions.generate(id, turn, signal)
  return { adapter, audit, ask, generate, headers, id }
}

it('shares a native tool-free call across readers and caches its answer after one reader cancels', async () => {
  const { adapter, generate, audit, headers, id } = await fixture()
  const first = new AbortController()
  const a = generate(2, first.signal), b = generate(2)
  await vi.waitFor(() => { expect(adapter.requests).toHaveLength(1) })
  first.abort()
  await expect(a).resolves.toBeNull()
  expect(adapter.requests[0]?.signal?.aborted).toBe(false)
  adapter.gate.resolve(null)
  await expect(b).resolves.toBe(adapter.text)
  await expect(generate(2)).resolves.toBe(adapter.text)
  expect(adapter.requests).toHaveLength(1)
  expect(adapter.requests[0]).toMatchObject({ provider: 'hiking', model: 'routes', reasoningEffort: 'low', maxTokens: 384 })
  expect(adapter.requests[0]?.tools ?? []).toEqual([])
  expect(headers).toMatchObject([{ parentSession: id, isSeeded: false }])
  expect(adapter.requests[0]?.messages.filter(message => message.role === 'user' || message.role === 'assistant'))
    .toMatchObject([{ role: 'user', source: { kind: 'atlas-input-suggestion', sessionId: id, turn: 2 } }])
  expect(audit.find(event => event.type === 'assistant/message')?.data.usage).toMatchObject({ inputTokens: 30 })
})

it('cancels an obsolete request, ignores old turns and withholds malformed or incomplete model output', async () => {
  const { adapter, ask, generate } = await fixture()
  const pending = generate(2)
  const rejected = expect(pending).rejects.toBeDefined()
  await vi.waitFor(() => { expect(adapter.requests).toHaveLength(1) })
  await ask('What about the weather?')
  await rejected
  expect(adapter.requests[0]?.signal?.aborted).toBe(true)
  await expect(generate(2)).resolves.toBeNull()
  adapter.gate.resolve(null)
  adapter.text = 'One line\nAnother unrelated line'
  await expect(generate(3)).resolves.toBeNull()
  await ask('And the descent?')
  adapter.text = 'An unfinished question'
  adapter.finish = 'max-tokens'
  await expect(generate(4)).resolves.toBeNull()
  expect(adapter.requests).toHaveLength(3)
})
