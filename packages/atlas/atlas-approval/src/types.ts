/** 会话级语义审核选择、可见状态与原生审计事件。 @module */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { DecisionId } from '@deepseek-ai/dsh-atlas-decision/types'

/** 自动模式只增加原生 allow 之后的审核，不覆盖已有 ask/deny。 */
export type ApprovalMode = 'off' | 'shadow' | 'automatic'
/** 实际受限原生工具集合；不接受前缀或模型自报效果。 */
export type ReviewedTool = 'write' | 'edit'
/** 当前进程的会话选择不继承到重启、子会话或卸载后重装。 */
export interface ApprovalSelection {
  mode: ApprovalMode
  tools: ReviewedTool[]
  scope: 'workspace'
}
/** 失败或不完整判断一律保留人工流程。 */
export type ApprovalFailureCode = 'unconfigured' | 'invalid-selection' | 'audit-unavailable' | 'cancelled' |
  'configuration-changed' | 'decision-failed' | 'uncertain' | 'unsupported' | 'native-never' | 'missing-intent' | 'closed'
/** 最近一次附加审核结果，不表示文件执行完成。 */
export interface ApprovalObservation {
  tool: string
  callId: ToolCallId
  outcome: 'allowed' | 'manual' | 'shadow' | 'unsupported'
  reason: ApprovalFailureCode | 'low-risk'
  decisionId: DecisionId | null
}
/** 状态查询不读取文件或调用远端。 */
export interface ApprovalStatus {
  sessionId: SessionId
  mode: ApprovalMode
  tools: readonly ReviewedTool[]
  scope: 'workspace'
  revision: number
  automaticAvailable: boolean
  thresholdsConfigured: boolean
  connectionReady: boolean
  last: ApprovalObservation | null
  error: ApprovalFailureCode | null
}
/** 部署必须显式校准两个阈值；confidence 不是正确率。 */
export interface ApprovalThresholds {
  /** 已校准策略要求的最低所选选项概率，范围 0 到 1。 */
  minProbability: number
  /** 已校准策略要求的最低 Choice 集中程度，范围 0 到 1，不是正确率。 */
  minConfidence: number
}
/** 记录人类选择，不能据历史记录恢复自动授权。 */
export interface ApprovalConfiguredData {
  selection: ApprovalSelection
  revision: number
  policyVersion: string
}
/** 已审计的附加审核结论；原生 guard、sandbox 与观察版本检查仍继续执行。 */
export interface ApprovalObservedData extends ApprovalObservation {
  revision: number
  policyVersion: string
}
/** 文件审核的持久化帧；只记录意见与设置，不恢复自动准入。 */
export type ApprovalAuditFrame =
  | { type: 'atlas-approval/configured'; data: ApprovalConfiguredData }
  | { type: 'atlas-approval/observed'; data: ApprovalObservedData }

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * 人类通过原生命令选择当前会话审核方式；必读，不可恢复执行许可。
     * @param data 完整选择、会话修订与审核策略版本。
     */
    'atlas-approval/configured': ApprovalConfiguredData
    /**
     * 原生 allow 后附加审核的结论；必读，不声明操作已执行。
     * @param data 调用身份、决策身份、结论及当前策略修订。
     */
    'atlas-approval/observed': ApprovalObservedData
  }
}
