/**
 * 所有文件、模型和远程输入统一校验。
 * @module
 */
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { McpId, McpServer, Role, RoleId } from './types.ts'

const selection = z.object({ mode: z.enum(['all', 'selected', 'none']), names: z.array(z.string().min(1)).max(500) }).strict()
/** 角色当前配置。 */
const roleFields = z.object({
  id: z.string().min(1).max(120).transform(brandString<RoleId>), revision: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(100), description: z.string().max(1000), prompt: z.string().max(32000),
  template: z.enum(['standard', 'ptc', 'minimal', 'cordis']),
  capabilities: z.array(z.enum(['read', 'write', 'terminal', 'web', 'skills', 'delegate', 'schedule'])),
  skills: selection, mcp: selection, delegates: z.array(z.string().transform(brandString<RoleId>)),
  enabled: z.boolean(), advanced: z.boolean(),
}).strict()
/** 持久角色必须具有名称。 */
export const roleSchema: z.ZodType<Role> = roleFields
/** AI 可以基于尚未命名的手动草稿生成建议。 */
export const roleDraftSchema: z.ZodType<Role> = roleFields.extend({ name: z.string().trim().max(100) })
/** 模型必须返回完整建议，扩展开发和极简模板仅供手动选择。 */
export const generationSchema = roleFields.omit({ id: true, revision: true, enabled: true, advanced: true })
  .extend({ template: z.enum(['standard', 'ptc']) })
/** MCP 定义不包含凭据明文。 */
export const serverSchema: z.ZodType<McpServer> = z.object({
  id: z.string().min(1).max(120).transform(brandString<McpId>), revision: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(100), namespace: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/u),
  enabled: z.boolean(), transport: z.enum(['stdio', 'streamable-http']),
  command: z.string().max(8000), args: z.array(z.string()).max(100), cwd: z.string().max(8000), url: z.string().max(8000),
  env: z.record(z.string(), z.string()), headers: z.record(z.string(), z.string()),
  envRefs: z.record(z.string(), z.string()), headerRefs: z.record(z.string(), z.string()),
}).strict()
/** 角色集合的持久记录。 */
export const roleDomain = defineDomain({ name: 'atlas_roles', version: 1, tables: { roles: domainTable<RoleId, Role>(roleSchema) } })
/** 资源偏好独立于技能文件与运行连接。 */
export const resourceDomain = defineDomain({ name: 'atlas_resources', version: 1, tables: {
  servers: domainTable<McpId, McpServer>(serverSchema),
  preferences: domainTable(z.object({ disabledSkills: z.array(z.string()), directories: z.array(z.string()) }).strict()),
} })
