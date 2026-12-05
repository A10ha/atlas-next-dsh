/** Jev 有限选项判断、连接状态与原生 Session 审计数据。 @module */
import type {} from '@deepseek-ai/dsh-typert-protocol'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'

/** 消费者创建的单次判断身份，不代表持久授权。 */
export type DecisionId = Branded<'AtlasDecisionId'>
/**
 * 为消费者的稳定请求身份添加品牌。
 * @param value 请求标识。
 * @returns 具备品牌的请求标识。
 */
export function decisionId(value: string): DecisionId { return brandString<DecisionId>(value) }
/** 两个消费者分别管理用途许可与业务策略。 */
export type DecisionPurpose = 'knowledge' | 'tool'
/** 原生设置保存引用，不保存密钥。 */
export interface DecisionSettings {
  /** 明确开启远端连接；测试连接不会更改此许可。 */
  enabled: boolean
  /** 完整 System One HTTP 端点，仅允许 HTTPS 或受控本机 HTTP。 */
  endpoint: string
  /** 官方固定 Jev 版本或本机 Tev1 规格标签，不接受 latest 或 preview 别名。 */
  model: string
  /** 原生凭据引用，本机服务可留空；配置和审计不保存密钥。 */
  credentialRef: string
  /** 两种用途独立许可，关闭后不提供对应新判断。 */
  purposes: {
    /** 允许把获准知识状态送入独立审核，不直接确认知识。 */
    knowledge: boolean
    /** 允许把获准工具状态送入独立审核，不直接改变权限。 */
    tool: boolean
  }
}
/** 每个独立问题均允许模型明确弃权。 */
export interface DecisionQuestion {
  instructions: string
  criteria: Readonly<Record<string, string | null>> & { readonly abstain: string }
}
/** 同一完整状态上的独立问题，不读取同批其他问题的答案。 */
export type DecisionQuestions = Readonly<Record<string, DecisionQuestion>>
/** 调用者负责冻结来源许可、确切目标及策略版本，并在 state 中给出必要依据。 */
export interface DecisionRequest<Q extends DecisionQuestions = DecisionQuestions> {
  id: DecisionId
  purpose: DecisionPurpose
  policyVersion: string
  state: string
  questions: Q
}
/** Choice 的 confidence 是相对均匀分布的确定程度，不是操作正确率。 */
export type DecisionAnswers<Q extends DecisionQuestions = DecisionQuestions> = {
  readonly [K in keyof Q]: {
    readonly type: 'choice'
    readonly choice: Extract<keyof Q[K]['criteria'], string>
    readonly probabilities: Readonly<Record<Extract<keyof Q[K]['criteria'], string>, number>>
    readonly confidence: number
  }
}
/** 不从外部错误正文或异常消息拼接用户报告。 */
export type DecisionFailureCode = 'disabled' | 'purpose-disabled' | 'unconfigured' | 'missing-credential' |
  'invalid-credential' | 'invalid-request' | 'input-too-large' | 'busy' | 'cancelled' | 'timeout' |
  'http' | 'invalid-response' | 'network' | 'audit-unavailable' | 'configuration-changed' | 'closed'
/** 远端事实只在成功审计后可用；是否影子和是否准入归消费者。 */
export type DecisionResult<Q extends DecisionQuestions = DecisionQuestions> = {
  ok: true
  id: DecisionId
  sessionId: SessionId
  requestSeq: SessionSeq
  settledSeq: SessionSeq
  model: string
  answers: DecisionAnswers<Q>
  usage: { inputTokens: number | null; outputTokens: number | null }
} | {
  ok: false
  id: DecisionId
  sessionId: SessionId | null
  code: DecisionFailureCode
  httpStatus: number | null
}
/** 状态查询不会发出网络请求或更改用途开关。 */
export interface DecisionStatus {
  value: DecisionSettings
  revision: number
  writable: boolean
  state: 'disabled' | 'unconfigured' | 'idle' | 'busy' | 'ready' | 'failed'
  active: readonly DecisionId[]
  checkedAt: number | null
  error: DecisionFailureCode | null
  httpStatus: number | null
}
/** 发送前冻结的完整请求；密钥在冻结前单独解析并排除。 */
export interface DecisionRequestedData {
  id: DecisionId
  purpose: DecisionPurpose | 'connection-test'
  policyVersion: string
  connection: { endpoint: string; model: string; revision: number }
  state: string
  questions: DecisionQuestions
}
/** 审计远端判断或受控失败，不包含业务批准或执行成功声明。 */
export interface DecisionSettledData {
  id: DecisionId
  outcome: { ok: true; model: string; answers: DecisionAnswers; usage: { inputTokens: number | null; outputTokens: number | null } } |
    { ok: false; code: DecisionFailureCode; httpStatus: number | null }
}
/** 持久 Session 中唯一成对的成功审计；历史读取不授予当前策略许可。 */
export interface DecisionAudit {
  sessionId: SessionId
  requestSeq: SessionSeq
  settledSeq: SessionSeq
  request: DecisionRequestedData
  result: Extract<DecisionSettledData['outcome'], { ok: true }>
}
declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * 远端判断的冻结输入；必读审计记录，旧 reader 不可丢弃后继续自动动作。
     * @param data 请求身份、用途、连接版本及完整状态和问题。
     */
    'atlas-decision/requested': DecisionRequestedData
    /**
     * 判断事实或失败，不改变权限和知识状态；与 requested 身份配对。
     * @param data 请求身份和不含外部错误正文的结果。
     */
    'atlas-decision/settled': DecisionSettledData
  }
}

/** 可定位到连接表单的配置错误，不携带输入值。 */
export type DecisionSettingsField = 'endpoint' | 'model' | 'credentialRef' | 'connection'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** 连接设置校验失败，字段由所属界面本地化报告。 */
    'atlas-decision/settings-invalid': { readonly field: DecisionSettingsField }
  }
}
