/** 版本价格、真实调用账目与共享预算的纯数据。 @module */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
/** 一个真实模型请求 attempt 的标识。 */
export type CostAttemptId = Branded<'AtlasCostAttemptId'>
/** 不重复相加的用量桶；reasoning 已包含于 output。 */
export interface CostUsage {
  readonly input: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly output: number
  readonly reasoning: number
}
/** 价格采用每百万 token 的整数微货币单位。 */
export interface PriceWrite {
  readonly provider: string
  readonly model: string
  readonly currency: string
  readonly inputMicroPerMillion: number
  readonly cacheReadMicroPerMillion: number
  readonly cacheWriteMicroPerMillion: number
  readonly outputMicroPerMillion: number
}
/** 追加后不可修改的价格版本。 */
export interface PriceVersion extends PriceWrite {
  readonly version: number
  readonly createdAt: number
}
/** 自动定价只使用目录的基础文本单价，缓存缺价保持未知。 */
export interface SyncedPriceSource {
  readonly provider: string
  readonly model: string
  readonly usdToCny: number
  readonly exchangeDate: string
  readonly missing: readonly ('cacheRead' | 'cacheWrite')[]
}
/** 统计展示用的参考价格；旧手工价格版本不增加持久字段。 */
export interface ReferencePrice extends PriceVersion {
  readonly source?: SyncedPriceSource
}
/** 自动价格保留最新参考值，不进入请求账目或预算。 */
export interface SyncedPrice extends PriceVersion {
  readonly source: SyncedPriceSource
}
/** 一个原生路由对应的明确目录来源。 */
export interface PricingBinding {
  readonly provider: string
  readonly model: string
  readonly catalogProvider: string
  readonly catalogModel: string
}
/** 用户选择自动来源时确认的手工版本，较新手工写入重新取得优先级。 */
export interface PricingSelection extends PricingBinding { readonly manualVersion: number }
/** 最近成功的美元兑人民币参考汇率。 */
export interface PricingExchange {
  readonly date: string
  readonly rate: number
}
/** 同步偏好与最近成功结果；旧账本可省略此字段。 */
export interface PricingState {
  readonly automatic: boolean
  readonly bindings: readonly PricingSelection[]
  readonly prices: readonly SyncedPrice[]
  readonly lastSyncedAt: number | null
  readonly exchange: PricingExchange | null
  readonly matched: number
  readonly protectedManual: number
  readonly unmatched: readonly { readonly provider: string; readonly model: string }[]
}
/** 查询失败保留上次参考价；错误不作为零金额。 */
export type PricingFailure = 'catalog' | 'exchange' | 'storage' | 'cancelled' | 'busy'
/** 当前进程的同步状态，不持久化网络请求。 */
export interface PricingView {
  readonly state: PricingState
  readonly pending: boolean
  readonly failure: PricingFailure | null
  readonly checkedAt: number | null
}
/** 可供用户选择的 models.dev 基础文本单价，单位美元/百万 Token。 */
export interface CatalogPrice {
  readonly provider: string
  readonly providerName: string
  readonly model: string
  readonly name: string
  readonly input: number
  readonly output: number
  readonly cacheRead: number | null
  readonly cacheWrite: number | null
}
/** 根会话及其子 Agent 共享的准入策略；预留为用户指定估算。 */
export interface BudgetWrite {
  readonly sessionId: SessionId
  readonly ifVersion: number | null
  readonly currency: string
  readonly limitMicro: number
  readonly reserveMicro: number
  readonly enabled: boolean
}
/** 当前预算版本。 */
export interface CostBudget {
  readonly rootId: SessionId
  readonly version: number
  readonly currency: string
  readonly limitMicro: number
  readonly reserveMicro: number
  readonly enabled: boolean
}
/** 人工根据账单核对未知费用。 */
export interface CostReconciliation {
  readonly amountMicro: number
  readonly currency: string
  readonly note: string
  readonly at: number
}
/** 每次实际调用只生成一条记录，价格保留请求时的版本。 */
export interface CostAttempt {
  readonly id: CostAttemptId
  readonly sessionId: SessionId | null
  readonly rootId: SessionId | null
  readonly provider: string
  readonly model: string
  readonly purpose: string | null
  readonly startedAt: number
  readonly endedAt: number | null
  readonly price: PriceVersion | null
  readonly currency: string | null
  readonly reservedMicro: number
  readonly amountMicro: number | null
  readonly usage: CostUsage | null
  readonly status: 'pending' | 'settled' | 'unknown' | 'reconciled'
  readonly reconciliation: CostReconciliation | null
}
/** 单文档账目快照，用于原子准入与结算。 */
export interface CostLedger {
  readonly prices: readonly PriceVersion[]
  readonly budgets: readonly CostBudget[]
  readonly attempts: readonly CostAttempt[]
  readonly pricing?: PricingState | undefined
}
/** 客户端可查看原始账目，未知金额永远保留 null。 */
export interface CostsCatalog extends CostLedger {
  readonly currencies: readonly {
    readonly currency: string
    readonly amountMicro: number
    readonly reservedMicro: number
  }[]
  readonly unknownCalls: number
}

/** 本地时间范围；结束时刻不包含在统计中，时区影响日期和小时分组。 */
export interface UsageQuery {
  /** 学习用量使用原生学习来源和知识复核审计筛选。省略时统计全部用量。 */
  readonly scope?: 'all' | 'learning' | undefined
  /** 指定时只读取此会话自己的结算记录。 */
  readonly sessionId?: SessionId | undefined
  readonly since: number | null
  readonly until: number
  readonly utcOffsetMinutes: number
  /** 仅短周期请求小时汇总；省略时保持每日汇总。 */
  readonly interval?: 'hour' | 'day' | undefined
}
/** 互不重叠的已知 token 桶；缺失用量单独计数。 */
export interface UsageTotals extends CostUsage {
  readonly calls: number
  readonly unknownCalls: number
}
/** 一个供应商或模型在选定时间内的用量。 */
export interface UsageGroup extends UsageTotals {
  readonly provider: string
  readonly model: string | null
}
/** 一个原生会话自己的调用，不重复计入 fork 继承前缀。 */
export interface UsageSession extends UsageTotals {
  readonly sessionId: SessionId
  readonly cwd: string | null
  readonly subagent: boolean
  readonly lastUsedAt: number
}
/** 按调用结算时间统计的本地日期用量。 */
export interface UsageDay extends UsageTotals { readonly day: string }
/** 固定 UTC 偏移后的本地小时，格式 YYYY-MM-DDTHH。 */
export interface UsageHour extends UsageTotals { readonly hour: string }
/** 原生结算记录；会话与事件序号共同标识一次实际调用，不含消息正文。 */
export interface UsageCall extends UsageTotals {
  /** 仅用于审计和计费，不能从用量页打开为交互会话。 */
  readonly auditOnly?: true
  readonly sessionId: SessionId
  readonly seq: number
  readonly time: number
  readonly provider: string
  readonly model: string
  readonly status: 'completed' | 'interrupted'
}
/** 由原生会话日志重新计算的只读用量；省略和失败始终可见。 */
export interface UsageReport {
  readonly query: UsageQuery
  readonly requests: readonly UsageCall[]
  /** 当前参考单价，用于明确标注的回溯估算，不代表历史账单。 */
  readonly prices: readonly ReferencePrice[]
  readonly pricing?: PricingView
  readonly totals: UsageTotals
  readonly sessions: readonly UsageSession[]
  readonly providers: readonly UsageGroup[]
  readonly models: readonly UsageGroup[]
  readonly days: readonly UsageDay[]
  /** 仅 interval=hour 时提供，不改变已保留的每日统计。 */
  readonly hours?: readonly UsageHour[]
  readonly scannedSessions: number
  readonly omittedSessions: number
  readonly failedSessions: number
  readonly truncated: boolean
  readonly updatedAt: number
}
