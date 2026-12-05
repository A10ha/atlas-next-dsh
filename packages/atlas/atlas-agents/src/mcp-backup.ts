/** 受管 MCP 归档的连接配置投影。 @module */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { serverSchema } from './schema.ts'
import type { McpServer } from './types.ts'

const backupSchema = z.object({ version: z.literal(1), servers: z.array(serverSchema) }).strict()

/**
 * 标记应写入凭据库的环境变量或请求头键。
 * @param key 保存或导出的配置键。
 * @returns 键属于已知敏感类别时为真。
 */
export function sensitiveMcpKey(key: string): boolean {
  return /(?:token|secret|password|passwd|api.?key|authorization|cookie)/iu.test(key)
}

function portableEndpoint(endpoint: string): string {
  if (!URL.canParse(endpoint)) throw new Error('Invalid MCP backup endpoint')
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Invalid MCP backup endpoint')
  const credentials = [...url.searchParams.keys()].filter(key => sensitiveMcpKey(key) ||
    /^(?:auth|signature|sig|x-amz-credential|x-amz-signature)$/iu.test(key))
  if (url.username === '' && url.password === '' && url.hash === '' && credentials.length === 0) return endpoint
  url.username = ''
  url.password = ''
  url.hash = ''
  for (const key of credentials) url.searchParams.delete(key)
  return url.href
}

/**
 * 保留当前传输的普通配置和凭据引用，归档定义始终停用。
 * @param server 已保存的受管连接。
 * @returns 可在目标端独立审阅及启用的配置。
 */
export function portableMcpServer(server: McpServer): McpServer {
  const stdio = server.transport === 'stdio'
  const plain = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).filter(([key]) => !sensitiveMcpKey(key)))
  return {
    ...server, enabled: false,
    command: stdio ? server.command : '', args: stdio ? server.args : [], cwd: stdio ? server.cwd : '',
    url: stdio ? '' : portableEndpoint(server.url),
    env: stdio ? plain(server.env) : {}, headers: stdio ? {} : plain(server.headers),
    envRefs: stdio ? server.envRefs : {}, headerRefs: stdio ? {} : server.headerRefs,
  }
}

/**
 * 校验导入的连接配置，拒绝重复身份与会在导入时泄露或启用的字段。
 * @param document 归档中的版本化连接配置。
 * @returns 已校验且处于停用状态的连接。
 */
export function parseMcpBackup(document: string): McpServer[] {
  const { servers } = backupSchema.parse(JSON.parse(document))
  const ids = new Set<string>()
  const namespaces = new Set<string>()
  for (const server of servers) {
    if (ids.has(server.id) || namespaces.has(server.namespace)) throw new Error('Duplicate backup MCP identity')
    if (server.revision === 0 || (server.transport === 'stdio' && server.command.trim() === '') ||
      !isDeepStrictEqual(server, portableMcpServer(server))) throw new Error('Invalid backup MCP configuration')
    for (const ref of [...Object.values(server.envRefs), ...Object.values(server.headerRefs)]) credentialRef(ref)
    ids.add(server.id)
    namespaces.add(server.namespace)
  }
  return servers
}
