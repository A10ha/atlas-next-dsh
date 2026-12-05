import { RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { SessionQueryError } from '@deepseek-ai/dsh-session-query'
import Query from './history-sqlite.js'
import { TYPERT } from './history.host-schema.js'
import { searchAuthorizedMessages } from './history-authorization.js'

export const Config = Query.Config
export const inject = ['sessions', 'sessionQuery', 'sessionPersistence', 'remoteAccess', 'typert']

const protocol = 'atlasHistory/searchMessages'
const method = TYPERT.invocations.find(row => row.id.endsWith('#session/searchMessages'))
if (method === undefined) throw new Error('The generated message search definition is missing')

class History extends TypertRemoteService {
  constructor(ctx, { index }) {
    super(ctx, 'atlasHistory')
    this.index = index
    ctx.effect(() => ctx.typert.register({
      package: '@atlas-next/dsh-atlas/history', face: 'host', schemas: TYPERT.schemas,
      model: { services: [], events: [], objects: [] },
      invocations: [{ ...method, id: '@atlas-next/dsh-atlas/history#' + protocol, service: 'atlasHistory', namespace: 'atlasHistory' }],
    }), 'atlas-history: remote')
  }

  /** 在分页前核对会话权限，返回原生标题、序号和摘要。 */
  async searchMessages(request, signal) {
    try {
      return await searchAuthorizedMessages(this.index, id => this.ctx.remoteAccess.allows({ kind: 'session', id }), request, signal)
    } catch (error) {
      if (signal.aborted) throw new RemoteError('gateway/cancelled', 'Message search was cancelled', {})
      if (error instanceof SessionQueryError) {
        throw new RemoteError('atlas-history/search-failed', 'Message search failed', { code: error.code })
      }
      throw error
    }
  }
}

/** 挂载独立索引，沿用原版的会话服务和持久化。 */
export async function apply(ctx, config) {
  const isolated = ctx.isolate('sessionQuery')
  await isolated.plugin(Query, config)
  await ctx.plugin(History, { index: isolated.get('sessionQuery') })
}
