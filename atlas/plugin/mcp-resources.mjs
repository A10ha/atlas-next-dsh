import McpResourceRuntime from '@deepseek-ai/dsh-mcp-resources'

/** 为原版 MCP 资源发现和资源调用提供与工具声明一致的角色权限。 */
class AtlasMcpResources extends McpResourceRuntime {
  atlasVisibleServers(scope) {
    const tools = this.selfCtx.tools
    if (!tools.hasMcpPolicy?.(scope)) return [...this.layers.merge(scope, layer => layer.servers).keys()].sort()
    const servers = new Set(this.layers.chainLayers(scope).flatMap(layer => [...layer.servers.keys()]))
    return [...servers].filter(name => tools.allowsMcpServer(name, scope)).sort()
  }

  request(server, request, exec) {
    if (this.selfCtx.tools.hasMcpPolicy?.(exec.agent) && !this.atlasVisibleServers(exec.agent).includes(server)) {
      throw new Error(`MCP resource server "${server}" is unavailable in this agent's scope`)
    }
    return super.request(server, request, exec)
  }
}

export const inject = ['configEditor']

/** 等待被停用的原版注册表释放后再发布替代服务。 */
export async function apply(ctx) {
  const original = ctx.configEditor.entries().find(entry => entry.options.id === 'mcp-resources')
  if (original !== undefined && !original.disabled) return
  await original?.fiber?.await()
  await ctx.plugin(AtlasMcpResources)
}
