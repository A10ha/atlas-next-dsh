/**
 * 将单个预设代际的角色资源绑定到其 Agent。
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Role } from './types.ts'
import type {} from './roles.ts'

/** 独立插件在原版工具快照前完成作用域准备。 */
export interface ToolPreparation {
  /** 注册随调用作用域释放的准备回调。 */
  beforeResolve?(prepare: (context: Parameters<Context['tools']['resolve']>[0]) => Promise<void>): () => void
  /** 同步约束原版 Host 的 MCP 声明和调用。 */
  restrictAtlasMcp?(allowsServer: (name: string) => boolean, allowsTool: (name: string) => boolean): () => void
}

/** 当前插件依赖统一资源拥有者。 */
export const inject = ['atlasResources', 'tools']
/**
 * 注册随预设释放的 Agent 创建监听器。
 * @param ctx 预设作用域。
 * @param config 已经由角色服务验证的配置。
 */
export function apply(ctx: Context, config: { role: Role }): void {
  const checked = new WeakSet<Agent>()
  const tools: Context['tools'] & ToolPreparation = ctx.tools
  ctx.on('agent/created', async ({ agent }) => { await ctx.atlasResources.bind(agent, config.role); return undefined })
  tools.beforeResolve?.(({ agent }) => ctx.atlasResources.bind(agent, config.role))
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    if (!checked.has(agent)) {
      await ctx.atlasResources.assertAvailable(agent, config.role)
      checked.add(agent)
    }
    return next()
  })
  ctx.on('agent-preset/recomposed', async ({ agent }) => { await ctx.atlasResources.bind(agent, config.role); return undefined })
}
