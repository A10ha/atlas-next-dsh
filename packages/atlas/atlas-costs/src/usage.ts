/** 从原生会话结算事件生成有限只读统计，不保存第二份调用账本。 @module */
import { lastAssistantStreamChunk } from '@deepseek-ai/dsh-llm'
import * as sessionRuntime from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-atlas-learning'
import type {} from '@deepseek-ai/dsh-atlas-memory'
import type { DecisionAuditFrame } from '@deepseek-ai/dsh-atlas-decision'
import type { DecisionId } from '@deepseek-ai/dsh-atlas-decision/types'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import type { SessionPersistence } from '@deepseek-ai/dsh-session-persistence'
import type { UsageCall, UsageDay, UsageGroup, UsageHour, UsageQuery, UsageReport, UsageSession, UsageTotals } from './types.ts'

/** 历史读取上限超过时返回不完整标识，不把遗漏当作零。 */
export interface UsageLimits {
  maxSessions: number
  maxSessionBytes: number
  maxTotalBytes: number
  maxEvents: number
}
/** 新建互不重叠的统计桶。
 * @returns 全零的已知计数。
 */
export function emptyUsage(): UsageTotals {
  return { calls: 0, unknownCalls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }
}
function add(left: UsageTotals, right: UsageTotals): UsageTotals {
  return { calls: left.calls + right.calls, unknownCalls: left.unknownCalls + right.unknownCalls,
    input: left.input + right.input, output: left.output + right.output,
    cacheRead: left.cacheRead + right.cacheRead, cacheWrite: left.cacheWrite + right.cacheWrite,
    reasoning: left.reasoning + right.reasoning }
}
interface SessionUsage { requests: UsageCall[]; session: UsageSession; models: UsageGroup[]; days: UsageDay[]; hours: UsageHour[] }

/** 用量读取所用的审计格式和调用人会话范围。 */
export interface UsageHost {
  readonly isAuditSession: (header: SessionHeader) => boolean
  readonly decisionFrame: (event: SessionEvent) => DecisionAuditFrame | undefined
  readonly allowsSession: (sessionId: SessionHeader['id']) => boolean
}

// 独立包的原版服务使用自己的审计帧和会话分类。
const nativeSession: typeof sessionRuntime = sessionRuntime
const atlasUsageHost: UsageHost = {
  isAuditSession: header => nativeSession.isModelAuditSession(header),
  decisionFrame: event => event.type === 'atlas-decision/requested' || event.type === 'atlas-decision/settled' ? event : undefined,
  allowsSession: () => true,
}

/** 折叠当前会话自己的结算事件；继承前缀只提供路由信息。
 * @param header 原生会话头。
 * @param events 有限原生事件数组。
 * @param inheritedEventCount 该会话继承的逻辑前缀长度。
 * @param query 统计范围与日期时区。
 * @param host 部署使用的审计格式及会话分类。
 * @returns 当前会话的已知统计与缺失用量计数。
 */
export function sessionUsage(
  header: SessionHeader, events: readonly SessionEvent[], inheritedEventCount: number, query: UsageQuery,
  host: UsageHost = atlasUsageHost,
): SessionUsage {
  let route = { provider: '', model: '' }
  let totals = emptyUsage()
  let lastUsedAt = 0
  const requests: UsageCall[] = []
  const models = new Map<string, UsageGroup>()
  const days = new Map<string, UsageDay>()
  const hours = new Map<string, UsageHour>()
  const reviews = new Map<DecisionId, string>()
  const auditOnly = host.isAuditSession(header)
  let learning = false
  for (const event of events) {
    if (event.type === 'request/header') route = { provider: event.data.header.config.provider, model: event.data.header.config.model }
    if (event.type === 'request/context') route = { provider: event.data.provider, model: event.data.model }
    if (event.type === 'turn/start') learning = false
    if (event.type === 'user/message') {
      const { source } = event.data
      if (source.kind === 'atlas-memory-learning' ||
        source.kind === 'atlas-memory-task' && source.task !== 'schedule-recall') learning = true
    }
    const frame = host.decisionFrame(event)
    if (frame?.type === 'atlas-decision/requested' && frame.data.purpose === 'knowledge') {
      reviews.set(frame.data.id, frame.data.connection.model)
    }
    if (event.seq < inheritedEventCount || event.time < (query.since ?? 0) || event.time >= query.until) continue
    let provider: string, model: string, row: UsageTotals, status: UsageCall['status']
    if (frame?.type === 'atlas-decision/settled') {
      const requested = reviews.get(frame.data.id)
      if (requested === undefined) continue
      const { outcome } = frame.data
      const usage = outcome.ok ? outcome.usage : undefined
      provider = 'jev'
      model = outcome.ok ? outcome.model : requested
      status = outcome.ok ? 'completed' : 'interrupted'
      row = { ...emptyUsage(), calls: 1,
        unknownCalls: Number(usage === undefined || usage.inputTokens === null || usage.outputTokens === null),
        input: usage?.inputTokens ?? 0, output: usage?.outputTokens ?? 0 }
    } else if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
      if (query.scope === 'learning' && !learning) continue
      const source = event.type === 'assistant/message' ? event.data.message.source : undefined
      provider = source?.provider ?? route.provider
      model = source?.model ?? route.model
      status = event.type === 'assistant/message' ? 'completed' : 'interrupted'
      const usage = (event.type === 'assistant/message' ? event.data.usage : undefined) ??
        lastAssistantStreamChunk(event.data.stream, 'usage')?.usage
      row = usage === undefined ? { ...emptyUsage(), calls: 1, unknownCalls: 1 } :
        { calls: 1, unknownCalls: 0, input: usage.inputTokens, output: usage.outputTokens,
          cacheRead: usage.cacheReadTokens ?? 0, cacheWrite: usage.cacheWriteTokens ?? 0, reasoning: usage.reasoningTokens ?? 0 }
    } else continue
    requests.push({ ...row, sessionId: header.id, seq: event.seq, time: event.time, provider, model, status,
      ...(auditOnly || header.cwd === undefined && (learning || frame?.type === 'atlas-decision/settled') ? { auditOnly: true } : {}) })
    totals = add(totals, row)
    lastUsedAt = Math.max(lastUsedAt, event.time)
    const key = JSON.stringify([provider, model])
    models.set(key, { ...add(models.get(key) ?? emptyUsage(), row), provider, model })
    const local = new Date(event.time + query.utcOffsetMinutes * 60000).toISOString()
    const day = local.slice(0, 10)
    days.set(day, { ...add(days.get(day) ?? emptyUsage(), row), day })
    if (query.interval === 'hour') {
      const hour = local.slice(0, 13)
      hours.set(hour, { ...add(hours.get(hour) ?? emptyUsage(), row), hour })
    }
  }
  return { requests, session: { ...totals, sessionId: header.id, cwd: header.cwd ?? null, subagent: header.origin === 'subagent', lastUsedAt },
    models: [...models.values()], days: [...days.values()], hours: [...hours.values()] }
}

/** 有限读取持久会话，失败保留可计算部分并明确缺失会话数。
 * @param persistence 原生持久服务。
 * @param query 时间范围。
 * @param limits 单次查询的部署上限。
 * @param signal 调用生命周期。
 * @param host 部署使用的审计格式与允许读取的会话。
 * @returns 不包含消息正文或价格推断的用量报告。
 */
export async function readUsage(
  persistence: SessionPersistence, query: UsageQuery, limits: UsageLimits, signal: AbortSignal,
  host: UsageHost = atlasUsageHost,
): Promise<UsageReport> {
  const candidates = query.sessionId === undefined
    ? await persistence.list({ signal })
    : host.allowsSession(query.sessionId) ? [await persistence.stat(query.sessionId, { signal })] : []
  const stored = candidates.filter(row => row !== undefined).filter(row => host.allowsSession(row.header.id))
    .sort((a, b) => b.header.createdAt - a.header.createdAt)
  const sessions: UsageSession[] = []
  const requests: UsageCall[] = []
  const models = new Map<string, UsageGroup>()
  const providers = new Map<string, UsageGroup>()
  const days = new Map<string, UsageDay>()
  const hours = new Map<string, UsageHour>()
  let totals = emptyUsage()
  let scannedSessions = 0; let failedSessions = 0; let omittedSessions = Math.max(0, stored.length - limits.maxSessions); let bytes = 0
  for (const snapshot of stored.slice(0, limits.maxSessions)) {
    signal.throwIfAborted()
    if (snapshot.sizeBytes === undefined || snapshot.sizeBytes > limits.maxSessionBytes ||
      bytes + snapshot.sizeBytes > limits.maxTotalBytes ||
      (snapshot.eventCount !== undefined && snapshot.eventCount > limits.maxEvents)) { omittedSessions++; continue }
    bytes += snapshot.sizeBytes
    try {
      const handle = await persistence.open(snapshot.header.id, 'read', { signal })
      let current: SessionUsage | undefined
      try {
        const { events } = await handle.read(0, limits.maxEvents + 1, { signal })
        if (events.length > limits.maxEvents) { omittedSessions++; continue }
        current = sessionUsage(handle.header, events, handle.inheritedEventCount, query, host)
      } finally { await handle.close() }
      scannedSessions++
      if (current.session.calls > 0) sessions.push(current.session)
      requests.push(...current.requests)
      totals = add(totals, current.session)
      for (const row of current.models) {
        const key = JSON.stringify([row.provider, row.model])
        models.set(key, { ...add(models.get(key) ?? emptyUsage(), row), provider: row.provider, model: row.model })
        providers.set(row.provider, { ...add(providers.get(row.provider) ?? emptyUsage(), row), provider: row.provider, model: null })
      }
      for (const row of current.days) days.set(row.day, { ...add(days.get(row.day) ?? emptyUsage(), row), day: row.day })
      for (const row of current.hours) hours.set(row.hour, { ...add(hours.get(row.hour) ?? emptyUsage(), row), hour: row.hour })
    } catch (_error) {
      signal.throwIfAborted()
      failedSessions++
    }
  }
  return { query, totals, prices: [],
    requests: requests.sort((a, b) => b.time - a.time || a.sessionId.localeCompare(b.sessionId) || b.seq - a.seq),
    sessions: sessions.sort((a, b) => b.lastUsedAt - a.lastUsedAt),
    providers: [...providers.values()].sort((a, b) =>
      b.input + b.output + b.cacheRead + b.cacheWrite - a.input - a.output - a.cacheRead - a.cacheWrite),
    models: [...models.values()].sort((a, b) =>
      b.input + b.output + b.cacheRead + b.cacheWrite - a.input - a.output - a.cacheRead - a.cacheWrite),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)), scannedSessions, omittedSessions, failedSessions,
    ...query.interval === 'hour' ? { hours: [...hours.values()].sort((a, b) => a.hour.localeCompare(b.hour)) } : {},
    truncated: omittedSessions > 0 || failedSessions > 0, updatedAt: Date.now() }
}
