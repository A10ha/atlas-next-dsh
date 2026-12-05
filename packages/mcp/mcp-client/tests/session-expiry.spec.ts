import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as McpClient from '../src/index.ts'
import { startHttpMcpFixture } from './http-fixture.ts'

async function harness(options: Parameters<typeof startHttpMcpFixture>[0] = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  const fixture = await startHttpMcpFixture({ ...options, sessions: true })
  onTestFinished(fixture.close)
  await ctx.plugin(McpClient, McpClient.Config({
    transport: 'streamable-http', serverName: 'demo', url: fixture.url,
    failOnStartupError: true, reconnect: { initialDelayMs: 5, maxDelayMs: 40, maxAttempts: 5 },
  }))
  const ping = (id: string) => executeToolFixture(ctx, {
    name: 'mcp__demo__ping', arguments: {}, callId: ToolCallId(id), signal: new AbortController().signal,
  })
  return { ping, fixture }
}

it.each([404, 400])('reconnects once after two calls receive HTTP %i session refusals', async (staleStatus) => {
  const { ping, fixture } = await harness({ staleStatus })
  fixture.expireSessions()
  const results = await Promise.all([ping('first'), ping('second')])
  expect(results.map(result => result.isError)).toEqual([false, false])
  expect(fixture.requests.filter(method => method === 'initialize')).toHaveLength(2)
  expect(fixture.requests.filter(method => method === 'tools/call')).toHaveLength(4)
  expect(fixture.calls).toHaveLength(2)
})

it('keeps an accepted call with a lost response out of the replacement session', async () => {
  const { ping, fixture } = await harness({ loseFirstReply: true })
  expect(await ping('lost')).toMatchObject({ isError: true })
  expect(fixture.calls).toHaveLength(1)
  fixture.expireSessions()
  expect(await ping('later')).toMatchObject({ isError: false })
  expect(fixture.requests.filter(method => method === 'tools/call')).toHaveLength(3)
  expect(fixture.calls).toHaveLength(2)
})

it.each([
  [400, 'Invalid session field in the tool arguments'],
  [500, 'Session not found'],
] as const)('reports unrelated HTTP %i without resending the call', async (staleStatus, staleMessage) => {
  const { ping, fixture } = await harness({ staleStatus, staleMessage })
  fixture.expireSessions()
  expect(await ping('failed')).toMatchObject({ isError: true })
  expect(fixture.requests.filter(method => method === 'initialize')).toHaveLength(1)
  expect(fixture.requests.filter(method => method === 'tools/call')).toHaveLength(1)
  expect(fixture.calls).toHaveLength(0)
})

it('replays only the refused call when another call already ran on the old session', async () => {
  const accepted = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  let first = true
  const { ping, fixture } = await harness({ beforeReply: async () => {
    if (!first) return
    first = false
    accepted.resolve(undefined)
    await release.promise
  } })
  const pending = ping('accepted')
  try {
    await accepted.promise
    fixture.expireSessions()
    expect(await ping('refused')).toMatchObject({ isError: false })
  } finally { release.resolve(undefined) }
  await pending
  expect(fixture.requests.filter(method => method === 'tools/call')).toHaveLength(3)
  expect(fixture.calls).toHaveLength(2)
})

it('returns a second refusal without sending a third tool request', async () => {
  const { ping, fixture } = await harness({ refuseToolCalls: true })
  expect(await ping('refused-twice')).toMatchObject({ isError: true })
  expect(fixture.requests.filter(method => method === 'tools/call')).toHaveLength(2)
  expect(fixture.calls).toHaveLength(0)
})

it('does not send an admitted call to a changed tool on the new session', async () => {
  let description = 'First operation'
  const { ping, fixture } = await harness({ toolDescription: () => description })
  description = 'Different operation'
  fixture.expireSessions()
  expect(await ping('changed')).toMatchObject({ isError: true })
  expect(fixture.requests.filter(method => method === 'tools/call')).toHaveLength(1)
  expect(fixture.calls).toHaveLength(0)
})
