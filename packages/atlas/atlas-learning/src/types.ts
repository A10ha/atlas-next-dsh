/** 后台提炼运行状态；知识、批次和审核结果由记忆服务持有。 @module */
import type { AtlasLearningBatchId, MemoryProposalDraft } from '@deepseek-ai/dsh-atlas-memory/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** 失败不会使聊天失败，也不会把待审知识自动确认。 */
export type LearningFailure = 'unconfigured-model' | 'input-too-large' | 'invalid-output' | 'model-failed' |
  'timeout' | 'cancelled' | 'stale' | 'source-unavailable' | 'audit-unavailable' | 'queue-full' | 'closed'
/** 当前进程拥有的任务；不用于恢复或重放执行。 */
export interface LearningRun {
  batchId: AtlasLearningBatchId
  phase: 'preparing' | 'extracting' | 'reviewing'
  sessionId: SessionId | null
}
/** 查询不读取或发送原文，不自动重试历史任务。 */
export interface LearningStatus {
  state: 'manual' | 'paused' | 'idle' | 'running' | 'unconfigured' | 'failed'
  active: LearningRun | null
  queued: number
  automaticAdmission: 'unconfigured' | 'review-only' | 'ready'
  error: LearningFailure | null
}
/** 只读试跑接受用户明确提交的文本和未发布的规则。 */
export interface LearningPreviewRequest {
  ifPolicyRevision: number
  text: string
  guidance: string
}
/** 试跑结果引用审计会话，候选只返回给本次调用者。 */
export interface LearningPreviewRun {
  sessionId?: SessionId | undefined
  proposals: MemoryProposalDraft[]
  rejected: number
  fromOriginal?: number | undefined
  usage?: { input: number; output: number } | undefined
  failure?: LearningFailure | undefined
}
/** 同一输入下当前规则与草稿的实际运行结果。 */
export type LearningPreviewResult = {
  ok: true
  provider: string
  model: string
  screenedOneOff?: number | undefined
  current: LearningPreviewRun
  draft: LearningPreviewRun
} | { ok: false; code: LearningFailure | 'invalid' | 'busy' }

/** 基础规则、当前补充规则及已选路由的只读说明。 */
export interface LearningRuleInfo {
  extraction: string
  background: string
  guidance: string
  provider: string
  model: string
}
