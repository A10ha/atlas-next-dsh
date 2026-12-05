/** 共享消息检索的授权、分页范围和标题读取。 @module */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { SessionQueryError, type SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import type { SessionMessageSearchPage, SessionMessageSearchRequest } from '@deepseek-ai/dsh-session-query/types'

/** 在查询分页前确定可访问范围，并拒绝读取中失去权限的结果。
 * @param provider 原生或独立索引服务。
 * @param allows 当前调用主体的实时会话权限检查。
 * @param request 查询、消息筛选和分页参数。
 * @param signal 查询生命周期。
 * @returns 带原生标题和序号的授权消息命中。
 */
export async function searchAuthorizedMessages(
  provider: Pick<SessionQueryEngine, 'listSessions' | 'searchMessages' | 'readTitleSnapshots'>,
  allows: (id: SessionId) => boolean, request: SessionMessageSearchRequest, signal: AbortSignal,
): Promise<SessionMessageSearchPage> {
  const requested = request.sessionIds === undefined ? undefined : new Set(request.sessionIds)
  const records = await provider.listSessions(signal)
  const sessionIds = records.filter(({ header }) => header.origin !== 'subagent'
    && (requested === undefined || requested.has(header.id)) && allows(header.id)).map(record => record.header.id)
  const result = await provider.searchMessages({ ...request, sessionIds }, { signal })
  const titles = new Map<SessionId, string>()
  if (result.items.length > 0) {
    const observations = await provider.readTitleSnapshots([...new Set(result.items.map(item => item.sessionId))], signal)
    for (const observation of observations) {
      if (observation.status === 'rejected') throw observation.reason
      const { session, title } = observation.value
      if (title !== undefined) titles.set(session.id, title.title)
    }
  }
  signal.throwIfAborted()
  if (result.items.some(item => !allows(item.sessionId))) {
    throw new SessionQueryError('message search access changed; restart the search', 'SESSION_QUERY_STALE_CURSOR')
  }
  return { ...result, items: result.items.map((item) => {
    const title = titles.get(item.sessionId)
    return title === undefined ? item : { ...item, title }
  }) }
}
