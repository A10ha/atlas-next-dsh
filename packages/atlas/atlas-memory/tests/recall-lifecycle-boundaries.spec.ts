/** 真实 Agent 在 HTTP 召回等待后重新核验权限和服务寿命，撤回已注入的旧上下文。 */
import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { SessionId } from '@deepseek-ai/dsh-session'
import { boot, freshRoot, memoryContext, remember, run, servers, unwrap } from './harness.ts'
import type { MemoryEmbeddingBuildStatus } from '../src/types.ts'

const personal = { kind: 'personal' as const }
const fact = '银杏计划在周三评审。'
const initialQuery = '银杏计划的评审时间是什么？'
const pendingQuery = '请告诉我银杏计划何时评审。'
const pendingFacet = '请告诉我 何时评审。'

async function completed(stream: AsyncIterator<MemoryEmbeddingBuildStatus | null>): Promise<void> {
  while (true) {
    const next = await stream.next()
    if (next.done) throw new Error('准备订阅提前结束')
    if (next.value?.state === 'completed') return
    if (next.value !== null && next.value.state !== 'running') throw new Error(`准备未完成：${next.value.state}`)
  }
}

async function fixture() {
  const inputs: string[][] = []; const errors: string[] = []
  const pending = new Set<Promise<void>>()
  let barrier: { entered: PromiseWithResolvers<undefined>; released: PromiseWithResolvers<undefined> } | undefined
  const heldResponses: ServerResponse[] = []
  const server = createServer((request, response) => {
    const operation = (async (): Promise<void> => {
      request.setEncoding('utf8'); let text = ''
      for await (const chunk of request) text += String(chunk)
      const body = z.object({ input: z.array(z.string()) }).parse(JSON.parse(text))
      inputs.push(body.input)
      const held = barrier
      if (held !== undefined) {
        heldResponses.push(response); held.entered.resolve(undefined)
        await held.released.promise
      }
      if (!response.destroyed) response.end(JSON.stringify({
        data: body.input.map((_input, index) => ({ index, embedding: [1, 0] })),
      }))
    })().catch((error: unknown) => {
      errors.push(String(error)); response.destroy(error instanceof Error ? error : new Error('受控向量响应失败'))
    }).finally(() => { pending.delete(operation) })
    pending.add(operation)
  })
  servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('未取得受控召回端口')
  const { ctx, provider } = await boot(await freshRoot(), false, 'root-native', 64, {
    enabled: true, endpoint: `http://127.0.0.1:${address.port}/embeddings`, model: 'recall-lifecycle-fixture',
    credentialRef: '', minSimilarity: 0.5,
  }, { embeddingForegroundMaxEntries: 0, embeddingRequestDeadlineMs: 20000, recallDiagnostics: true })
  const entity = unwrap(await ctx.atlasMemory.entity({ name: '银杏计划', type: 'project', description: '',
    aliases: [], scope: personal }))
  await remember(ctx, fact, { entities: [entity.id] })
  const controller = new AbortController()
  const stream = ctx.atlasMemory.watchEmbeddingIndex(controller.signal)[Symbol.asyncIterator]()
  try {
    await stream.next()
    unwrap(ctx.atlasMemory.startEmbeddingIndex({ scope: personal, ifSettingsRevision: ctx.atlasMemory.embeddingStatus().revision }))
    await completed(stream)
  } finally { controller.abort(); await stream.return?.() }
  const owner = await ctx.agents.create({ sessionId: SessionId('recall-lifecycle-owner'),
    agentOptions: { provider: 'controlled', model: 'test' } })
  await run(owner.agent, initialQuery)
  expect(memoryContext(provider.requests.at(-1)).join('')).toContain(fact)
  return { ctx, provider, owner, inputs, errors, heldResponses,
    hold: () => {
      barrier = { entered: Promise.withResolvers<undefined>(), released: Promise.withResolvers<undefined>() }
      return barrier.entered.promise
    },
    release: () => { barrier?.released.resolve(undefined); barrier = undefined },
    settle: async () => { await Promise.all(pending) },
  }
}

it.each(['global', 'session', 'temporary'] as const)(
  'withdraws previous recall after %s permission changes during a real embedding request', async (permission) => {
    const value = await fixture(); const { ctx, provider, owner } = value
    const entered = value.hold(); const requestCount = provider.requests.length
    const turn = run(owner.agent, pendingQuery)
    try {
      await entered
      expect(value.inputs.at(-1)).toEqual([pendingFacet])
      expect(provider.requests).toHaveLength(requestCount)
      const state = ctx.atlasMemory.catalog()
      if (permission === 'temporary') unwrap(await ctx.atlasMemory.temporarySession({
        sessionId: owner.agent.id, temporary: true, ifPolicyRevision: state.governance.policyRevision,
      }))
      else unwrap(await ctx.atlasMemory.controls({ ifRevision: state.revision, value: { ...state.controls,
        recall: permission !== 'global', sessions: permission === 'session' ? { ...state.controls.sessions,
          [owner.agent.id]: { recall: false, capture: true } } : state.controls.sessions,
      } }))
      value.release()
      await turn
      expect(provider.requests).toHaveLength(requestCount + 1)
      expect(memoryContext(provider.requests.at(-1))).toEqual([''])
      expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain(fact)
      const trace = ctx.logger.buffer.filter(message => message.args[0] === 'Atlas memory recall: %s')
        .map(message => z.object({ phase: z.string(), blocked: z.string().nullable().optional() })
          .parse(JSON.parse(z.string().parse(message.args[1]))))
      expect(trace.filter(record => record.phase === 'prepared').at(-1)?.blocked)
        .toBe(permission === 'temporary' ? 'temporary' : 'recall-disabled')
      expect(value.errors).toEqual([])
    } finally { value.release(); await turn; await value.settle(); await owner.dispose() }
  },
)

it('withdraws previous recall when the owning memory plugin closes during the embedding request', async () => {
  const value = await fixture(); const { ctx, provider, owner } = value
  const entered = value.hold(); const requestCount = provider.requests.length
  const turn = run(owner.agent, pendingQuery)
  try {
    await entered
    expect(value.inputs.at(-1)).toEqual([pendingFacet])
    expect(provider.requests).toHaveLength(requestCount)
    const memoryPlugin = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:memory')
    if (memoryPlugin?.fiber === undefined) throw new Error('未找到记忆插件实例')
    const queryClosed = once(value.heldResponses[0]!, 'close')
    await memoryPlugin.fiber.dispose()
    await queryClosed
    value.release()
    await turn
    expect(ctx.get('atlasMemory')).toBeUndefined()
    expect(provider.requests).toHaveLength(requestCount + 1)
    expect(memoryContext(provider.requests.at(-1))).toEqual([''])
    expect(JSON.stringify(provider.requests.at(-1)?.messages)).not.toContain(fact)
    expect(value.errors).toEqual([])
  } finally { value.release(); await turn; await value.settle(); await owner.dispose() }
})
