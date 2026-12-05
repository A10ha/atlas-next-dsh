/** MCP 外部配置使用完整格式解析器，并保留待用户填写的变量。 @module */
import { randomUUID } from 'node:crypto'
import JSON5 from 'json5'
import { parse as parseToml } from 'smol-toml'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { McpId, McpServer } from './types.ts'

const object = z.record(z.string(), z.unknown())
const strings = z.record(z.string(), z.string())
const definition = z.object({
  command: z.string().optional(), args: z.array(z.string()).optional(), cwd: z.string().optional(),
  url: z.string().optional(), httpUrl: z.string().optional(), type: z.string().optional(), transport: z.string().optional(),
  env: strings.optional(), headers: strings.optional(), http_headers: strings.optional(), env_http_headers: strings.optional(),
  bearer_token_env_var: z.string().optional(), enabled: z.boolean().optional(), disabled: z.boolean().optional(),
})

/** 外部配置的可报告失败，错误文本不包含原始配置或秘密。 */
export class McpImportError extends Error {
  constructor(readonly code: 'invalid-mcp-document' | 'invalid-connection' | 'unsupported-transport' | 'conflict') { super(code) }
}

/**
 * 读取 JSON、JSONC 或 TOML 的服务映射；项目覆盖仅使用当前项目。
 * @param text 配置原文。
 * @param format 由文件类型或用户选择确定的格式。
 * @param cwd 当前项目的绝对路径。
 * @param allowAbsent 扫描完整应用设置文件时，允许其中尚未配置 MCP。
 * @returns 未规范化的服务映射。
 */
export function readMcpDefinitions(text: string, format: 'json' | 'toml', cwd?: string, allowAbsent = false): Record<string, unknown> {
  let parsed: unknown
  try { parsed = format === 'toml' ? parseToml(text) : JSON5.parse(text) }
  catch (_error) { throw new McpImportError('invalid-mcp-document') }
  const document = object.safeParse(parsed)
  if (!document.success) throw new McpImportError('invalid-mcp-document')
  const data = document.data
  const nested = object.safeParse(data.mcp)
  const source = format === 'toml' ? data.mcp_servers : data.mcpServers ?? data.servers ?? (nested.success ? nested.data.servers : undefined)
  const top = object.safeParse(source)
  const projects = object.safeParse(data.projects)
  const project = cwd !== undefined && projects.success ? object.safeParse(projects.data[cwd]) : null
  const scoped = project?.success ? object.safeParse(project.data.mcpServers) : null
  if (!top.success && !scoped?.success && allowAbsent && source === undefined) return {}
  if (!top.success && !scoped?.success) throw new McpImportError('invalid-mcp-document')
  return { ...top.success ? top.data : {}, ...scoped?.success ? scoped.data : {} }
}

/**
 * 将一种客户端的服务配置转换为原生 MCP 草稿，不解析或读取环境变量。
 * @param name 外部服务名称。
 * @param raw 待校验的服务字段。
 * @returns 未保存、未启动的连接；外部变量保留为明确的输入占位符。
 */
export function normalizeMcpDefinition(name: string, raw: unknown): McpServer {
  const result = definition.safeParse(raw)
  if (!result.success || name.trim() === '' || name.length > 100) throw new McpImportError('invalid-connection')
  const value = result.data, url = value.url ?? value.httpUrl ?? ''
  const transport = value.transport ?? value.type ?? (url ? 'streamable-http' : 'stdio')
  if (!['stdio', 'http', 'streamable-http', 'streamable_http'].includes(transport)) throw new McpImportError('unsupported-transport')
  if (transport === 'stdio' ? !value.command : !url) throw new McpImportError('invalid-connection')
  const id = brandString<McpId>(`mcp-${randomUUID().slice(0, 8)}`)
  const headers = { ...value.http_headers, ...value.headers }
  for (const [key, variable] of Object.entries(value.env_http_headers ?? {})) headers[key] = `\${env:${variable}}`
  if (value.bearer_token_env_var) headers.Authorization = `Bearer \${env:${value.bearer_token_env_var}}`
  return { id, revision: 0, name, namespace: id, enabled: value.enabled !== false && value.disabled !== true,
    transport: transport === 'stdio' ? 'stdio' : 'streamable-http', command: value.command ?? '', args: value.args ?? [],
    cwd: value.cwd ?? '', url, env: value.env ?? {}, headers, envRefs: {}, headerRefs: {} }
}

/**
 * 为粘贴导入校验整份配置，任何不能接入的条目均明确失败。
 * @param text JSON、JSONC 或 TOML 原文。
 * @param format 用户选择的格式。
 * @returns 完整的可审阅服务列表，不写入凭据或启动进程。
 */
export function parseMcpDocument(text: string, format: 'json' | 'toml'): McpServer[] {
  return Object.entries(readMcpDefinitions(text, format)).map(([name, value]) => normalizeMcpDefinition(name, value))
}
