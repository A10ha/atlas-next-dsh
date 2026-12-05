/** 当前参考单价与原生记录的只读成本估算。 @module */
import type { ReferencePrice, UsageCall, UsageReport } from '@deepseek-ai/dsh-atlas-costs/types'
/** 按供应商和模型取最新版本，保留完整历史价格存储。
 * @param prices 历史价格版本。
 * @returns 当前单价列表。
 */
export function currentPrices(prices: readonly ReferencePrice[]): ReferencePrice[] {
  const rows = new Map<string, ReferencePrice>()
  for (const price of prices) {
    const key = JSON.stringify([price.provider, price.model])
    if ((rows.get(key)?.version ?? 0) < price.version) rows.set(key, price)
  }
  return [...rows.values()].sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model))
}
/** 未配置单价或缺失用量时不计算成本，币种分别累计。
 * @param calls 选中的逐次调用。
 * @param prices 当前参考单价。
 * @returns 已知估算与不能计价的调用数。
 */
export function estimateCost(calls: readonly UsageCall[], prices: readonly ReferencePrice[]): {
  amounts: { currency: string; amount: number }[]
  missing: number
} {
  const sums = new Map<string, number>()
  let missing = 0
  for (const call of calls) {
    const price = prices.find(row => row.provider === call.provider && row.model === call.model)
    if (price === undefined || call.unknownCalls > 0 || price.source?.missing.some(field => call[field] > 0)) { missing++; continue }
    const amount = (call.input * price.inputMicroPerMillion + call.output * price.outputMicroPerMillion +
      call.cacheRead * price.cacheReadMicroPerMillion + call.cacheWrite * price.cacheWriteMicroPerMillion) / 1e12
    sums.set(price.currency, (sums.get(price.currency) ?? 0) + amount)
  }
  return { amounts: [...sums].map(([currency, amount]) => ({ currency, amount })), missing }
}

/** 使用已保存的美元汇率，将本会话可计价的调用汇总为人民币。
 * @param report 单个会话的完整周期报告。
 * @returns 已估金额和未计价次数；无法读取完整会话时返回 null。
 */
export function sessionCostCny(report: UsageReport): { cny: number | null; missing: number; calls: number } | null {
  if (report.truncated || report.scannedSessions === 0) return null
  const rate = report.pricing?.state.exchange?.rate
  const prices = currentPrices(report.prices).filter(price => price.currency === 'CNY' || (price.currency === 'USD' && rate !== undefined))
  const { amounts, missing } = estimateCost(report.requests, prices)
  const cny = amounts.reduce((sum, row) => sum + (row.currency === 'USD' && rate !== undefined ? row.amount * rate : row.amount), 0)
  return { cny: amounts.length ? cny : null, missing, calls: report.requests.length }
}
