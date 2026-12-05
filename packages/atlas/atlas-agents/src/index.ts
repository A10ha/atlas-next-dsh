/**
 * 角色与资源管理沿用原生会话、工具与存储。
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { AtlasResources } from './resources.ts'
import { AtlasRoles, type RoleDeployment } from './roles.ts'
import { AtlasSuggestions } from './suggestions.ts'
import type { ConnectAtlasMcp } from './mcp-runtime.ts'
export type * from './types.ts'
export type { AtlasRoles } from './roles.ts'
export type { AtlasResources } from './resources.ts'
export type { AtlasSuggestions } from './suggestions.ts'
export { Config } from './config.ts'
export { stockRolePrefix } from './templates.ts'
import type { Config } from './config.ts'

/** 插件提供资源与角色两个独立业务服务。 */
export const name = 'atlas-agents'
/** 基础存储与执行设施由 profile 提供。 */
export const inject = ['storageDomain', 'agentPresets', 'agents', 'skills', 'tools', 'credentials', 'workingDirectory', 'systemPrompt', 'mcpResources', 'sessions', 'settings']
/**
 * 注册两个生命周期独立的业务服务。
 * @param ctx 原生插件上下文。
 * @param config 部署路径和操作上限。
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  await ctx.plugin(AtlasResources, config)
  await ctx.plugin(AtlasRoles, config)
  await ctx.plugin(AtlasSuggestions, config)
}

/** 从独立 bundle 注册角色与资源。
 * @param ctx 提供原生预设和工具注册的上下文。
 * @param config 部署路径与操作上限。
 * @param deployment 实际可用的预设插件入口。
 * @param connectMcp 目标宿主的 MCP 生命周期。
 */
export async function applyStandalone(
  ctx: Context, config: Config, deployment: RoleDeployment, connectMcp: ConnectAtlasMcp,
): Promise<void> {
  class Resources extends AtlasResources {
    constructor(owner: Context, config: Config) { super(owner, config, connectMcp, true) }
  }
  class Roles extends AtlasRoles {
    constructor(owner: Context, config: Config) { super(owner, config, deployment) }
  }
  await ctx.plugin(Resources, config)
  await ctx.plugin(Roles, config)
  await ctx.plugin(AtlasSuggestions, config)
}
