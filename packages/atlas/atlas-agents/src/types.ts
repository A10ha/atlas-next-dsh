/**
 * 角色与资源管理的持久配置和远程数据。
 * @module
 */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** 可复用角色的稳定标识。 */
export type RoleId = Branded<'AtlasRoleId'>
/** 受管 MCP 连接的稳定标识。 */
export type McpId = Branded<'AtlasMcpId'>
/** 角色可选择的内置能力。 */
export type Capability = 'read' | 'write' | 'terminal' | 'web' | 'skills' | 'delegate' | 'schedule'
/** 原生组合模板。 */
export type RoleTemplate = 'standard' | 'ptc' | 'minimal' | 'cordis'
/** 明确区分跟随资源、关闭与精确选择。 */
export interface ResourceSelection { mode: 'all' | 'selected' | 'none'; names: string[] }
/** 单个角色当前可编辑配置；修订号用于拒绝过期写入。 */
export interface Role {
  id: RoleId
  revision: number
  name: string
  description: string
  prompt: string
  template: RoleTemplate
  capabilities: Capability[]
  skills: ResourceSelection
  mcp: ResourceSelection
  delegates: RoleId[]
  enabled: boolean
  advanced: boolean
}
/** 新建或修改角色。 */
export interface RoleWrite { role: Role; ifRevision: number | null }
/** 已发现技能的管理视图。 */
export interface ManagedSkill {
  name: string
  description: string
  path: string
  source: string
  enabled: boolean
  /** 是否对应原生注册表在限制过滤前选中的实际文件，与启用状态独立。 */
  /** 当前项目全局目录的胜出来源；角色内部的来源仍可覆盖。 */
  effective: boolean
  managed: boolean
  modelInvocable: boolean
  userInvocable: boolean
}
/** 经过真实技能解析的导入预览；指纹覆盖包内文件路径和字节，预览不会发布技能。 */
export interface SkillImportPreview {
  name: string
  description: string
  document: string
  files: { path: string; size: number }[]
  fingerprint: string
  /** 受管目录中是否已存在同名目标。 */
  exists: boolean
}
/** MCP 配置只保存普通值与凭据引用。 */
export interface McpServer {
  id: McpId
  revision: number
  name: string
  namespace: string
  enabled: boolean
  transport: 'stdio' | 'streamable-http'
  command: string
  args: string[]
  cwd: string
  url: string
  env: Record<string, string>
  headers: Record<string, string>
  envRefs: Record<string, string>
  headerRefs: Record<string, string>
}
/** 每项启用服务的当前修订观测，不包含连接参数。 */
export interface McpServiceObservation {
  name: string
  state: 'connected' | 'tested' | 'partial' | 'failed' | 'stale' | 'unknown'
  /** 正在进行独立检查；已完成的观测仍可同时展示。 */
  checking?: true
  failure: 'credentials' | 'timeout' | 'connection' | null
  checkedAt: number | null
}
/** 某次配置修订的独立握手与工具发现结果，不代表正式会话连接。 */
export interface McpCheck {
  revision: number
  /** 检查结束时间，Unix 毫秒。 */
  checkedAt: number
  /** 配置解析、连接检查与资源释放的总耗时。 */
  durationMs: number
  status: 'passed' | 'failed'
  failure: 'credentials' | 'timeout' | 'connection' | null
  tools: { name: string; description: string }[]
}
/** 运行连接观测与最近独立检查同时保留；没有检查记录时 check 为 null。 */
export interface McpStatus {
  id: McpId
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'failed' | 'stopped'
  error: string
  tools: { name: string; description: string }[]
  stale: boolean
  origin: 'test' | 'agent' | 'none'
  check: McpCheck | null
}
/** 管理页的资源清单。 */
export interface ResourceCatalog {
  /** 当前注册表缺少技能授权接口时为 false。 */
  skillPolicyAvailable?: boolean
  skills: ManagedSkill[]
  servers: McpServer[]
  statuses: McpStatus[]
  directories: string[]
  complete: boolean
  diagnostics: { path: string; message: string }[]
}
/** 角色与资源目录供所有入口统一读取。 */
export interface RoleCatalog {
  roles: Role[]
  defaultId: string
  resources: ResourceCatalog
  builtInRoleIds?: RoleId[]
  /** 可用于新建自动化会话的原生预设，包含已成功注册的 Atlas 角色。 */
  automationPresets?: { id: string; name: string }[]
}
/** 服务端校验结果；不宣称已经验证回答质量。 */
export interface RoleCheck { ready: boolean; issues: { code: string; resource: string }[] }
/** AI 生成请求只传用户描述与模型引用。 */
export interface GenerateRoleRequest {
  instruction: string
  provider: string
  model: string
  base: Role | null
  cwd?: string
}

/** 预期配置失败携带可本地化的机器代码。 */
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'atlas-config/invalid': { code: string; resource: string }
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** 无工具的内部角色草稿生成。 */
    'atlas-role-generation': { kind: 'atlas-role-generation' }
    /** 独立候选输入请求，标明所依据的原会话与轮次。消息正文可独立回放。
     * @persistenceAttribution
     */
    'atlas-input-suggestion': { kind: 'atlas-input-suggestion'; sessionId: import('@deepseek-ai/dsh-session/types').SessionId; turn: number }
  }
}

/** 可恢复的受管 Skill 删除记录。 */
export type SkillTrashId = Branded<'AtlasSkillTrashId'>
/** 最近删除只保存原包文件，记录目录编码时间与唯一标识。 */
export interface TrashedSkill { id: SkillTrashId; name: string; deletedAt: number }
/** 本机 MCP 文件扫描只返回来源与摘要，不返回秘密值。 */
export interface McpSourceScan {
  sources: {
    path: string
    application: string
    fingerprint: string
    entries: {
      name: string
      transport: 'stdio' | 'streamable-http' | null
      enabled: boolean
      duplicate: boolean
      issue: 'invalid-connection' | 'unsupported-transport' | null
    }[]
    error: 'unreadable' | 'invalid-mcp-document' | 'too-large' | null
  }[]
}
/** 已扫描文件必须仍与用户观察到的内容一致，才能读取完整草稿。 */
export interface McpSourceSelection { path: string; name: string; fingerprint: string }
/** 公开目录的来源与可观察读取状态。 */
export interface CatalogSourceState {
  source: 'mcp-registry' | 'clawhub' | 'anthropic'
  state: 'ready' | 'cached' | 'stale' | 'failed'
  fetchedAt: number | null
  error: 'network' | 'rate-limited' | 'invalid-response' | 'too-large' | null
  retryAt: number | null
}
/** 官方 MCP 目录中的版本和明确配置方式，不将目录收录视作信任认证。 */
export interface McpCatalogItem {
  name: string
  title: string
  description: string
  version: string
  sourceUrl: string
  deprecated: boolean
  connections: { label: string; config: Omit<McpServer, 'id' | 'revision' | 'namespace'> }[]
}
/** 目录分页保留上游游标，不宣称已完整抓取。 */
export interface McpCatalogPage { items: McpCatalogItem[]; cursor: string | null; source: CatalogSourceState }
/** Skill 目录条目的可定位身份，下载时仅使用 Host 已观察到的条目。 */
export type SkillMarketId = Branded<'AtlasSkillMarketId'>
/** Skill 市场元数据与原始来源。 */
export interface SkillMarketItem {
  id: SkillMarketId
  source: 'clawhub' | 'anthropic'
  name: string
  title: string
  description: string
  version: string
  sourceUrl: string
}
/** 每个 Skill 来源独立报告错误，部分失败不清空其他结果。 */
export interface SkillMarketPage { items: SkillMarketItem[]; cursor: string | null; sources: CatalogSourceState[] }
/** 已下载并完成原生解析的临时预览身份。 */
export type SkillMarketPreviewId = Branded<'AtlasSkillMarketPreviewId'>
/** 远程包固定为本次下载字节，确认导入不再重新下载。 */
export interface SkillMarketPreview { id: SkillMarketPreviewId; preview: SkillImportPreview; sourceUrl: string }
