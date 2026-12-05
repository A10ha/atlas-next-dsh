/** 扫描上限、缺失用量和显式取消不能变成完整零用量报告。 */
import { expect, it, vi } from 'vitest'
import { SessionId, SessionSeq, SessionLogOffset, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { AtlasLearningBatchId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { DecisionId } from '@deepseek-ai/dsh-atlas-decision/types'
import { readUsage, sessionUsage } from '../src/usage.ts'

const header: SessionHeader = { id: SessionId('usage-limit'), version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: false }
const query = { since: null, until: 10000, utcOffsetMinutes: 480 }
const limits = { maxSessions: 2, maxSessionBytes: 1000, maxTotalBytes: 1500, maxEvents: 3 }
const events: SessionEvent[] = [
  { type: 'request/header', seq: SessionSeq(0), time: 10, data: { reason: 'initial', header: { config: { provider: 'fixture', model: 'measured' } } } },
  { type: 'assistant/attempt', seq: SessionSeq(1), time: 20, data: { turn: 0, step: 0, stream: [] } },
  { type: 'assistant/attempt', seq: SessionSeq(2), time: 30, data: { turn: 0, step: 0, stream: [
    { type: 'chunk', time: 30, chunk: { type: 'usage', usage: { inputTokens: 8, outputTokens: 2 } } },
  ] } },
]
it('uses the logged header route for attempts and keeps missing usage explicit', () => {
  const current = sessionUsage(header, events, 1, { ...query, since: 20, until: 30 })
  expect(current.session).toMatchObject({ calls: 1, unknownCalls: 1, input: 0, output: 0 })
  expect(current.models).toMatchObject([{ provider: 'fixture', model: 'measured', unknownCalls: 1 }])
  expect(current.requests).toMatchObject([{ sessionId: header.id, seq: 1, time: 20, provider: 'fixture', model: 'measured',
    status: 'interrupted', unknownCalls: 1 }])
  expect(sessionUsage(header, events, 3, query).requests).toEqual([])
})
it('groups real settlement times into local hours without changing daily totals', () => {
  const start = Date.UTC(2026, 10, 2, 16)
  const timed = events.map((event, index) => ({ ...event, time: start + index * 3600000 }))
  const current = sessionUsage(header, timed, 0, { since: start, until: start + 3 * 3600000, utcOffsetMinutes: 480, interval: 'hour' })
  expect(current.hours.map(row => [row.hour, row.calls, row.unknownCalls, row.input])).toEqual([
    ['2026-11-03T01', 1, 1, 0], ['2026-11-03T02', 1, 0, 8],
  ])
  expect(current.days).toMatchObject([{ day: '2026-11-03', calls: 2, input: 8, unknownCalls: 1 }])
})
it('counts learning retries and knowledge reviews from persisted events without including conversation turns', () => {
  const id = 'review' as DecisionId
  const learning: SessionEvent[] = [
    events[0]!,
    { type: 'turn/start', seq: SessionSeq(1), time: 12, data: { turn: 1 } },
    { type: 'user/message', seq: SessionSeq(2), time: 13, surfaceOp: 'append', data: createUserMessage({ content: [],
      source: { kind: 'atlas-memory-learning', batchId: 'batch' as AtlasLearningBatchId } }) },
    { ...events[1]!, seq: SessionSeq(3) },
    { ...events[2]!, seq: SessionSeq(4) },
    { type: 'atlas-decision/requested', seq: SessionSeq(5), time: 31, data: {
      id, purpose: 'knowledge', policyVersion: 'test', connection: { endpoint: '', model: 'reviewer', revision: 1 }, state: '', questions: {},
    } },
    { type: 'atlas-decision/settled', seq: SessionSeq(6), time: 32, data: {
      id, outcome: { ok: true, model: 'reviewer', answers: {}, usage: { inputTokens: 6, outputTokens: null } },
    } },
    { type: 'turn/end', seq: SessionSeq(7), time: 33, data: { turn: 1, reason: { kind: 'completed' } } },
    { type: 'turn/start', seq: SessionSeq(8), time: 34, data: { turn: 2 } },
    { ...events[2]!, seq: SessionSeq(9), time: 35 },
  ]
  const filtered = { ...query, scope: 'learning' as const, since: 14 }
  expect(sessionUsage(header, learning, 0, query).session.calls).toBe(4)
  const result = sessionUsage(header, learning, 0, filtered)
  expect(result.session).toMatchObject({ calls: 3, unknownCalls: 2, input: 14, output: 2 })
  expect(result.requests.map(row => [row.seq, row.provider, row.model])).toEqual([
    [3, 'fixture', 'measured'], [4, 'fixture', 'measured'], [6, 'jev', 'reviewer'],
  ])
  expect(sessionUsage(header, learning, 7, filtered).requests).toEqual([])
})
it('marks oversized, unmeasured and unreadable sessions as partial results and closes acquired handles', async () => {
  const close = vi.fn(async () => {})
  const persistence = {
    list: vi.fn(async () => [
      { header: { ...header, id: SessionId('readable'), createdAt: 3 }, revision: 'a', sizeBytes: 100 },
      { header: { ...header, id: SessionId('broken'), createdAt: 2 }, revision: 'b', sizeBytes: 100 },
      { header: { ...header, id: SessionId('too-old'), createdAt: 1 }, revision: 'c', sizeBytes: 100 },
    ]),
    open: vi.fn(async (id: string) => ({ header, inheritedEventCount: SessionLogOffset(0),
      read: async () => { if (id === 'broken') throw new Error('unreadable'); return { events, eventState: 'owned' } }, close })),
  }
  const report = await readUsage(persistence as never, query, limits, new AbortController().signal)
  expect(report).toMatchObject({ truncated: true, scannedSessions: 1, omittedSessions: 1, failedSessions: 1,
    totals: { calls: 2, unknownCalls: 1, input: 8, output: 2 } })
  expect(close).toHaveBeenCalledTimes(2)
  persistence.list.mockResolvedValue([{ header, revision: 'large', sizeBytes: 1001 }])
  expect((await readUsage(persistence as never, query, limits, new AbortController().signal)).omittedSessions).toBe(1)
  persistence.list.mockResolvedValue([{ header, revision: 'events', sizeBytes: 100 }])
  expect((await readUsage(persistence as never, query, { ...limits, maxEvents: 1 }, new AbortController().signal)).omittedSessions).toBe(1)
  const unmeasured = { list: async () => [{ header, revision: 'unmeasured' }] }
  expect((await readUsage(unmeasured as never, query, limits, new AbortController().signal)).omittedSessions).toBe(1)
})
it('rejects caller cancellation instead of returning a partial successful scan', async () => {
  const controller = new AbortController(); controller.abort()
  const persistence = { list: vi.fn(async () => [{ header, revision: 'a', sizeBytes: 100 }]) }
  await expect(readUsage(persistence as never, query, limits, controller.signal)).rejects.toThrow()
})

it('counts the sessions the caller can read and excludes denied sessions from scan limits', async () => {
  const denied = SessionId('unshared')
  const persistence = {
    list: vi.fn(async () => [{ header: { ...header, id: denied, createdAt: 1 }, sizeBytes: 100 }, { header, sizeBytes: 100 }]),
    stat: vi.fn(),
    open: vi.fn(async () => ({ header, inheritedEventCount: SessionLogOffset(0), read: async () => ({ events }), close: vi.fn() })),
  }
  const host = { isAuditSession: () => false, decisionFrame: () => undefined, allowsSession: (id: typeof denied) => id !== denied }
  const signal = new AbortController().signal
  const report = await readUsage(persistence as never, query, { ...limits, maxSessions: 1 }, signal, host)
  expect(report).toMatchObject({ truncated: false, scannedSessions: 1, omittedSessions: 0 })
  expect(report.requests).toHaveLength(2)
  expect(persistence.open).toHaveBeenCalledExactlyOnceWith(header.id, 'read', { signal })
  expect((await readUsage(persistence as never, { ...query, sessionId: denied }, limits, signal, host)).requests).toEqual([])
  expect(persistence.stat).not.toHaveBeenCalled()
})
