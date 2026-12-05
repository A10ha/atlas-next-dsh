/** 监测查询状态按插件实例持有；界面挂载后才读取历史会话。 @module */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client'
import type { CostsKey } from './locales.ts'
import type { UsageQuery, UsageReport } from '@deepseek-ai/dsh-atlas-costs/types'

/** 日期选项由客户端本地时区解释。 */
export type UsageRange = 'today' | '7d' | '30d' | 'all' | 'custom'
/** 用户选择的本地自然日起止日期，终日包含在范围内。 */
export interface UsageDates { readonly from: string; readonly to: string }
/** 保留上次完整回答，失效和读取失败均不清空已显示数据。 */
export interface UsageMonitorState {
  readonly scope: NonNullable<UsageQuery['scope']>
  readonly range: UsageRange
  readonly dates: UsageDates
  readonly status: 'idle' | 'loading' | 'ready' | 'error'
  readonly report: UsageReport | null
  readonly notice?: { readonly id: number; readonly key: CostsKey } | undefined
}
/** 将本地日期选项解析成明确时间戳。
 * @param range 日期选项。
 * @param now 当前时刻。
 * @param dates 自定义范围的本地日期，终日包含在内。
 * @returns 查询参数；无效自定义范围会抛错。
 */
export function usageQuery(range: UsageRange, now: Date, dates?: UsageDates): UsageQuery {
  if (range === 'custom') {
    const query = dates === undefined ? null : customUsageQuery(dates, now)
    if (query === null) throw new Error('Invalid usage date range')
    return query
  }
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  if (range === '7d') start.setDate(start.getDate() - 6)
  if (range === '30d') start.setDate(start.getDate() - 29)
  return { since: range === 'all' ? null : start.getTime(), until: now.getTime(), utcOffsetMinutes: -now.getTimezoneOffset(), interval: range === 'today' ? 'hour' : 'day' }
}

function localDay(date: Date): string {
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
function initialDates(): UsageDates {
  const now = new Date(); const start = new Date(now); start.setDate(start.getDate() - 6)
  return { from: localDay(start), to: localDay(now) }
}
/** 解析原生日历输入，不接受溢出日期、反向区间或未来起点。
 * @param dates 本地起止日期。
 * @param now 当前时间，今天的范围截至当前时刻。
 * @returns 明确查询参数；输入无效时为 null。
 */
export function customUsageQuery(dates: UsageDates, now: Date): UsageQuery | null {
  if (![dates.from, dates.to].every(value => /^\d{4}-\d{2}-\d{2}$/.test(value))) return null
  const start = new Date(dates.from + 'T00:00:00'); const end = new Date(dates.to + 'T00:00:00')
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
    localDay(start) !== dates.from || localDay(end) !== dates.to ||
    start > end || start > now || dates.to > localDay(now)) return null
  end.setDate(end.getDate() + 1)
  return { since: start.getTime(), until: Math.min(end.getTime(), now.getTime()), utcOffsetMinutes: -now.getTimezoneOffset(),
    interval: dates.from === dates.to ? 'hour' : 'day' }
}

/** 原生流只令查询失效，不主动扫描隐藏页面的日志。 */
export class UsageMonitor {
  /** 框架 hook 读取的稳定源。 */
  readonly store = createSnapshotStore<UsageMonitorState>({ scope: 'all', range: '7d', dates: initialDates(), status: 'idle', report: null })
  private noticeId = 0
  private current(readId: number): boolean { return !this.closed && readId === this.readId }
  private readId = 0
  private closed = false
  private controller: AbortController | undefined
  constructor(private readonly remote: Pick<ClientRemote['atlasCosts'], 'usage'>) {}
  /** 切换统计类别并撤下上一个类别的统计。
   * @param scope 全部用量或学习用量。
   */
  selectScope(scope: UsageMonitorState['scope']): void {
    const current = this.store.getSnapshot()
    if (current.scope === scope) return
    this.controller?.abort(); this.readId++
    this.store.set({ ...current, scope, status: 'idle', report: null })
  }
  /** 选择范围并清除不属于此范围的旧回答。
   * @param range 日期选项。
   */
  select(range: UsageRange): void {
    this.controller?.abort(); this.readId++
    this.store.set({ ...this.store.getSnapshot(), range, status: 'idle', report: null })
  }
  /** 提交已由日期输入校验的自定义范围。
   * @param dates 本地起止日期。
   */
  selectDates(dates: UsageDates): void {
    this.controller?.abort(); this.readId++
    this.store.set({ ...this.store.getSnapshot(), range: 'custom', dates, status: 'idle', report: null })
  }
  /** 原生结算变更后，保留旧值但要求当前可见页面重新读取。 */
  invalidate(): void {
    if (this.closed) return
    this.controller?.abort(); this.readId++
    this.store.set({ ...this.store.getSnapshot(), status: 'idle' })
  }
  /** 标明连接失效，保留旧值供用户核对。 */
  unavailable(): void {
    if (this.closed) return
    this.controller?.abort(); this.readId++
    this.store.set({ ...this.store.getSnapshot(), status: 'error' })
  }
  /** 读取当前选定范围，较旧读取和卸载后的结果不得发布。 @returns 本次读取结束。 */
  async refresh(): Promise<void> {
    if (this.closed || this.store.getSnapshot().status === 'loading') return
    const readId = ++this.readId
    this.controller?.abort()
    const controller = this.controller = new AbortController()
    const current = this.store.getSnapshot()
    this.store.set({ ...current, status: 'loading' })
    try {
      const query = usageQuery(current.range, new Date(), current.dates)
      const response = await this.remote.usage(current.scope === 'all' ? query : { ...query, scope: current.scope }, controller.signal)
      if (!response.ok) throw response.error
      if (this.current(readId)) this.store.set({ ...this.store.getSnapshot(), range: current.range, dates: current.dates, status: 'ready', report: response.value })
    } catch (_error) {
      if (this.current(readId)) this.store.set({ ...this.store.getSnapshot(), status: 'error' })
    }
  }
  /** 发布独立于设置页生命周期的保存结果。
   * @param key 本地化提示键。
   */
  notify(key: CostsKey): void { if (!this.closed) this.store.set({ ...this.store.getSnapshot(), notice: { id: ++this.noticeId, key } }) }
  /** 关闭当前保存结果。 */
  dismiss(): void { this.store.set({ ...this.store.getSnapshot(), notice: undefined }) }
  /** 中止当前查询并忽略所有迟到结果。 */
  dispose(): void { this.closed = true; this.readId++; this.controller?.abort() }
}
