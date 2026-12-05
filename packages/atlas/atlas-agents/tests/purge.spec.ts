/** 真实 Loader、原生权限与 AgentLoop 验证模式的会话隔离和恢复。 @module */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Group from '@deepseek-ai/cordis-plugin-group'
import Llm, { LlmAdapter, createUserMessage, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import Sessions, { SessionId, SessionLogOffset, type SessionEvent } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as Executor from '@deepseek-ai/dsh-tool-executor-native'
import Agents, { type Agent } from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Presets from '@deepseek-ai/dsh-agent-preset-registry'
import Preset from '@deepseek-ai/dsh-agent-preset'
import * as Persona from '@deepseek-ai/dsh-persona'
import Commands from '@deepseek-ai/dsh-commands'
import Approval, { setApprovalPolicy } from '@deepseek-ai/dsh-user-approval'
import Policy, { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import Permissions from '@deepseek-ai/dsh-permission-presets'
import Shell from '@deepseek-ai/dsh-shell'
import { expect, it, onTestFinished, vi } from 'vitest'
import Purge from '../src/purge.ts'
import * as PurgeBinding from '../src/purge-binding.ts'

class UnusedShell extends Shell {
  override get sandboxMode() { return 'workspace-write' as const }
  resolve(): never { throw new Error('测试不执行系统命令') }
  execute(): never { throw new Error('测试不执行系统命令') }
}

class ControlledModel extends LlmAdapter {
  requests: GenerateOptions[] = []
  hold = false
  override async resolveModel(provider: string, id: string) { return { provider, id, name: id } }
  override async *stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(request)
    if (this.hold) await new Promise<void>((resolve) => {
      if (request.signal?.aborted) resolve()
      else request.signal?.addEventListener('abort', () => { resolve() }, { once: true })
    })
    request.signal?.throwIfAborted()
    yield { type: 'text-delta', index: 0, text: '已核对结果。' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function fixture(options: { binding?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'atlas-purge-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  await ctx.plugin(Loader, { baseUrl: pathToFileURL(root).href + '/' })
  Object.assign(ctx.loader.builtins, {
    include: Include, group: Group, llm: Llm, sessions: Sessions, projections: Projections,
    prompt: Prompt, tools: Tools, executor: Executor, agents: Agents, loop: Loop, presets: Presets,
    preset: Preset, persona: Persona, commands: Commands, approval: Approval, policy: Policy,
    permissions: Permissions, shell: UnusedShell, purge: Purge, purgeBinding: PurgeBinding,
  })
  const config = join(root, 'cordis.yml')
  await writeFile(config, `- name: cordis:llm
- name: cordis:sessions
- name: cordis:projections
- name: cordis:prompt
- name: cordis:tools
- name: cordis:executor
- name: cordis:agents
- name: cordis:loop
  config:
    agents: []
- name: cordis:commands
- name: cordis:approval
- name: cordis:policy
  config:
    mode: workspace-write
- name: cordis:shell
- name: cordis:permissions
  config:
    defaultPreset: workspace-write
    presets:
      workspace-write: { sandbox: workspace-write, approval: ask }
      read-only: { sandbox: read-only, approval: ask }
      danger-full-access: { sandbox: danger-full-access, approval: never }
- name: cordis:presets
  config:
    default: standard
- id: purge-owner
  name: cordis:purge
- name: cordis:preset
  config:
    id: standard
    plugins:
      - name: cordis:persona
        config: { prefix: Ordinary agent }
- name: cordis:preset
  config:
    id: purge
    plugins:
      - name: cordis:persona
        config: { prefix: Ordinary agent }
${options.binding === false ? '' : '      - name: cordis:purgeBinding'}
`)
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const broken = [...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined)
  expect(broken.map(entry => entry.options.name)).toEqual([])
  const model = new ControlledModel()
  ctx.llm.registerAdapter(['controlled'], model)
  const create = (id: string, preset = 'standard', seed?: readonly SessionEvent[]) => ctx.agents.create({
    sessionId: SessionId(id), agentOptions: { provider: 'controlled', model: 'fixture' },
    ...(seed === undefined ? {} : { seed: [...seed], inheritedEventCount: SessionLogOffset(0) }),
    setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, preset) },
  })
  const command = (agent: Agent, action: string, signal = new AbortController().signal) =>
    ctx.commands.execute(agent, `/purge ${action}`, [], signal)
  const mode = (agent: Agent) => ctx.sandboxPolicy.resolve({ session: agent.session }).mode
  const prompt = async (agent: Agent) => JSON.stringify(await ctx.systemPrompt.assemble({ scope: agent }))
  return { ctx, model, create, command, mode, prompt }
}

it('enables only an explicitly selected session and restores its original permissions on preset switch', async () => {
  const f = await fixture()
  const ordinary = await f.create('ordinary')
  const selected = await f.create('selected')
  f.ctx.permissionPresets.set(selected.agent.session, 'read-only')
  const before = await f.prompt(selected.agent)
  await f.ctx.agentPresets.select(selected.agent, 'purge')
  expect(f.mode(selected.agent)).toBe('danger-full-access')
  expect(f.mode(ordinary.agent)).toBe('workspace-write')
  expect(await f.prompt(selected.agent)).toContain('Purge 工作模式已由用户明确开启')
  expect(await f.prompt(ordinary.agent)).not.toContain('Purge 工作模式已由用户明确开启')
  await f.ctx.agentPresets.select(selected.agent, 'standard')
  expect(f.mode(selected.agent)).toBe('read-only')
  expect(f.ctx.permissionPresets.current(selected.agent.session)).toBe('read-only')
  expect(await f.prompt(selected.agent)).toBe(before)
})

it('permits explicit off and on after the first turn without changing the locked native preset', async () => {
  const f = await fixture(), handle = await f.create('running', 'purge')
  const agent = handle.agent
  agent.followup(createUserMessage({ content: [{ type: 'text', text: '核对信息。' }], source: { kind: 'user' } }))
  await agent.whenIdle()
  expect(f.model.requests).toHaveLength(1)
  expect(JSON.stringify(agent.session.snapshotEvents())).toContain('Purge 工作模式已由用户明确开启')
  await expect(f.ctx.agentPresets.select(agent, 'standard')).rejects.toMatchObject({ code: 'agent-preset/locked' })
  expect((await f.command(agent, 'off'))?.result.kind).toBe('success')
  expect(f.mode(agent)).toBe('workspace-write')
  expect(await f.prompt(agent)).not.toContain('Purge 工作模式已由用户明确开启')
  expect((await f.command(agent, 'on'))?.result.kind).toBe('success')
  expect(f.mode(agent)).toBe('danger-full-access')
  expect(f.model.requests).toHaveLength(1)
})

it('preserves a custom permission bundle across event replay and explicit exit', async () => {
  const f = await fixture(), handle = await f.create('custom')
  setSandboxMode(handle.agent.session, 'read-only')
  setApprovalPolicy(handle.agent.session, 'never')
  expect(f.ctx.permissionPresets.current(handle.agent.session)).toBe('custom')
  await f.command(handle.agent, 'on')
  const snapshot = handle.agent.session.snapshotEvents()
  const restored = await f.create('replayed', 'purge', snapshot)
  expect(f.mode(restored.agent)).toBe('danger-full-access')
  await f.command(restored.agent, 'off')
  expect(f.mode(restored.agent)).toBe('read-only')
  expect(f.ctx.approval.overrideOf(restored.agent.session)).toBe('never')
  expect(f.ctx.permissionPresets.current(restored.agent.session)).toBe('custom')
  const off = await f.create('replayed-off', 'purge', restored.agent.session.snapshotEvents())
  expect(f.mode(off.agent)).toBe('read-only')
  expect(await f.prompt(off.agent)).not.toContain('Purge 工作模式已由用户明确开启')
})

it('rejects a busy switch, honors cancellation and restores permissions while unloading the mode owner', async () => {
  const f = await fixture(), handle = await f.create('cancelled', 'purge'), agent = handle.agent
  f.model.hold = true
  agent.followup(createUserMessage({ content: [{ type: 'text', text: '等待取消。' }], source: { kind: 'user' } }))
  await vi.waitFor(() => { expect(f.model.requests).toHaveLength(1) })
  expect((await f.command(agent, 'off'))?.result.kind).toBe('error')
  const owner = [...f.ctx.loader.entries()].find(entry => entry.options.id === 'purge-owner')?.fiber
  if (owner === undefined) throw new Error('缺少模式 Loader 实例')
  await owner.dispose()
  expect(f.model.requests[0]?.signal?.aborted).toBe(true)
  expect(f.model.requests).toHaveLength(1)
  expect(f.mode(agent)).toBe('workspace-write')
  expect(await f.prompt(agent)).not.toContain('Purge 工作模式已由用户明确开启')
  expect(f.ctx.commands.find(agent, 'purge')).toBeUndefined()
  expect(agent.session.snapshotEvents().filter(event => event.type === 'atlas-purge/state').at(-1)?.data).toEqual({ active: false })
})

it.each(['sandbox/mode', 'approval/policy'] as const)('does not report off if %s restoration fails, and can complete it later', async (failedType) => {
  const f = await fixture(), handle = await f.create('restore-failure', 'purge'), session = handle.agent.session
  const original = session.append.bind(session)
  const fail = vi.spyOn(session, 'append').mockImplementation((...args: Parameters<typeof session.append>) => {
    if (args[0] === failedType) throw new Error('受控写入失败')
    return Reflect.apply(original, session, args) as ReturnType<typeof session.append>
  })
  expect((await f.command(handle.agent, 'off'))?.result.kind).toBe('error')
  if (failedType === 'approval/policy') {
    expect(f.mode(handle.agent)).toBe('workspace-write')
    expect((await f.command(handle.agent, 'on'))?.result.kind).toBe('success')
    expect(f.mode(handle.agent)).toBe('danger-full-access')
  }
  fail.mockRestore()
  expect(session.snapshotEvents().filter(event => event.type === 'atlas-purge/state').at(-1)?.data).toMatchObject({ active: true })
  expect((await f.command(handle.agent, 'off'))?.result.kind).toBe('success')
  expect(f.mode(handle.agent)).toBe('workspace-write')
})

it('reports incomplete activation until an explicit off completes its failed rollback', async () => {
  const f = await fixture(), handle = await f.create('activation-failure'), session = handle.agent.session
  const original = session.append.bind(session)
  let restoring = false
  const fail = vi.spyOn(session, 'append').mockImplementation((...args: Parameters<typeof session.append>) => {
    if (args[0] === 'sandbox/mode') restoring = true
    if (args[0] === 'sandbox/mode' || (restoring && args[0] === 'atlas-purge/state')) throw new Error('受控恢复写入失败')
    return Reflect.apply(original, session, args) as ReturnType<typeof session.append>
  })
  expect((await f.command(handle.agent, 'on'))?.result.kind).toBe('error')
  fail.mockRestore()
  expect((await f.command(handle.agent, 'on'))?.result.kind).toBe('error')
  expect((await f.command(handle.agent, 'status'))?.result.kind).toBe('error')
  expect(await f.prompt(handle.agent)).not.toContain('Purge 工作模式已由用户明确开启')
  handle.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: '恢复前不要继续。' }] }))
  await handle.agent.whenIdle()
  expect(f.model.requests).toHaveLength(0)
  expect((await f.command(handle.agent, 'off'))?.result.kind).toBe('success')
  expect(f.mode(handle.agent)).toBe('workspace-write')
})

it('restores before the Session writer closes during full application teardown', async () => {
  const f = await fixture(), handle = await f.create('shutdown', 'purge')
  await f.ctx.fiber.dispose()
  const events = handle.agent.session.snapshotEvents()
  expect(events.filter(event => event.type === 'atlas-purge/state').at(-1)?.data).toEqual({ active: false })
  expect(events.filter(event => event.type === 'sandbox/mode').at(-1)?.data).toEqual({ mode: 'workspace-write' })
  expect(events.filter(event => event.type === 'approval/policy').at(-1)?.data).toEqual({ policy: 'ask' })
})

it('keeps a user preset with the same ID ordinary and does not apply a cancelled command', async () => {
  const f = await fixture({ binding: false }), handle = await f.create('occupied-id', 'purge')
  expect(f.mode(handle.agent)).toBe('workspace-write')
  expect(await f.prompt(handle.agent)).not.toContain('Purge 工作模式已由用户明确开启')
  const cancellation = new AbortController()
  cancellation.abort(new Error('用户已取消'))
  await expect(f.command(handle.agent, 'on', cancellation.signal)).rejects.toThrow('用户已取消')
  expect(f.mode(handle.agent)).toBe('workspace-write')
  expect(handle.agent.session.snapshotEvents().filter(event => event.type === 'atlas-purge/state')).toEqual([])
})
