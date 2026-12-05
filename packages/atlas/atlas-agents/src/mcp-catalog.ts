/** MCP 官方目录仅生成可审阅的配置，不安装包或挂载服务。 @module */
import { z } from 'zod'
import { CatalogHttp, publicCatalogUrl } from './catalog-http.ts'
import type { DiscoveryConfig } from './config.ts'
import type { McpCatalogItem, McpCatalogPage, McpServer } from './types.ts'

const input = z.object({ name: z.string().optional(), value: z.string().optional(), default: z.string().optional(),
  isRequired: z.boolean().optional(), isSecret: z.boolean().optional(), type: z.string().optional() })
const remote = z.object({ type: z.string(), url: z.string(), headers: z.array(input).optional() })
const packageSchema = z.object({ registryType: z.string(), identifier: z.string(), version: z.string().optional(),
  transport: z.object({ type: z.string() }).optional(), environmentVariables: z.array(input).optional(),
  runtimeArguments: z.array(input).optional(), packageArguments: z.array(input).optional() })
const server = z.object({ name: z.string(), title: z.string().optional(), description: z.string().optional(), version: z.string(),
  repository: z.object({ url: z.string() }).optional(), websiteUrl: z.string().optional(), remotes: z.array(remote).optional(),
  packages: z.array(packageSchema).optional() })
const pageSchema = z.object({ servers: z.array(z.object({ server,
  _meta: z.object({ 'io.modelcontextprotocol.registry/official': z.object({ status: z.string().optional() }).optional() }).optional(),
})), metadata: z.object({ nextCursor: z.string().nullable().optional() }).optional() })

function placeholder(name: string): string { return `\${input:${name}}` }
function inputValue(value: z.infer<typeof input>, name: string): string | null {
  const configured = value.value ?? value.default
  if (configured !== undefined) return configured.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/gu, (_match, key: string) => placeholder(key))
  return value.isRequired || value.isSecret ? placeholder(value.name ?? name) : null
}
function argumentsOf(values: readonly z.infer<typeof input>[]): string[] {
  return values.flatMap((value, index) => {
    const configured = inputValue(value, `argument_${index + 1}`)
    if (configured === null) return []
    return value.type === 'named' && value.name ? [value.name, configured] : [configured]
  })
}
function base(value: z.infer<typeof server>): Omit<McpServer, 'id' | 'revision' | 'namespace'> {
  return { name: value.title?.trim().slice(0, 100) || value.name.slice(value.name.lastIndexOf('/') + 1).slice(0, 100), enabled: false,
    transport: 'stdio', command: '', args: [], cwd: '', url: '', env: {}, headers: {}, envRefs: {}, headerRefs: {} }
}
function sourceUrl(value: z.infer<typeof server>, config: DiscoveryConfig): string {
  const fallback = `${config.mcpRegistryUrl}/v0.1/servers/${encodeURIComponent(value.name)}/versions/${encodeURIComponent(value.version)}`
  try { return publicCatalogUrl(value.repository?.url ?? value.websiteUrl ?? fallback).href }
  catch (_error) { return fallback }
}
function itemOf(entry: z.infer<typeof pageSchema>['servers'][number], config: DiscoveryConfig): McpCatalogItem {
  const value = entry.server, connections: McpCatalogItem['connections'] = []
  for (const endpoint of value.remotes ?? []) {
    if (endpoint.type !== 'streamable-http') continue
    const headers: Record<string, string> = {}
    for (const field of endpoint.headers ?? []) {
      if (!field.name) continue
      const configured = inputValue(field, field.name)
      if (configured !== null) headers[field.name] = configured
    }
    connections.push({ label: 'HTTP', config: { ...base(value), transport: 'streamable-http', headers,
      url: endpoint.url.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/gu, (_match, key: string) => placeholder(key)) } })
  }
  for (const pkg of value.packages ?? []) {
    if (pkg.registryType !== 'npm' || pkg.transport?.type !== 'stdio' || !/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/iu.test(pkg.identifier)) continue
    const env: Record<string, string> = {}
    for (const field of pkg.environmentVariables ?? []) {
      if (!field.name) continue
      const configured = inputValue(field, field.name)
      if (configured !== null) env[field.name] = configured
    }
    const version = pkg.version ?? value.version
    if (!/^[A-Za-z0-9.+_-]+$/u.test(version)) continue
    connections.push({ label: `npm · ${pkg.identifier}`, config: { ...base(value), command: 'npx', env,
      args: [...argumentsOf(pkg.runtimeArguments ?? []), '-y', `${pkg.identifier}@${version}`, ...argumentsOf(pkg.packageArguments ?? [])] } })
  }
  return { name: value.name, title: value.title || value.name, description: value.description ?? '', version: value.version,
    sourceUrl: sourceUrl(value, config), deprecated: entry._meta?.['io.modelcontextprotocol.registry/official']?.status === 'deprecated', connections }
}

/**
 * 读取官方目录的一页最新版本，游标与搜索条件始终一起发送。
 * @param http 当前实例的有界 HTTP 读取器。
 * @param config 已解析端点。
 * @param request 搜索词、上游游标和明确刷新标记。
 * @param signal 当前操作的取消信号。
 * @returns 去重后的条目和来源状态，不宣称当前页代表全部目录。
 */
export async function browseMcpCatalog(http: CatalogHttp, config: DiscoveryConfig,
  request: { query: string; cursor?: string; refresh?: boolean }, signal: AbortSignal): Promise<McpCatalogPage> {
  const query = request.query.trim()
  if (query !== '' && Array.from(query).length < 3) throw new Error('MCP registry searches require at least three characters')
  const url = new URL(`${config.mcpRegistryUrl}/v0.1/servers`)
  url.searchParams.set('limit', String(config.pageSize)); url.searchParams.set('version', 'latest')
  if (query) url.searchParams.set('search', query)
  if (request.cursor) url.searchParams.set('cursor', request.cursor)
  const result = await http.json(url.href, signal, (value) => { pageSchema.parse(value) }, request.refresh)
  const page = pageSchema.parse(result.value)
  return { items: [...new Map(page.servers.map((value) => { const item = itemOf(value, config); return [item.name, item] })).values()],
    cursor: page.metadata?.nextCursor ?? null, source: { source: 'mcp-registry', ...result.state } }
}
