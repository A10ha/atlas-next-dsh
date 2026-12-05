/**
 * Bot 页面只展示 IM 摘要，完整执行继续进入原生会话。
 * @module
 */
import { useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  Button, Checkbox, FileTypeIcon, Input, Menu, Select, IconPlusOutlineRegular, IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular, IconEllipsisOutlineRegular, IconQueueOutlineRegular, IconSearchOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChannelCatalog, ChannelNode, ChannelRoute, ChannelRouteId } from '@deepseek-ai/dsh-atlas-channels/types'
import type { BotPanelProps } from './Panel.tsx'
import { deliveryGroup, type DeliveryGroup } from './delivery-view.ts'
import { failureKey } from './locales.ts'
import { botImageAddress } from './image-resource.ts'
import { BotImagePreview } from './BotImagePreview.tsx'
import css from './Panel.module.css'

type SessionsProps = Pick<BotPanelProps, 't' | 'open' | 'takeover' | 'cancel' | 'clear' | 'useSessions' | 'useResource' | 'searchBot'> & {
  readonly node: ChannelNode
  readonly catalog: ChannelCatalog
  readonly busy: boolean
  readonly filter: DeliveryGroup | null
  readonly onFilter: (filter: DeliveryGroup | null) => void
  readonly confirm: (text: string, action: () => Promise<boolean>) => void
}

type PageSize = 20 | 50
interface ReadingPage<T> {
  readonly page: number
  readonly size: PageSize
  readonly snapshot: { readonly rows: readonly T[]; readonly fingerprint: string } | null
}

function BotPagination({ page, size, count, name, t, onPage, onSize }: Pick<BotPanelProps, 't'> & {
  readonly page: number
  readonly size: PageSize
  readonly count: number
  readonly name: string
  readonly onPage: (page: number) => void
  readonly onSize: (size: PageSize) => void
}) {
  if (count <= 20) return null
  const pages = Math.ceil(count / size)
  return <nav className={css.pagination} aria-label={t('paginationFor', { name })}>
    <span className={css.hint} role="status">{t('retainedPage', { count, page, pages })}</span>
    <div className={css.paginationControls}>
      <Select className={css.pageSize} aria-label={t('pageSizeFor', { name })} value={String(size)}
        options={[{ value: '20', label: t('perPage', { count: 20 }) }, { value: '50', label: t('perPage', { count: 50 }) }]}
        onChange={(value) => { onSize(value === '50' ? 50 : 20) }} />
      <Button size="sm" variant="ghost" disabled={page === 1} onClick={() => { onPage(page - 1) }}><IconChevronLeftOutlineRegular size={13} />{t('previousPage')}</Button>
      <Button size="sm" variant="ghost" disabled={page === pages} onClick={() => { onPage(page + 1) }}>{t('nextPage')}<IconChevronRightOutlineRegular size={13} /></Button>
    </div>
  </nav>
}

/**
 * 原生会话跳转、人工接管与投递筛选。
 * @param props 当前 Bot、已保留目录与领域动作。
 * @returns 会话和消息列表。
 */
export function BotSessions({ node, catalog, filter, onFilter, busy, confirm, ...props }: SessionsProps) {
  const { t } = props
  const [preview, setPreview] = useState<string | null>(null)
  const [conversationMenu, setConversationMenu] = useState<string | null>(null)
  const [bindingPage, setBindingPage] = useState<ReadingPage<ChannelCatalog['bindings'][number]>>({ page: 1, size: 20, snapshot: null })
  const [deliveryPage, setDeliveryPage] = useState<ReadingPage<ChannelCatalog['deliveries'][number]>>({ page: 1, size: 20, snapshot: null })
  const sessions = props.useSessions(state => state.byId)
  const liveBindings = catalog.bindings.filter(binding => binding.sourceNodeId === node.id)
  const liveDeliveries = catalog.deliveries
    .filter(item => item.nodeId === node.id && (filter === null || deliveryGroup(item) === filter)).slice().reverse()
  const bindingFingerprint = JSON.stringify(liveBindings.map(item =>
    [item.key, item.targetNodeId, item.conversation, item.sessionId, item.mode]))
  const deliveryFingerprint = JSON.stringify(liveDeliveries.map(item => [item.id, item.status, item.updatedAt, item.error, item.receipt,
    item.replyParts?.map(part => [part.type, part.status, part.receipt, part.error])]))
  const bindings = bindingPage.snapshot?.rows ?? liveBindings
  const deliveries = deliveryPage.snapshot?.rows ?? liveDeliveries
  const visibleBindings = bindings.slice((bindingPage.page - 1) * bindingPage.size, bindingPage.page * bindingPage.size)
  const visibleDeliveries = deliveries.slice((deliveryPage.page - 1) * deliveryPage.size, deliveryPage.page * deliveryPage.size)
  const bindingsChanged = bindingPage.snapshot !== null && bindingPage.snapshot.fingerprint !== bindingFingerprint
  const deliveriesChanged = deliveryPage.snapshot !== null && deliveryPage.snapshot.fingerprint !== deliveryFingerprint
  // 仅翻到旧页时保留本次只读列表，实时目录不替换用户正在阅读的记录。
  const pageBindings = (page: number): void => {
    setBindingPage(current => ({ ...current, page, snapshot: page === 1 ? null :
      current.snapshot ?? { rows: liveBindings, fingerprint: bindingFingerprint } }))
  }
  const pageDeliveries = (page: number): void => {
    setDeliveryPage(current => ({ ...current, page, snapshot: page === 1 ? null :
      current.snapshot ?? { rows: liveDeliveries, fingerprint: deliveryFingerprint } }))
  }
  const search = props.searchBot === undefined ? null : <Button size="sm" variant="ghost" onClick={() => { props.searchBot?.(node.id) }}>
    <IconSearchOutlineRegular size={15} />{t('searchMessages')}
  </Button>
  return <div className={css.sections}>
    {filter === null && <section className={css.sessionBlock} aria-label={t('identities')}>
      <div className={css.row}><h3>{t('identities')}</h3>{search}</div>
      {bindings.length === 0 && <p className={css.hint}>{t('noConversations')}</p>}
      {bindingsChanged && <div className={css.listUpdate} role="status"><span>{t('listUpdated')}</span><Button size="sm" variant="ghost" onClick={() => { setBindingPage(current => ({ ...current, page: 1, snapshot: null })) }}>{t('refresh')}</Button></div>}
      {visibleBindings.map(binding => <article key={binding.key} className={css.conversationRow} data-binding-key={binding.key}>
        <Button variant="ghost" className={css.conversationLink} aria-label={t('openNamed', { name: binding.conversation })}
          onClick={() => { props.open(binding.sessionId) }}>
          <span className={css.conversationName}><strong>{binding.conversation}</strong>
            <span className={css.hint}>{t(binding.mode === 'bot' ? 'automatic' : 'manual')}</span></span>
          <IconChevronRightOutlineRegular size={14} />
        </Button>
        <Menu open={conversationMenu === binding.key} onClose={() => { setConversationMenu(null) }} align="end" portal autoFocus
          anchor={<Button variant="ghost" size="sm" disabled={busy} aria-label={t('conversationActions', { name: binding.conversation })}
            aria-haspopup="menu" aria-expanded={conversationMenu === binding.key}
            onClick={() => { setConversationMenu(conversationMenu === binding.key ? null : binding.key) }}>
            <IconEllipsisOutlineRegular size={16} />
          </Button>}
          items={[{ id: 'takeover', label: t(binding.mode === 'bot' ? 'desktop' : 'bot') }, { id: 'clear', label: t('clear') }]}
          onSelect={(action) => {
            setConversationMenu(null)
            if (action === 'takeover') void props.takeover(binding.key, binding.mode === 'bot' ? 'desktop' : 'bot')
            else confirm(t('confirmClear'), () => props.clear(binding.key))
          }} />
      </article>)}
      <BotPagination page={bindingPage.page} size={bindingPage.size} count={bindings.length} name={t('identities')} t={t} onPage={pageBindings}
        onSize={(size) => { setBindingPage({ page: 1, size, snapshot: null }) }} />
    </section>}
    <section className={css.block} aria-label={t('history')}>
      <div className={css.row}>
        <h3>{filter === null ? t('history') : t('filteredRecords', { state: t(`group.${filter}`), count: deliveries.length })}</h3>
        {filter !== null && <div className={css.actions}>{search}<Button size="sm" onClick={() => { onFilter(null) }}>{t('allRecords')}</Button></div>}
      </div>
      {deliveriesChanged && <div className={css.listUpdate} role="status"><span>{t('listUpdated')}</span><Button size="sm" variant="ghost" onClick={() => { setDeliveryPage(current => ({ ...current, page: 1, snapshot: null })) }}>{t('refresh')}</Button></div>}
      {deliveries.length === 0 && <p className={css.hint}>{t('noHistory')}</p>}
      {visibleDeliveries.map((item) => {
        const images = item.incoming.images ?? []
        const parts = item.replyParts ?? []
        const sessionTitle = item.sessionId === null ? undefined : sessions[item.sessionId]?.displayTitle
        const imageCount = images.length + parts.filter(part => part.type === 'image').length
        const hasText = item.incoming.text !== '' || item.response !== '' || parts.some(part => part.type === 'text')
        const error = item.error === 'reply-paused' ? '' : item.error
        const partialFailure = parts.some(part => part.status === 'failed' || part.status === 'unknown')
        const issue = error !== '' ? t(failureKey(error)) : item.status === 'unknown' ? t('error.delivery-outcome-unknown') :
          partialFailure ? t('partialReply') : item.status === 'failed' ? t('deliveryFailure') : ''
        const hasDetails = images.length > 0 || parts.length > 0 || item.receipt !== '' || error !== ''
        return <article className={css.message} key={item.id} data-delivery-id={item.id}>
          <div className={css.messageSummary}>
            <div className={css.messageIdentity}><strong>{item.incoming.sender}</strong><div className={css.messageKinds}>
              {hasText && <span><IconQueueOutlineRegular size={14} />{t('textMessage')}</span>}
              {imageCount > 0 && <span><FileTypeIcon kind="image" size={15} />{t('imageCount', { count: imageCount })}</span>}
              {!hasText && imageCount === 0 && <span>{t('message')}</span>}
            </div></div>
            <time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
            <span className={css.deliveryState} data-state={deliveryGroup(item)}>{t(item.status === 'desktop' && item.error === 'reply-paused' ? 'pausedInput' : `delivery.${item.status}`)}</span>
            <div className={css.messageActions}>
              {['received', 'running'].includes(item.status) && <Button size="sm" disabled={busy} onClick={() => { void props.cancel(item.id) }}>{t('cancel')}</Button>}
              {item.sessionId && <Button size="sm" variant="ghost" onClick={() => { if (item.sessionId) props.open(item.sessionId) }} aria-label={sessionTitle ? t('openNamed', { name: sessionTitle }) : t('open')}>{t('open')}<IconChevronRightOutlineRegular size={13} /></Button>}
            </div>
          </div>
          {issue !== '' && <p role={item.status === 'failed' ? 'alert' : 'status'} className={item.status === 'failed' ? css.error : css.hint}>{issue}</p>}
          {hasDetails && <details className={css.deliveryDetails}><summary>{t('details')}</summary>
            {error !== '' && <code className={css.errorCode}>{error}</code>}
            {images.length > 0 && <div className={css.actions}>{images.map((_image, index) =>
              <Button size="sm" variant="outline" key={botImageAddress(item.id, 'incoming', index)} onClick={() => { setPreview(botImageAddress(item.id, 'incoming', index)) }}><FileTypeIcon kind="image" size={16} />{t('incomingImage', { index: index + 1 })}</Button>)}</div>}
            {parts.length > 0 && <section className={css.partReceipts} aria-label={t('replyParts')}><h3>{t('replyParts')}</h3><ul>{parts.map((part, index) => <li key={botImageAddress(item.id, 'reply', index)}>
              <div className={css.row}>{part.type === 'image' ? <Button size="sm" variant="outline" onClick={() => { setPreview(botImageAddress(item.id, 'reply', index)) }}><FileTypeIcon kind="image" size={16} />{t('replyImage', { index: index + 1 })}</Button> : <span>{t('replyText', { index: index + 1 })}</span>}<span className={css.deliveryState} data-state={part.status}>{t(`part.${part.status}`)}</span></div>
              {part.error !== '' && <p className={part.status === 'failed' ? css.error : css.hint}>{t(failureKey(part.error))}<code className={css.errorCode}>{part.error}</code></p>}
              {part.receipt !== '' && <code className={css.partReceipt}>{part.receipt}</code>}
            </li>)}</ul></section>}
            {item.receipt !== '' && <div className={css.receipt}><span>{t('receipt')}</span><code>{item.receipt}</code></div>}
          </details>}
        </article>
      })}
      <BotPagination page={deliveryPage.page} size={deliveryPage.size} count={deliveries.length} name={t('history')} t={t} onPage={pageDeliveries}
        onSize={(size) => { setDeliveryPage({ page: 1, size, snapshot: null }) }} />
    </section>
    {preview !== null && <BotImagePreview key={preview} address={preview} onClose={() => { setPreview(null) }}
      useResource={props.useResource} t={t} />}
  </div>
}

type RoutesProps = Pick<BotPanelProps, 't' | 'putRoute' | 'deleteRoute'> & {
  readonly node: ChannelNode
  readonly catalog: ChannelCatalog
  readonly busy: boolean
  readonly confirm: SessionsProps['confirm']
}

/**
 * 高级路由以名称选择 Bot，现有规则保持可编辑。
 * @param props 目录与保存/删除动作。
 * @returns 高级路由区。
 */
export function BotRoutes({ node, catalog, busy, confirm, ...props }: RoutesProps) {
  const { t } = props
  const [draft, setDraft] = useState<ChannelRoute | null>(null)
  const routes = catalog.routes.filter(route => route.sourceNodeId === node.id)
  const choices = catalog.nodes.map(item => ({ value: item.id, label: item.name }))
  return <details className={css.advanced}><summary>{t('routes')}</summary><p className={css.hint}>{t('routeHint')}</p>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => { setDraft({ id: randomUUID() as ChannelRouteId, sourceNodeId: node.id, targetNodeId: node.id, priority: 0, conversation: '', sender: '', pattern: '', enabled: true }) }}><IconPlusOutlineRegular size={14} />{t('newRoute')}</Button>
    {draft && <form className={css.routeForm} onSubmit={(event) => {
      event.preventDefault()
      void props.putRoute(draft).then((ok) => { if (ok) setDraft(null) })
    }}><fieldset disabled={busy} className={css.fields}>
        {(['sourceNodeId', 'targetNodeId'] as const).map((field, index) => <label key={field}>{t(index === 0 ? 'routeSource' : 'routeTarget')}<Select aria-label={t(index === 0 ? 'routeSource' : 'routeTarget')} value={draft[field]} options={choices} onChange={(value) => { const selected = catalog.nodes.find(item => item.id === value); if (selected) setDraft({ ...draft, [field]: selected.id }) }} /></label>)}
        {(['conversation', 'sender', 'pattern'] as const).map(field => <label key={field}>{t(field)}<Input value={draft[field]} onChange={(event) => { setDraft({ ...draft, [field]: event.target.value }) }} /></label>)}
        <label>{t('priority')}<Input type="number" value={draft.priority} onChange={(event) => { setDraft({ ...draft, priority: Number(event.target.value) }) }} /></label>
        <Checkbox label={t('enabled')} checked={draft.enabled} onChange={(enabled) => { setDraft({ ...draft, enabled }) }} />
      </fieldset><div className={css.actions}><Button size="sm" disabled={busy} onClick={() => { setDraft(null) }}>{t('keep')}</Button><Button type="submit" size="sm" variant="outline" disabled={busy}>{t('saveRoute')}</Button></div></form>}
    {routes.map(route => <article key={route.id} className={css.routeRow}><div><strong>{catalog.nodes.find(item => item.id === route.targetNodeId)?.name ?? route.targetNodeId}</strong><small>{[route.conversation, route.sender, route.pattern].filter(Boolean).join(' · ')}</small></div><div className={css.actions}><Button size="sm" disabled={busy} onClick={() => { setDraft(structuredClone(route)) }}>{t('editRoute')}</Button><Button size="sm" disabled={busy} onClick={() => { confirm(t('confirmDeleteRoute'), () => props.deleteRoute(route.id)) }}>{t('deleteRoute')}</Button></div></article>)}
  </details>
}
