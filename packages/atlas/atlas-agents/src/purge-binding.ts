/** 仅源码内置 Purge 预设声明当前 Agent 的模式选择资格。 @module */
import type { Context } from '@deepseek-ai/cordis'
import type {} from './purge.ts'

/** 预设局部模式绑定。 */
export const name = 'atlas-purge-binding'
/** 全局模式服务拥有会话记录及恢复。 */
export const inject = ['atlasPurge']

/**
 * 跟随原生预设的创建和重组；不改变其他会话。
 * @param ctx 当前预设的作用域。
 */
export function apply(ctx: Context): void {
  ctx.on('agent/created', ({ agent, source }) => {
    ctx.atlasPurge.bindAgent(agent, ctx, source === 'startup')
    return undefined
  })
  ctx.on('agent-preset/recomposed', ({ agent }) => {
    ctx.atlasPurge.bindAgent(agent, ctx, false)
    return undefined
  })
}
