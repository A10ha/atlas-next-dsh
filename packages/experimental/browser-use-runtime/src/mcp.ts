/** Session-owned MCP browser processes and provider catalog activation. @module */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Schema from '@deepseek-ai/schemastery'
import { BrowserUseProviderName } from '@deepseek-ai/dsh-browser-use/brand'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import { SessionResources } from './index.ts'
import type {} from '@deepseek-ai/dsh-browser-use'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'

/** Browser launch settings shared by the MCP integrations. */
export interface BrowserMcpLaunchConfig {
  /** Launch a new isolated Chromium browser for each live Session. */
  mode: 'launch'
  /** Whether Chromium runs without a visible window; defaults to true. */
  headless: boolean
  /** Chromium executable; omission uses the upstream server's installation discovery. */
  executablePath?: string
  /** Per-call timeout override in milliseconds; omission uses the MCP client default. */
  toolCallTimeoutMs?: number
}

/** Attachment to an externally owned Chromium browser. */
export interface BrowserMcpAttachConfig {
  /** Exclusively attach one live Session to the configured browser. */
  mode: 'attach'
  /** HTTP(S) debugging URL or WS(S) browser debugging endpoint. */
  endpoint: string
  /** Per-call timeout override in milliseconds; omission uses the MCP client default. */
  toolCallTimeoutMs?: number
}

/** Fixed launch or attachment choice for one MCP browser provider. */
export type BrowserMcpConfig = BrowserMcpLaunchConfig | BrowserMcpAttachConfig

/** Validate the browser mode before the provider reserves browser use. */
export const BrowserMcpConfig: Schema<BrowserMcpAttachConfig | (Omit<BrowserMcpLaunchConfig, 'headless'> & { headless?: boolean }), BrowserMcpConfig> = Schema.union([
  Schema.object({
    mode: Schema.const('launch').required(),
    headless: Schema.boolean().default(true),
    executablePath: Schema.string().pattern(/\S/u),
    toolCallTimeoutMs: Schema.number().min(1),
  }),
  Schema.object({
    mode: Schema.const('attach').required(),
    endpoint: Schema.string().pattern(/^https?:\/\/[^\s/]+|^wss?:\/\/[^\s/]+/u).required(),
    toolCallTimeoutMs: Schema.number().min(1),
  }),
])

/**
 * Reject an invalid debugging endpoint before acquiring provider or browser resources.
 * @param config - schema-validated browser selection.
 */
export function validateBrowserMcpConfig(config: BrowserMcpConfig): void {
  if (config.mode !== 'attach') return
  let endpoint: URL
  try {
    endpoint = new URL(config.endpoint)
  } catch (error) {
    throw new Error('browser endpoint must be a valid HTTP(S) or WS(S) URL', { cause: error })
  }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(endpoint.protocol) || /\s/u.test(config.endpoint)) {
    throw new Error('browser endpoint must be a valid HTTP(S) or WS(S) URL without whitespace')
  }
}

/** Provider-owned connection options for one live Session. */
export interface SessionMcpOptions {
  /** Provider identity and MCP tool namespace. */
  name: string
  /** Whether another live Session must wait for the attached browser to be released. */
  exclusive: boolean
  /** Executable used to start the installed MCP server. */
  command: string
  /** Arguments passed directly without a shell. */
  args: string[]
  /** Explicit overrides merged into the MCP client's scrubbed child environment. */
  env?: Record<string, string>
  /** Per-call timeout override; omission retains the MCP client default. */
  toolCallTimeoutMs?: number
  /**
   * 只允许已选择能力的会话获取连接；省略时保留全部会话可用的行为。
   * @param agent 当前活动的会话所有者。
   * @returns 是否允许当前选择使用此浏览器。
   */
  acceptAgent?: (agent: Agent) => boolean
  /** 独立包在新版宿主使用的原生挂载与目录读取。 */
  runtime?: SessionMcpRuntime
}

/** 宿主版本提供的 MCP 生命周期与工具目录。 */
export interface SessionMcpRuntime {
  /** 读取当前作用域可见的工具名称，包括交给 PTC 的定义。 */
  names(agent: Agent): readonly string[]
  /** 在调用者作用域挂载连接，返回等待传输关闭的操作。 */
  mount(ctx: Context, config: McpClient.Config): Promise<() => Promise<void>>
}

interface ClientState {
  status: 'pending' | 'ready' | 'blocked'
  pending: Promise<void>
  mask?: Scope
}

interface ToolPreparation {
  beforeResolve?(prepare: (context: Parameters<Context['tools']['resolve']>[0]) => Promise<void>): () => void
}

/**
 * Await one MCP client during each future Agent's creation.
 * A busy attachment leaves that activation without browser tools; its other turns continue.
 * Calls are serialized per Session; unload closes every server before releasing registration.
 * @param ctx - provider context supplying browser use, Agents, tools, prompt assembly, and working directories.
 * @param options - provider identity, attachment exclusivity, and executable configuration.
 * @throws when the working-directory provider is absent, before browser resources are registered.
 */
export function mountSessionMcp(ctx: Context, options: SessionMcpOptions): void {
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory === undefined) throw new Error(`${options.name}: browser MCP requires a working-directory provider`)
  let resources!: SessionResources<Scope>
  const clients = new Map<Agent, ClientState>()
  const toolPrefix = `mcp__${options.name}__`
  const resourceTools = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'])
  let stopping = false
  let refreshingMasks = false

  const refreshBlockedMasks = (): void => {
    if (stopping || refreshingMasks) return
    refreshingMasks = true
    try {
      for (const [agent, state] of clients) {
        if (state.status !== 'blocked') continue
        const names = options.runtime?.names(agent) ?? ctx.tools.schemas(agent).map(tool => tool.name)
        const inherited = names.filter(name => name.startsWith(toolPrefix))
        if (inherited.length === 0) continue
        state.mask ??= createScope(ctx, agent)
        state.mask.ctx.tools.restrict({ deny: inherited })
      }
    } finally {
      refreshingMasks = false
    }
  }

  ctx.effect(function* () {
    yield ctx.browserUse.register(BrowserUseProviderName(options.name))
    resources = new SessionResources(ctx, {
      label: options.name,
      exclusive: options.exclusive,
      async open(agent, signal) {
        const scope = createScope(ctx, agent)
        let cancellation: Promise<void> | undefined
        const cancel = (): void => { cancellation = scope.dispose() }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          signal.throwIfAborted()
          scope.ctx.on('tools/execute', async (exec, next) => {
            if (!exec.name.startsWith(toolPrefix)) return next()
            if (exec.agent !== agent) {
              if (ctx.tools.get(exec.name, exec.agent) !== ctx.tools.get(exec.name, agent)) return next()
              throw new Error(`${options.name}: browser tool belongs to another Session`)
            }
            return next()
          })
          const config = McpClient.Config({
            transport: 'stdio',
            serverName: options.name,
            command: options.command,
            args: options.args,
            ...options.env === undefined ? {} : { env: options.env },
            cwd: await workingDirectory.ensure(agent, signal),
            ...options.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: options.toolCallTimeoutMs },
            failOnStartupError: true,
            reconnect: { enabled: false },
          })
          let closeClient: (() => Promise<void>) | undefined
          if (options.runtime === undefined) await scope.ctx.plugin(McpClient, config)
          else closeClient = await options.runtime.mount(scope.ctx, config)
          signal.throwIfAborted()
          return {
            value: scope,
            async close() {
              try { await closeClient?.() } finally { await scope.dispose() }
            },
          }
        } catch (error) {
          await (cancellation ?? scope.dispose())
          throw error
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      },
    })
    yield async () => {
      stopping = true
      await resources.dispose()
      await Promise.allSettled([...clients.values()].map(state => state.pending))
      clients.clear()
    }
  }, `${options.name}.sessions`)
  const activate = async (agent: Agent, signal?: AbortSignal): Promise<void> => {
    if (stopping) return
    let state = clients.get(agent)
    if (state === undefined) {
      state = { status: 'pending', pending: Promise.resolve() }
      clients.set(agent, state)
      const owned = state
      agent.ctx.effect(() => async () => {
        clients.delete(agent)
        await owned.mask?.dispose()
      }, `${options.name}.activation`)
    }
    const owned = state
    const update = async (): Promise<void> => {
      signal?.throwIfAborted()
      if (stopping || clients.get(agent) !== owned) return
      const accepted = options.acceptAgent?.(agent) ?? true
      if (accepted && owned.status === 'ready') return
      if (!accepted && owned.status === 'blocked') return
      owned.status = 'pending'
      await owned.mask?.dispose()
      delete owned.mask
      if (accepted && resources.available(agent)) {
        await resources.get(agent, signal)
        if (options.acceptAgent?.(agent) !== false) {
          owned.status = 'ready'
          return
        }
      }
      await resources.release(agent)
      owned.status = 'blocked'
      refreshBlockedMasks()
    }
    owned.pending = owned.pending.then(update, update)
    await owned.pending
  }
  ctx.on('agent/created', async ({ agent, signal }) => {
    await activate(agent, signal)
  }, { prepend: true })
  if (options.acceptAgent !== undefined) {
    ctx.on('agent-preset/recomposed', async ({ agent }) => {
      await activate(agent)
      return undefined
    })
    const tools: Context['tools'] & ToolPreparation = ctx.tools
    if (tools.beforeResolve !== undefined) {
      tools.beforeResolve(({ agent, signal }) => activate(agent, signal))
      ctx.on('agent-preset/selected', (id) => {
        const agent = ctx.agents.get(id)
        if (agent === undefined || options.acceptAgent?.(agent) !== false) return
        void activate(agent).catch((error: unknown) => {
          if (!stopping) ctx.logger.warn(`${options.name}: browser mode synchronization failed: ${String(error)}`)
        })
      })
    }
  }
  ctx.on('tools/change', refreshBlockedMasks)
  ctx.on('tools/execute', async (exec, next) => {
    const ownResource = resourceTools.has(exec.name)
      && typeof exec.arguments === 'object' && exec.arguments !== null
      && (exec.arguments as { server?: unknown }).server === options.name
    if (!exec.name.startsWith(toolPrefix) && !ownResource) return next()
    const agent = exec.agent
    if (agent === undefined || clients.get(agent)?.status !== 'ready' || options.acceptAgent?.(agent) === false) {
      throw new Error(`${options.name}: browser tool belongs to another Session`)
    }
    return resources.run(agent, exec.signal, async (_scope, combined) => {
      const original = exec.signal
      exec.signal = combined
      try {
        return await next()
      } finally {
        exec.signal = original
      }
    })
  })
  ctx.on('system-prompt/assemble', async (_assembly, { agent }, next) => {
    const assembly = await next()
    if (agent === undefined || clients.get(agent)?.status === 'ready' && options.acceptAgent?.(agent) !== false) return assembly
    return { ...assembly, sections: assembly.sections.filter(section => section.name !== `mcp:${options.name}`) }
  })
}
