/** 仪表盘只传递脱敏状态事实，不传递正文或连接凭据。 @module */
import type { McpServiceObservation } from '@deepseek-ai/dsh-atlas-agents/types'
import type { EntityClassificationStatus, MemoryEmbeddingBuildStatus, MemoryEmbeddingStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import type { LearningStatus } from '@deepseek-ai/dsh-atlas-learning/types'
import type { DecisionStatus } from '@deepseek-ai/dsh-atlas-decision/types'
import type { RecoveryStatus } from '@deepseek-ai/dsh-atlas-recovery/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 单个来源读取失败不使其他来源失效。 */
export type DashboardFact<T> = { available: true; value: T } | { available: false }
/** 连接鉴权或模型目录的脱敏结果。 */
export type ModelProbeResult = 'connected' | 'connection-failed' | 'credential-required' | 'account-unavailable' |
  'connection-unverified' | 'listed' | 'not-listed' | 'catalog-unavailable'
/** 检查结果和完成时间，不包含密钥、余额金额或端点地址。 */
export interface ModelProbe {
  result: ModelProbeResult
  checkedAt: number
}
/** 当前进程中该会话最近一次真实请求的最小观测。 */
export interface ModelObservation {
  sessionId: SessionId
  provider: string
  model: string
  busy: boolean
  result: 'success' | 'failure' | null
  checkedAt: number | null
}
/** 一次同步读取的事实；配置变更通过新修订替代旧快照。 */
export interface DashboardSnapshot {
  /** 当前进程内的状态通知修订，不是持久化版本。 */
  revision: number
  /** 本次摘要读取时间，不作为远端连接测试时间。 */
  observedAt: number
  /** 仅返回当前调用方可见的会话请求，不保存请求内容。 */
  models: DashboardFact<ModelObservation[]>
  /** 全局召回与连接事实；准备和分类任务保留独立范围。 */
  memory: DashboardFact<{ coverage: { covered: number; total: number } | null; recall: boolean; semanticEnabled: boolean; semanticState: MemoryEmbeddingStatus['state']; semanticError: MemoryEmbeddingStatus['error']; settingsRevision: number; checkedAt: number | null; preparation: MemoryEmbeddingBuildStatus | null; classification: EntityClassificationStatus | null }>
  /** 当前保存模式、进程任务和部署准入条件。 */
  learning: DashboardFact<LearningStatus & { mode: 'manual' | 'review' | 'automatic' }>
  /** 用途和最近记录，不包含端点或凭据引用。 */
  decision: DashboardFact<{ enabled: boolean; state: DecisionStatus['state']; error: DecisionStatus['error']; knowledge: boolean; tool: boolean; active: number; checkedAt: number | null }>
  /** 实际 Agent 连接与历史测试分别计数。 */
  mcp: DashboardFact<{
    enabled: number
    connected: number
    tested: number
    failed: number
    stale: number
    services: McpServiceObservation[]
  }>
  /** 连接与暂停回复分别计数，不包含消息。 */
  bots: DashboardFact<{ configured: number; expected: number; replying: number; connected: number; paused: number; failed: number }>
  /** 已持有的策略和操作状态，不读取备份内容。 */
  backup: DashboardFact<{ automatic: boolean; state: RecoveryStatus['automaticState']; busy: boolean; lastBackupAt: number | null; nextBackupAt: number | null; pendingRestore: boolean }>
  /** 仅包含当前调用者可访问的运行会话。 */
  sessions: DashboardFact<SessionId[]>
}
