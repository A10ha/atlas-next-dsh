/** 真实 HTTP、原生凭据与 JSONL 审计的 Jev 共享服务回归。 */
import { randomUUID } from 'node:crypto'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import Sessions, { type SessionEvent } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Llm from '@deepseek-ai/dsh-llm'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as Executor from '@deepseek-ai/dsh-tool-executor-native'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Decision from '../src/index.ts'
import { decisionId, type DecisionRequest, type DecisionSettings } from '../src/types.ts'

const contexts: Context[] = []
const roots: string[] = []
const servers: Server[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((yes) => { resolve = yes })
  return { promise, resolve }
}
const answer = { model: 'jev-1.14.0', answers: { support: { type: 'choice', choice: 'yes', confidence: 0.85,
  probabilities: { yes: 0.9, no: 0.05, abstain: 0.05 } } }, usage: { input_tokens: 20, output_tokens: 0 } }
async function endpoint(reply: (body: string, response: ServerResponse, path: string) => void) {
  const calls: { body: string; authorization: string | undefined; path: string }[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      calls.push({ body, authorization: request.headers.authorization, path: request.url ?? '' })
      reply(body, response, request.url ?? '')
    })
  })
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('协议测试未获得本机端口')
  return { url: `http://127.0.0.1:${address.port}/v1/systemone`, calls }
}
function json(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value))
}
async function fixture(url: string,
  options: { connection?: Partial<DecisionSettings>; limits?: Record<string, number>; key?: boolean; defaults?: boolean; compression?: 'none' | 'zstd'; loop?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'atlas-decision-'))
  roots.push(home)
  const dir = join(home, 'profiles', 'test')
  initProfile(dir, ['decision-fixture'])
  const bundle = join(dir, 'node_modules', 'decision-fixture')
  await mkdir(bundle, { recursive: true })
  await writeFile(join(home, 'package.json'), '{"name":"atlas-decision-fixture"}\n')
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name: 'decision-fixture', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  const reference = `ATLAS_DECISION_${randomUUID().replaceAll('-', '_')}`
  const secret = `fixture-decision-key-${randomUUID()}`
  const connection: DecisionSettings = { enabled: true, endpoint: url, model: 'jev-1.14.0', credentialRef: reference,
    purposes: { knowledge: true, tool: true }, ...options.connection }
  await writeFile(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: [
    { id: 'config-editor', name: 'cordis:editor' }, { id: 'settings', name: 'cordis:settings' },
    { id: 'sessions', name: 'cordis:sessions' }, { id: 'projections', name: 'cordis:projections' }, { id: 'agents', name: 'cordis:agents' },
    { id: 'credentials', name: 'cordis:credentials', config: { path: join(home, 'credentials.yml'), watch: false } },
    { id: 'persistence', name: 'cordis:persistence', config: { root: join(home, 'sessions'), compression: options.compression ?? 'none' } },
    ...options.loop ? [{ id: 'llm', name: 'cordis:llm' }, { id: 'prompt', name: 'cordis:prompt' },
      { id: 'tools', name: 'cordis:tools' }, { id: 'executor', name: 'cordis:executor' },
      { id: 'loop', name: 'cordis:loop', config: { agents: [] } }] : [],
    { id: 'atlas-decision', name: 'cordis:decision', config: { ...options.defaults ? {} : { connection }, ...options.limits } },
  ] }]))
  await writeFile(join(dir, 'cordis.yml'), '[]\n')
  const profile: ProfileContext = { name: 'test', startedBundles: ['decision-fixture'], dir, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), cwd: home, home, overlays: [], telemetryDisabledEnv: undefined }
  const start = async () => {
    const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (ctx) => {
      ctx.provide('profileContext', profile)
      Object.assign(ctx.loader.builtins, { editor: ConfigEditor, settings: Settings, sessions: Sessions, projections: Projections,
        agents: Agents, credentials: Credentials, persistence: Persistence, decision: Decision,
        llm: Llm, prompt: Prompt, tools: Tools, executor: Executor, loop: Loop })
    })
    contexts.push(ctx)
    const records: { sessionId: string; event: SessionEvent }[] = []
    ctx.on('session/event', (session, event) => { records.push({ sessionId: session.id, event }) })
    return { ctx, records }
  }
  const { ctx, records } = await start()
  if (options.key !== false) await ctx.credentials.set(credentialRef(reference), secret)
  const session = ctx.sessions.prepare()
  const writer = await ctx.sessionPersistence.create(session.header)
  ctx.effect(() => () => writer.close(), 'decision fixture: writer')
  ctx.effect(() => ctx.sessions.enter(session), 'decision fixture: session')
  ctx.sessions.announce(session)
  session.append('turn/start', { turn: 1 })
  const request = (): DecisionRequest => ({ id: decisionId(randomUUID()), purpose: 'knowledge', policyVersion: 'knowledge-shadow-v1',
    state: 'A user explicitly states that their preferred editor is Atlas.',
    questions: { support: { instructions: 'Is the proposed preference explicitly supported by the supplied state?',
      criteria: { yes: 'Explicit support.', no: 'No support.', abstain: 'Insufficient information.' } } } })
  return { ctx, session, request, secret, records, start }
}

it('sends the official Choice protocol and reconstructs the successful facts from durable audit after restart', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  const request = f.request()
  const result = await f.ctx.atlasDecision.evaluate(request, { session: f.session })
  expect(result.ok).toBe(true)
  expect(remote.calls).toHaveLength(1)
  expect(remote.calls[0]?.authorization).toBe(`Bearer ${f.secret}`)
  expect(JSON.parse(remote.calls[0]!.body)).toEqual({ model: 'jev-1.14.0', state: request.state,
    questions: { support: { type: 'choice', ...request.questions['support'] } } })
  expect(JSON.stringify(f.records)).not.toContain(f.secret)
  expect(f.records.map(row => row.event.type)).toContain('atlas-decision/requested')
  expect(f.records.map(row => row.event.type)).toContain('atlas-decision/settled')
  if (!result.ok) throw new Error('判断未成功，不能检查持久读取')
  await f.ctx.fiber.dispose()
  const restored = await f.start()
  const handle = await restored.ctx.sessionPersistence.open(result.sessionId, 'read')
  try {
    const stored = await handle.read()
    expect(stored.events.filter(event => event.type.startsWith('atlas-decision/'))).toHaveLength(2)
  } finally { await handle.close() }
  const audit = await restored.ctx.atlasDecision.readAudit({ sessionId: result.sessionId, id: request.id })
  expect(audit?.request.state).toBe(request.state)
  expect(audit?.result.answers['support']?.choice).toBe('yes')
  expect(audit?.result.usage).toEqual({ inputTokens: 20, outputTokens: 0 })
  expect(audit?.requestSeq).toBe(result.requestSeq)
})
it('tests only fixed synthetic state without enabling a disabled connection or either purpose', async () => {
  const remote = await endpoint((_body, response) => { json(response, { model: answer.model, answers: {
    label: { type: 'choice', choice: 'blue', confidence: 0.85, probabilities: { blue: 0.9, red: 0.05, abstain: 0.05 } },
  }, usage: answer.usage }) })
  const f = await fixture(remote.url, { connection: { enabled: false, purposes: { knowledge: false, tool: false } } })
  const status = await f.ctx.atlasDecision.testConnection({ id: decisionId(randomUUID()) })
  expect(status.error).toBeNull()
  expect(status.value.enabled).toBe(false)
  expect(status.value.purposes).toEqual({ knowledge: false, tool: false })
  expect(remote.calls[0]?.body).toContain('Synthetic Atlas connection test')
  expect(remote.calls[0]?.body).not.toContain(f.request().state)
  expect(f.records.at(-1)?.event.type).toBe('turn/end')
})
it.each([{ enabled: false }, { purposes: { knowledge: false, tool: false } }])('does not send without explicit connection and purpose consent: %j', async (connection) => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url, { connection })
  const result = await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })
  expect(result.ok).toBe(false)
  expect(remote.calls).toHaveLength(0)
})
it('stops before transport when input audit is unavailable and keeps secrets out of logs', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  f.ctx.on('session/flush', () => { throw new Error('controlled audit failure') })
  const result = await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })
  expect(result).toMatchObject({ ok: false, code: 'audit-unavailable' })
  expect(remote.calls).toHaveLength(0)
  expect(JSON.stringify(f.records)).not.toContain(f.secret)
})
it('refuses to log or transmit a request containing the resolved connection key', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  const result = await f.ctx.atlasDecision.evaluate({ ...f.request(), state: f.secret }, { session: f.session })
  expect(result).toMatchObject({ ok: false, code: 'invalid-request' })
  expect(remote.calls).toHaveLength(0)
  expect(JSON.stringify(f.records)).not.toContain(f.secret)
})
it('preserves explicit abstention as an ordinary finite choice', async () => {
  const remote = await endpoint((_body, response) => { json(response, { ...answer, answers: { support: {
    type: 'choice', choice: 'abstain', confidence: 0.85, probabilities: { yes: 0.05, no: 0.05, abstain: 0.9 },
  } } }) })
  const f = await fixture(remote.url)
  const result = await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })
  expect(result.ok && result.answers['support']?.choice).toBe('abstain')
})
it.each([
  { ...answer, model: 'jev-latest' },
  { ...answer, answers: { support: { ...answer.answers.support, probabilities: { yes: 0.9, no: 0.05, unknown: 0.05 } } } },
  { ...answer, answers: { support: { ...answer.answers.support, confidence: 0.9 } } },
  { ...answer, answers: { support: { ...answer.answers.support, probabilities: { yes: 0.9, no: 0.2, abstain: 0.1 } } } },
])('rejects a mismatched model, choices or probability statistic: %j', async (invalid) => {
  const remote = await endpoint((_body, response) => { json(response, invalid) })
  const f = await fixture(remote.url)
  const request = f.request()
  const result = await f.ctx.atlasDecision.evaluate(request, { session: f.session })
  expect(result).toMatchObject({ ok: false, code: 'invalid-response' })
  expect(await f.ctx.atlasDecision.readAudit({ sessionId: f.session.id, id: request.id })).toBeNull()
})
it('refuses redirects without forwarding credentials or retaining the external error body', async () => {
  const remote = await endpoint((_body, response) => {
    response.writeHead(307, { location: '/must-not-follow' }); response.end('sensitive upstream diagnostic')
  })
  const f = await fixture(remote.url)
  const result = await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })
  expect(result).toMatchObject({ ok: false, code: 'http', httpStatus: 307 })
  expect(remote.calls.map(call => call.path)).toEqual(['/v1/systemone'])
  expect(JSON.stringify(f.records)).not.toContain('sensitive upstream diagnostic')
})
it.each([['evaluate', 200], ['evaluate', 503], ['test', 200], ['test', 503]] as const)(
  'retains the previous connection facts when cancelling %s after HTTP %s', async (operation, status) => {
    const received = deferred()
    let calls = 0
    const remote = await endpoint((_body, response) => {
      if (++calls !== 2) { json(response, answer, calls === 1 ? status : 200); return }
      response.writeHead(200, { 'content-type': 'application/json' }); response.write('{"model":'); received.resolve()
    })
    const f = await fixture(remote.url)
    expect((await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).ok).toBe(status === 200)
    const before = f.ctx.atlasDecision.status()
    expect(before).toMatchObject({ error: status === 200 ? null : 'http', httpStatus: status === 200 ? null : 503 })
    expect(before.checkedAt).not.toBeNull()
    const request = f.request()
    const running = operation === 'test' ? f.ctx.atlasDecision.testConnection({ id: request.id })
      : f.ctx.atlasDecision.evaluate(request, { session: f.session })
    await received.promise
    expect(await f.ctx.atlasDecision.readAudit({ sessionId: f.session.id, id: request.id })).toBeNull()
    expect(f.ctx.atlasDecision.cancel({ id: request.id })).toBe(true)
    const result = await running
    if (operation === 'evaluate') expect(result).toMatchObject({ ok: false, code: 'cancelled' })
    else expect(result).toMatchObject({ error: 'cancelled', httpStatus: null })
    expect(f.ctx.atlasDecision.status()).toEqual(before)
    expect(f.records.find(row => row.event.type === 'atlas-decision/settled' && row.event.data.id === request.id)?.event)
      .toMatchObject({ data: { outcome: { ok: false, code: 'cancelled' } } })
    expect((await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).ok).toBe(true)
  })
it('uses a dedicated closed turn when the supplied Session is idle', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  f.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const result = await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('空闲会话的判断未完成')
  expect(result.sessionId).not.toBe(f.session.id)
  expect(f.records.at(-1)?.event.type).toBe('turn/end')
})
it('does not admit ambiguous duplicate request identities from persistent audit', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  const request = f.request()
  expect((await f.ctx.atlasDecision.evaluate(request, { session: f.session })).ok).toBe(true)
  expect((await f.ctx.atlasDecision.evaluate({ ...request, state: 'Different input under a reused identity.' }, { session: f.session })).ok).toBe(true)
  expect(await f.ctx.atlasDecision.readAudit({ sessionId: f.session.id, id: request.id })).toBeNull()
})

it('defaults to no supplier and no enabled purpose', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url, { defaults: true })
  expect(f.ctx.atlasDecision.status().value).toEqual({ enabled: false, endpoint: '', model: '', credentialRef: '',
    purposes: { knowledge: false, tool: false } })
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'disabled' })
  expect(remote.calls).toHaveLength(0)
})
it('does not send without a resolvable native credential', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url, { key: false })
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'missing-credential' })
  expect(remote.calls).toHaveLength(0)
})
it('applies the configured request and response byte limits without truncation', async () => {
  const remote = await endpoint((_body, response) => { json(response, { ...answer, padding: 'x'.repeat(2000) }) })
  const f = await fixture(remote.url, { limits: { maxRequestBytes: 1024, maxResponseBytes: 1024 } })
  expect(await f.ctx.atlasDecision.evaluate({ ...f.request(), state: 'x'.repeat(2000) }, { session: f.session }))
    .toMatchObject({ ok: false, code: 'input-too-large' })
  expect(remote.calls).toHaveLength(0)
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'invalid-response' })
})
it('reports HTTP rejection without persisting external diagnostic content', async () => {
  const remote = await endpoint((_body, response) => { json(response, { diagnostic: 'private upstream response' }, 401) })
  const f = await fixture(remote.url)
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'http', httpStatus: 401 })
  expect(JSON.stringify(f.records)).not.toContain('private upstream response')
})
it('bounds a stalled remote response by the configured timeout', async () => {
  const remote = await endpoint((_body, response) => { response.writeHead(200, { 'content-type': 'application/json' }); response.write('{') })
  const f = await fixture(remote.url, { limits: { timeoutMs: 500 } })
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'timeout' })
  expect(f.ctx.atlasDecision.status()).toMatchObject({ error: 'timeout', state: 'failed', active: [] })
})
it('aborts and joins its in-flight request when the plugin is unloaded', async () => {
  const received = deferred()
  const remote = await endpoint((_body, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }); response.write('{'); received.resolve()
  })
  const f = await fixture(remote.url)
  const service = f.ctx.atlasDecision
  const pending = service.evaluate(f.request(), { session: f.session })
  await received.promise
  const fiber = [...f.ctx.loader.entries()].find(entry => entry.options.id === 'atlas-decision')?.fiber
  if (fiber === undefined) throw new Error('测试插件未激活')
  await fiber.dispose()
  expect(await pending).toMatchObject({ ok: false, code: 'cancelled' })
  expect(await service.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'closed' })
})
it('does not expose a result whose final audit checkpoint failed', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  let checkpoints = 0
  f.ctx.on('session/flush', () => { if (++checkpoints === 2) throw new Error('controlled final checkpoint failure') })
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'audit-unavailable' })
  expect(f.ctx.atlasDecision.status()).toMatchObject({ state: 'failed', error: 'audit-unavailable', active: [] })
})
it.each([200, 503])('preserves HTTP %s facts when cancelled during the final audit checkpoint', async (status) => {
  let calls = 0
  const remote = await endpoint((_body, response) => { json(response, answer, ++calls === 1 ? status : 200) })
  const f = await fixture(remote.url)
  await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })
  const before = f.ctx.atlasDecision.status()
  const request = f.request()
  let checkpoints = 0
  f.ctx.on('session/flush', () => { if (++checkpoints === 2) f.ctx.atlasDecision.cancel({ id: request.id }) })
  expect(await f.ctx.atlasDecision.evaluate(request, { session: f.session })).toMatchObject({ ok: false, code: 'cancelled' })
  expect(f.ctx.atlasDecision.status()).toEqual(before)
})
it('retains a concurrent HTTP failure when an older request is cancelled', async () => {
  const received = deferred()
  let calls = 0
  const remote = await endpoint((_body, response) => {
    if (++calls === 2) { json(response, answer, 503); return }
    response.writeHead(200, { 'content-type': 'application/json' }); response.write('{'); received.resolve()
  })
  const f = await fixture(remote.url)
  const request = f.request()
  const running = f.ctx.atlasDecision.evaluate(request, { session: f.session })
  await received.promise
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'http', httpStatus: 503 })
  const { checkedAt, error, httpStatus } = f.ctx.atlasDecision.status()
  f.ctx.atlasDecision.cancel({ id: request.id })
  expect(await running).toMatchObject({ ok: false, code: 'cancelled' })
  expect(f.ctx.atlasDecision.status()).toMatchObject({ checkedAt, error, httpStatus, active: [], state: 'failed' })
})
it('reports an audit failure while settling a cancelled request', async () => {
  const received = deferred()
  const remote = await endpoint((_body, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }); response.write('{'); received.resolve()
  })
  const f = await fixture(remote.url)
  let checkpoints = 0
  f.ctx.on('session/flush', () => { if (++checkpoints === 2) throw new Error('controlled cancellation audit failure') })
  const request = f.request()
  const running = f.ctx.atlasDecision.evaluate(request, { session: f.session })
  await received.promise
  f.ctx.atlasDecision.cancel({ id: request.id })
  expect(await running).toMatchObject({ ok: false, code: 'audit-unavailable' })
  expect(f.ctx.atlasDecision.status()).toMatchObject({ error: 'audit-unavailable', active: [], state: 'failed' })
})
it('reports a native writer close failure after cancellation', async () => {
  const received = deferred()
  const remote = await endpoint((_body, response) => {
    response.writeHead(200, { 'content-type': 'application/json' }); response.write('{'); received.resolve()
  })
  const f = await fixture(remote.url)
  const create = f.ctx.sessionPersistence.create.bind(f.ctx.sessionPersistence)
  vi.spyOn(f.ctx.sessionPersistence, 'create').mockImplementation(async (...args) => {
    const handle = await create(...args)
    const close = handle.close.bind(handle)
    vi.spyOn(handle, 'close').mockImplementationOnce(async () => { await close(); throw new Error('controlled writer close failure') })
    return handle
  })
  const id = decisionId(randomUUID())
  const running = f.ctx.atlasDecision.testConnection({ id })
  await received.promise
  f.ctx.atlasDecision.cancel({ id })
  expect(await running).toMatchObject({ error: 'audit-unavailable', active: [], state: 'failed' })
  expect(f.ctx.atlasDecision.status()).toMatchObject({ error: 'audit-unavailable', active: [], state: 'failed' })
})
it('rejects floating model aliases before saving connection settings', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  const before = f.ctx.atlasDecision.status()
  await expect(f.ctx.atlasDecision.configure({ value: { ...before.value, model: 'jev-latest' }, revision: before.revision })).rejects.toThrow()
  expect(f.ctx.atlasDecision.canUse({ purpose: 'knowledge', revision: before.revision })).toBe(false)
  expect(f.ctx.atlasDecision.status().value.model).toBe('jev-1.14.0')
  expect(remote.calls).toHaveLength(0)
})

it('does not mistake an installed flush listener for a durable writer', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  const unbacked = f.ctx.sessions.create()
  unbacked.append('turn/start', { turn: 1 })
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: unbacked })).toMatchObject({ ok: false, code: 'audit-unavailable' })
  expect(remote.calls).toHaveLength(0)
})

it('revokes consumer permits synchronously and waits for the actual commit before completing configuration', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) }); const f = await fixture(remote.url)
  const before = f.ctx.atlasDecision.status(); const entered = deferred(); const cancelled = deferred(); const release = deferred()
  const order: string[] = []
  const use = f.ctx.atlasDecision.withUse({ purpose: 'knowledge', revision: before.revision }, async (signal) => {
    signal.addEventListener('abort', () => { cancelled.resolve() }, { once: true }); entered.resolve()
    await release.promise; order.push('commit'); return 'committed'
  })
  await entered.promise
  const configure = f.ctx.atlasDecision.configure({ value: { ...before.value, purposes: { knowledge: false, tool: true } },
    revision: before.revision }).then((value) => { order.push('configured'); return value })
  expect(f.ctx.atlasDecision.canUse({ purpose: 'knowledge', revision: before.revision })).toBe(false)
  await cancelled.promise
  expect(order).toEqual([])
  let invoked = false
  expect(await f.ctx.atlasDecision.withUse({ purpose: 'knowledge', revision: before.revision }, async () => { invoked = true }))
    .toMatchObject({ ok: false, code: 'configuration-changed' })
  expect(invoked).toBe(false)
  release.resolve()
  expect(await use).toEqual({ ok: true, value: 'committed' })
  expect((await configure).value.purposes.knowledge).toBe(false)
  expect(order).toEqual(['commit', 'configured'])
})
it('keeps old permits revoked after configuration fails and only a new successful save reopens use', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) }); const f = await fixture(remote.url)
  const before = f.ctx.atlasDecision.status()
  await expect(f.ctx.atlasDecision.configure({ value: before.value, revision: before.revision + 1 })).rejects.toThrow()
  expect(f.ctx.atlasDecision.canUse({ purpose: 'knowledge', revision: before.revision })).toBe(false)
  expect(await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).toMatchObject({ ok: false, code: 'configuration-changed' })
  const after = await f.ctx.atlasDecision.configure({ value: before.value, revision: before.revision })
  expect(f.ctx.atlasDecision.canUse({ purpose: 'knowledge', revision: after.revision })).toBe(true)
  expect(remote.calls).toHaveLength(0)
})
it('holds disposal until accepted consumer work settles after revocation', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) }); const f = await fixture(remote.url)
  const before = f.ctx.atlasDecision.status(); const entered = deferred(); const cancelled = deferred(); const release = deferred()
  const use = f.ctx.atlasDecision.withUse({ purpose: 'knowledge', revision: before.revision }, async (signal) => {
    signal.addEventListener('abort', () => { cancelled.resolve() }, { once: true }); entered.resolve()
    await release.promise; return 'settled'
  })
  await entered.promise
  let closed = false
  const dispose = f.ctx.fiber.dispose().then(() => { closed = true })
  await cancelled.promise; expect(closed).toBe(false)
  release.resolve(); expect(await use).toEqual({ ok: true, value: 'settled' })
  await dispose; expect(closed).toBe(true)
})

it.each([false, true])('completes synthetic testing through default compressed native audit with AgentLoop=%s', async (loop) => {
  const remote = await endpoint((_body, response) => { json(response, { model: answer.model, answers: {
    label: { type: 'choice', choice: 'blue', confidence: 0.85, probabilities: { blue: 0.9, red: 0.05, abstain: 0.05 } },
  }, usage: answer.usage }) })
  const f = await fixture(remote.url, { compression: 'zstd', loop, connection: { enabled: false, purposes: { knowledge: false, tool: false } } })
  const status = await f.ctx.atlasDecision.testConnection({ id: decisionId(randomUUID()) })
  expect(status.error).toBeNull()
  expect(remote.calls).toHaveLength(1)
})

it('keeps requested input durable when a native creation observer already started an empty flush', async () => {
  const remote = await endpoint((_body, response) => { json(response, { model: answer.model, answers: {
    label: { type: 'choice', choice: 'blue', confidence: 0.85, probabilities: { blue: 0.9, red: 0.05, abstain: 0.05 } },
  }, usage: answer.usage }) })
  const f = await fixture(remote.url, { compression: 'zstd', loop: true,
    connection: { enabled: false, purposes: { knowledge: false, tool: false } } })
  const initial: Promise<boolean>[] = []
  f.ctx.on('session/created', (session) => { initial.push(f.ctx.sessions.flush(session)) })
  const status = await f.ctx.atlasDecision.testConnection({ id: decisionId(randomUUID()) })
  await Promise.all(initial)
  expect(status.error).toBeNull()
  expect(remote.calls).toHaveLength(1)
})


it('保存并重启读回本机 Tev1 配置，无需凭据且保存不发送判断请求', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  const before = f.ctx.atlasDecision.status()
  const value = { ...before.value, enabled: false, model: 'tev1:0.8b', credentialRef: '',
    purposes: { knowledge: false, tool: false } }
  const saved = await f.ctx.atlasDecision.configure({ value, revision: before.revision })
  expect(saved).toMatchObject({ value, state: 'disabled', error: null })
  expect(remote.calls).toHaveLength(0)
  await f.ctx.fiber.dispose()
  const restored = await f.start()
  expect(restored.ctx.atlasDecision.status()).toMatchObject({ value, state: 'disabled', error: null })
})

it('通过本机原生 System One 调用 Tev1，不发送空的 Authorization', async () => {
  const remote = await endpoint((_body, response) => { json(response, { ...answer, model: 'tev1:0.8b' }) })
  const f = await fixture(remote.url, { key: false, connection: { model: 'tev1:0.8b', credentialRef: '' } })
  expect((await f.ctx.atlasDecision.evaluate(f.request(), { session: f.session })).ok).toBe(true)
  expect(remote.calls).toHaveLength(1)
  expect(remote.calls[0]?.authorization).toBeUndefined()
})


it('配置校验返回具体字段且不向服务发送请求', async () => {
  const remote = await endpoint((_body, response) => { json(response, answer) })
  const f = await fixture(remote.url)
  const before = f.ctx.atlasDecision.status()
  for (const [field, value] of [
    ['endpoint', { ...before.value, endpoint: '' }],
    ['model', { ...before.value, model: '' }],
    ['model', { ...before.value, model: 'tev1:latest' }],
    ['model', { ...before.value, endpoint: 'https://example.test/v1/systemone', model: 'tev1:0.8b' }],
    ['endpoint', { ...before.value, endpoint: 'http://example.test/v1/systemone' }],
    ['credentialRef', { ...before.value, endpoint: 'https://example.test/v1/systemone', credentialRef: '' }],
  ] as const) {
    await expect(f.ctx.atlasDecision.configure({ value, revision: before.revision }))
      .rejects.toMatchObject({ code: 'atlas-decision/settings-invalid', details: { field } })
  }
  expect(f.ctx.atlasDecision.status().value).toEqual(before.value)
  expect(remote.calls).toHaveLength(0)
})
