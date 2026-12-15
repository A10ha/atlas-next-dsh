/** Atlas 记忆及经验的远程请求与持久值。 @module */
import type { MemoryGovernance, MemoryEvidenceRef } from './governance-types.ts'
export type * from './governance-types.ts'
export type * from './knowledge-link-types.ts'
import type { MemoryEntityType } from './entity-types.ts'
export type * from './entity-types.ts'
import type { MemoryKnowledgeLink, MemoryKnowledgeLinkView } from './knowledge-link-types.ts'
export type * from './retrieval-types.ts'
export type * from './embedding-index-types.ts'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm/brand'

/** 记忆、实体与验证记录使用相互独立的标识。 */
export type AtlasMemoryId = Branded<'AtlasMemoryId'>
/** 用户定义实体的标识。 */
export type AtlasEntityId = Branded<'AtlasEntityId'>
/** 一次隔离方法验证的标识。 */
export type AtlasValidationId = Branded<'AtlasValidationId'>
/** 一次方法配置请求的幂等身份。 */
export type AtlasPreparationId = Branded<'AtlasPreparationId'>
/** 数据适用范围；项目使用创建时的绝对工作目录。 */
export type MemoryScope = { kind: 'personal' } | { kind: 'project'
  key: string } | { kind: 'session'
    key: SessionId }
/** 每个版本保留必要来源，删除记忆不会要求保留整个会话。 */
export interface MemorySource { text: string
  label: string
  sessionId?: SessionId | undefined
  messageId?: MessageId | undefined
  refs?: MemoryEvidenceRef[] | undefined }
/** 用户可确认的事实、画像、原文或方法。 */
export type MemoryKind = 'original' | 'fact' | 'profile' | 'method'
/** 有独立展示需要的两类事实；普通事实可以不标注。 */
export type MemoryFactType = 'definition' | 'conclusion'
/** 当前版本；旧版本保留来源以便用户审阅和回退。 */
export interface MemoryRevision { revision: number
  text: string
  source: MemorySource
  title?: string | undefined
  scope?: MemoryScope | undefined
  methodPlan?: MethodPlan | undefined
  methodAdoption?: MethodAdoption | undefined
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  at: number }
/** 用户可审阅的无工具 JSON 样例；期望值不进入验证模型请求。 */
export interface MethodPlan {
  preparationId: AtlasPreparationId
  instruction: string
  purpose: string
  steps: string[]
  boundaries: string[]
  task: string
  expectedJson: string
}
/** 本人针对确切正文修订的采纳决定，不代表执行或样例验证通过。 */
export interface MethodAdoption {
  revision: number
  origin: 'teaching' | 'review'
  at: number
}
/** 方法执行的可观察维护成本，不把没有金额的 token 当作免费。 */
export interface MethodValidation {
  id: AtlasValidationId
  sessionId: SessionId
  revision: number
  prompt: string
  expected: string
  format?: 'json' | undefined
  status: 'running' | 'passed' | 'failed' | 'interrupted'
  output: string
  inputTokens: number
  outputTokens: number
  at: number
}
/** 绑定范围内的实体与属性，标识可比较的事实。 */
export interface MemoryFactIdentity {
  subjectId: AtlasEntityId
  property: string
  value: string
  multiple: boolean
}

/** 已被后续写入替换的事实视图及实际记录时段。 */
export interface MemoryFactObservation extends Pick<MemoryEntry, 'title' | 'text' | 'source' | 'revision' | 'version' |
  'validFrom' | 'validUntil' | 'entities'> {
  recordedFrom: number
  recordedUntil: number
  relations: MemoryRelation[]
}

/** 当前可信记忆；做法须有当前采纳决定或保留的旧版通过记录。 */
export interface MemoryEntry {
  id: AtlasMemoryId
  kind: MemoryKind
  factType?: MemoryFactType | undefined
  scope: MemoryScope
  title: string
  text: string
  source: MemorySource
  methodPlan?: MethodPlan | undefined
  methodAdoption?: MethodAdoption | undefined
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  revision: number
  version: string
  /** 同一事实在不同时段沿用的首条记录身份。 */
  seriesId?: AtlasMemoryId | undefined
  fact?: MemoryFactIdentity | undefined
  recordedFrom?: number | undefined
  observations?: MemoryFactObservation[] | undefined
  feedbackWithdrawalVersion?: string | undefined
  status: 'candidate' | 'confirmed' | 'withdrawn' | 'forgotten'
  enabled: boolean
  history: MemoryRevision[]
  entities: AtlasEntityId[]
  validations: MethodValidation[]
  reusedSessions: SessionId[]
  createdAt: number
  updatedAt: number
}
/** 具有同一范围的实体与别名。 */
export interface MemoryEntity { id: AtlasEntityId
  name: string
  aliases: string[]
  scope: MemoryScope
  type?: MemoryEntityType | undefined
  description?: string | undefined
  revision?: number | undefined
  mergedInto?: AtlasEntityId | undefined
  removed?: boolean | undefined
  independent?: { name: boolean
    aliases: string[]
    type?: MemoryEntityType | undefined
    description?: string | undefined } | undefined
  evidence?: { memoryId: AtlasMemoryId
    revision: number
    name: boolean
    aliases: string[]
    type?: MemoryEntityType | undefined
    description?: string | undefined }[] | undefined }
/** 关系必须关联可查的记忆证据。 */
export interface MemoryRelation { from: AtlasEntityId
  to: AtlasEntityId
  label: string
  memoryId: AtlasMemoryId
  revision?: number | undefined }
/** 控制只改变后续召回与自动候选捕获。 */
export interface MemoryControls { recall: boolean
  capture: boolean
  sessions: Record<string, { recall: boolean
    capture: boolean }> }
/** 一条显式学习标记及其候选来源关系。 */
export interface AnswerFeedback {
  sessionId: SessionId
  messageId: MessageId
  version: string
  rating: 'positive' | 'negative'
  state: 'working' | 'ready' | 'empty' | 'failed' | 'paused' | 'unconfigured' | 'excluded'
  nativeVersion?: string | undefined
  recalled?: { id: AtlasMemoryId; version: string; revision: number }[] | undefined
  wrongRecall?: { id: AtlasMemoryId; queryHash: string } | undefined
  entries: { id: AtlasMemoryId; version: string; revision: number; created: boolean; autoAdopted?: true | undefined }[]
}
/** 版本只比较，清除和重试均针对已观察的标记。 */
export interface AnswerFeedbackRequest {
  sessionId: SessionId
  messageId: MessageId
  ifVersion: string | null
  action: 'positive' | 'negative' | 'clear' | 'retry'
  recallId?: AtlasMemoryId | undefined
  /** 当轮依据面板中实际显示的记录版本，直接改选时供 Host 核对。 */
  recallVersion?: string | undefined
}
/** 单一原子文档保证修订、来源和实体操作不会部分成功。 */
export interface MemorySnapshot { revision: number
  answerFeedback?: AnswerFeedback[] | undefined
  entries: MemoryEntry[]
  entities: MemoryEntity[]
  relations: MemoryRelation[]
  knowledgeLinks?: MemoryKnowledgeLink[] | undefined
  controls: MemoryControls
  governance?: MemoryGovernance | undefined }
/** 创建显式记忆；模型调用始终创建候选。 */
export interface MemoryCreateRequest { kind: MemoryKind
  scope: MemoryScope
  title: string
  text: string
  source: MemorySource
  candidate: boolean
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  entities?: AtlasEntityId[] }
/** 基于用户已经观察的版本执行单项操作。 */
export interface MemoryEditRequest {
  id: AtlasMemoryId
  ifVersion: string
  action: 'revise' | 'confirm' | 'withdraw' | 'forget' | 'enable' | 'disable' | 'rollback'
  text?: string
  title?: string
  scope?: MemoryScope
  /** 明确修订生成方案；不提供时正文修订使旧方案失效。 */
  methodPlan?: MethodPlan | undefined
  /** 本人保存新做法正文并明确沿用；旧检查记录不会提升为本次检查。 */
  adoptMethod?: true | undefined
  source?: MemorySource
  entities?: AtlasEntityId[] | undefined
  validFrom?: number | null | undefined
  validUntil?: number | null | undefined
  revision?: number
}
/** 成功值或可处理的业务拒绝。 */
export type MemoryResult<T> = { ok: true
  value: T } | { ok: false
    code: 'not-found' | 'conflict' | 'invalid' | 'validation-required' | 'feedback-required' | 'capture-disabled' |
      'preparation-failed' | 'unsupported-method' | 'cancelled' | 'permission-denied' | 'authorization-required' |
      'source-unavailable' | 'excluded' | 'temporary' | 'policy-changed' }
/** 从原生正反馈对应的成功回答提炼可编辑的方法候选。 */
export interface MethodCandidateRequest { sessionId: SessionId
  messageId: MessageId
  title: string
  text: string
  scope: MemoryScope }
/** 无工具、无历史、无其他记忆的独立模型探针。 */
export type MethodValidateRequest = { id: AtlasMemoryId
  ifVersion: string
  provider: string
  model: string } & ({ format: 'json'; sample?: { task: string; expectedJson: string } } | { format?: undefined; prompt: string; expected: string })
/** 一句话配置方法；新候选的稳定 ID 可用于未知结果读回。
 * @property id 新建目标或现有方法。
 * @property ifVersion 新建为 null，修订使用观察版本。
 */
export interface MethodPrepareRequest {
  id: AtlasMemoryId
  ifVersion: string | null
  preparationId: AtlasPreparationId
  instruction: string
  scope: MemoryScope
  provider: string
  model: string
}

/** 查询事实有效时点或时段，可指定 Atlas 已知证据的截止时刻。 */
export interface MemoryTimeQuery {
  asOf?: number | undefined
  until?: number | undefined
  knownAt?: number | undefined
}

/** 实体图查询只读取一个明确范围，候选须由用户显式纳入。 */
export interface MemoryGraphQuery { scope: MemoryScope
  includeCandidates: boolean
  /** 指定事实有效时刻。省略时读取当前关系。 */
  asOf?: number | undefined
  until?: number | undefined
  knownAt?: number | undefined
  compareAt?: number | undefined
  query?: string | undefined
  type?: MemoryEntityType | undefined
  entityId?: AtlasEntityId | undefined }
/** 同一持久修订的只读实体、关系与来源证据；截断不产生推断边。 */
export interface MemoryGraphSnapshot {
  revision: number
  scope: MemoryScope
  entities: MemoryEntity[]
  relations: MemoryRelation[]
  knowledgeLinks?: MemoryKnowledgeLinkView[] | undefined
  entries: MemoryEntry[]
  truncated: boolean
  matchedEntityIds?: AtlasEntityId[] | undefined
  /** 图中事实所属的其他已确认时段，按当前范围和读取上限投影。 */
  timeline?: Pick<MemoryEntry, 'id' | 'seriesId' | 'title' | 'text' | 'source' | 'validFrom' | 'validUntil' | 'createdAt' | 'recordedFrom'>[] | undefined
  /** 两个时点共同查询范围中的事实变化。 */
  comparison?: { before: MemoryEntry[]; after: MemoryEntry[]; missingEvidence: boolean; truncated: boolean } | undefined
}

/** 实体操作前按当前完整关联集合展示影响，不使用已截断子图。 */
export interface MemoryEntityImpact {
  entity: MemoryEntity
  memories: Pick<MemoryEntry, 'id' | 'version' | 'title' | 'status'>[]
}

/** 可选 OpenAI 兼容向量接口；仅凭据引用进入配置。 */
export interface MemoryEmbeddingSettings {
  /** 开启后，实际召回会向指定端点发送当前检索词与有效记忆。 */
  enabled: boolean
  /** 完整 embeddings 地址；仅接受 HTTPS 或本机 HTTP。 */
  endpoint: string
  /** 端点接受的向量模型标识，与聊天模型独立。 */
  model: string
  /** 留空用于不需要鉴权的本机服务。 */
  credentialRef: string
  /** 语义匹配的最低余弦相似度，取值为 0–1。 */
  minSimilarity: number
}
/** 向量化失败的可本地化类别，不含请求或响应正文。 */
export type MemoryEmbeddingFailure = 'missing-credential' | 'http' | 'invalid-response' | 'network' | 'timeout' | 'cancelled'
/** 配置与进程内派生索引状态；读取不触发外部请求。 */
export interface MemoryEmbeddingStatus {
  revision: number
  writable: boolean
  value: MemoryEmbeddingSettings
  state: 'unavailable' | 'disabled' | 'unconfigured' | 'idle' | 'loading' | 'ready' | 'failed'
  error: MemoryEmbeddingFailure | null
  httpStatus: number | null
  dimensions: number | null
  checkedAt: number | null
  cachedEntries: number
}
/** 观察原生设置修订后保存完整向量配置；保存不发请求。 */
export interface MemoryEmbeddingConfigureRequest { ifRevision: number; value: MemoryEmbeddingSettings }
