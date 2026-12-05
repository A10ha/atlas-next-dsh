/** 按可见周期合并图表数据；未上报的 token 按零展示，扫描遗漏保留缺口。 @module */
import type { UsageReport, UsageTotals } from '@deepseek-ai/dsh-atlas-costs/types'

/** 图表中的互斥 token 桶。 */
export const tokenFields = ['input', 'output', 'cacheRead', 'cacheWrite'] as const
/** 扫描不完整时，尚无读数的图表值留空。 */
export interface UsagePoint {
  readonly id: string
  readonly label: string
  readonly axisLabel: string
  readonly known: UsageTotals
  readonly partial: boolean
  readonly input: number | null
  readonly output: number | null
  readonly cacheRead: number | null
  readonly cacheWrite: number | null
}
/** 长周期按周、月或年合并，不向单个图表堆入全部日期。 */
export type TrendInterval = 'hour' | 'day' | 'week' | 'month' | 'year'
const dayMs = 86400000
function empty(): UsageTotals { return { calls: 0, unknownCalls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 } }
function sum(a: UsageTotals, b: UsageTotals): UsageTotals {
  return { calls: a.calls + b.calls, unknownCalls: a.unknownCalls + b.unknownCalls, input: a.input + b.input,
    output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite,
    reasoning: a.reasoning + b.reasoning }
}
/** 合计互斥桶，不重复增加推理 token。
 * @param value 已知用量。
 * @returns 已知 token 总数。
 */
export function totalTokens(value: UsageTotals): number { return value.input + value.output + value.cacheRead + value.cacheWrite }
/** 构造图表点；扫描不完整且没有已知用量时保留缺口。
 * @param id 稳定分组标识。
 * @param label 完整显示标签。
 * @param known 已知计数。
 * @param partial 整份扫描是否不完整。
 * @returns 图表值与可访问的原始计数。
 */
export function usagePoint(id: string, label: string, known: UsageTotals, partial: boolean): UsagePoint {
  const missing = totalTokens(known) === 0 && partial
  return { id, label, axisLabel: label, known, partial,
    input: missing ? null : known.input, output: missing ? null : known.output,
    cacheRead: missing ? null : known.cacheRead, cacheWrite: missing ? null : known.cacheWrite }
}
function startOf(date: Date, interval: TrendInterval): Date {
  const result = new Date(date)
  result.setUTCMinutes(0, 0, 0)
  if (interval !== 'hour') result.setUTCHours(0)
  if (interval === 'week') result.setUTCDate(result.getUTCDate() - (result.getUTCDay() + 6) % 7)
  if (interval === 'month' || interval === 'year') result.setUTCDate(1)
  if (interval === 'year') result.setUTCMonth(0)
  return result
}
function next(date: Date, interval: TrendInterval): void {
  if (interval === 'hour') date.setUTCHours(date.getUTCHours() + 1)
  else if (interval === 'month') date.setUTCMonth(date.getUTCMonth() + 1)
  else if (interval === 'year') date.setUTCFullYear(date.getUTCFullYear() + 1)
  else date.setUTCDate(date.getUTCDate() + (interval === 'week' ? 7 : 1))
}
function keyOf(date: Date, interval: TrendInterval): string {
  return date.toISOString().slice(0, interval === 'hour' ? 13 : interval === 'month' ? 7 : interval === 'year' ? 4 : 10)
}
/** 从实际小时或每日汇总补齐可见区间；长周期保留完整总量。
 * @param report 原生统计报告。
 * @returns 排序后的图表点与分桶粒度。
 */
export function usageTrend(report: UsageReport): { points: UsagePoint[]; interval: TrendInterval } {
  const offset = report.query.utcOffsetMinutes * 60000
  const last = new Date(Math.max(0, report.query.until - 1) + offset)
  const firstDay = [...report.days].sort((a, b) => a.day.localeCompare(b.day))[0]
  const first = report.query.since === null ? firstDay === undefined ? null : new Date(firstDay.day + 'T00:00:00Z') :
    new Date(report.query.since + offset)
  if (first === null || first > last) return { points: [], interval: 'day' }
  const days = (last.getTime() - first.getTime()) / dayMs
  const interval: TrendInterval = report.query.interval === 'hour' ? 'hour' : days <= 45 ? 'day' : days <= 180 ? 'week' : days <= 1826 ? 'month' : 'year'
  const grouped = new Map<string, UsageTotals>()
  if (interval === 'hour') {
    if (report.hours === undefined) return { points: [], interval }
    for (const row of report.hours) grouped.set(row.hour, sum(grouped.get(row.hour) ?? empty(), row))
  } else for (const row of report.days) {
    const key = keyOf(startOf(new Date(row.day + 'T00:00:00Z'), interval), interval)
    grouped.set(key, sum(grouped.get(key) ?? empty(), row))
  }
  const points: UsagePoint[] = []
  const date = startOf(first, interval)
  while (date <= last) {
    const id = keyOf(date, interval)
    points.push(usagePoint(id, interval === 'hour' ? id.replace('T', ' ') + ':00' : id, grouped.get(id) ?? empty(), report.truncated))
    next(date, interval)
  }
  return { points, interval }
}
/** 热力图按供应商和模型分别建行。 */
export interface ModelTrend {
  readonly id: string
  readonly label: string
  readonly provider: string
  readonly model: string | null
  readonly points: readonly UsagePoint[]
}
/** 将逐次结算按供应商、模型和时间分桶。
 * @param report 原生统计报告。
 * @returns 共享时间轴及每个模型的独立序列。
 */
export function modelTrends(report: UsageReport): { points: UsagePoint[]; interval: TrendInterval; series: ModelTrend[] } {
  const trend = usageTrend(report)
  const offset = report.query.utcOffsetMinutes * 60000
  const groups = new Map<string, Map<string, UsageTotals>>()
  for (const call of report.requests) {
    const model = JSON.stringify([call.provider, call.model])
    let buckets = groups.get(model)
    if (buckets === undefined) { buckets = new Map(); groups.set(model, buckets) }
    const id = keyOf(startOf(new Date(call.time + offset), trend.interval), trend.interval)
    buckets.set(id, sum(buckets.get(id) ?? empty(), call))
  }
  const models = [...report.models].sort((a, b) =>
    JSON.stringify([a.provider, a.model]).localeCompare(JSON.stringify([b.provider, b.model])))
  return { ...trend, series: models.map((model) => {
    const id = JSON.stringify([model.provider, model.model])
    return { id, provider: model.provider, model: model.model, label: `${model.provider} / ${model.model ?? ''}`, points: trend.points.map(point =>
      usagePoint(point.id, point.label, groups.get(id)?.get(point.id) ?? empty(), report.truncated)) }
  }) }
}
