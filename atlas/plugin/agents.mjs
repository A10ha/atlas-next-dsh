import * as client from '@deepseek-ai/dsh-mcp-client'
import Schema from '@deepseek-ai/schemastery'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { Config as AgentConfig, applyStandalone, inject as domainInject, stockRolePrefix } from './agents-domain.js'
import { TYPERT } from './agents.typert.js'

export const Config = Schema.intersect([AgentConfig, Schema.object({ browserMode: Schema.boolean().default(true) })])
export const inject = [...domainInject, 'typert', 'configEditor', 'atlasPurge']

const mcpHosts = new WeakMap()

/** 新版实例公开状态、注册身份与关闭结果，由会话作用域持有。 */
function mountMcp(ctx, config, publication) {
  let host = mcpHosts.get(ctx)
  if (host === undefined) {
    // 宿主已有全局 MCP 管理器，只隔离 Host 服务名，保留当前工具和资源作用域。
    host = new client.McpClientHost(ctx.isolate('mcpClientHost'))
    mcpHosts.set(ctx, host)
  }
  // 检查仍在独立作用域挂载，以读取经过原生名称转换的工具及说明。
  const options = host.validate({ ...config, ...(publication === undefined ? { reconnect: { enabled: false } } : {}) }, ['atlas-mcp', config.serverName])
  const instance = host.mount(options)
  let native
  let failed = false
  let stopped = false
  let disposing
  const ready = instance.ready.then(status => {
    native = status
    return {}
  }, () => {
    failed = true
    return { error: new Error('MCP connection failed') }
  })
  return {
    ready,
    snapshot() {
      const state = native?.current().state
      const status = stopped ? 'stopped' : state === 'connected' || state === 'reconnecting' ? state :
        failed || state === 'failed' || state === 'waiting-credentials' || state === 'waiting-authorization' || state === 'closed' ? 'failed' : 'connecting'
      const tools = native === undefined || stopped ? [] : ctx.tools.registrations.getAll(scopeOf(ctx))
        .filter(tool => native.registers(tool)).map(({ name, description }) => ({ name, description }))
      return { status, tools, ...(status === 'failed' ? { error: 'MCP connection failed' } : {}) }
    },
    subscribe(listener) {
      let active = true
      let stop
      void ready.then(() => {
        if (active) stop = native?.onChange(listener)
      })
      return () => { active = false; stop?.() }
    },
    dispose() {
      return disposing ??= instance.dispose().then(result => {
        if (result !== undefined && (!result.closeConfirmed || result.cleanupError !== undefined)) {
          throw new Error('MCP connection cleanup was not confirmed')
        }
        stopped = true
      })
    },
  }
}

/** 在原版 Host 用原生 MCP 插件持有注册及传输。 */
function connectMcp(ctx, config, publication) {
  if (typeof client.McpClientHost === 'function') return mountMcp(ctx, config, publication)
  const fiber = ctx.plugin(client, { ...config, ...(publication === undefined ? { reconnect: { enabled: false } } : {}) })
  const prefix = `mcp__${config.serverName}__`
  let stopped = false
  let failed = false
  let disposing
  const ready = fiber.await().then(() => ({}), () => {
    failed = true
    return { error: new Error('MCP connection failed') }
  })
  return {
    ready,
    snapshot() {
      const native = client.connectionStatusOf(fiber)?.current()
      const status = stopped ? 'stopped' : failed || native?.state === 'failed' || native?.state === 'waiting-credentials' || native?.state === 'closed' ? 'failed' :
        native?.state === 'connected' || native?.state === 'reconnecting' ? native.state : 'connecting'
      const tools = ctx.tools.definitions(scopeOf(ctx)).filter(tool => tool.name.startsWith(prefix))
        .map(({ name, description }) => ({ name, description }))
      return { status, tools, ...(status === 'failed' ? { error: 'MCP connection failed' } : {}) }
    },
    subscribe(listener) {
      let stop = client.connectionStatusOf(fiber)?.onChange(listener)
      let active = true
      if (stop === undefined) void ready.then(() => {
        if (active) stop = client.connectionStatusOf(fiber)?.onChange(listener)
      })
      return () => { active = false; stop?.() }
    },
    dispose() {
      return disposing ??= (async () => {
        await fiber.dispose()
        while (fiber.inertia !== undefined) await fiber.inertia
        const closure = client.connectionStatusOf(fiber)?.closure()
        if (closure !== undefined && (!closure.closeConfirmed || closure.cleanupError !== undefined)) {
          throw new Error('MCP connection cleanup was not confirmed')
        }
        stopped = true
      })()
    },
  }
}

/** 装配原版支持的角色、资源和自注册接口。 */
export async function apply(ctx, { browserMode, ...config }) {
  const browser = ctx.configEditor.entries().find(entry => entry.options.id === 'atlas-browser')
  const builtInModes = []
  if (browserMode && browser?.options.disabled !== true && typeof ctx.tools.beforeResolve === 'function') builtInModes.push('browser')
  if (ctx.atlasPurge.available() && typeof ctx.tools.restrictAtlasMcp === 'function') builtInModes.push('purge')
  await applyStandalone(ctx, config, {
    rolePrefix: stockRolePrefix, compaction: '@atlas-next/dsh-atlas/memory-compaction',
    resourceBinding: '@atlas-next/dsh-atlas/role-binding',
    purgeBinding: '@atlas-next/dsh-atlas/purge-binding',
    fileTools: '@atlas-next/dsh-atlas/reviewed-fs',
    builtInModes,
    stockHost: true,
  }, connectMcp)
  ctx.effect(() => ctx.typert.register(TYPERT), 'atlas-agents: remote')
}
