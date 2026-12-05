/** 消息级子串搜索的请求解析与参数化 SQLite 查询。 */
import { SessionQueryError } from '@deepseek-ai/dsh-session-query'
import type { SessionMessageKind, SessionMessageSearchRequest } from '@deepseek-ai/dsh-session-query'
import type { QueryLimits } from './query.ts'

/** 持久派生表内的内容类别位；不进入 Session 日志。 */
export const MESSAGE_KIND_BITS: Record<SessionMessageKind, number> = { text: 1, image: 2, file: 4, link: 8 }

/** 已明确页大小并规范化范围顺序的请求。 */
export type NormalizedMessageRequest = SessionMessageSearchRequest & { limit: number }

/**
 * 校验并规范化消息搜索输入，空字符串保留为无正文筛选。
 * @param request 调用方的查询与筛选。
 * @param limits 部署配置的页大小上限。
 * @returns 可用于游标身份和 SQL 绑定的完整请求。
 */
export function normalizeMessageRequest(request: SessionMessageSearchRequest, limits: QueryLimits): NormalizedMessageRequest {
  if (typeof request.query !== 'string' || request.query.includes('\0') || request.query.length > 500)
    throw new SessionQueryError('message query must be text of at most 500 characters without NUL', 'SESSION_QUERY_INVALID_QUERY')
  if (!['all', ...Object.keys(MESSAGE_KIND_BITS)].includes(request.kind) || !['all', 'user', 'assistant'].includes(request.role))
    throw new SessionQueryError('invalid message kind or role', 'SESSION_QUERY_INVALID_FILTER')
  if (request.cwd !== undefined && typeof request.cwd !== 'string'
    || request.sessionIds !== undefined && (!Array.isArray(request.sessionIds) || request.sessionIds.some(id => typeof id !== 'string' || id === '')))
    throw new SessionQueryError('invalid message scope', 'SESSION_QUERY_INVALID_FILTER')
  for (const value of [request.from, request.to]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0))
      throw new SessionQueryError('invalid message time range', 'SESSION_QUERY_INVALID_FILTER')
  }
  if (request.from !== undefined && request.to !== undefined && request.from > request.to)
    throw new SessionQueryError('message time range is reversed', 'SESSION_QUERY_INVALID_FILTER')
  const limit = request.limit ?? limits.defaultLimit
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > limits.maxLimit)
    throw new SessionQueryError('invalid message page size', 'SESSION_QUERY_INVALID_LIMIT')
  if (request.cursor !== undefined && typeof request.cursor !== 'string')
    throw new SessionQueryError('message cursor must be text', 'SESSION_QUERY_INVALID_CURSOR')
  return { query: request.query.trim(), kind: request.kind, role: request.role,
    ...(request.sessionIds === undefined ? {} : { sessionIds: [...new Set(request.sessionIds)].sort() }),
    ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
    ...(request.from === undefined ? {} : { from: request.from }), ...(request.to === undefined ? {} : { to: request.to }),
    limit, ...(request.cursor === undefined ? {} : { cursor: request.cursor }) }
}

/**
 * 将全部条件放在分页之前；Session 集合使用一个 JSON 参数而非截断候选。
 * @param request 已验证请求。
 * @param persisted 当前持久来源是否可见。
 * @param offset 当前代次中的消息偏移。
 * @returns SQL 与按位置绑定的参数。
 */
export function messageSearchSql(request: NormalizedMessageRequest, persisted: boolean, offset: number): {
  sql: string
  params: Array<string | number>
} {
  const clauses = ['instr(search_text, ?) > 0']
  const params: Array<string | number> = [persisted ? 1 : 0, request.query.toLowerCase()]
  if (request.sessionIds !== undefined) { clauses.push('session_id IN (SELECT value FROM json_each(?))'); params.push(JSON.stringify(request.sessionIds)) }
  if (request.cwd !== undefined) { clauses.push('cwd = ?'); params.push(request.cwd) }
  if (request.kind !== 'all') { clauses.push('(kinds & ?) <> 0'); params.push(MESSAGE_KIND_BITS[request.kind]) }
  if (request.role !== 'all') { clauses.push('role = ?'); params.push(request.role) }
  if (request.from !== undefined) { clauses.push('time >= ?'); params.push(request.from) }
  if (request.to !== undefined) { clauses.push('time <= ?'); params.push(request.to) }
  params.push(request.limit + 1, offset)
  return { sql: `WITH messages AS (
    SELECT m.*, s.cwd FROM persisted_messages m JOIN persisted_sessions s ON s.id = m.session_id
      WHERE ? = 1 AND NOT EXISTS (SELECT 1 FROM temp.live_sessions l WHERE l.id = m.session_id)
    UNION ALL
    SELECT m.*, s.cwd FROM temp.live_messages m JOIN temp.live_sessions s ON s.id = m.session_id
  ) SELECT session_id, seq, time, role, kinds, text FROM messages
    WHERE ${clauses.join(' AND ')} ORDER BY time DESC, session_id ASC, seq DESC LIMIT ? OFFSET ?`, params }
}
