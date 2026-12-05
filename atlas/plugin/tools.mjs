import ToolsService from '@deepseek-ai/dsh-tools'
import { scopeChainOf, scopeOf } from '@deepseek-ai/dsh-scope'

const resourceTools = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'])
const resourceSection = 'mcp-resource-servers'

/** 先等待 Atlas 资源与当前会话同步，再使用原版工具准入。 */
class AtlasTools extends ToolsService {
  preparers = new Set()
  mcpPolicies = new Map()

  constructor(ctx) {
    super(ctx)
    this.owner = ctx
    ctx.on('system-prompt/assemble', async (_assembly, { scope }, next) => {
      const result = await next()
      if (!this.hasMcpPolicy(scope)) return result
      const names = ctx.get('mcpResources')?.atlasVisibleServers?.(scope) ?? []
      const allowed = new Set(names.map(name => `mcp:${name}`))
      return { ...result, sections: result.sections.flatMap(section => {
        if (section.retire === true) return [section]
        const withdraw = () => typeof this.getAll === 'function' ? [{ ...section, text: '' }] : []
        if (section.name === resourceSection) return names.length === 0 ? withdraw() : [{
          ...section,
          text: `## MCP resource servers\n\nUse list_mcp_resources, list_mcp_resource_templates, or read_mcp_resource with one of these names as the server argument: ${JSON.stringify(names)}.`,
        }]
        // 新版沿用未提交更新的旧提示，空文本显式撤销已提交的内容。
        return section.name.startsWith('mcp:') && !allowed.has(section.name) ? withdraw() : [section]
      }) }
    })
  }

  register(definition, options) {
    if (typeof this.getAll !== 'function' || options?.when === undefined) return super.register(definition, options)
    // 新版注册表按查看者读取包含的定义，只有已发布的 Agent 可以满足旧版条件。
    const visible = scope => this.owner.get('agents')?.list().includes(scope) === true && options.when({ agent: scope })
    return this.include({
      get: (name, scope) => name === definition.name && visible(scope) ? definition : undefined,
      getAll: scope => visible(scope) ? [definition] : [],
    })
  }

  restrictAtlasMcp(allowsServer, allowsTool) {
    const scope = scopeOf(this.ctx)
    if (scope === undefined) throw new Error('Atlas MCP restrictions require an Agent scope')
    const policy = { allowsServer, allowsTool }
    return this.ctx.effect(() => {
      if (this.mcpPolicies.has(scope)) throw new Error('Atlas MCP policy already registered')
      this.mcpPolicies.set(scope, policy)
      return () => { this.mcpPolicies.delete(scope) }
    }, 'Atlas MCP role visibility')
  }

  hasMcpPolicy(scope) {
    return scopeChainOf(scope).some(key => this.mcpPolicies.has(key))
  }

  allowsMcpServer(name, scope) {
    return scopeChainOf(scope).every(key => this.mcpPolicies.get(key)?.allowsServer(name) !== false)
  }

  allowsScopedTool(name, definition, scope, keys, policies) {
    if (resourceTools.has(name)) return (this.owner.get('mcpResources')?.atlasVisibleServers?.(scope).length ?? 0) > 0
    if (!name.startsWith('mcp__')) return true
    return policies.every(policy => policy.allowsTool(name)) && keys.some(key => this.layers.peek(key)?.tools.get(name) === definition)
  }

  // 新版原生及 PTC 根注册表分别读取完整目录和单项定义，两条路径使用同一权限。
  visible(scope) {
    const candidates = super.visible(scope)
    const keys = scopeChainOf(scope)
    const policies = keys.map(key => this.mcpPolicies?.get(key)).filter(Boolean)
    if (policies.length === 0) return candidates
    for (const [name, candidate] of candidates) {
      // 保留允许的作用域内冲突，供原版注册表报告配置错误。
      const definitions = candidate.definitions ?? [candidate]
      if (!definitions.some(definition => this.allowsScopedTool(name, definition, scope, keys, policies))) candidates.delete(name)
    }
    return candidates
  }

  registered(name, scope) {
    const definition = super.registered(name, scope)
    if (definition === undefined) return undefined
    const keys = scopeChainOf(scope)
    const policies = keys.map(key => this.mcpPolicies?.get(key)).filter(Boolean)
    return policies.length === 0 || this.allowsScopedTool(name, definition, scope, keys, policies) ? definition : undefined
  }

  // 原版 rc.5 的静态 restrict 无法覆盖晚注册的名称，复用同一个实际准入视图。
  view(scope) {
    const view = super.view(scope)
    const keys = scopeChainOf(scope)
    const policies = keys.map(key => this.mcpPolicies?.get(key)).filter(Boolean)
    if (policies.length === 0) return view
    for (const [name, registration] of view.registrations) {
      if (!this.allowsScopedTool(name, registration, scope, keys, policies)) {
        view.visible.delete(name)
        view.registrations.delete(name)
      }
    }
    return view
  }

  beforeResolve(prepare) {
    const registration = { prepare, scope: scopeOf(this.ctx) }
    return this.ctx.effect(() => {
      this.preparers.add(registration)
      return () => { this.preparers.delete(registration) }
    }, 'Atlas tools preparation')
  }

  async resolve(context) {
    const { agent, signal } = context
    const chain = scopeChainOf(scopeOf(agent.ctx))
    for (const { prepare, scope } of this.preparers) {
      if (scope !== undefined && !chain.includes(scope)) continue
      signal.throwIfAborted()
      const cancelled = Promise.withResolvers()
      const abort = () => { cancelled.reject(signal.reason) }
      signal.addEventListener('abort', abort, { once: true })
      try { await Promise.race([prepare(context), cancelled.promise]) }
      finally { signal.removeEventListener('abort', abort) }
    }
    return super.resolve(context)
  }
}

export const inject = ['configEditor']

/** 配置档显式选择原版工具注册表时保留原实现。 */
export async function apply(ctx) {
  const original = ctx.configEditor.entries().find(entry => entry.options.id === 'tools')
  if (original !== undefined && !original.disabled) return
  // Loader 同批更新各行，必须等待原版服务及其消费者结束释放。
  await original?.fiber?.await()
  await ctx.plugin(AtlasTools)
}
