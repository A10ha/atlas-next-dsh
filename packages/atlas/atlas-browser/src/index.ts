/**
 * 浏览器工作模式复用原生 Playwright 的会话隔离与生命周期。
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { mountPlaywrightMcp, type SessionMcpRuntime } from '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-atlas-agents'

/** 隔离 Chromium 的启动配置，不提供个人浏览器接管。 */
export interface Config {
  /** 是否隐藏独立 Chromium 窗口。 */
  headless: boolean
  /** 可选的 Chromium 可执行文件；省略时由原生提供方发现。 */
  executablePath?: string
  /** 可选的单次工具调用超时，单位毫秒。 */
  toolCallTimeoutMs?: number
}

/** 校验启动选项，期限与路径沿用原生提供方的含义。 */
export const Config: Schema<Omit<Config, 'headless'> & { headless?: boolean }, Config> = Schema.object({
  headless: Schema.boolean().default(true),
  executablePath: Schema.string().pattern(/\S/u),
  toolCallTimeoutMs: Schema.number().min(1),
})

/** Atlas 浏览器模式插件标识。 */
export const name = 'atlas-browser'

/** 预设归属、工具和浏览器资源由原生服务持有。 */
export const inject = ['atlasRoles', 'agentPresets', 'browserUse', 'agents', 'tools', 'systemPrompt', 'workingDirectory']

/**
 * 仅为实际挂载浏览器预设的会话提供隔离浏览器工具。
 * @param ctx 原生预设、浏览器和工具服务上下文。
 * @param config 已校验的隔离启动选项。
 * @param serverName 当前发行形态持有的 MCP 注册名称。
 * @param runtime 独立包目标宿主提供的浏览器 MCP 生命周期。
 */
export function apply(ctx: Context, config: Config, serverName?: string, runtime?: SessionMcpRuntime): void {
  mountPlaywrightMcp(ctx, {
    mode: 'launch', headless: config.headless,
    ...config.executablePath === undefined ? {} : { executablePath: config.executablePath },
    ...config.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: config.toolCallTimeoutMs },
  }, agent => ctx.agentPresets.composedPreset(agent.ctx) === 'browser' && ctx.atlasRoles.isBuiltInMode('browser'), serverName, runtime)
}
