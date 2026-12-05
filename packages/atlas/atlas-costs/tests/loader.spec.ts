import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Llm, { LlmAdapter, createUserMessage, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId, SessionLogOffset, buildForkSeed } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'

import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Retry from '@deepseek-ai/dsh-llm-retry'

import AtlasCosts, { chargeMicro, type Config } from '../src/index.ts'
import type { AtlasLearningBatchId } from '@deepseek-ai/dsh-atlas-memory/types'

const contexts: Context[] = []
const roots: string[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'atlas-cost-test': true
  }
}
class ControlledAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly script: (StreamChunk[] | 'hang')[] = []
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }
  override providerRetryPolicy() {
    return resolveRetryPolicy({
      mode: 'normal',
      maxRetries: 1,
      backoff: { initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 },
    }, 'Atlas costs controlled fixture')
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const entry = this.script.shift()
    if (entry === undefined) throw new Error('Cost test adapter script exhausted')
    if (entry === 'hang') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      await new Promise<void>((resolve) => {
        if (options.signal?.aborted) resolve()
        else
          options.signal?.addEventListener(
            'abort',
            () => {
              resolve()
            },
            { once: true },
          )
      })
      return
    }
    yield* entry
  }
}
function answer(input = 10, output = 1): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } },
    { type: 'usage', usage: { inputTokens: input, outputTokens: output } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}
async function collect(stream: AsyncIterable<StreamChunk>): Promise<void> {
  for await (const chunk of stream) void chunk
}
const price = {
  provider: 'fixture',
  model: 'controlled',
  currency: 'CNY',
  inputMicroPerMillion: 1000000,
  cacheReadMicroPerMillion: 2000000,
  cacheWriteMicroPerMillion: 3000000,
  outputMicroPerMillion: 4000000,
}

async function load(root: string, mode: 'ledger' | 'monitor' = 'ledger', costConfig: Partial<Config> = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const entries: [string, unknown][] = [
    ['llm', Llm],
    ['session', SessionStore],
    ['projection', SessionProjections],
    ['persistence', Persistence],
    ['system', SystemPrompt],
    ['tools', Tools],
    ['native-executor', NativeExecutor],
    ['agents', AgentRegistry],
    ['fs', FsLocal],
    ['directory', WorkingDirectory],

    ['loop', AgentLoop],
    ['subagents', Subagents],
    ['spawn', Spawn],
    ['storage', Storage],
    ['json', JsonStorage],
    ['domain', Domain],
    ['retry', Retry],

    ['atlas', AtlasCosts],
  ]
  Object.assign(ctx.loader.builtins, Object.fromEntries(entries))
  const configs: Record<string, object> = {
    directory: { defaultDirectory: root },
    persistence: { root: join(root, 'sessions'), compression: 'none' },
    'sandbox-policy': { mode: 'danger-full-access', workspaceRoot: root },
    json: { root: join(root, 'storage') },
    domain: { backend: 'json' },
    loop: { agents: [] },
    atlas: { mode, ...costConfig },
  }
  const configPath = join(root, 'cordis.yml')
  await writeFile(
    configPath,
    entries.map(([name]) => `- name: cordis:${name}\n  config: ${JSON.stringify(configs[name] ?? {})}`).join('\n'),
  )
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect(
    [...ctx.loader.entries()]
      .filter(entry => entry.fiber === undefined && !entry.disabled)
      .map(entry => entry.options.name),
  ).toEqual([])
  const adapter = new ControlledAdapter()
  ctx.llm.registerAdapter(['fixture'], adapter)
  return { ctx, adapter }
}

async function temporary() {
  const root = await mkdtemp(join(tmpdir(), 'atlas-workbench-'))
  roots.push(root)
  return root
}

describe('Atlas costs over a real Loader and Agent stack', () => {
  it('monitors native retry settlements and child calls without producing ledger records or applying stored budgets', async () => {
    const root = await temporary()
    const previous = await load(root)
    const old = await previous.ctx.agentLoop.create(SessionId('native-monitor'), { provider: 'fixture', model: 'controlled' })
    await previous.ctx.atlasCosts.setBudget({ sessionId: old.id, ifVersion: null, currency: 'CNY', limitMicro: 0, reserveMicro: 1, enabled: true })
    const backup = previous.ctx.atlasCosts.exportBackup()
    const savedBudgets = previous.ctx.atlasCosts.catalog().budgets
    await previous.ctx.fiber.dispose()
    const { ctx, adapter } = await load(root, 'monitor')
    const parent = await ctx.agentLoop.create(SessionId('native-monitor'), { provider: 'fixture', model: 'controlled' })
    adapter.script.push([
      { type: 'usage', usage: { inputTokens: 2, outputTokens: 1, cacheReadTokens: 3, cacheWriteTokens: 4 } },
      { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'Retry fixture' } } },
    ], answer(20, 2))
    parent.followup(createUserMessage({ content: [{ type: 'text', text: 'Observe native usage' }], source: { kind: 'user' } }))
    await parent.whenIdle()
    adapter.script.push(answer(5, 1))
    const child = await ctx.subagents.startActivation({ provider: 'spawn', label: 'Monitored child', delivery: 'caller',
      signal: new AbortController().signal, request: { parent, prompt: [{ type: 'text', text: 'Child usage' }] } })
    await child.result; await child.dispose()
    const query = { since: null, until: Date.now() + 1, utcOffsetMinutes: 480 }
    const report = await ctx.atlasCosts.usage(query, new AbortController().signal)
    expect(report.totals).toEqual({ calls: 3, unknownCalls: 0, input: 27, output: 4, cacheRead: 3, cacheWrite: 4, reasoning: 0 })
    expect(report.providers).toMatchObject([{ provider: 'fixture', calls: 3 }])
    expect(report.models).toMatchObject([{ provider: 'fixture', model: 'controlled', calls: 3 }])
    expect(report.sessions.filter(row => row.subagent)).toHaveLength(1)
    expect(report.truncated).toBe(false)
    const hourly = await ctx.atlasCosts.usage({ ...query, interval: 'hour' }, new AbortController().signal)
    expect(hourly.hours?.reduce((sum, row) => sum + row.calls, 0)).toBe(report.totals.calls)
    expect(ctx.atlasCosts.exportBackup()).toBe(backup)
    await expect(ctx.atlasCosts.addPrice(price)).resolves.toMatchObject({ version: 1 })
    expect((await ctx.atlasCosts.usage(query, new AbortController().signal)).prices).toMatchObject([{ ...price, version: 1 }])
    expect(report.requests).toHaveLength(3)
    expect(report.requests.filter(row => row.status === 'interrupted')).toHaveLength(1)
    expect(ctx.atlasCosts.catalog().attempts).toHaveLength(0)
    await expect(ctx.atlasCosts.setBudget({ sessionId: parent.id, ifVersion: 1, currency: 'CNY', limitMicro: 100, reserveMicro: 1, enabled: false })).rejects.toThrow('read-only')
    await ctx.sessions.flush(parent.session)
    const source = await ctx.sessionPersistence.open(parent.id, 'read')
    const { events } = await source.read(); await source.close()
    const fork = await ctx.agents.create({ sessionId: SessionId('monitor-fork'), seed: buildForkSeed(events, events.at(-1)!.seq),
      inheritedEventCount: SessionLogOffset(events.length), meta: { isSeeded: true, parentSession: parent.id },
      agentOptions: { provider: 'fixture', model: 'controlled' } })
    adapter.script.push(answer(8, 2))
    fork.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'One new fork call' }], source: { kind: 'user' } }))
    await fork.agent.whenIdle()
    const later = await ctx.atlasCosts.usage({ ...query, until: Date.now() + 1 }, new AbortController().signal)
    expect(later.totals.calls).toBe(4)
    expect(later.sessions.find(row => row.sessionId === fork.agent.id)?.calls).toBe(1)
    await fork.dispose()
    const audit = await ctx.agents.create({ sessionId: SessionId('monitor-learning'), meta: { origin: 'subagent' },
      agentOptions: { provider: 'fixture', model: 'controlled' } })
    adapter.script.push(answer(12, 3))
    audit.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Extract new evidence' }],
      source: { kind: 'atlas-memory-learning', batchId: 'monitor-learning' as AtlasLearningBatchId } }))
    await audit.agent.whenIdle()
    await audit.dispose()
    await ctx.fiber.dispose()
    const cold = await load(root, 'monitor')
    const recovered = await cold.ctx.atlasCosts.usage({ ...query, until: Date.now() + 1 }, new AbortController().signal)
    expect(recovered.totals).toEqual({ ...later.totals, input: later.totals.input + 12, output: later.totals.output + 3, calls: 5 })
    const learning = await cold.ctx.atlasCosts.usage({ ...recovered.query, scope: 'learning' }, new AbortController().signal)
    expect(learning.totals).toMatchObject({ calls: 1, input: 12, output: 3 })
    expect(learning.requests).toMatchObject([{ sessionId: audit.agent.id, auditOnly: true }])
    const scoped = await cold.ctx.atlasCosts.usage({ ...recovered.query, sessionId: fork.agent.id }, new AbortController().signal)
    expect(scoped.sessions.map(row => row.sessionId)).toEqual([fork.agent.id])
    expect(scoped.requests).toEqual(recovered.requests.filter(call => call.sessionId === fork.agent.id))
    expect(scoped.totals.calls).toBe(1)
    expect(recovered.prices).toMatchObject([{ ...price, version: 1 }])
    expect(cold.ctx.atlasCosts.catalog().budgets).toEqual(savedBudgets)
    expect(cold.ctx.atlasCosts.catalog().attempts).toEqual([])
  })
  it('syncs public pricing through the real Loader and restores it without changing manual ledger prices', async () => {
    const requests: string[] = []
    const server = createServer((request, response) => {
      requests.push(request.url ?? '')
      expect(request.headers.authorization).toBeUndefined()
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify(request.url === '/fx' ? { base: 'USD', quote: 'CNY', date: '2026-11-06', rate: 7 } :
        { public: { name: 'Public', models: { chat: { name: 'Chat', cost: { input: 3, output: 10, cache_read: 0.3 } } } } }))
    })
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('Pricing fixture has no port')
      const settings = { pricingCatalogUrl: `http://127.0.0.1:${address.port}/models`, pricingExchangeUrl: `http://127.0.0.1:${address.port}/fx` }
      const { ctx, adapter } = await load(await temporary(), 'monitor', settings)
      const agent = await ctx.agentLoop.create(SessionId('pricing-native'), { provider: 'fixture', model: 'controlled' })
      adapter.script.push(answer(10, 2))
      agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Record native usage' }], source: { kind: 'user' } }))
      await agent.whenIdle()
      await ctx.atlasCosts.addPrice(price)
      const binding = { provider: 'fixture', model: 'controlled', catalogProvider: 'public', catalogModel: 'chat' }
      expect((await ctx.atlasCosts.syncPricing({})).state.protectedManual).toBe(1)
      expect((await ctx.atlasCosts.syncPricing({ binding })).failure).toBeNull()
      const query = { since: null, until: Date.now() + 1, utcOffsetMinutes: 0 }
      const report = await ctx.atlasCosts.usage(query, new AbortController().signal)
      expect(report.prices).toMatchObject([{ currency: 'CNY', inputMicroPerMillion: 21000000, source: { missing: ['cacheWrite'], usdToCny: 7 } }])
      expect(ctx.atlasCosts.catalog().prices).toMatchObject([{ ...price, version: 1 }])
      expect(ctx.atlasCosts.catalog().attempts).toEqual([])
      const backup = ctx.atlasCosts.exportBackup()
      const restored = await load(await temporary(), 'monitor', settings)
      await restored.ctx.atlasCosts.restoreBackup(backup)
      expect(restored.ctx.atlasCosts.catalog().pricing).toEqual(ctx.atlasCosts.catalog().pricing)
      await restored.ctx.atlasCosts.addPrice({ ...price, inputMicroPerMillion: 5000000 })
      const override = await restored.ctx.atlasCosts.usage(query, new AbortController().signal)
      expect(override.prices.at(-1)).toMatchObject({ inputMicroPerMillion: 5000000 })
      expect(override.prices.at(-1)?.source).toBeUndefined()
      const invalid = { ...ctx.atlasCosts.catalog(), pricing: { ...report.pricing?.state,
        bindings: [{ ...binding, provider: 'another', manualVersion: 1 }] } }
      expect(() => { ctx.atlasCosts.validateBackup(JSON.stringify({ version: 1, ledger: invalid })) }).toThrow('another manual price')
      expect(requests).toEqual(['/models', '/fx', '/models', '/fx'])
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  })
  it('subscribes to native settlements and releases a cancelled monitoring stream', async () => {
    const { ctx, adapter } = await load(await temporary(), 'monitor')
    const controller = new AbortController()
    const iterator = ctx.atlasCosts.watchUsage(controller.signal)[Symbol.asyncIterator]()
    expect(await iterator.next()).toEqual({ value: 0, done: false })
    const notification = iterator.next()
    const parent = await ctx.agentLoop.create(SessionId('watch-monitor'), { provider: 'fixture', model: 'controlled' })
    adapter.script.push(answer())
    parent.followup(createUserMessage({ content: [{ type: 'text', text: 'Settle one native call' }], source: { kind: 'user' } }))
    await parent.whenIdle()
    expect((await notification).value).toBeGreaterThan(0)
    controller.abort()
    expect((await iterator.next()).done).toBe(true)
  })
  it('settles disjoint usage buckets using the last usage frame and freezes the price version', async () => {
    const { ctx, adapter } = await load(await temporary())
    await ctx.atlasCosts.addPrice(price)
    const parent = await ctx.agentLoop.create(SessionId('priced'), { provider: 'fixture', model: 'controlled' })
    adapter.script.push([
      { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } },
      {
        type: 'usage',
        usage: { inputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 30, outputTokens: 40, reasoningTokens: 25 },
      },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    await collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id }))
    const [call] = ctx.atlasCosts.catalog().attempts
    expect(call).toMatchObject({
      amountMicro: 300,
      status: 'settled',
      usage: { input: 10, cacheRead: 20, cacheWrite: 30, output: 40, reasoning: 25 },
      price: { version: 1 },
    })
    await ctx.atlasCosts.addPrice({ ...price, inputMicroPerMillion: 9000000 })
    expect(ctx.atlasCosts.catalog().attempts[0]).toEqual(call)
    expect(
      chargeMicro(
        { input: 1, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 },
        { ...price, version: 1, createdAt: 0, inputMicroPerMillion: 1 },
      ),
    ).toBe(1)
  })

  it('records real retries, auxiliary initiators and child attribution while ordinary forks remain independent', async () => {
    const root = await temporary()
    const { ctx, adapter } = await load(root)
    await ctx.atlasCosts.addPrice(price)
    const parent = await ctx.agentLoop.create(SessionId('root'), { provider: 'fixture', model: 'controlled' })
    adapter.script.push(
      [
        { type: 'usage', usage: { inputTokens: 2, outputTokens: 1 } },
        { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'Retry fixture' } } },
      ],
      answer(20, 2),
    )
    parent.followup(createUserMessage({ content: [{ type: 'text', text: 'retry once' }], source: { kind: 'user' } }))
    await parent.whenIdle()
    expect(adapter.requests).toHaveLength(2)
    expect(parent.session.snapshotEvents().filter(event => event.type === 'llm/retry')).toHaveLength(1)
    expect(ctx.atlasCosts.catalog().attempts).toHaveLength(2)
    adapter.script.push(answer())
    await ctx.agents.withInitiator(parent, () =>
      collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', purpose: 'atlas-cost-test', messages: [] })),
    )
    expect(ctx.atlasCosts.catalog().attempts.at(-1)).toMatchObject({
      rootId: parent.id,
      sessionId: parent.id,
      purpose: 'atlas-cost-test',
    })
    adapter.script.push(answer())
    const child = await ctx.subagents.startActivation({
      provider: 'spawn',
      label: 'Real child',
      delivery: 'caller',
      signal: new AbortController().signal,
      request: { parent, prompt: [{ type: 'text', text: 'child task' }] },
    })
    await child.result
    await child.dispose()
    expect(await ctx.atlasCosts.budget({ sessionId: child.childId })).toEqual({ rootId: parent.id, value: null })
    expect(ctx.atlasCosts.catalog().attempts.at(-1)).toMatchObject({ rootId: parent.id, sessionId: child.childId })
    const { agent: fork } = await ctx.agents.create({
      sessionId: SessionId('ordinary-fork'),
      agentOptions: { provider: 'fixture', model: 'controlled' },
      meta: { parentSession: parent.id },
    })
    adapter.script.push(answer())
    await collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: fork.id }))
    expect(ctx.atlasCosts.catalog().attempts.at(-1)).toMatchObject({ rootId: fork.id })
    expect(await ctx.atlasCosts.budget({ sessionId: fork.id })).toEqual({ rootId: fork.id, value: null })
    await ctx.fiber.dispose()
    const { ctx: cold, adapter: next } = await load(root)
    const { agent: coldChild } = await cold.agents.create({
      sessionId: SessionId('cold-child'),
      agentOptions: { provider: 'fixture', model: 'controlled' },
      meta: { origin: 'subagent', parentSession: parent.id },
    })
    next.script.push(answer())
    await collect(cold.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: coldChild.id }))
    expect(cold.atlasCosts.catalog().attempts.at(-1)).toMatchObject({ rootId: parent.id, sessionId: coldChild.id })
  })

  it('atomically admits concurrent reservations and preserves unknown charges until real-bill reconciliation', async () => {
    const { ctx, adapter } = await load(await temporary())
    await ctx.atlasCosts.addPrice(price)
    const parent = await ctx.agentLoop.create(SessionId('limited'), { provider: 'fixture', model: 'controlled' })
    await ctx.atlasCosts.setBudget({
      sessionId: parent.id,
      ifVersion: null,
      currency: 'CNY',
      limitMicro: 100,
      reserveMicro: 100,
      enabled: true,
    })
    adapter.script.push('hang')
    const controller = new AbortController()
    const pending = collect(
      ctx.llm.stream({
        provider: 'fixture',
        model: 'controlled',
        messages: [],
        sessionId: parent.id,
        signal: controller.signal,
      }),
    )
    await vi.waitFor(() => {
      expect(adapter.requests).toHaveLength(1)
    })
    await expect(
      collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id })),
    ).rejects.toThrow('budget')
    expect(adapter.requests).toHaveLength(1)
    const child = await ctx.subagents.startActivation({
      provider: 'spawn',
      label: 'Budget child',
      delivery: 'caller',
      signal: new AbortController().signal,
      request: { parent, prompt: [{ type: 'text', text: 'Cannot bypass parent budget' }] },
    })
    expect((await child.result).stopReason).not.toBe('completed')
    await child.dispose()
    expect(adapter.requests).toHaveLength(1)
    const id = ctx.atlasCosts.catalog().attempts[0]!.id
    await expect(ctx.atlasCosts.reconcile({ id, amountMicro: 0, currency: 'CNY', note: 'Too soon' })).rejects.toThrow(
      'still active',
    )
    const backup = ctx.atlasCosts.exportBackup()
    controller.abort()
    await pending
    expect(ctx.atlasCosts.catalog().attempts[0]).toMatchObject({
      status: 'unknown',
      amountMicro: null,
      reservedMicro: 100,
    })
    await expect(
      collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id })),
    ).rejects.toThrow('budget')
    const reconcile = { id, amountMicro: 25, currency: 'CNY', note: 'Checked the isolated provider bill' }
    await ctx.atlasCosts.reconcile(reconcile)
    await ctx.atlasCosts.reconcile(reconcile)
    expect(ctx.atlasCosts.catalog().attempts[0]).toMatchObject({
      amountMicro: 25,
      status: 'reconciled',
      reconciliation: { note: reconcile.note },
    })
    const restored = await load(await temporary())
    restored.ctx.atlasCosts.validateBackup(backup, true)
    await restored.ctx.atlasCosts.restoreBackup(backup)
    await restored.ctx.atlasCosts.restoreBackup(backup)
    expect(restored.ctx.atlasCosts.catalog().attempts[0]).toMatchObject({
      status: 'unknown',
      amountMicro: null,
      reservedMicro: 100,
    })
    expect(() => {
      ctx.atlasCosts.validateBackup(backup, true)
    }).toThrow('conflicts')
  })

  it('keeps unknown prices explicit and fails budget admission without a matching currency price', async () => {
    const { ctx, adapter } = await load(await temporary())
    const parent = await ctx.agentLoop.create(SessionId('unknown'), { provider: 'fixture', model: 'controlled' })
    adapter.script.push(answer())
    await collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id }))
    expect(ctx.atlasCosts.catalog().attempts[0]).toMatchObject({ amountMicro: null, price: null, status: 'unknown' })
    await ctx.atlasCosts.setBudget({
      sessionId: parent.id,
      ifVersion: null,
      currency: 'CNY',
      limitMicro: 1000,
      reserveMicro: 100,
      enabled: true,
    })
    await expect(
      collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id })),
    ).rejects.toThrow('known price')
    expect(adapter.requests).toHaveLength(1)
    await ctx.atlasCosts.addPrice(price)
    await expect(
      collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id })),
    ).rejects.toThrow('earlier unknown')
    await ctx.atlasCosts.reconcile({
      id: ctx.atlasCosts.catalog().attempts[0]!.id,
      amountMicro: 50,
      currency: 'CNY',
      note: 'Provider invoice',
    })
    adapter.script.push(answer())
    await collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id }))
    expect(ctx.atlasCosts.catalog().attempts.at(-1)?.status).toBe('settled')
    expect(ctx.atlasCosts.catalog().unknownCalls).toBe(0)
  })
  it('settles an owner-cancelled active request during unload and preserves its reservation on cold recovery', async () => {
    const root = await temporary()
    const { ctx, adapter } = await load(root)
    await ctx.atlasCosts.addPrice(price)
    const parent = await ctx.agentLoop.create(SessionId('unload-cost-parent'), { provider: 'fixture', model: 'controlled' })
    await ctx.atlasCosts.setBudget({ sessionId: parent.id, ifVersion: null, currency: 'CNY', limitMicro: 100, reserveMicro: 100, enabled: true })
    adapter.script.push('hang')
    const controller = new AbortController()
    const pending = collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [], sessionId: parent.id, signal: controller.signal }))
    await vi.waitFor(() => { expect(adapter.requests).toHaveLength(1) })
    const fiber = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:atlas')?.fiber
    expect(fiber).toBeDefined()
    const unload = fiber?.dispose()
    controller.abort()
    await pending
    await unload
    expect(ctx.get('atlasCosts')).toBeUndefined()
    await ctx.fiber.dispose()
    const { ctx: cold } = await load(root)
    expect(cold.atlasCosts.catalog().attempts).toHaveLength(1)
    expect(cold.atlasCosts.catalog().attempts[0]).toMatchObject({ status: 'unknown', amountMicro: null, rootId: parent.id, reservedMicro: 100 })
    expect(cold.atlasCosts.catalog().currencies).toEqual([{ currency: 'CNY', amountMicro: 0, reservedMicro: 100 }])
  })

  it('removes stream observation when the contributing plugin unloads', async () => {
    const { ctx, adapter } = await load(await temporary())
    const fiber = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:atlas')?.fiber
    await fiber?.dispose()
    expect(ctx.get('atlasCosts')).toBeUndefined()
    adapter.script.push(answer())
    await collect(ctx.llm.stream({ provider: 'fixture', model: 'controlled', messages: [] }))
    expect(adapter.requests).toHaveLength(1)
  })
})
