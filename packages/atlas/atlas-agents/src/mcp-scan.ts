/** 本机 MCP 发现仅检查已知配置文件，扫描结果不包含配置值。 @module */
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { McpImportError, normalizeMcpDefinition, readMcpDefinitions } from './mcp-import.ts'
import type { DiscoveryConfig } from './config.ts'
import type { McpServer, McpSourceScan, McpSourceSelection } from './types.ts'

/** 一个明确的应用配置位置。 */
export interface McpScanTarget { application: string; path: string }

/**
 * 列出当前平台的常用客户端及当前项目配置，不递归搜索用户目录或其他项目。
 * @param config 已解析的扫描目录和附加文件。
 * @param cwd 当前项目目录。
 * @returns 去重后的明确文件路径。
 */
export function mcpScanTargets(config: DiscoveryConfig, cwd?: string): McpScanTarget[] {
  const home = config.scanHome || homedir()
  const application = process.platform === 'darwin' ? join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? join(home, 'AppData', 'Roaming') : join(home, '.config')
  const targets = [
    { application: 'Claude Desktop', path: join(application, 'Claude', 'claude_desktop_config.json') },
    { application: 'VS Code', path: join(application, 'Code', 'User', 'mcp.json') },
    { application: 'Claude Code', path: join(home, '.claude.json') },
    { application: 'Claude Code', path: join(home, '.claude', 'settings.json') },
    { application: 'Cursor', path: join(home, '.cursor', 'mcp.json') },
    { application: 'Windsurf', path: join(home, '.codeium', 'windsurf', 'mcp_config.json') },
    { application: 'Gemini CLI', path: join(home, '.gemini', 'settings.json') },
    { application: 'Codex', path: join(home, '.codex', 'config.toml') },
    ...config.extraMcpFiles.map(path => ({ application: 'Custom', path })),
    ...cwd === undefined ? [] : [
      { application: 'Project', path: join(cwd, '.mcp.json') },
      { application: 'Project', path: join(cwd, '.vscode', 'mcp.json') },
      { application: 'Project', path: join(cwd, '.cursor', 'mcp.json') },
    ],
  ]
  return [...new Map(targets.map(target => [resolve(target.path), { ...target, path: resolve(target.path) }])).values()]
}

async function readSource(path: string, maxBytes: number): Promise<{ text: string; fingerprint: string }> {
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxBytes) throw new RangeError('MCP config exceeds its size limit')
    const bytes = Buffer.alloc(maxBytes + 1)
    let bytesRead = 0
    while (bytesRead < bytes.byteLength) {
      const next = await file.read(bytes, bytesRead, bytes.byteLength - bytesRead, bytesRead)
      if (next.bytesRead === 0) break
      bytesRead += next.bytesRead
    }
    if (bytesRead > maxBytes) throw new RangeError('MCP config exceeds its size limit')
    const content = bytes.subarray(0, bytesRead)
    return { text: content.toString('utf8'), fingerprint: createHash('sha256').update(content).digest('hex') }
  } finally { await file.close() }
}

function sameConnection(left: McpServer, right: McpServer): boolean {
  const equal = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length
    && Object.entries(a).every(([key, value]) => b[key] === value)
  if (left.transport !== right.transport) return false
  if (left.transport === 'stdio') {
    return Object.keys(left.envRefs).length === 0 && Object.keys(right.envRefs).length === 0
      && left.command === right.command && left.cwd === right.cwd && JSON.stringify(left.args) === JSON.stringify(right.args)
      && equal(left.env, right.env)
  }
  return Object.keys(left.headerRefs).length === 0 && Object.keys(right.headerRefs).length === 0
    && left.url === right.url && equal(left.headers, right.headers)
}

/**
 * 扫描明确路径，分别报告文件和条目错误；缺少未安装应用的配置不会作为故障。
 * @param config 扫描范围和字节上限。
 * @param existing 当前已保存服务，用于标明重复连接。
 * @param cwd 当前项目，仅合并对应的项目配置。
 * @returns 没有 env、请求头或令牌值的发现摘要。
 */
export async function scanMcpSources(config: DiscoveryConfig, existing: readonly McpServer[], cwd?: string): Promise<McpSourceScan> {
  const sources: McpSourceScan['sources'] = []
  for (const target of mcpScanTargets(config, cwd)) {
    const source: McpSourceScan['sources'][number] = { ...target, fingerprint: '', entries: [], error: null }
    try {
      const read = await readSource(target.path, config.maxMcpFileBytes)
      source.fingerprint = read.fingerprint
      const definitions = readMcpDefinitions(read.text, target.path.endsWith('.toml') ? 'toml' : 'json', cwd, true)
      for (const [name, raw] of Object.entries(definitions)) {
        try {
          const server = normalizeMcpDefinition(name, raw)
          source.entries.push({ name, transport: server.transport, enabled: server.enabled,
            duplicate: existing.some(value => value.name === name || sameConnection(value, server)), issue: null })
        } catch (error) {
          if (!(error instanceof McpImportError)) throw error
          source.entries.push({ name, transport: null, enabled: false, duplicate: false,
            issue: error.code === 'unsupported-transport' ? error.code : 'invalid-connection' })
        }
      }
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue
      source.error = error instanceof RangeError ? 'too-large' : error instanceof McpImportError ? 'invalid-mcp-document' : 'unreadable'
    }
    sources.push(source)
  }
  return { sources }
}

/**
 * 只读取扫描范围内且指纹未变化的服务，完整值只在用户选择审阅时返回。
 * @param config 扫描范围与限制。
 * @param selection 已观察到的文件、名称和指纹。
 * @param cwd 当前项目。
 * @returns 未保存、未连接的完整服务草稿。
 */
export async function previewMcpSource(config: DiscoveryConfig, selection: McpSourceSelection, cwd?: string): Promise<McpServer> {
  if (!isAbsolute(selection.path) || !mcpScanTargets(config, cwd).some(target => target.path === selection.path)) throw new McpImportError('invalid-mcp-document')
  const read = await readSource(selection.path, config.maxMcpFileBytes)
  if (read.fingerprint !== selection.fingerprint) throw new McpImportError('conflict')
  const definitions = readMcpDefinitions(read.text, selection.path.endsWith('.toml') ? 'toml' : 'json', cwd)
  if (!Object.hasOwn(definitions, selection.name)) throw new McpImportError('invalid-connection')
  return normalizeMcpDefinition(selection.name, definitions[selection.name])
}
