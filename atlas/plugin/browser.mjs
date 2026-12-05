import BrowserService from '@deepseek-ai/dsh-browser-use'
import * as McpClient from '@deepseek-ai/dsh-mcp-client'
import { scopeOf, scopeTarget } from '@deepseek-ai/dsh-scope'
import * as implementation from '../../packages/atlas/atlas-browser/src/index.ts'

export const Config = implementation.Config
export const inject = ['atlasRoles', 'agentPresets', 'agents', 'tools', 'systemPrompt', 'workingDirectory']

/** 在新版原版提交浏览器预设前等待原生连接装配，并保留精确的回退代际。 */
function prepareBrowserSelection(ctx) {
  const service = ctx.agentPresets[Symbol.for('cordis.original')] ?? ctx.agentPresets
  const original = service.recompose
  const own = Object.getOwnPropertyDescriptor(service, 'recompose')
  const recompose = async function (agentCtx, id) {
    const agent = scopeOf(agentCtx)
    const previous = this.generationFor(agentCtx)
    if (agent === undefined || ctx.agents.get(agent.id) !== agent ||
      (id !== 'browser' && previous?.mount.presetId !== 'browser')) return original.call(this, agentCtx, id)
    const recomposed = () => ctx.serial(scopeTarget(agent, agent), 'agent-preset/recomposed', { agent })
    if (previous !== undefined) previous.users++
    try {
      const result = await original.call(this, agentCtx, id)
      try { await recomposed() }
      catch (error) {
        if (previous !== undefined) {
          try {
            await this.bind(agentCtx, previous)
            await recomposed()
          } catch (rollback) { throw new AggregateError([error, rollback], 'Browser preset rollback failed') }
        }
        throw error
      }
      return result
    } finally {
      if (previous !== undefined) { previous.users--; await this.collect(previous) }
    }
  }
  ctx.effect(() => {
    Object.defineProperty(service, 'recompose', { value: recompose, configurable: true, writable: true })
    return () => {
      if (service.recompose !== recompose) return
      if (own === undefined) delete service.recompose
      else Object.defineProperty(service, 'recompose', own)
    }
  })
}

/** 在未组合浏览器服务的原版 profile 激活已安装的同版本服务。 */
export async function apply(ctx, config) {
  if (!ctx.atlasRoles.isBuiltInMode('browser')) return
  if (ctx.get('browserUse') === undefined) await ctx.plugin(BrowserService)
  const runtime = typeof McpClient.McpClientHost !== 'function' ? undefined : {
    names: agent => ctx.tools.registrations.getAll(agent).map(tool => tool.name),
    async mount(owner, settings) {
      const host = new McpClient.McpClientHost(owner.isolate('mcpClientHost'))
      const instance = host.mount(host.validate(settings, ['atlas-browser']))
      await instance.ready
      return async () => {
        const result = await instance.dispose()
        if (result !== undefined && (!result.closeConfirmed || result.cleanupError !== undefined)) {
          throw new Error('Browser MCP connection cleanup was not confirmed')
        }
      }
    },
  }
  await ctx.plugin({ inject: implementation.inject, apply: (scope) => { implementation.apply(scope, config, 'atlas-playwright-mcp', runtime) } })
  if (runtime !== undefined) prepareBrowserSelection(ctx)
}
