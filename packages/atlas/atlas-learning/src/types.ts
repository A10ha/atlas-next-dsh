/** 后台提炼运行状态；知识、批次和审核结果由记忆服务持有。 @module */
import type { AtlasLearningBatchId } from '@deepseek-ai/dsh-atlas-memory/types'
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
