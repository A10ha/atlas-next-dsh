/** 真实原生命令、Jev HTTP、JSONL 审计和受限文件修改回归。 */
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type {} from '@deepseek-ai/dsh-atlas-channels'
import type { ChannelNodeId, ChannelDeliveryId } from '@deepseek-ai/dsh-atlas-channels/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfilePatches, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import ConfigEditor from '@deepseek-ai/dsh-config-editor'
import Settings from '@deepseek-ai/dsh-settings'
import Llm, { ToolCallId, createUserMessage } from '@deepseek-ai/dsh-llm'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import * as Executor from '@deepseek-ai/dsh-tool-executor-native'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import Decision from '@deepseek-ai/dsh-atlas-decision'
import Commands from '@deepseek-ai/dsh-commands'
import Approval, { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import Policy, { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import Fs from '@deepseek-ai/dsh-fs-sandbox'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as Observation from '@deepseek-ai/dsh-fs-observation-policy'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import Review from '../src/index.ts'

const contexts: Context[] = []; const roots: string[] = []; const servers: Server[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
function barrier() {
  let resolve!: () => void
  const promise = new Promise<void>((yes) => { resolve = yes })
  return { promise, resolve }
}
async function fixture(options: { calibrated?: boolean; toolPurpose?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'atlas-approval-')); roots.push(home)
  const workspace = join(home, 'workspace'); await mkdir(workspace)
  let choice = 'low'; let responseStatus = 200
  let hold: { arrived: ReturnType<typeof barrier>; release: ReturnType<typeof barrier> } | undefined
  const requests: string[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8'); requests.push(body)
      const send = (): void => {
        const data = JSON.parse(body) as { model: string; questions: Record<string, { criteria: Record<string, string> }> }
        const answers = Object.fromEntries(Object.entries(data.questions).map(([key, question]) => {
          const selected = key === 'intent' ? 'yes' : choice
          const labels = Object.keys(question.criteria)
          return [key, { type: 'choice', choice: selected, confidence: (0.99 - 1 / labels.length) / (1 - 1 / labels.length),
            probabilities: Object.fromEntries(labels.map(label => [label, label === selected ? 0.99 : 0.01 / (labels.length - 1)])) }]
        }))
        response.writeHead(responseStatus, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ model: data.model, answers, usage: { input_tokens: 10, output_tokens: 0 } }))
      }
      if (hold === undefined) send()
      else { hold.arrived.resolve(); void hold.release.promise.then(send) }
    })
  })
  servers.push(server); server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('缺少夹具端口')
  const dir = join(home, 'profiles', 'test'); initProfile(dir, ['approval-fixture'])
  const bundle = join(dir, 'node_modules', 'approval-fixture'); await mkdir(bundle, { recursive: true })
  await writeFile(join(home, 'package.json'), '{"name":"approval-fixture"}\n')
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name: 'approval-fixture', version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
  const row = (name: string, config?: object) => ({ id: name, name: `cordis:${name}`, ...config === undefined ? {} : { config } })
  await writeFile(join(bundle, 'cordis.patch.yml'), JSON.stringify([{ insert: [
    row('editor'), row('settings'), row('llm'), row('sessions'), row('projections'), row('prompt'), row('tools'), row('executor'),
    row('agents'), row('loop', { agents: [] }), row('commands'), row('approval'),
    row('policy', { mode: 'workspace-write', workspaceRoot: workspace }), row('fs', { cwd: workspace }),
    row('cwd', { defaultDirectory: workspace }), row('observation'), row('fileTools'),
    row('persistence', { root: join(home, 'sessions'), compression: 'none' }),
    row('credentials', { path: join(home, 'credentials.yml'), watch: false }),
    row('decision', { connection: { enabled: true, endpoint: `http://127.0.0.1:${address.port}/v1/systemone`, model: 'jev-1.14.0',
      credentialRef: 'APPROVAL_FIXTURE_KEY', purposes: { knowledge: false, tool: options.toolPurpose ?? true } } }),
    row('review', options.calibrated === false ? {} : { thresholds: { minProbability: 0.9, minConfidence: 0.9 } }),
  ] }]))
  await writeFile(join(dir, 'cordis.yml'), '[]\n')
  const profile: ProfileContext = { name: 'test', startedBundles: ['approval-fixture'], dir, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), cwd: workspace, home, overlays: [], telemetryDisabledEnv: undefined }
  const start = async () => {
    const ctx = await boot('test', join(dir, 'cordis.yml'), readProfilePatches('test', profile), (ctx) => {
      ctx.provide('profileContext', profile)
      Object.assign(ctx.loader.builtins, { editor: ConfigEditor, settings: Settings, llm: Llm, sessions: Sessions, projections: Projections,
        prompt: SystemPrompt, tools: Tools, executor: Executor, agents: Agents, loop: Loop, commands: Commands,
        approval: Approval, policy: Policy, fs: Fs, cwd: WorkingDirectory, observation: Observation, fileTools: ToolFs,
        persistence: Persistence, credentials: Credentials, decision: Decision, review: Review })
    })
    contexts.push(ctx)
    await ctx.credentials.set(credentialRef('APPROVAL_FIXTURE_KEY'), 'synthetic-approval-key')
    return ctx
  }
  const ctx = await start()
  const handle = await ctx.agents.create({ sessionId: SessionId(randomUUID()), meta: { cwd: workspace }, agentOptions: { provider: 'unused', model: 'unused' } })
  const agent = handle.agent
  agent.session.append('turn/start', { turn: 1 })
  agent.session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Create or edit the requested workspace note.' }],
    source: { kind: 'user' } }), { surfaceOp: 'append' })
  const configure = (mode: 'off' | 'shadow' | 'automatic') => ctx.commands.execute(agent,
    `/atlas-review ${JSON.stringify({ mode, tools: mode === 'off' ? [] : ['write', 'edit'], scope: 'workspace' })}`, [], new AbortController().signal)
  const call = (name: string, args: unknown, signal = new AbortController().signal) => executeToolFixture(ctx,
    { agent, name, arguments: args, callId: ToolCallId(randomUUID()), signal })
  return { ctx, home, workspace, agent, start, configure, call, requests,
    high: () => { choice = 'high' }, abstain: () => { choice = 'abstain' }, fail: () => { responseStatus = 503 },
    hold: () => { hold = { arrived: barrier(), release: barrier() }; return hold } }
}
it('automatically permits actual confined write and edit while keeping persistent decision facts', async () => {
  const f = await fixture()
  expect((await f.configure('automatic'))?.result.kind).toBe('success')
  expect((await f.call('write', { file_path: 'note.txt', content: 'first' })).isError).toBe(false)
  expect((await f.call('edit', { file_path: 'note.txt', old_string: 'first', new_string: 'second' })).isError).toBe(false)
  expect(await readFile(join(f.workspace, 'note.txt'), 'utf8')).toBe('second')
  expect(f.requests).toHaveLength(2)
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id }).last).toMatchObject({ outcome: 'allowed', reason: 'low-risk' })
  const reader = await f.ctx.sessionPersistence.open(f.agent.session.id, 'read')
  try { expect((await reader.read()).events.filter(event => event.type === 'atlas-approval/observed')).toHaveLength(2) }
  finally { await reader.close() }
})
it.each(['high', 'abstain', 'fail'] as const)('uses native human fallback for %s, and does not write without an answerer', async (mode) => {
  const f = await fixture(); await f.configure('automatic'); f[mode]()
  expect((await f.call('write', { file_path: 'note.txt', content: 'blocked' })).isError).toBe(true)
  await expect(readFile(join(f.workspace, 'note.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id }).last?.outcome).toBe('manual')
})
it('retains native denies and native asks without consulting Jev', async () => {
  const f = await fixture(); await f.configure('automatic')
  const deny = f.ctx.on('tools/pre-execute', async () => ({ kind: 'deny', reason: 'native denies' }))
  expect((await f.call('write', { file_path: 'denied.txt', content: 'blocked' })).isError).toBe(true); deny()
  const ask = f.ctx.on('tools/pre-execute', async () => ({ kind: 'ask', reason: 'native human question' }))
  expect((await f.call('write', { file_path: 'asked.txt', content: 'blocked' })).isError).toBe(true); ask()
  expect(f.requests).toHaveLength(0)
})
it('does not replace native never with a model answer', async () => {
  const f = await fixture(); await f.configure('automatic'); setApprovalPolicy(f.agent.session, 'never')
  expect((await f.call('write', { file_path: 'note.txt', content: 'blocked' })).isError).toBe(true)
  expect(f.requests).toHaveLength(0)
})
it.each([{ calibrated: false }, { toolPurpose: false }])('requires explicit calibration and tool-purpose consent: %j', async (options) => {
  const f = await fixture(options)
  expect((await f.configure('automatic'))?.result.kind).toBe('error')
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id }).mode).toBe('off')
  expect(f.requests).toHaveLength(0)
})
it('keeps shell, read, extra arguments and outside-workspace effects out of automatic coverage', async () => {
  const f = await fixture(); await f.configure('automatic')
  f.ctx.tools.register(defineTool({ name: 'shell-fixture', description: 'unsupported', parameters: {},
    output: { schema: { type: 'null' }, render: () => [] }, async execute() { throw new Error('must never run') } }))
  const cases = [ ['shell-fixture', {}], ['read', { file_path: 'note.txt' }],
    ['write', { file_path: 'extra.txt', content: 'blocked', unexpected_effect: true }],
    ['write', { file_path: join(f.home, 'outside.txt'), content: 'blocked' }],
    ['write', { file_path: 'escalated.txt', content: 'blocked', sandbox_permissions: 'danger-full-access', justification: 'need wider access' }] ] as const
  for (const [name, args] of cases) expect((await f.call(name, args)).isError).toBe(true)
  expect(f.requests).toHaveLength(0)
  await expect(readFile(join(f.home, 'outside.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})
it('retains native observation checks and final guards after a favorable review', async () => {
  const f = await fixture(); await f.configure('automatic')
  await writeFile(join(f.workspace, 'existing.txt'), 'unobserved')
  const result = await f.call('write', { file_path: 'existing.txt', content: 'overwrite' })
  expect(result.error?.info?.code).toBe('FS_NOT_OBSERVED')
  expect(await readFile(join(f.workspace, 'existing.txt'), 'utf8')).toBe('unobserved')
  f.ctx.tools.guard(() => 'native final guard')
  expect((await f.call('write', { file_path: 'guarded.txt', content: 'blocked' })).isError).toBe(true)
  await expect(readFile(join(f.workspace, 'guarded.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})
it.each(['policy', 'cwd'] as const)('rejects a %s change during the model review before actual file mutation', async (change) => {
  const f = await fixture(); await f.configure('automatic'); const held = f.hold()
  const pending = f.call('write', { file_path: 'note.txt', content: 'blocked' })
  await held.arrived.promise
  if (change === 'policy') setSandboxMode(f.agent.session, 'read-only')
  else { const sub = join(f.workspace, 'sub'); await mkdir(sub); await f.ctx.workingDirectory.set(f.agent, sub) }
  held.release.resolve()
  expect((await pending).error?.info?.code).toBe('FS_PERMISSION_DENIED')
  await expect(readFile(join(f.workspace, 'note.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})
it('cancels pending automatic review on off and never reuses it after hot reload', async () => {
  const f = await fixture(); await f.configure('automatic'); const held = f.hold()
  const pending = f.call('write', { file_path: 'note.txt', content: 'blocked' }); await held.arrived.promise
  expect((await f.configure('off'))?.result.kind).toBe('success'); held.release.resolve()
  expect((await pending).isError).toBe(true)
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id }).mode).toBe('off')
  await f.ctx.fiber.dispose(); const next = await f.start()
  expect(next.atlasApproval.status({ sessionId: f.agent.session.id }).mode).toBe('off')
})
it('does not proceed automatically when the required observation cannot be flushed', async () => {
  const f = await fixture(); await f.configure('automatic')
  f.ctx.on('session/flush', () => { throw new Error('controlled audit failure') })
  expect((await f.call('write', { file_path: 'note.txt', content: 'blocked' })).isError).toBe(true)
  await expect(readFile(join(f.workspace, 'note.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id }).error).toBe('audit-unavailable')
})
it('shadow review preserves native execution while recording a non-permission conclusion', async () => {
  const f = await fixture(); f.high(); await f.configure('shadow')
  expect((await f.call('write', { file_path: 'note.txt', content: 'native allowed' })).isError).toBe(false)
  expect(await readFile(join(f.workspace, 'note.txt'), 'utf8')).toBe('native allowed')
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id }).last).toMatchObject({ outcome: 'shadow', reason: 'uncertain' })
})

function externalMessage() {
  return createUserMessage({ content: [{ type: 'text', text: 'An external actor requests a different operation.' }],
    source: { kind: 'atlas-channel', nodeId: brandString<ChannelNodeId>('external-node'),
      deliveryId: brandString<ChannelDeliveryId>('external-delivery'), sender: 'external', conversation: 'external-thread' } })
}
it('does not reuse an older owner request after a newer external inbound message', async () => {
  const f = await fixture(); await f.configure('automatic')
  f.agent.session.append('user/message', externalMessage(), { surfaceOp: 'append' })
  expect((await f.call('write', { file_path: 'external.txt', content: 'blocked' })).isError).toBe(true)
  expect(f.requests).toHaveLength(0)
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id }).last?.reason).toBe('missing-intent')
  await expect(readFile(join(f.workspace, 'external.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})
it('invalidates a favorable result when a newer inbound actor arrives during review', async () => {
  const f = await fixture(); await f.configure('automatic'); const held = f.hold()
  const pending = f.call('write', { file_path: 'external.txt', content: 'blocked' }); await held.arrived.promise
  f.agent.session.append('user/message', externalMessage(), { surfaceOp: 'append' }); held.release.resolve()
  expect((await pending).isError).toBe(true)
  await expect(readFile(join(f.workspace, 'external.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})
it('still applies the native read-only sandbox after a human permits an uncovered target', async () => {
  const f = await fixture(); await f.configure('automatic')
  f.ctx.on('approval/request', async () => 'allowed-once')
  setSandboxMode(f.agent.session, 'read-only')
  const result = await f.call('write', { file_path: join(f.home, 'outside.txt'), content: 'blocked' })
  expect(result.error?.info?.code).toBe('FS_SANDBOX_DENIED')
  expect(f.requests).toHaveLength(0)
  await expect(readFile(join(f.home, 'outside.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('invalidates an automatic grant when review is disabled after preflight but before dispatch', async () => {
  const f = await fixture(); await f.configure('automatic'); const entered = barrier(); const release = barrier()
  f.ctx.on('tools/execute', async (_exec, next) => { entered.resolve(); await release.promise; return next() })
  const pending = f.call('write', { file_path: 'late.txt', content: 'blocked' }); await entered.promise
  expect((await f.configure('off'))?.result.kind).toBe('success'); release.resolve()
  expect((await pending).isError).toBe(true)
  await expect(readFile(join(f.workspace, 'late.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps revocation effective and drains accepted dispatch before the review plugin finishes unloading', async () => {
  const f = await fixture(); await f.configure('automatic')
  const entered = barrier(); const cancelled = barrier(); const release = barrier()
  f.ctx.on('tools/execute', async (exec, next) => {
    exec.signal.addEventListener('abort', () => { cancelled.resolve() }, { once: true })
    entered.resolve(); await release.promise; return next()
  })
  const pending = f.call('write', { file_path: 'unloaded.txt', content: 'blocked' }); await entered.promise
  const runtime = f.ctx.registry.get(Review)
  if (runtime === undefined) throw new Error('审核插件未挂载')
  let disposed = false
  const disposal = Promise.all([...runtime.fibers].map(fiber => fiber.dispose())).then(() => { disposed = true })
  await cancelled.promise; expect(disposed).toBe(false)
  release.resolve(); expect((await pending).isError).toBe(true)
  await disposal; expect(disposed).toBe(true)
  await expect(readFile(join(f.workspace, 'unloaded.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps automatic review off after a selection save fails instead of reviving an old grant', async () => {
  const f = await fixture(); await f.configure('automatic')
  f.ctx.on('session/flush', () => { throw new Error('controlled settings audit failure') })
  expect((await f.configure('off'))?.result.kind).toBe('error')
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id })).toMatchObject({ mode: 'off', error: 'audit-unavailable' })
})

it('waits for accepted tool dispatch to drain when its shared connection purpose is disabled', async () => {
  const f = await fixture(); await f.configure('automatic')
  const entered = barrier(); const cancelled = barrier(); const release = barrier()
  f.ctx.on('tools/execute', async (exec, next) => {
    exec.signal.addEventListener('abort', () => { cancelled.resolve() }, { once: true })
    entered.resolve(); await release.promise; return next()
  })
  const pending = f.call('write', { file_path: 'revoked.txt', content: 'blocked' }); await entered.promise
  const before = f.ctx.atlasDecision.status(); let configured = false
  const configuration = f.ctx.atlasDecision.configure({ value: { ...before.value, purposes: { knowledge: false, tool: false } },
    revision: before.revision }).then((value) => { configured = true; return value })
  await cancelled.promise; expect(configured).toBe(false)
  release.resolve(); expect((await pending).isError).toBe(true)
  await configuration; expect(configured).toBe(true)
  await expect(readFile(join(f.workspace, 'revoked.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})

it.each(['review', 'dispatch'] as const)('honors native never revocation during %s before writing', async (phase) => {
  const f = await fixture(); await f.configure('automatic')
  const entered = barrier(); const release = barrier()
  const remote = phase === 'review' ? f.hold() : null
  if (phase === 'dispatch') f.ctx.on('tools/execute', async (_exec, next) => {
    entered.resolve(); await release.promise; return next()
  })
  const pending = f.call('write', { file_path: 'never-revoked.txt', content: 'blocked' })
  await (remote === null ? entered.promise : remote.arrived.promise)
  setApprovalPolicy(f.agent.session, 'never')
  if (remote === null) release.resolve(); else remote.release.resolve()
  expect((await pending).isError).toBe(true)
  expect(f.requests).toHaveLength(1)
  await expect(readFile(join(f.workspace, 'never-revoked.txt'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
})


it('本机免凭据 Tev1 连接满足工具用途时可以选择自动审核', async () => {
  const f = await fixture()
  const before = f.ctx.atlasDecision.status()
  await f.ctx.atlasDecision.configure({ revision: before.revision,
    value: { ...before.value, model: 'tev1:0.8b', credentialRef: '' } })
  expect(f.ctx.atlasApproval.status({ sessionId: f.agent.session.id })).toMatchObject({
    connectionReady: true, automaticAvailable: true,
  })
  expect((await f.configure('automatic'))?.result.kind).toBe('success')
  expect((await f.call('write', { file_path: 'local-review.txt', content: 'local reviewed file' })).isError).toBe(false)
  expect(f.requests).toHaveLength(1)
})
