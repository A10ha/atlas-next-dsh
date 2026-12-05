/** 日期补齐、长周期合并和未知值必须保持真实 token 总量。 */
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UsageReport, UsageTotals } from '@deepseek-ai/dsh-atlas-costs/types'
import { usageTrend, modelTrends, totalTokens } from '../src/client/usage-charts.ts'
const known: UsageTotals = { input: 10, output: 4, cacheRead: 6, cacheWrite: 0, reasoning: 2, calls: 1, unknownCalls: 0 }
const empty: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, unknownCalls: 0 }
const base: UsageReport = { query: { since: Date.UTC(2026, 10, 1), until: Date.UTC(2026, 10, 4), utcOffsetMinutes: 0 },
  requests: [], prices: [], totals: known, days: [{ ...known, day: '2026-11-02' }], models: [], providers: [], sessions: [], scannedSessions: 1,
  omittedSessions: 0, failedSessions: 0, truncated: false, updatedAt: 0 }

it('fills daily gaps with zero only when the scan is complete', () => {
  const complete = usageTrend(base)
  expect(complete.points.map(point => [point.id, point.input])).toEqual([['2026-11-01', 0], ['2026-11-02', 10], ['2026-11-03', 0]])
  const partial = usageTrend({ ...base, truncated: true })
  expect(partial.points.map(point => point.input)).toEqual([null, 10, null])
  const unknown = usageTrend({ ...base, days: [{ ...empty, calls: 1, unknownCalls: 1, day: '2026-11-02' }] })
  expect(unknown.points[1]).toMatchObject({ input: 0, partial: false, known: { calls: 1, unknownCalls: 1 } })
})
it('uses actual local hourly buckets and leaves later hours outside the query', () => {
  const hourly = usageTrend({ ...base, query: { since: Date.UTC(2026, 10, 2, 16), until: Date.UTC(2026, 10, 2, 18, 20), utcOffsetMinutes: 480, interval: 'hour' },
    hours: [{ ...known, hour: '2026-11-03T01' }] })
  expect(hourly.interval).toBe('hour')
  expect(hourly.points.map(point => [point.id, point.input])).toEqual([['2026-11-03T00', 0], ['2026-11-03T01', 10], ['2026-11-03T02', 0]])
})
it('sorts all-time days and combines long periods without losing or duplicating tokens', () => {
  const long = usageTrend({ ...base, query: { since: null, until: Date.UTC(2026, 10, 4), utcOffsetMinutes: 0 },
    days: [{ ...known, day: '2026-11-02' }, { ...known, day: '2024-01-02' }] })
  expect(long.interval).toBe('month')
  expect(long.points[0]?.id).toBe('2024-01')
  expect(long.points.reduce((sum, point) => sum + totalTokens(point.known), 0)).toBe(40)
})
it('keeps same-time models separate and adds zero for calls without tokens', () => {
  const models = ['one', 'two'].map(model => ({ ...known, provider: 'provider', model }))
  const requests = models.map((model, seq) => ({ ...model, sessionId: SessionId('session'), seq,
    time: Date.UTC(2026, 10, 2), status: 'completed' as const }))
  const trend = modelTrends({ ...base, models, requests })
  expect(trend.series).toHaveLength(2)
  expect(trend.series.map(row => row.points[1]!.known.calls)).toEqual([1, 1])
  const missing = modelTrends({ ...base, models, requests: [...requests, { ...requests[0]!, ...empty, calls: 1, unknownCalls: 1 }] })
  expect(missing.series[0]!.points[1]).toMatchObject({ input: 10, partial: false, known: { calls: 2, unknownCalls: 1 } })
})
