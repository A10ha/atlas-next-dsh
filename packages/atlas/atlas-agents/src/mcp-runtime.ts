/** 角色资源依赖的连接启动、状态及释放接口。 @module */
import type { Context } from '@deepseek-ai/cordis'
import * as mcp from '@deepseek-ai/dsh-mcp-client'
import type { Config } from '@deepseek-ai/dsh-mcp-client'
import type {} from '@deepseek-ai/dsh-mcp-resources'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Atlas 在各宿主消费相同的原生连接状态及生命周期。 */
export interface AtlasMcpConnection {
  /** 首次连接结束后结算，失败携带诊断。 */
  readonly ready: Promise<{ error?: unknown }>
  /** @returns 当前连接状态及已经注册的工具。 */
  snapshot(): {
    readonly status: 'connecting' | 'connected' | 'reconnecting' | 'failed' | 'stopped'
    readonly error?: string
    readonly tools: readonly { readonly name: string; readonly description: string }[]
  }
  /** @param listener 连接状态变更时调用。 @returns 释放订阅的操作。 */
  subscribe(listener: () => void): () => void
  /** @returns 当前连接和所属注册已释放。 */
  dispose(): Promise<void>
}

/** 在角色或隔离测试作用域启动原生 MCP。 */
export type ConnectAtlasMcp = (ctx: Context, config: Config, publication?: {
  id: string
  available(): boolean
}) => AtlasMcpConnection

// 保留模块对象，原版发行版通过自己的插件入口装配连接。
const nativeMcp: typeof mcp = mcp

/**
 * 使用 Atlas 应用的原始连接提供方。
 * @param ctx 角色或握手检查的作用域。
 * @param config 已配置的连接。
 * @param publication 角色连接的注册标识和可用条件，握手检查时省略。
 * @returns 带状态订阅和释放操作的连接。
 */
export const connectForkMcp: ConnectAtlasMcp = (ctx, config, publication) => {
  const handle = nativeMcp.startConnection(ctx, config, nativeMcp.resolveReconnectPolicy(
    publication === undefined ? { enabled: false } : undefined, `atlas-mcp:${config.serverName}`))
  if (publication === undefined) return handle
  const removeResources = ctx.mcpResources.register(config.serverName, {
    request: (request, exec) => publication.available() ? handle.resources.request(request, exec) :
      Promise.reject(new Error('MCP service is unavailable')),
  })
  const removeInstructions = ctx.systemPrompt.section({ name: `atlas-mcp:${publication.id}`,
    order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'), interpolate: false,
    text: () => publication.available() ? handle.instructions() : '' })
  let disposing: Promise<void> | undefined
  const dispose = () => disposing ??= (async () => {
    removeResources()
    removeInstructions()
    await handle.dispose()
  })()
  return { ready: handle.ready, snapshot: () => handle.snapshot(), subscribe: listener => handle.subscribe(listener), dispose }
}
