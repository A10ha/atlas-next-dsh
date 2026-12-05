import { MessageSearch, MessageSearchButton } from '../../packages/client/ui-workspace/src/client/MessageSearch.tsx'
import { MessageSearchController } from '../../packages/client/ui-workspace/src/client/message-search.ts'
import { messageSearchEn, messageSearchZh } from '../../packages/client/ui-workspace/src/client/message-search-locales.ts'
export { createHistoryFocus } from './history-focus.mjs'
export { SessionGroups, ordinarySessions } from '../../packages/client/ui-workspace/src/client/session-groups.ts'
export const inject = ['slots', 'locale', 'remote', 'remote.atlasHistory', 'sessions', 'uiWorkspace', 'uiConversation', 'connection']
export const searchLocale = 'messages.search'
export const searchDictionaries = { en: messageSearchEn, zh: messageSearchZh }

/** 用原版侧栏和会话栏打开同一个消息搜索窗口。 */
export function apply(ctx, searchGroups, focus, searchTitles) {
  const locale = searchLocale
  const controller = new MessageSearchController(async (query, signal) => {
    const result = await ctx.remote.atlasHistory.searchMessages(query, signal)
    if (!result.ok) throw new Error(result.error.details?.code ?? result.error.code)
    return result.value
  }, (item, query, signal) => focus.open(item, query, signal))
  ctx.effect(() => () => { controller.dispose(); focus.clear() })
  ctx.on('workspace/message-search', scope => { controller.open(scope) })
  let connected = ctx.connection.generation.getSnapshot() !== undefined
  ctx.on('connection/reset', () => {
    if (connected) controller.close()
    focus.clear()
    connected = true
  })
  const actions = {
    hooks: { messageSearch: controller.source, searchGroups },
    close: () => { controller.close() }, update: filters => { controller.update(filters) },
    setScope: scope => { controller.setScope(scope) }, refresh: () => { controller.refresh() },
    more: () => { controller.more() }, openMessage: item => { void controller.openResult(item) },
    findSessions: searchTitles === undefined ? undefined : () => { controller.close(); searchTitles() },
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'atlas.message-search',
    locale, inject: () => actions }, MessageSearch))
  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: 'atlas-message-search', order: 10, locale,
    inject: () => ({ search: (id) => { controller.open({ sessionIds: [id], label: ctx.locale.bind(locale)('current') }) } }),
  }, MessageSearchButton))
}
