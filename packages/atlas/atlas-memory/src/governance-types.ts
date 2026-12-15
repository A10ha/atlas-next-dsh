/** 对话治理、增量学习及原子提案提交的领域类型。 @module */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { AtlasMemoryId, MemoryFactType, MemoryKind, MemoryScope, MemoryEntry } from './types.ts'
import type { MemoryEntitySuggestion, MemoryEntitySelection } from './entity-types.ts'
import type { ProposedKnowledgeLink } from './knowledge-link-types.ts'

/** 跨 fork 稳定的原始消息或素材身份。 */
export type AtlasMemorySourceId = Branded<'AtlasMemorySourceId'>
/** 权威素材拥有者提供的标识。 */
export type AtlasMemoryMaterialId = Branded<'AtlasMemoryMaterialId'>
/** 一批已获准来源的稳定身份。 */
export type AtlasLearningBatchId = Branded<'AtlasLearningBatchId'>
/** 可重复提交及读回的提案身份。 */
export type AtlasMemoryProposalId = Branded<'AtlasMemoryProposalId'>
/** 一次知识变更的稳定回执身份。 */
export type AtlasMemoryChangeId = Branded<'AtlasMemoryChangeId'>
/** 决策服务持久审计的身份。 */
export type AtlasMemoryDecisionId = Branded<'AtlasMemoryDecisionId'>

/** 身份与版本来自 Host，不由模型声明来源原文。 */
export type MemoryEvidenceRef = { id: AtlasMemorySourceId; version: string } & (
  { kind: 'conversation'; sessionId: SessionId; messageId: MessageId; seq: SessionSeq } |
  { kind: 'material'; materialId: AtlasMemoryMaterialId })
/** 学习权限仅影响后台发送，manual 不禁止本人显式教学。 */
export interface MemoryLearningSettings {
  mode: 'manual' | 'review' | 'automatic'
  paused: boolean
  conversations: boolean
  materials: boolean
  model: { kind: 'current' } | { kind: 'specific'; provider: string; model: string }
}
/** 发布后不可改写的用户学习规则，零号为内置规则。 */
export interface MemoryLearningRuleVersion {
  revision: number
  guidance: string
  at: number
}
/** 草稿提交比较治理代次，旧版本重新启用保留其身份。 */
export type MemoryLearningRuleRequest = { ifPolicyRevision: number } & (
  { action: 'publish'; guidance: string } | { action: 'activate'; revision: number })
/** 只保存来源身份及观察版本，不另存完整会话。 */
export interface MemoryLearningBatch {
  id: AtlasLearningBatchId
  policyRevision: number
  exclusionRevision: number
  ruleRevision?: number | undefined
  sources: MemoryEvidenceRef[]
  scope: MemoryScope
  targets: { id: AtlasMemoryId; version: string }[]
  status: 'waiting' | 'running' | 'review' | 'completed' | 'failed' | 'cancelled' | 'paused'
  sessionId?: SessionId | undefined
  screenedOneOff?: number | undefined
  error?: string | undefined
  at: number
  updatedAt: number
}
/** 主体和值须见于引文，属性可沿用现有关系名称。 */
export interface MemoryFactClaim { subject: string; property: string; value: string; multiple: boolean }
/** 模型只引用本批来源及其中的准确片段。 */
export interface MemoryProposalDraft {
  id: AtlasMemoryProposalId
  change: 'create' | 'revise' | 'support'
  targetId?: AtlasMemoryId | undefined
  ifVersion?: string | undefined
  kind: MemoryKind
  factType?: MemoryFactType | undefined
  title: string
  text: string
  scope: MemoryScope
  citations: { sourceId: AtlasMemorySourceId; quote: string }[]
  entitySuggestions?: MemoryEntitySuggestion[] | undefined
  linkSuggestions?: ProposedKnowledgeLink[] | undefined
  /** 持续变更的拟生效日期，null 表示需要审核者确定日期。 */
  effectiveDate?: string | null | undefined
  /** 新增事实已知的排他结束日期。 */
  endDate?: string | undefined
  claim?: MemoryFactClaim | undefined
  reason: string
}
/** 接受后只保留变更身份，避免在提案中长期复制知识正文。 */
export interface MemoryProposal extends MemoryProposalDraft {
  batchId: AtlasLearningBatchId
  inputHash?: string | undefined
  decisionId?: AtlasMemoryDecisionId | undefined
  status: 'pending' | 'accepted' | 'ignored' | 'stale'
  resultId?: AtlasMemoryId | undefined
  resultRevision?: number | undefined
  at: number
}
/** 变更回执不保存被遗忘正文，撤销始终比较实际写入版本。 */
export interface MemoryChangeReceipt {
  id: AtlasMemoryChangeId
  entryId: AtlasMemoryId
  sourceId?: AtlasMemorySourceId | undefined
  revision: number
  version: string
  action: 'create' | 'revise' | 'scope' | 'enable' | 'disable' | 'forget' | 'support'
  basis: 'explicit' | 'review' | 'automatic'
  decisionId?: AtlasMemoryDecisionId | undefined
  at: number
  undo?: { action: 'rollback' | 'enable' | 'disable'; revision?: number | undefined } | undefined
}
/** 排除只保留防止旧来源重建所需的最小身份。 */
export interface MemoryLearningExclusion { sourceId: AtlasMemorySourceId
  version: string
  at: number
  sessionId?: SessionId | undefined
  allVersions?: boolean | undefined }
/** 旧 v1 文档缺省为本人手动管理，不会自动发送历史资料。 */
export interface MemoryGovernance {
  policyRevision: number
  exclusionRevision: number
  learning: MemoryLearningSettings
  rules?: { active: number; versions: MemoryLearningRuleVersion[] } | undefined
  conversationsSince: number | null
  materialsSince: number | null
  temporarySessions: SessionId[]
  conversationExclusions?: { sessionId: SessionId; throughSeq: number; captureOnly?: true | undefined }[] | undefined
  conversationCursors?: { sessionId: SessionId; lastCapturedSeq: number }[] | undefined
  batches: MemoryLearningBatch[]
  proposals: MemoryProposal[]
  exclusions: MemoryLearningExclusion[]
  changes: MemoryChangeReceipt[]
}
/** 仅指定来源地址，原文由 Host 从实际记录解析。 */
export interface MemoryFreezeRequest {
  id: AtlasLearningBatchId
  ifPolicyRevision: number
  conversation?: { sessionId: SessionId; messageIds: MessageId[] } | undefined
  materials?: { id: AtlasMemoryMaterialId; ifVersion: string }[] | undefined
}
/** 返回的冻结输入必须由调用方写入学习 Session 后才能发送模型。 */
export interface MemoryFrozenBatch {
  batch: MemoryLearningBatch
  sources: { ref: MemoryEvidenceRef; title: string; text: string; scope: MemoryScope; at: number }[]
  related: Pick<MemoryEntry, 'id' | 'version' | 'kind' | 'title' | 'text' | 'scope' | 'validFrom' | 'validUntil' | 'fact'>[]
}
/** 人工审核可以修订内容，但不能改写引用原文。 */
export interface MemoryReviewRequest {
  id: AtlasMemoryProposalId
  ifPolicyRevision: number
  action: 'accept' | 'ignore' | 'block-source'
  /** 本人选择将新增提案作为已有条目的证据，绑定界面展示的版本。 */
  supportTarget?: { id: AtlasMemoryId; version: string } | undefined
  /** 本人确认的切换时刻，只有同范围事实提案可以分割有效期。 */
  effectiveFrom?: number | undefined
  effectiveUntil?: number | undefined
  /** 本人选择的冲突记录及当前版本。 */
  replaceTarget?: { id: AtlasMemoryId; version: string } | undefined
  revision?: {
    title: string
    text: string
    scope: MemoryScope
    kind?: MemoryKind | undefined
    factType?: MemoryFactType | null | undefined
  } | undefined
  entitySelections?: MemoryEntitySelection[] | undefined
  linkSelections?: number[] | undefined
}
/** 素材拥有者在读取时重新认定权限与当前版本。 */
export interface MemoryMaterialSnapshot {
  id: AtlasMemoryMaterialId
  version: string
  title: string
  text: string
  scope: MemoryScope
  updatedAt: number
  allowed: boolean
}
/** 由受信 Host 注册，模型不能安装或替换解析器。 */
export interface MemoryMaterialResolver {
  read(id: AtlasMemoryMaterialId): Promise<MemoryMaterialSnapshot | null>
  /** 最终记忆事务同步核对已提交的素材身份、版本及当前许可。 */
  current(ref: Extract<MemoryEvidenceRef, { kind: 'material' }>): boolean
}
/** 每个维度都有独立选项、概率及冻结问题版本。 */
export interface MemoryAdmissionDecision {
  id: AtlasMemoryDecisionId
  sessionId: SessionId
  policyRevision: number
  proposalId: AtlasMemoryProposalId
  model: string
  questionVersion: string
  minimumProbability: number
  value: { choice: 'durable' | 'temporary' | 'none' | 'uncertain'; probability: number }
  support: { choice: 'supported' | 'partial' | 'unsupported' | 'uncertain'; probability: number }
  relation: { choice: 'new' | 'duplicate' | 'support' | 'conflict' | 'uncertain'; probability: number }
  scope: { choice: 'same' | 'promotion' | 'uncertain'; probability: number }
  impact: { choice: 'ordinary' | 'sensitive' | 'identity' | 'broad' | 'uncertain'; probability: number }
}
/** 验证器从持久审计重建判断，不接受模型自报的通过布尔值。 */
export interface MemoryAdmissionVerifier {
  /** 仅返回仍匹配当前用途、问题选项、模型和连接版本的已持久审计；历史失效判断返回 null。 */
  read(id: AtlasMemoryDecisionId): Promise<MemoryAdmissionDecision | null>
  /** 最终知识事务再次核对当前用途、连接、问题与阈值，不能沿用异步读取前的许可。 */
  isCurrent(decision: MemoryAdmissionDecision): boolean
}
