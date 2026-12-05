/** 余额查询的公开配置与脱敏读回，不包含凭据值。 @module */
/** 已接入的官方响应格式，可显式用于兼容的供应商路由。 */
export type BalanceAdapter = 'deepseek' | 'openrouter'
/** 查询端点与 DSH 凭据引用；保存配置本身不发送请求。 */
export interface BalanceQuery {
  /** 显式选择的响应格式。 */
  adapter: BalanceAdapter
  /** 不含秘密、查询参数或片段的 HTTPS 地址。 */
  endpoint: string
  /** 本机原生凭据服务中的引用，不是密钥值。 */
  credentialRef: string
}
/** 远端货币值按币种展示，绝不与本地用量合计。 */
export interface BalanceValue {
  currency: string
  remaining: string
  granted?: string
  toppedUp?: string
  purchased?: string
  used?: string
  available?: boolean
}
/** 失败只返回可本地化的类别，不回传响应正文或请求头。 */
export type BalanceFailureCode = 'missing-credential' | 'http' | 'invalid-response' | 'network' | 'timeout' | 'cancelled'
/** 某一路由的查询配置、最近成功值和当前可信状态。 */
export interface ProviderBalanceView {
  provider: string
  query: BalanceQuery | null
  status: 'unsupported' | 'unconfigured' | 'idle' | 'loading' | 'success' | 'stale' | 'failed'
  values: BalanceValue[]
  updatedAt: number | null
  checkedAt: number | null
  stale: boolean
  error: BalanceFailureCode | null
  httpStatus: number | null
}
/** 原生设置修订与全部路由的余额读回；读取不会发起账户查询。 */
export interface BalanceCatalog { revision: number; writable: boolean; providers: ProviderBalanceView[] }
/** 基于观察修订写入查询配置；null 重置用户层覆盖。 */
export interface BalanceConfigureRequest { provider: string; query: BalanceQuery | null; ifRevision: number }
