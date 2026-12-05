import { existsSync } from 'node:fs'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import BrowserUse from '@deepseek-ai/dsh-browser-use'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import Agents from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Tools, { defineTool } from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import * as ToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import Llm, { ToolCallId } from '@deepseek-ai/dsh-llm'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import Skills from '@deepseek-ai/dsh-skill'
import McpResources from '@deepseek-ai/dsh-mcp-resources'
import { brandString } from '@deepseek-ai/dsh-brand'
import { AtlasResources } from '@deepseek-ai/dsh-atlas-agents/src/resources.ts'
import { Config as ResourcesConfig } from '@deepseek-ai/dsh-atlas-agents/src/config.ts'
import * as RoleBinding from '@deepseek-ai/dsh-atlas-agents/src/binding.ts'
import { initialRoles } from '@deepseek-ai/dsh-atlas-agents/src/templates.ts'
import type { RoleId } from '@deepseek-ai/dsh-atlas-agents/types'
import * as Browser from '../src/index.ts'

const executablePath = [
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(path => existsSync(path))
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  const settled = await Promise.allSettled(cleanups.splice(0).reverse().map(close => close()))
  const failed: unknown[] = []
  for (const result of settled) if (result.status === 'rejected') failed.push(result.reason)
  if (failed.length > 0) throw new AggregateError(failed, 'browser composition cleanup failed')
})

async function load(builtIn: boolean | null = true, browserEnabled = true) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'atlas-browser-')))
  const ctx = new Context()
  // 外部角色服务只提供来源选择，资源限制、原生预设与浏览器使用真实实现。
  class RoleSource extends Service {
    constructor(context: Context) { super(context, 'atlasRoles') }
    isBuiltInMode(id: string): boolean { return builtIn === true && id === 'browser' }
  }
  cleanups.push(async () => { try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) } })
  const modules = new Map<string, object>([
    ['browserUse', BrowserUse], ['agentPresets', AgentPresets], ['agents', Agents], ['loop', AgentLoop],
    ['sessions', Sessions], ['projections', Projections], ['tools', Tools], ['prompt', SystemPrompt],
    ['fs', LocalFileSystem], ['workingDirectory', WorkingDirectory], ['executor', ToolExecutor], ['llm', Llm],
    ['storage', Storage], ['storageJson', StorageJson], ['storageDomain', StorageDomain],
    ['credentials', Credentials], ['skills', Skills], ['mcpResources', McpResources],
    ['resources', { Config: ResourcesConfig, inject: AtlasResources.inject,
      async apply(context: Context, config: ReturnType<typeof ResourcesConfig>) { await context.plugin(AtlasResources, config) } }],
    ['resourceBinding', RoleBinding],
  ])
  if (builtIn !== null) modules.set('roleSource', RoleSource)
  if (browserEnabled) modules.set('browser', Browser)
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([...modules.keys()].filter(name => name !== 'resourceBinding').map(name => ({ id: name, name: `cordis:${name}`,
    config: name === 'loop' ? { agents: [] } : name === 'agentPresets' ? { default: 'general' }
      : name === 'browser' ? { headless: true, executablePath, toolCallTimeoutMs: 10000 }
        : name === 'storageJson' ? { root: join(root, 'data') }
          : name === 'storageDomain' ? { backend: 'json' }
            : name === 'credentials' ? { path: join(root, 'credentials.yml'), dshHome: root, watch: false }
              : name === 'resources' ? { managedSkillDirectory: join(root, 'skills'), discovery: { scanHome: root } } : {} }))))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  for (const [name, module] of modules) ctx.loader.builtins[name] = module
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const id of ['general', 'browser']) {
    const role = { ...initialRoles()[0], id: brandString<RoleId>(id), skills: { mode: 'none' as const, names: [] } }
    const dispose = await ctx.agentPresets.register({ id, plugins: [{ name: 'cordis:resourceBinding', config: { role } }] })
    ctx.effect(() => dispose)
  }
  const browser = [...ctx.loader.entries()].find(entry => entry.options.id === 'browser')?.fiber
  return { ctx, root, browser }
}

async function page() {
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(`<title>${request.url}</title><h1>Atlas isolated browser fixture</h1>`)
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  cleanups.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error) reject(error); else resolve() })
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('browser fixture has no TCP address')
  return `http://127.0.0.1:${address.port}`
}

function call(ctx: Context, agent: Agent, operation: string, args: Record<string, unknown>) {
  return executeToolFixture(ctx, { agent, name: `mcp__playwright-mcp__${operation}`, arguments: args,
    callId: ToolCallId(operation), signal: new AbortController().signal })
}

it.skipIf(executablePath === undefined)('uses the actual mounted preset and isolated native Chromium in a Loader composition', async () => {
  const { ctx, root, browser } = await load()
  const origin = await page()
  const background = await ctx.agents.create({ sessionId: SessionId('background'), meta: { cwd: root, agentPreset: 'browser' },
    setup: async (inner) => { await ctx.agentPresets.mount(inner, 'general') } })
  expect(ctx.agentPresets.composedPreset(background.agent.ctx)).toBe('general')
  expect(ctx.tools.schemas(background.agent).some(tool => tool.name.startsWith('mcp__playwright-mcp__'))).toBe(false)
  const first = await ctx.agents.create({ sessionId: SessionId('first'), meta: { cwd: root },
    setup: async (inner) => { await ctx.agentPresets.mount(inner, 'browser') } })
  const second = await ctx.agents.create({ sessionId: SessionId('second'), meta: { cwd: root },
    setup: async (inner) => { await ctx.agentPresets.mount(inner, 'browser') } })
  expect((await call(ctx, first.agent, 'browser_navigate', { url: `${origin}/first` })).isError).toBe(false)
  expect((await call(ctx, second.agent, 'browser_navigate', { url: `${origin}/second` })).isError).toBe(false)
  const firstTabs = await call(ctx, first.agent, 'browser_tabs', { action: 'list' })
  const secondTabs = await call(ctx, second.agent, 'browser_tabs', { action: 'list' })
  expect(JSON.stringify(firstTabs.content)).toContain('/first')
  expect(JSON.stringify(firstTabs.content)).not.toContain('/second')
  expect(JSON.stringify(secondTabs.content)).toContain('/second')
  expect(JSON.stringify(secondTabs.content)).not.toContain('/first')
  await ctx.agentPresets.select(first.agent, 'general')
  expect(ctx.tools.schemas(first.agent).some(tool => tool.name.startsWith('mcp__playwright-mcp__'))).toBe(false)
  expect((await call(ctx, first.agent, 'browser_tabs', { action: 'list' })).isError).toBe(true)
  await ctx.agentPresets.select(first.agent, 'browser')
  const reopened = await call(ctx, first.agent, 'browser_tabs', { action: 'list' })
  expect(reopened.isError).toBe(false)
  expect(JSON.stringify(reopened.content)).not.toContain('/first')
  await first.dispose()
  const resumed = await ctx.agents.create({ sessionId: SessionId('first'), meta: { cwd: root },
    setup: async (inner) => { await ctx.agentPresets.mount(inner, 'browser') } })
  expect((await call(ctx, resumed.agent, 'browser_tabs', { action: 'list' })).isError).toBe(false)
  await browser!.dispose()
  expect(ctx.browserUse.providerName).toBeUndefined()
  expect(ctx.tools.schemas(resumed.agent).some(tool => tool.name.startsWith('mcp__playwright-mcp__'))).toBe(false)
}, 60000)

it('validates isolated launch settings without exposing attachment configuration', () => {
  expect(Browser.Config({})).toEqual({ headless: true })
  expect(Browser.Config({ headless: false, executablePath: '/chromium', toolCallTimeoutMs: 123 })).toEqual({
    headless: false, executablePath: '/chromium', toolCallTimeoutMs: 123,
  })
  expect(() => Browser.Config({ toolCallTimeoutMs: 0 })).toThrow()
  expect(() => Browser.Config({ executablePath: '' })).toThrow()
})

it('does not grant browser tools to an existing user role with the same preset id', async () => {
  const { ctx, root } = await load(false)
  const user = await ctx.agents.create({ sessionId: SessionId('user-browser'), meta: { cwd: root, agentPreset: 'browser' },
    setup: async (inner) => { await ctx.agentPresets.mount(inner, 'browser') } })
  expect(ctx.agentPresets.composedPreset(user.agent.ctx)).toBe('browser')
  expect(ctx.tools.schemas(user.agent).some(tool => tool.name.startsWith('mcp__playwright-mcp__'))).toBe(false)
  expect((await call(ctx, user.agent, 'browser_tabs', { action: 'list' })).isError).toBe(true)
})

it.each([true, false, null])('keeps native browser resources separate from managed external MCP selection (source=%s)', async (source) => {
  const { ctx, root } = await load(source, false)
  const native = ctx.mcpResources.register('playwright-mcp', { request: async () => ({ resources: [{ uri: 'fixture://browser' }] }) })
  const foreign = ctx.mcpResources.register('foreign', { request: async () => ({ resources: [{ uri: 'fixture://foreign' }] }) })
  ctx.effect(() => native)
  ctx.effect(() => foreign)
  ctx.tools.register(defineTool({ name: 'mcp__foreign__read', description: 'Read the synthetic foreign fixture.', parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] }, execute: async () => 'foreign' }))
  const active = await ctx.agents.create({ sessionId: SessionId('resource-browser'), meta: { cwd: root },
    setup: async (inner) => { await ctx.agentPresets.mount(inner, 'browser') } })
  const resource = (server: string) => executeToolFixture(ctx, { agent: active.agent, name: 'list_mcp_resources', arguments: { server },
    callId: ToolCallId(`resource-${server}`), signal: new AbortController().signal })
  expect((await resource('playwright-mcp')).isError).toBe(source !== true)
  expect((await resource('foreign')).isError).toBe(true)
  expect(ctx.tools.schemas(active.agent).some(tool => tool.name === 'mcp__foreign__read')).toBe(false)
  expect((await executeToolFixture(ctx, { agent: active.agent, name: 'mcp__foreign__read', arguments: {},
    callId: ToolCallId('foreign'), signal: new AbortController().signal })).isError).toBe(true)
})
