/**
 * 部署可调整的路径与操作上限。
 * @module
 */
import s from '@deepseek-ai/schemastery'

/** 配置中心使用 profile 选择的路径，不读取另一实例的数据。 */
export interface Config {
  /** 目录发现的网络、扫描与暂存限制；省略时使用已声明默认值。 */
  discovery?: DiscoveryConfig
  /** 受管技能保存目录。 */
  managedSkillDirectory: string
  /** 单次 MCP 工具调用时限。 */
  mcpCallTimeoutMs: number
  /** 管理页连接测试时限。 */
  mcpTestTimeoutMs: number
  /** 角色生成时限。 */
  generationTimeoutMs: number
  /** 发送给生成模型的资源目录字符上限。 */
  generationCatalogMaxChars: number
  /** 候选输入的模型输出 token 上限。 */
  suggestionMaxTokens: number
  /** 每条来源消息最多送给推荐模型的字符数。 */
  suggestionMessageChars: number
  /** 缓存候选或正在生成候选的会话数上限。 */
  suggestionCacheSize: number
  /** 导入技能包的总字节上限。 */
  maxSkillImportBytes: number
}

/** 公开目录只在用户请求时访问，扫描范围与资源上限可由部署修改。 */
export interface DiscoveryConfig {
  /** 本机应用配置的用户目录；空值使用当前系统用户目录。 */
  scanHome: string
  /** 主动扫描时额外读取的绝对配置文件路径。 */
  extraMcpFiles: string[]
  /** MCP 官方目录兼容 API 的公开根地址。 */
  mcpRegistryUrl: string
  /** ClawHub 兼容目录与下载 API 的公开根地址。 */
  clawhubUrl: string
  /** Anthropic Skill 仓库的 GitHub REST 根地址。 */
  anthropicApiUrl: string
  /** Anthropic Skill 固定提交的原始文件根地址。 */
  githubRawUrl: string
  /** 单个市场 Skill 包允许下载的文件数量。 */
  maxSkillFiles: number
  /** 每个公开 HTTP 请求及响应读取的毫秒期限。 */
  requestTimeoutMs: number
  /** 向公开分页目录请求的单页条目上限。 */
  pageSize: number
  /** 公开目录缓存的新鲜期，单位毫秒。 */
  cacheTtlMs: number
  /** 单个目录 JSON 响应的实际字节上限。 */
  maxResponseBytes: number
  /** 当前实例缓存的目录 URL 数量上限。 */
  maxCacheEntries: number
  /** 单个本机或粘贴 MCP 配置的实际字节上限。 */
  maxMcpFileBytes: number
  /** 市场 Skill 暂存预览的有效期，单位毫秒。 */
  previewTtlMs: number
  /** 当前实例同时保留的市场预览数量上限。 */
  maxPreviews: number
}

const discoverySchema = s.object({
  scanHome: s.string().default(''), extraMcpFiles: s.array(String).default([]),
  mcpRegistryUrl: s.string().default('https://registry.modelcontextprotocol.io'),
  clawhubUrl: s.string().default('https://clawhub.ai'),
  anthropicApiUrl: s.string().default('https://api.github.com/repos/anthropics/skills'),
  githubRawUrl: s.string().default('https://raw.githubusercontent.com/anthropics/skills'),
  maxSkillFiles: s.number().min(1).default(500),
  pageSize: s.number().min(1).max(100).default(30),
  requestTimeoutMs: s.number().min(100).default(20000), cacheTtlMs: s.number().min(0).default(300000),
  maxResponseBytes: s.number().min(1024).default(4194304), maxCacheEntries: s.number().min(1).default(32),
  maxMcpFileBytes: s.number().min(1024).default(1048576), previewTtlMs: s.number().min(1000).default(900000),
  maxPreviews: s.number().min(1).default(3),
})

/** 各实例从自己的 profile 读取配置。 */
export const Config = s.object({
  discovery: discoverySchema.default({}),
  managedSkillDirectory: s.string().required(), mcpCallTimeoutMs: s.number().min(100).default(60000),
  mcpTestTimeoutMs: s.number().min(100).default(15000), generationTimeoutMs: s.number().min(100).default(120000),
  generationCatalogMaxChars: s.number().min(1000).default(24000), maxSkillImportBytes: s.number().min(1024).default(33554432),
  suggestionMaxTokens: s.number().step(1).min(1).max(8192).default(384),
  suggestionMessageChars: s.number().step(1).min(64).max(16384).default(1800),
  suggestionCacheSize: s.number().step(1).min(1).max(1024).default(64),
})

/**
 * 在拥有方初始化时解析目录发现配置，参数上限不在请求执行中隐式补齐。
 * @param value profile 传入的目录发现配置。
 * @returns 已验证且带完整默认值的配置。
 */
export function resolveDiscoveryConfig(value?: DiscoveryConfig): DiscoveryConfig {
  return discoverySchema(value ?? {})
}
