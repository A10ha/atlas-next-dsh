/** 真实 Atlas 组合中的配置冲突与运行中资源权限回归。 @module */
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import type { Agent, AgentOptions } from '@deepseek-ai/dsh-agent'
import type { McpId, McpServer, Role, RoleId } from '@deepseek-ai/dsh-atlas-agents'
import type { McpResourceProvider } from '@deepseek-ai/dsh-mcp-resources'
import { MockAdapter, textResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { startHttpMcpFixture, type HttpMcpFixture } from '../../../packages/mcp/mcp-client/tests/http-fixture.ts'
import { launchWebScaffold, type WebScaffold } from './scaffold.ts'

function launch(extraOverlayPath?: string) {
  return launchWebScaffold({
    deepSeekMissingCredential: true, ...extraOverlayPath === undefined ? {} : { extraOverlayPath },
    profile: { packages: [{
      dir: fileURLToPath(new URL('../../../packages/bundle/atlas-app/', import.meta.url)), enabled: true,
    }] },
  })
}

function role(id: string, overrides: Partial<Role> = {}): Role {
  return {
    id: brandString<RoleId>(id), revision: 0, name: id, description: 'Policy regression fixture',
    prompt: 'Follow the configured resource permissions.', template: 'standard', capabilities: ['skills'],
    skills: { mode: 'all', names: [] }, mcp: { mode: 'none', names: [] }, delegates: [],
    enabled: true, advanced: false, ...overrides,
  }
}

function server(url: string): McpServer {
  return {
    id: brandString<McpId>('policy-mcp'), revision: 0, name: 'Policy MCP', namespace: 'policy_mcp',
    enabled: true, transport: 'streamable-http', command: '', args: [], cwd: '', url,
    env: {}, headers: {}, envRefs: {}, headerRefs: {},
  }
}

function createAgent(scaffold: WebScaffold, selected: Role, agentOptions?: AgentOptions) {
  return scaffold.ctx.agents.create({
    sessionId: SessionId(`policy-${randomUUID()}`),
    meta: { cwd: scaffold.workspaceCwd, agentPreset: selected.id },
    ...agentOptions === undefined ? {} : { agentOptions },
    setup: async (ctx) => { await scaffold.ctx.agentPresets.mount(ctx, selected.id) },
  })
}

async function call(scaffold: WebScaffold, name: string, args: object, agent?: Agent) {
  const batch = await scaffold.ctx.tools.execute({
    calls: [{ type: 'tool-call', name, arguments: JSON.stringify(args), id: ToolCallId(`policy-${randomUUID()}`) }],
    signal: new AbortController().signal, ...agent === undefined ? {} : { agent },
  })
  const outcome = batch.results[0]
  if (outcome === undefined) throw new Error('工具执行未返回对应结果')
  return outcome.result
}

async function mcpProxy(upstreamUrl: string) {
  type Gate = {
    entered: PromiseWithResolvers<void>
    closed: PromiseWithResolvers<void>
    released: PromiseWithResolvers<void>
    requests: number
  }
  const gates: Gate[] = []
  let held: Gate | undefined, failing = false, closing = false
  const release = (): void => { held = undefined; for (const gate of gates) gate.released.resolve() }
  const forward = (request: IncomingMessage, response: ServerResponse): void => {
    if (closing || response.destroyed) return
    if (failing && request.method === 'POST') { response.writeHead(503).end('MCP fixture unavailable'); return }
    const upstream = httpRequest(upstreamUrl, { agent: false, method: request.method, headers: request.headers }, (reply) => {
      response.writeHead(reply.statusCode ?? 502, reply.headers)
      reply.once('error', () => { response.destroy() })
      reply.pipe(response)
    })
    response.once('close', () => { if (!response.writableFinished) upstream.destroy() })
    upstream.once('error', (error) => { if (!response.destroyed) response.writeHead(502).end(String(error)) })
    request.pipe(upstream)
  }
  const proxy = createServer((request, response) => {
    // 取消可能在转发前终止请求，响应关闭仍须释放测试屏障。
    request.once('error', () => { response.destroy() })
    const gate = held
    if (gate === undefined || request.method !== 'POST') { forward(request, response); return }
    held = undefined
    gate.requests++
    gate.entered.resolve()
    response.once('close', gate.closed.resolve)
    void gate.released.promise.then(() => { forward(request, response) })
  })
  await new Promise<void>((resolve, reject) => {
    proxy.once('error', reject)
    proxy.listen(0, '127.0.0.1', () => { proxy.off('error', reject); resolve() })
  })
  const address = proxy.address()
  if (address === null || typeof address === 'string') throw new Error('MCP 代理未获得本地端口')
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    fail: () => { failing = true },
    release,
    hold: () => {
      const gate: Gate = { entered: Promise.withResolvers(), closed: Promise.withResolvers(),
        released: Promise.withResolvers(), requests: 0 }
      held = gate; gates.push(gate)
      return {
        entered: gate.entered.promise, closed: gate.closed.promise,
        get requests() { return gate.requests },
        release: () => { if (held === gate) held = undefined; gate.released.resolve() },
      }
    },
    close: async () => {
      closing = true
      release()
      proxy.closeAllConnections()
      await new Promise<void>((resolve, reject) => {
        proxy.close((error) => { if (error === undefined) resolve(); else reject(error) })
      })
    },
  }
}

async function withMcpCheckFixture(
  run: (scaffold: WebScaffold, proxy: Awaited<ReturnType<typeof mcpProxy>>, mcp: HttpMcpFixture) => Promise<void>,
  extraOverlayPath?: string,
) {
  const mcp = await startHttpMcpFixture()
  try {
    const proxy = await mcpProxy(mcp.url)
    try {
      const scaffold = await launch(extraOverlayPath)
      try { await run(scaffold, proxy, mcp) }
      finally { proxy.release(); await scaffold.close() }
    } finally { await proxy.close() }
  } finally { await mcp.close() }
}

function enteredBeforeResult(entered: Promise<void>, result: Promise<unknown>): Promise<void> {
  return Promise.race([entered, result.then(() => { throw new Error('连接检查在进入请求屏障前结束') })])
}

it('rejects a stale role write without replacing the saved or composed role', async () => {
  const scaffold = await launch()
  try {
    const first = await scaffold.ctx.atlasRoles.save({ role: role('policy-role'), ifRevision: null })
    const current = await scaffold.ctx.atlasRoles.save({ role: { ...first, name: 'Current role', prompt: 'Current saved instructions.' }, ifRevision: first.revision })
    const presets = await scaffold.ctx.agentPresets.list()
    await expect(scaffold.ctx.atlasRoles.save({ role: { ...first, name: 'Stale role', prompt: 'Stale instructions.' }, ifRevision: first.revision }))
      .rejects.toMatchObject({ details: { code: 'conflict' } })
    expect((await scaffold.ctx.atlasRoles.catalog()).roles.find(item => item.id === first.id)).toEqual(current)
    expect(await scaffold.ctx.agentPresets.list()).toEqual(presets)
    const handle = await createAgent(scaffold, current)
    try {
      const prompt = renderPrompt(await scaffold.ctx.systemPrompt.assemble({ scope: handle.agent }))
      expect(prompt).toContain(current.prompt)
      expect(prompt).not.toContain('Stale instructions.')
    } finally { await handle.dispose() }
  } finally { await scaffold.close() }
})

it('keeps the live server and credential intact when a secret-bearing stale save fails', async () => {
  const mcp = await startHttpMcpFixture()
  try {
    const scaffold = await launch()
    try {
      const draft = server(mcp.url)
      const original = await scaffold.ctx.atlasResources.saveSecret({ id: draft.id, target: 'header', key: 'Authorization', value: 'Bearer original' })
      const first = await scaffold.ctx.atlasResources.saveServer({
        server: { ...draft, headerRefs: { Authorization: original } }, ifRevision: null,
      })
      const current = await scaffold.ctx.atlasResources.saveServer({ server: { ...first, name: 'Current server' }, ifRevision: first.revision })
      const replacement = await scaffold.ctx.atlasResources.saveSecret({ id: draft.id, target: 'header', key: 'Authorization', value: 'Bearer stale' })
      expect(replacement).not.toBe(original)
      await expect(scaffold.ctx.atlasResources.saveServer({ server: { ...first, name: 'Stale server', headerRefs: { Authorization: replacement } }, ifRevision: first.revision }))
        .rejects.toMatchObject({ details: { code: 'conflict' } })
      expect((await scaffold.ctx.atlasResources.catalog()).servers).toEqual([current])
      expect((await scaffold.ctx.credentials.resolve(credentialRef(original)))?.value).toBe('Bearer original')
      expect(mcp.authorization).toEqual([])
      const checked = await scaffold.ctx.atlasResources.testServer(current.id, new AbortController().signal)
      expect(checked).toMatchObject({ status: 'connected', origin: 'test', tools: [{ name: 'mcp__policy_mcp__ping' }],
        check: { revision: current.revision, status: 'passed', failure: null,
          tools: [{ name: 'mcp__policy_mcp__ping', description: 'Replies pong.' }] } })
      expect(Number.isSafeInteger(checked.check?.checkedAt)).toBe(true)
      expect(checked.check?.checkedAt).toBeGreaterThan(0)
      expect(Number.isFinite(checked.check?.durationMs)).toBe(true)
      expect(checked.check?.durationMs).toBeGreaterThanOrEqual(0)
      expect(mcp.authorization.length).toBeGreaterThan(0)
      expect(mcp.authorization.every(value => value === 'Bearer original')).toBe(true)
      expect(mcp.calls).toEqual([])
      const missing = await scaffold.ctx.atlasResources.saveServer({ server: {
        ...current, headerRefs: { Authorization: 'ATLAS_ROLE_MISSING_TEST_CREDENTIAL' },
      }, ifRevision: current.revision })
      expect(await scaffold.ctx.atlasRoles.check(role('policy-missing-secret', { mcp: { mode: 'selected', names: [current.id] } })))
        .toEqual({ ready: false, issues: [{ code: 'credential-required', resource: current.name }] })
      const credentials = await scaffold.ctx.atlasResources.testServer(current.id, new AbortController().signal)
      expect(credentials).toMatchObject({ status: 'failed', check: {
        revision: missing.revision, status: 'failed', failure: 'credentials', tools: [],
      } })
      expect((await scaffold.ctx.atlasResources.catalog()).statuses[0]?.check).toEqual(credentials.check)
      expect(mcp.authorization.every(value => value === 'Bearer original')).toBe(true)
      expect(mcp.calls).toEqual([])
    } finally { await scaffold.close() }
  } finally { await mcp.close() }
})

it('retains the actual Agent connection while recording a separate failed MCP check', async () => {
  await withMcpCheckFixture(async (scaffold, proxy, mcp) => {
    const configured = await scaffold.ctx.atlasResources.saveServer({ server: server(proxy.url), ifRevision: null })
    const selected = await scaffold.ctx.atlasRoles.save({ role: role('policy-checked-agent', {
      mcp: { mode: 'selected', names: [configured.id] },
    }), ifRevision: null })
    const handle = await createAgent(scaffold, selected)
    try {
      const passed = await scaffold.ctx.atlasResources.testServer(configured.id, new AbortController().signal)
      expect(passed.check).toMatchObject({ status: 'passed', failure: null, revision: configured.revision })
      expect(scaffold.ctx.atlasResources.activitySummary()).toEqual({ enabled: 1, connected: 1, tested: 1, failed: 0, stale: 0 })
      expect((await scaffold.ctx.atlasResources.catalog()).statuses[0])
        .toMatchObject({ origin: 'agent', status: 'connected', check: passed.check })
      proxy.fail()
      const failed = await scaffold.ctx.atlasResources.testServer(configured.id, new AbortController().signal)
      expect(failed).toMatchObject({ status: 'failed', check: {
        status: 'failed', failure: 'connection', revision: configured.revision, tools: [],
      } })
      expect((await scaffold.ctx.atlasResources.catalog()).statuses[0])
        .toMatchObject({ origin: 'agent', status: 'connected', tools: [{ name: 'mcp__policy_mcp__ping' }], check: failed.check })
      expect(scaffold.ctx.atlasResources.activitySummary()).toEqual({ enabled: 1, connected: 1, tested: 0, failed: 1, stale: 0 })
      expect(mcp.calls).toEqual([])
    } finally { await handle.dispose() }
  })
})

it('records an MCP timeout and releases the pending check connection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'atlas-mcp-deadline-'))
  try {
    const overlay = join(directory, 'timeout.patch.yml')
    await writeFile(overlay, JSON.stringify([{ id: 'atlas-agents', config: {
      managedSkillDirectory: join(directory, 'skills'), mcpTestTimeoutMs: 1000,
    } }]))
    await withMcpCheckFixture(async (scaffold, proxy, mcp) => {
      const configured = await scaffold.ctx.atlasResources.saveServer({ server: server(proxy.url), ifRevision: null })
      const gate = proxy.hold()
      const checked = await scaffold.ctx.atlasResources.testServer(configured.id, new AbortController().signal)
      expect(checked).toMatchObject({ status: 'failed', check: {
        revision: configured.revision, status: 'failed', failure: 'timeout', tools: [],
      } })
      // 截止时间可先于网络发起；已经发出的请求必须关闭。
      if (gate.requests > 0) await gate.closed
      gate.release()
      expect((await scaffold.ctx.atlasResources.catalog()).statuses[0]?.check).toEqual(checked.check)
      expect(scaffold.ctx.tools.schemas().map(item => item.name)).not.toContain('mcp__policy_mcp__ping')
      expect(mcp.calls).toEqual([])
    }, overlay)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

it('cancels MCP checks without replacing prior results and rejects late publication after edits or deletion', async () => {
  await withMcpCheckFixture(async (scaffold, proxy, mcp) => {
    const configured = await scaffold.ctx.atlasResources.saveServer({ server: server(proxy.url), ifRevision: null })
    const first = await scaffold.ctx.atlasResources.testServer(configured.id, new AbortController().signal)
    expect(first.check).toMatchObject({ status: 'passed' })
    const cancelGate = proxy.hold(), controller = new AbortController(), reason = new Error('Cancel MCP fixture check')
    const cancelled = scaffold.ctx.atlasResources.testServer(configured.id, controller.signal)
      .then(value => ({ value }), (error: unknown) => ({ error }))
    await enteredBeforeResult(cancelGate.entered, cancelled)
    controller.abort(reason)
    expect(await cancelled).toEqual({ error: reason })
    await cancelGate.closed
    cancelGate.release()
    expect((await scaffold.ctx.atlasResources.catalog()).statuses[0]?.check).toEqual(first.check)

    const olderGate = proxy.hold()
    const older = scaffold.ctx.atlasResources.testServer(configured.id, new AbortController().signal)
    await enteredBeforeResult(olderGate.entered, older)
    const latest = await scaffold.ctx.atlasResources.testServer(configured.id, new AbortController().signal)
    expect(latest.check).toMatchObject({ status: 'passed' })
    olderGate.release()
    await expect(older).rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'conflict' } })
    expect((await scaffold.ctx.atlasResources.catalog()).statuses[0]?.check).toEqual(latest.check)

    const editGate = proxy.hold()
    const editing = scaffold.ctx.atlasResources.testServer(configured.id, new AbortController().signal)
    await enteredBeforeResult(editGate.entered, editing)
    const revised = await scaffold.ctx.atlasResources.saveServer({
      server: { ...configured, name: 'Edited during check' }, ifRevision: configured.revision,
    })
    editGate.release()
    await expect(editing).rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'conflict' } })
    expect((await scaffold.ctx.atlasResources.catalog()).servers).toEqual([revised])
    expect((await scaffold.ctx.atlasResources.catalog()).statuses[0]?.check).toBeNull()

    const deleteGate = proxy.hold()
    const deleting = scaffold.ctx.atlasResources.testServer(revised.id, new AbortController().signal)
    await enteredBeforeResult(deleteGate.entered, deleting)
    await scaffold.ctx.atlasResources.deleteServer(revised.id)
    deleteGate.release()
    await expect(deleting).rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'conflict' } })
    expect(await scaffold.ctx.atlasResources.catalog()).toMatchObject({ servers: [], statuses: [] })
    expect(scaffold.ctx.tools.schemas().map(item => item.name)).not.toContain('mcp__policy_mcp__ping')
    expect(mcp.calls).toEqual([])
  })
})

it('applies selected Skills and global disable to actual calls in an existing role', async () => {
  const scaffold = await launch()
  try {
    for (const name of ['policy-kept', 'policy-hidden']) {
      await scaffold.ctx.atlasResources.saveSkill({ name, previous: null,
        document: `---\nname: ${name}\ndescription: Inspect the policy fixture.\n---\n\nInstructions for ${name}.\n` })
    }
    const selected = await scaffold.ctx.atlasRoles.save({ role: role('policy-skills', { skills: { mode: 'selected', names: ['policy-kept'] } }), ifRevision: null })
    const adapter = new MockAdapter([])
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['policy-fixture'], adapter))
    const handle = await createAgent(scaffold, selected, { provider: 'policy-fixture', model: 'policy-test' })
    try {
      const lookup = { scope: handle.agent, cwd: scaffold.workspaceCwd }
      expect((await scaffold.ctx.skills.list(lookup)).map(item => item.name)).toEqual(['policy-kept'])
      expect(await call(scaffold, 'skill', { name: 'policy-kept' }, handle.agent))
        .toMatchObject({ isError: false, value: { name: 'policy-kept', content: 'Instructions for policy-kept.' } })
      expect(await call(scaffold, 'skill', { name: 'policy-hidden' }, handle.agent)).toMatchObject({ isError: true })
      await scaffold.ctx.atlasResources.setSkillEnabled({ name: 'policy-kept', enabled: false })
      expect(await scaffold.ctx.skills.list(lookup)).toEqual([])
      expect(await scaffold.ctx.skills.get('policy-kept', lookup)).toBeUndefined()
      const disabled = await call(scaffold, 'skill', { name: 'policy-kept' }, handle.agent)
      expect(disabled.isError).toBe(true)
      expect(JSON.stringify(disabled.content)).toContain('no longer available')
      expect((await scaffold.ctx.atlasResources.catalog()).skills.find(item => item.name === 'policy-kept'))
        .toMatchObject({ enabled: false, managed: true })
      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Use the selected Skill.' }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
      expect(adapter.requests).toHaveLength(0)
      const end = handle.agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')
      expect(end).toMatchObject({ data: { reason: { kind: 'error' } } })
      expect(JSON.stringify(end)).toContain('skill-unavailable')
      const registered = scaffold.ctx.agents.list().map(agent => agent.id)
      await expect(createAgent(scaffold, selected)).rejects.toMatchObject({ details: { code: 'skill-unavailable', resource: 'policy-kept' } })
      const missing = await scaffold.ctx.atlasRoles.save({ role: role('policy-missing-skill', {
        skills: { mode: 'selected', names: ['policy-missing'] },
      }), ifRevision: null })
      await expect(createAgent(scaffold, missing)).rejects.toMatchObject({ details: { code: 'skill-unavailable', resource: 'policy-missing' } })
      expect(scaffold.ctx.agents.list().map(agent => agent.id)).toEqual(registered)
      const saved = (await scaffold.ctx.atlasRoles.catalog()).roles
      expect(saved.find(item => item.id === selected.id)).toEqual(selected)
      expect(saved.find(item => item.id === missing.id)).toEqual(missing)
    } finally { await handle.dispose() }
  } finally { await scaffold.close() }
})

it('enforces role and global MCP policy for scoped tools and inherited resource providers', async () => {
  const mcp = await startHttpMcpFixture()
  try {
    const scaffold = await launch()
    try {
      const configured = await scaffold.ctx.atlasResources.saveServer({ server: server(mcp.url), ifRevision: null })
      const inherited = vi.fn<McpResourceProvider['request']>().mockResolvedValue({ resources: [{ uri: 'policy://inherited', name: 'Inherited resource' }] })
      scaffold.ctx.mcpResources.register(configured.namespace, { request: inherited })
      expect(await call(scaffold, 'list_mcp_resources', { server: configured.namespace })).toMatchObject({ isError: false })
      expect(inherited).toHaveBeenCalledOnce()
      const permitted = await scaffold.ctx.atlasRoles.save({ role: role('policy-allowed', { mcp: { mode: 'selected', names: [configured.id] } }), ifRevision: null })
      const denied = await scaffold.ctx.atlasRoles.save({ role: role('policy-denied'), ifRevision: null })
      const allowedHandle = await createAgent(scaffold, permitted)
      try {
        const deniedHandle = await createAgent(scaffold, denied)
        try {
          const tool = 'mcp__policy_mcp__ping'
          expect(scaffold.ctx.tools.schemas(allowedHandle.agent).map(item => item.name)).toContain(tool)
          expect(scaffold.ctx.tools.get(tool, allowedHandle.agent)).toBeDefined()
          expect(await call(scaffold, tool, {}, allowedHandle.agent)).toMatchObject({ isError: false })
          expect(mcp.calls).toEqual(['ping'])
          expect(scaffold.ctx.tools.schemas(deniedHandle.agent).map(item => item.name)).not.toContain(tool)
          expect(scaffold.ctx.tools.get(tool, deniedHandle.agent)).toBeUndefined()
          expect(await call(scaffold, tool, {}, deniedHandle.agent)).toMatchObject({ isError: true })
          expect(await call(scaffold, 'list_mcp_resources', { server: configured.namespace }, allowedHandle.agent))
            .toMatchObject({ isError: false, value: { resources: [] } })
          const blocked = await call(scaffold, 'list_mcp_resources', { server: configured.namespace }, deniedHandle.agent)
          expect(blocked.isError).toBe(true)
          expect(JSON.stringify(blocked.content)).toContain('unavailable in this agent')
          await scaffold.ctx.atlasResources.saveServer({ server: { ...configured, enabled: false }, ifRevision: configured.revision })
          expect(scaffold.ctx.tools.schemas(allowedHandle.agent).map(item => item.name)).not.toContain(tool)
          expect(scaffold.ctx.tools.get(tool, allowedHandle.agent)).toBeUndefined()
          expect(await call(scaffold, tool, {}, allowedHandle.agent)).toMatchObject({ isError: true })
          expect(await call(scaffold, 'list_mcp_resources', { server: configured.namespace }, allowedHandle.agent)).toMatchObject({ isError: true })
          expect(renderPrompt(await scaffold.ctx.systemPrompt.assemble({ scope: allowedHandle.agent }))).not.toContain(configured.namespace)
          expect(inherited).toHaveBeenCalledOnce()
          const registered = scaffold.ctx.agents.list().map(agent => agent.id)
          await expect(createAgent(scaffold, permitted)).rejects.toMatchObject({ details: { code: 'mcp-unavailable', resource: configured.id } })
          await scaffold.ctx.atlasResources.deleteServer(configured.id)
          await expect(createAgent(scaffold, permitted)).rejects.toMatchObject({ details: { code: 'mcp-unavailable', resource: configured.id } })
          expect(scaffold.ctx.agents.list().map(agent => agent.id)).toEqual(registered)
          expect((await scaffold.ctx.atlasRoles.catalog()).roles.find(item => item.id === permitted.id)).toEqual(permitted)
          expect(mcp.calls).toEqual(['ping'])
        } finally { await deniedHandle.dispose() }
      } finally { await allowedHandle.dispose() }
    } finally { await scaffold.close() }
  } finally { await mcp.close() }
})

it('switches Skill and MCP permissions on the same blank Agent before its first turn', async () => {
  const mcp = await startHttpMcpFixture()
  try {
    const scaffold = await launch()
    try {
      for (const name of ['policy-before', 'policy-after']) {
        await scaffold.ctx.atlasResources.saveSkill({ name, previous: null,
          document: `---\nname: ${name}\ndescription: Inspect the selected role.\n---\n\nInstructions for ${name}.\n` })
      }
      const beforeServer = await scaffold.ctx.atlasResources.saveServer({ server: server(mcp.url), ifRevision: null })
      const afterServer = await scaffold.ctx.atlasResources.saveServer({ server: {
        ...server(mcp.url), id: brandString<McpId>('policy-next-mcp'), namespace: 'policy_next', name: 'Next policy MCP',
      }, ifRevision: null })
      const before = await scaffold.ctx.atlasRoles.save({ role: role('policy-before-role', {
        skills: { mode: 'selected', names: ['policy-before'] }, mcp: { mode: 'selected', names: [beforeServer.id] },
      }), ifRevision: null })
      const after = await scaffold.ctx.atlasRoles.save({ role: role('policy-after-role', {
        skills: { mode: 'selected', names: ['policy-after'] }, mcp: { mode: 'selected', names: [afterServer.id] },
      }), ifRevision: null })
      const handle = await createAgent(scaffold, before)
      try {
        const agent = handle.agent, lookup = { scope: agent, cwd: scaffold.workspaceCwd }
        const oldTool = 'mcp__policy_mcp__ping', newTool = 'mcp__policy_next__ping'
        expect((await scaffold.ctx.skills.list(lookup)).map(item => item.name)).toEqual(['policy-before'])
        expect(await call(scaffold, oldTool, {}, agent)).toMatchObject({ isError: false })
        expect(await scaffold.ctx.agentPresets.select(agent, after.id)).toBe(after.id)
        expect(scaffold.ctx.agents.get(agent.id)).toBe(agent)
        expect(scaffold.ctx.agents.turnBoundaryOf(agent.session)).toMatchObject({ lastTurn: 0, openTurnStartSeq: null })
        expect((await scaffold.ctx.skills.list(lookup)).map(item => item.name)).toEqual(['policy-after'])
        expect(await call(scaffold, 'skill', { name: 'policy-before' }, agent)).toMatchObject({ isError: true })
        expect(await call(scaffold, 'skill', { name: 'policy-after' }, agent))
          .toMatchObject({ isError: false, value: { name: 'policy-after' } })
        const tools = scaffold.ctx.tools.schemas(agent).map(item => item.name)
        expect(tools).not.toContain(oldTool)
        expect(tools).toContain(newTool)
        expect(scaffold.ctx.tools.get(oldTool, agent)).toBeUndefined()
        expect(scaffold.ctx.tools.get(newTool, agent)).toBeDefined()
        expect(await call(scaffold, oldTool, {}, agent)).toMatchObject({ isError: true })
        expect(await call(scaffold, newTool, {}, agent)).toMatchObject({ isError: false })
        expect(await call(scaffold, 'list_mcp_resources', { server: beforeServer.namespace }, agent)).toMatchObject({ isError: true })
        expect(await call(scaffold, 'list_mcp_resources', { server: afterServer.namespace }, agent))
          .toMatchObject({ isError: false, value: { resources: [] } })
        expect(mcp.calls).toEqual(['ping', 'ping'])
        const prompt = renderPrompt(await scaffold.ctx.systemPrompt.assemble({ scope: agent }))
        expect(prompt).not.toContain(beforeServer.namespace)
        expect(prompt).toContain(afterServer.namespace)
      } finally { await handle.dispose() }
    } finally { await scaffold.close() }
  } finally { await mcp.close() }
})

it('rejects stale Skill deletion and removes only the imported managed copy', async () => {
  const scaffold = await launch()
  try {
    const name = 'policy-imported', source = join(scaffold.workspaceCwd, 'skill-origin')
    const document = `---\nname: ${name}\ndescription: Inspect imported evidence.\n---\n\nOriginal instructions.\n`
    const asset = 'Original reference material.\n'
    await mkdir(join(source, 'assets'), { recursive: true })
    await writeFile(join(source, 'SKILL.md'), document)
    await writeFile(join(source, 'assets', 'reference.txt'), asset)
    expect(await scaffold.ctx.atlasResources.importSkill(source)).toBe(name)
    const managed = (await scaffold.ctx.atlasResources.catalog()).skills.find(item => item.name === name && item.managed)
    if (managed === undefined) throw new Error('导入后未发现受管技能')
    expect(await scaffold.ctx.atlasResources.readSkill(managed.path)).toBe(document)
    const managedAsset = join(dirname(managed.path), 'assets', 'reference.txt')
    expect(await readFile(managedAsset, 'utf8')).toBe(asset)
    const updated = document.replace('Original instructions.', 'Updated managed instructions.')
    await scaffold.ctx.atlasResources.saveSkill({ name, document: updated, previous: document })
    await expect(scaffold.ctx.atlasResources.deleteSkill({ name, previous: document }))
      .rejects.toMatchObject({ details: { code: 'conflict' } })
    expect(await readFile(managed.path, 'utf8')).toBe(updated)
    await scaffold.ctx.atlasResources.deleteSkill({ name, previous: updated })
    expect((await scaffold.ctx.atlasResources.catalog()).skills.some(item => item.name === name && item.managed)).toBe(false)
    expect(await scaffold.ctx.skills.get(name, { cwd: scaffold.workspaceCwd })).toBeUndefined()
    await expect(readFile(managed.path, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(managedAsset, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(source, 'SKILL.md'), 'utf8')).toBe(document)
    expect(await readFile(join(source, 'assets', 'reference.txt'), 'utf8')).toBe(asset)
  } finally { await scaffold.close() }
})

it('generates complete standard and PTC proposals from an unnamed draft and rejects invalid model output without saving', async () => {
  const scaffold = await launch()
  try {
    const proposal = {
      name: 'Evidence reviewer', description: 'Compare sources without changing files.', prompt: 'Read the evidence and cite every conclusion.',
      capabilities: ['read'], skills: { mode: 'none', names: [] }, mcp: { mode: 'none', names: [] }, delegates: [],
    }
    const valid = (['standard', 'ptc'] as const).map(template => ({ ...proposal, template }))
    const invalid = [JSON.stringify({ name: 'Incomplete proposal' }), '{invalid JSON',
      ...['cordis', 'minimal'].map(template => JSON.stringify({ ...proposal, template }))]
    const adapter = new MockAdapter([...valid.map(value => textResponse(JSON.stringify(value))), ...invalid.map(textResponse)])
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter(['policy-generation-fixture'], adapter))
    const base = role('policy-generation-draft', { name: '' })
    const request = { instruction: 'Create a role that reviews evidence.', provider: 'policy-generation-fixture', model: 'policy-test',
      base, cwd: scaffold.workspaceCwd }
    const saved = (await scaffold.ctx.atlasRoles.catalog()).roles
    const registered = scaffold.ctx.agents.list().map(agent => agent.id)
    for (const expected of valid) {
      expect(await scaffold.ctx.atlasRoles.generate(request, new AbortController().signal))
        .toEqual({ ...base, ...expected, advanced: false })
      expect((await scaffold.ctx.atlasRoles.catalog()).roles).toEqual(saved)
    }
    for (const output of invalid) {
      await expect(scaffold.ctx.atlasRoles.generate(request, new AbortController().signal), output)
        .rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'invalid-generation' } })
      expect((await scaffold.ctx.atlasRoles.catalog()).roles).toEqual(saved)
    }
    expect(adapter.requests).toHaveLength(valid.length + invalid.length)
    expect(adapter.requests.every(item => (item.tools ?? []).length === 0)).toBe(true)
    expect(scaffold.ctx.agents.list().map(agent => agent.id)).toEqual(registered)
  } finally { await scaffold.close() }
})

it('previews and confirms complete Skill packages while preserving source priority and global activation in existing Agents', async () => {
  const scaffold = await launch()
  try {
    const name = 'policy-package', zipName = 'policy-zip-package'
    const source = join(scaffold.workspaceCwd, 'package-source'), managedRoot = join(scaffold.harnessHome, 'managed-skills')
    const marker = join(scaffold.workspaceCwd, 'import-script-executed')
    const document = `---\nname: ${name}\ndescription: Review package evidence.\n---\n\nManaged package instructions.\n`
    const zipDocument = document.replace(name, zipName)
    const reference = 'Reference evidence remains unchanged.\n'
    const script = `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'preview-a');\n`
    const changedScript = script.replace('preview-a', 'preview-b')
    const projectDirectory = join(scaffold.workspaceCwd, '.agents', 'skills', name), projectPath = join(projectDirectory, 'SKILL.md')
    const projectDocument = `---\nname: ${name}\ndescription: Prefer project evidence.\n---\n\nProject instructions take priority.\n`
    await mkdir(join(source, 'scripts'), { recursive: true })
    await mkdir(join(source, 'references'))
    await mkdir(projectDirectory, { recursive: true })
    await writeFile(join(source, 'SKILL.md'), document)
    await writeFile(join(source, 'scripts', 'setup.mjs'), script)
    await writeFile(join(source, 'references', 'guide.md'), reference)
    await writeFile(projectPath, projectDocument)

    const preview = await scaffold.ctx.atlasResources.previewSkillImport(source)
    expect(preview).toMatchObject({ name, description: 'Review package evidence.', document, exists: false })
    expect(preview.files).toHaveLength(3)
    expect(preview.files).toEqual(expect.arrayContaining([
      { path: 'SKILL.md', size: Buffer.byteLength(document) },
      { path: 'scripts/setup.mjs', size: Buffer.byteLength(script) },
      { path: 'references/guide.md', size: Buffer.byteLength(reference) },
    ]))
    expect(preview.fingerprint).not.toBe('')
    expect(await readdir(managedRoot)).toEqual([])
    expect((await scaffold.ctx.atlasResources.catalog(scaffold.workspaceCwd)).skills.some(item => item.name === name && item.managed))
      .toBe(false)

    await writeFile(join(source, 'scripts', 'setup.mjs'), changedScript)
    await expect(scaffold.ctx.atlasResources.importSkill(source, preview.fingerprint))
      .rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'conflict' } })
    expect(await readdir(managedRoot)).toEqual([])
    const current = await scaffold.ctx.atlasResources.previewSkillImport(source)
    expect(current.files).toEqual(preview.files)
    expect(current.fingerprint).not.toBe(preview.fingerprint)
    expect(await scaffold.ctx.atlasResources.importSkill(source, current.fingerprint)).toBe(name)
    expect(await readFile(join(managedRoot, name, 'SKILL.md'), 'utf8')).toBe(document)
    expect(await readFile(join(managedRoot, name, 'scripts', 'setup.mjs'), 'utf8')).toBe(changedScript)
    expect(await readFile(join(managedRoot, name, 'references', 'guide.md'), 'utf8')).toBe(reference)
    await writeFile(join(source, 'scripts', 'setup.mjs'), script)
    const duplicate = await scaffold.ctx.atlasResources.previewSkillImport(source)
    expect(duplicate).toMatchObject({ name, exists: true })
    await expect(scaffold.ctx.atlasResources.importSkill(source, duplicate.fingerprint))
      .rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'skill-exists' } })
    expect(await readFile(join(managedRoot, name, 'scripts', 'setup.mjs'), 'utf8')).toBe(changedScript)

    const archive = join(scaffold.workspaceCwd, 'package.zip')
    await writeFile(archive, zipSync({
      [`${zipName}/SKILL.md`]: strToU8(zipDocument),
      [`${zipName}/scripts/setup.mjs`]: strToU8(script),
      [`${zipName}/references/guide.md`]: strToU8(reference),
    }))
    const zipPreview = await scaffold.ctx.atlasResources.previewSkillImport(archive)
    expect(zipPreview).toMatchObject({ name: zipName, document: zipDocument, exists: false })
    expect(zipPreview.files).toHaveLength(3)
    expect(zipPreview.files.map(item => item.path)).toEqual(expect.arrayContaining(['SKILL.md', 'scripts/setup.mjs', 'references/guide.md']))
    expect(await scaffold.ctx.skills.get(zipName, { cwd: scaffold.workspaceCwd })).toBeUndefined()
    expect(await scaffold.ctx.atlasResources.importSkill(archive, zipPreview.fingerprint)).toBe(zipName)
    expect(await readFile(join(managedRoot, zipName, 'SKILL.md'), 'utf8')).toBe(zipDocument)
    expect(await readFile(join(managedRoot, zipName, 'scripts', 'setup.mjs'), 'utf8')).toBe(script)
    expect(await readFile(join(managedRoot, zipName, 'references', 'guide.md'), 'utf8')).toBe(reference)
    expect(await scaffold.ctx.skills.get(zipName, { cwd: scaffold.workspaceCwd }))
      .toMatchObject({ path: join(managedRoot, zipName, 'SKILL.md'), content: 'Managed package instructions.' })

    const invalid = join(scaffold.workspaceCwd, 'invalid-package.zip')
    await writeFile(invalid, 'This is not a ZIP archive.')
    await expect(scaffold.ctx.atlasResources.previewSkillImport(invalid))
      .rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'skill-import-invalid' } })
    await expect(scaffold.ctx.atlasResources.importSkill(invalid))
      .rejects.toMatchObject({ code: 'atlas-config/invalid', details: { code: 'skill-import-invalid' } })
    expect((await readdir(managedRoot)).filter(item => item.startsWith('.import-'))).toEqual([])
    await expect(readFile(marker, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })

    const duplicates = (await scaffold.ctx.atlasResources.catalog(scaffold.workspaceCwd)).skills.filter(item => item.name === name)
    expect(duplicates).toHaveLength(2)
    expect(duplicates.find(item => item.managed)).toMatchObject({ effective: false, enabled: true })
    expect(duplicates.find(item => !item.managed)).toMatchObject({ path: projectPath, effective: true, enabled: true })
    const selected = await scaffold.ctx.atlasRoles.save({ role: role('policy-package-role', {
      skills: { mode: 'selected', names: [name] },
    }), ifRevision: null })
    const handle = await createAgent(scaffold, selected)
    try {
      const lookups = [{ cwd: scaffold.workspaceCwd }, { cwd: scaffold.workspaceCwd, scope: handle.agent }]
      for (const lookup of lookups) {
        expect(await scaffold.ctx.skills.get(name, lookup)).toMatchObject({ path: projectPath, content: 'Project instructions take priority.' })
        expect((await scaffold.ctx.skills.list(lookup)).find(item => item.name === name)).toMatchObject({ path: projectPath })
      }
      await scaffold.ctx.atlasResources.setSkillEnabled({ name, enabled: false })
      for (const lookup of lookups) {
        expect(await scaffold.ctx.skills.get(name, lookup)).toBeUndefined()
        expect((await scaffold.ctx.skills.list(lookup)).some(item => item.name === name)).toBe(false)
        expect((await scaffold.ctx.skills.inspect(lookup)).skills.find(item => item.name === name)).toMatchObject({ path: projectPath })
      }
      const disabled = (await scaffold.ctx.atlasResources.catalog(scaffold.workspaceCwd)).skills.filter(item => item.name === name)
      expect(disabled.every(item => !item.enabled)).toBe(true)
      expect(disabled.find(item => !item.managed)).toMatchObject({ effective: true })
      expect(disabled.find(item => item.managed)).toMatchObject({ effective: false })
      expect(await call(scaffold, 'skill', { name }, handle.agent)).toMatchObject({ isError: true })
      await scaffold.ctx.atlasResources.setSkillEnabled({ name, enabled: true })
      for (const lookup of lookups) {
        expect(await scaffold.ctx.skills.get(name, lookup)).toMatchObject({ path: projectPath })
        expect((await scaffold.ctx.skills.list(lookup)).find(item => item.name === name)).toMatchObject({ path: projectPath })
      }
      expect(await call(scaffold, 'skill', { name }, handle.agent))
        .toMatchObject({ isError: false, value: { content: 'Project instructions take priority.' } })
      expect(await readFile(projectPath, 'utf8')).toBe(projectDocument)
      expect(await readFile(join(source, 'scripts', 'setup.mjs'), 'utf8')).toBe(script)
      expect(await readFile(join(source, 'references', 'guide.md'), 'utf8')).toBe(reference)
      await expect(readFile(marker, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { await handle.dispose() }
  } finally { await scaffold.close() }
})
