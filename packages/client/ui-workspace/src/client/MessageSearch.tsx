/** 全局、当前会话与 Bot 共用的聊天记录搜索界面。 */
import { Button, FileTypeIcon, IconSearchOutlineRegular, Input, Modal, Select, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionMessageSearchHit } from '@deepseek-ai/dsh-session-query/types'
import type { SessionGroupsSnapshot } from './contract/session-groups.ts'
import type { MessageSearchFilters, MessageSearchScope, MessageSearchState } from './message-search.ts'
import { messageSearchPreviewText } from './message-search-preview.ts'
import css from './MessageSearch.module.css'

/** 搜索弹窗只读取控制器快照，用户操作通过明确回调执行。 */
export interface MessageSearchInjected {
  readonly hooks: {
    readonly messageSearch: HostObservable<MessageSearchState>
    readonly searchGroups: HostObservable<SessionGroupsSnapshot>
  }
  readonly close: () => void
  readonly update: (filters: Partial<MessageSearchFilters>) => void
  readonly setScope: (scope: MessageSearchScope) => void
  readonly refresh: () => void
  readonly more: () => void
  readonly findSessions?: () => void
  readonly openMessage: (item?: SessionMessageSearchHit) => void
}

type SearchProps = PropsRuntime<'shell.overlay'> & PropsLocale<'messages.search'> & InjectFace<MessageSearchInjected>

function sameScope(a: MessageSearchScope, b: MessageSearchScope): boolean {
  return a.cwd === b.cwd && a.sessionIds?.length === b.sessionIds?.length
    && (a.sessionIds === undefined || a.sessionIds.every((id, index) => id === b.sessionIds?.[index]))
}

function Highlight({ text, query }: { text: string; query: string }) {
  const word = query.trim()
  if (word === '') return <>{text}</>
  const pattern = new RegExp(`(${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'giu')
  return <>{text.split(pattern).map((part, index) => index % 2 === 1 ? <mark key={`${index}:${part}`}>{part}</mark> : part)}</>
}

/**
 * @param props 框架提供的会话、工作区、语言和搜索动作。
 * @returns 单一可关闭搜索弹窗。
 */
export function MessageSearch({ useMessageSearch, useSearchGroups, useSessions, useWorkspaces, t, ...actions }: SearchProps) {
  const state = useMessageSearch(value => value)
  const sessions = useSessions(value => value.byId)
  const workspaces = useWorkspaces(value => value.items)
  const groups = useSearchGroups(value => value.groups)
  if (!state.open) return null
  const current = Object.values(sessions).find(item => (item.retainedBy.mainView ?? 0) > 0)
  const scopes: { value: string; label: string; scope: MessageSearchScope }[] = [{ value: 'all', label: t('all'), scope: {} }]
  if (state.initialScope.sessionIds !== undefined || state.initialScope.cwd !== undefined) scopes.push({ value: 'entry', label: state.initialScope.label ?? t('selected'), scope: state.initialScope })
  if (current !== undefined && !scopes.some(option => sameScope(option.scope, { sessionIds: [current.id] }))) scopes.push({ value: 'current', label: t('current'), scope: { sessionIds: [current.id] } })
  for (const workspace of workspaces) scopes.push({ value: `workspace:${workspace.workspaceId}`, label: workspace.title || workspace.path, scope: { cwd: workspace.path } })
  for (const group of groups) {
    if (group.initialized) scopes.push({ value: `group:${group.id}`, label: group.title, scope: { sessionIds: group.sessionIds, label: group.title } })
  }
  const matchingScopes = scopes.filter(option => sameScope(option.scope, state.scope))
  const selectedScope = matchingScopes.find(option => option.scope.label === state.scope.label) ?? matchingScopes[0]
  const filters = state.filters
  return <Modal open onClose={actions.close} closeLabel={t('close')} title={t('title')} className={css.dialog as string} contentClassName={css.content as string}>
    <div className={css.root} data-message-search>
      <div className={css.query}><IconSearchOutlineRegular size={18} /><Input data-modal-autofocus aria-label={t('placeholder')} placeholder={t('placeholder')} value={filters.query} maxLength={1000}
        onChange={(event) => { actions.update({ query: event.target.value }) }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) actions.refresh() }} /></div>
      <div className={css.filters}>
        <Select aria-label={t('scope')} value={selectedScope?.value ?? 'all'} options={scopes} onChange={(value) => { const selected = scopes.find(option => option.value === value); if (selected) actions.setScope(selected.scope) }} />
        <Select aria-label={t('kind')} value={filters.kind} options={(['all', 'text', 'image', 'file', 'link'] as const).map(value => ({ value, label: t(`kind.${value}`) }))} onChange={(value) => { const kind = (['all', 'text', 'image', 'file', 'link'] as const).find(kind => kind === value); if (kind) actions.update({ kind }) }} />
        <Select aria-label={t('period')} value={filters.period} options={(['all', '7', '30', 'custom'] as const).map(value => ({ value, label: t(`period.${value}`) }))} onChange={(value) => { const period = (['all', '7', '30', 'custom'] as const).find(period => period === value); if (period) actions.update({ period }) }} />
        <Select aria-label={t('role')} value={filters.role} options={(['all', 'user', 'assistant'] as const).map(value => ({ value, label: t(`role.${value}`) }))} onChange={(value) => { const role = (['all', 'user', 'assistant'] as const).find(role => role === value); if (role) actions.update({ role }) }} />
      </div>
      {filters.period === 'custom' && <div className={css.dates}><label>{t('from')}<Input type="date" value={filters.fromDate} onChange={(event) => { actions.update({ fromDate: event.target.value }) }} /></label><label>{t('to')}<Input type="date" value={filters.toDate} onChange={(event) => { actions.update({ toDate: event.target.value }) }} /></label></div>}
      <div className={css.summary}><span>{t('shown', { count: state.items.length })}</span><div>{actions.findSessions && <Button size="sm" onClick={(event) => {
        // 切换到侧栏筛选时，当前点击不能触发新展开控件的外部点击关闭。
        event.stopPropagation()
        actions.findSessions?.()
      }}>{t('findSessions')}</Button>}<Button size="sm" onClick={() => { actions.update({ query: '', kind: 'all', role: 'all', period: 'all', fromDate: '', toDate: '' }) }}>{t('clear')}</Button></div></div>
      {state.error !== null && <div className={css.error} role="alert"><span>{t(`error.${state.error}`)}</span>{state.error !== 'date' && <Button size="sm"
        onClick={state.error === 'open' ? () => { actions.openMessage() } : state.error === 'stale' || state.items.length === 0 ? actions.refresh : actions.more}>
        {t(state.error === 'stale' ? 'refresh' : 'retry')}</Button>}</div>}
      <div className={css.results} aria-busy={state.loading || state.opening !== undefined && state.error !== 'open'} role="list" aria-label={t('title')}>
        {state.items.map((item) => {
          const media = item.kinds.filter(kind => kind !== 'text')
          const kinds = media.length > 0 ? media : ['text'] as const
          const preview = messageSearchPreviewText(item.snippet, filters.query) || kinds.map(kind => t(`kind.${kind}`)).join(' · ')
          return <button type="button" role="listitem" className={css.result} key={`${item.sessionId}:${item.seq}`} data-message-seq={item.seq} data-message-session={item.sessionId}
            onClick={() => { actions.openMessage(item) }} aria-label={`${t('open')} · ${item.title || sessions[item.sessionId]?.displayTitle || t('untitled')} · ${preview}`}>
            <div className={css.snippet} data-message-preview><Highlight text={preview} query={filters.query} /></div>
            <div className={css.resultHeader}>
              <div className={css.meta}>
                {groups.some(group => group.sessionIds.includes(item.sessionId)) && <span className={css.bot}>{t('bot')}</span>}
                <span className={css.identity}>{item.title || sessions[item.sessionId]?.displayTitle || t('untitled')}</span>
                <span>{t(`role.${item.role}`)}</span>{kinds.map(kind => <span data-message-kind={kind} key={kind}>
                  {(kind === 'image' || kind === 'file') && <FileTypeIcon kind={kind === 'file' ? 'other' : 'image'} size={14} />}{t(`kind.${kind}`)}
                </span>)}
              </div>
              <time dateTime={new Date(item.time).toISOString()}>{new Date(item.time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
            </div>
          </button>})}
        {state.loading && <div className={css.skeleton} aria-hidden="true"><span /><span /><span /></div>}
        {!state.loading && state.error === null && state.items.length === 0 && <div className={css.empty}><IconSearchOutlineRegular size={26} /><p>{t('empty')}</p><span>{t('hint')}</span></div>}
        {state.nextCursor !== undefined && state.error === null && <Button variant="outline" size="sm" disabled={state.loading} onClick={actions.more}>{t('more')}</Button>}
      </div>
    </div>
  </Modal>
}

/** 当前会话的搜索入口复用全局搜索。 */
export interface MessageSearchButtonInjected { readonly search: (sessionId: SessionId) => void }

/**
 * @param props 原生会话身份和统一搜索动作。
 * @returns 带提示的搜索按钮。
 */
export function MessageSearchButton({ sessionId, search, t }: PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<'messages.search'> & InjectFace<MessageSearchButtonInjected>) {
  return <Tooltip label={t('title')} portal><Button variant="ghost" size="sm" aria-label={t('title')} onClick={() => { search(sessionId) }}><IconSearchOutlineRegular size={16} /></Button></Tooltip>
}
