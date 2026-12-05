/**
 * Bot 管理按账号组织连接、原生会话、配置与诊断。
 * @module
 */
import { useId, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  Button, Modal, SegmentedTabs, Toast, Tooltip,
  IconPlusOutlineRegular, IconRefreshOutlineRegular, IconPlayOutlineRegular, IconPauseOutlineRegular,
  IconStopFillRegular, IconCheckOutlineRegular, IconLoadingOutlineRegular,
  IconShieldOutlineRegular, IconSendOutlineRegular, IconQueueOutlineRegular,
  IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconInfoOutlineRegular, IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ChannelBinding, ChannelCatalog, ChannelCredentialsPut, ChannelDeliveryId, ChannelNode, ChannelNodeId, ChannelNodePut,
  ChannelNodeStatus, ChannelPlatform, ChannelRoute, ChannelRouteId,
} from '@deepseek-ai/dsh-atlas-channels/types'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ChannelView } from './catalog.ts'
import type { BotChoices } from './choices.ts'
import type { createBotViewStore, BotTab } from './view-store.ts'
import { BotEditor, BotCredentials } from './BotEditor.tsx'
import { BotSessions, BotRoutes } from './BotSessions.tsx'
import { PlatformLogo } from './PlatformLogo.tsx'
import { deliveryGroup, deliveryGroups, type DeliveryGroup } from './delivery-view.ts'
import { failureKey, successKey } from './locales.ts'
import css from './Panel.module.css'

/** 注册闭包拥有数据源与远程动作，组件不接触服务实例。 */
export interface ChannelInjected {
  hooks: { catalog: HostObservable<ChannelView>; choices: HostObservable<BotChoices> }
  refresh: () => Promise<void>
  loadChoices: () => Promise<void>
  configureModels?: (() => void) | undefined
  searchBot?: ((id: ChannelNodeId) => void) | undefined
  presetLabel: (id: string, name?: string) => string
  permissionLabel: (id: string, name?: string) => string
  putNode: (request: ChannelNodePut) => Promise<boolean>
  deleteNode: (id: ChannelNodeId) => Promise<boolean>
  control: (id: ChannelNodeId, desired: ChannelNode['desired']) => Promise<boolean>
  test: (id: ChannelNodeId) => Promise<boolean>
  putCredentials: (request: ChannelCredentialsPut) => Promise<boolean>
  startAuthorization: (id: ChannelNodeId) => Promise<boolean>
  cancelAuthorization: (id: ChannelNodeId) => Promise<boolean>
  submitAuthorizationCode: (id: ChannelNodeId, code: string) => Promise<boolean>
  putRoute: (route: ChannelRoute) => Promise<boolean>
  deleteRoute: (id: ChannelRouteId) => Promise<boolean>
  takeover: (key: string, mode: ChannelBinding['mode']) => Promise<boolean>
  clear: (key: string) => Promise<boolean>
  cancel: (id: ChannelDeliveryId) => Promise<boolean>
  open: (id: SessionId) => void
  address: (path: string, kind: 'callback' | 'abpPath') => string
  copyAddress: (path: string, kind: 'callback' | 'abpPath') => Promise<void>
}

/** 标准主面板、词典、视图存储和领域注入派生的属性。 */
export type BotPanelProps = PropsRuntime<'main'> & PropsLocale<'atlas.channels'> & PropsStore<ReturnType<typeof createBotViewStore>> & InjectFace<ChannelInjected>
const platforms: readonly ChannelPlatform[] = ['weixin_oc', 'qq_official', 'qq_official_webhook', 'wecom_ai_bot']

function newNode(platform: ChannelPlatform): ChannelNode {
  return { id: ('bot-' + randomUUID().slice(0, 8)) as ChannelNodeId, name: '', platform, enabled: true, autostart: false, desired: 'stopped', transport: 'native',
    cwd: '', agentPreset: '', permissionPreset: '', provider: '', model: '', persona: '', toolAllow: null,
    apiOrigin: platform === 'weixin_oc' ? 'https://ilinkai.weixin.qq.com' :
      platform === 'wecom_ai_bot' ? 'https://qyapi.weixin.qq.com' : 'https://api.sgroup.qq.com', tokenOrigin: 'https://bots.qq.com',
    appId: '', publicKey: '', receiveId: '', maxInflight: 4, revision: 0 }
}

function botState(node: ChannelNode, status: ChannelNodeStatus | undefined): ChannelNodeStatus['state'] {
  const state = status?.state ?? 'stopped'
  return state === 'ready' && node.desired === 'paused' ? 'paused' : state
}

/**
 * 首次进入直接选平台；已有账号按列表或唯一账号详情浏览。
 * @param props 框架数据、词典与远程操作。
 * @returns Bot 管理页面。
 */
export function ChannelPanel(props: BotPanelProps) {
  const { t, actions } = props
  const view = props.useCatalog(value => value)
  const choices = props.useChoices(value => value)
  const state = props.useStore(value => value)
  const catalog = view.catalog
  const activeNode = catalog?.nodes.find(node => node.id === state.selected)
  const selected = activeNode ?? catalog?.nodes[0]
  const [confirmation, setConfirmation] = useState<{ text: string; run: () => Promise<boolean> } | null>(null)
  const confirm = (text: string, run: () => Promise<boolean>): void => { setConfirmation({ text, run }) }
  const closeEditor = (): void => {
    const existing = catalog?.nodes.find(node => node.id === state.draft?.id)
    if (state.draft !== null && JSON.stringify(existing) !== JSON.stringify(state.draft)) {
      confirm(t('confirmDiscard'), () => { actions.closeEditor(); return Promise.resolve(true) })
    }
    else actions.closeEditor()
  }
  return <section className={css.page} data-atlas-channels="" data-atlas-bots="" data-detail-open={activeNode !== undefined}>
    <header className={css.header}><div className={css.heading}><h1>{t('title')}</h1><Tooltip label={t('description')} openOnClick portal><Button variant="ghost" size="sm" aria-label={t('description')}><IconInfoOutlineRegular size={16} /></Button></Tooltip></div>
      <div className={css.actions}>{catalog && catalog.nodes.length > 0 && !state.choosingPlatform && state.draft === null &&
        <Button variant="outline" disabled={view.busy || view.status !== 'ready'} onClick={() => { actions.choosePlatform(true) }}>
          <IconPlusOutlineRegular size={16} />{t('newNode')}
        </Button>}
      {((catalog !== null && catalog.nodes.length > 0 && !state.choosingPlatform && state.draft === null) || view.status === 'error') &&
        <Tooltip label={t(view.status === 'error' ? 'retry' : 'refresh')} portal><Button variant="ghost" size="sm" aria-label={t(view.status === 'error' ? 'retry' : 'refresh')} disabled={view.busy} onClick={() => { void props.refresh() }}><IconRefreshOutlineRegular size={16} /></Button></Tooltip>}
      </div>
    </header>
    {view.status === 'error' && <div className={css.notice} role="alert"><IconWarningOutlineRegular size={16} /><span>{t('stale')}</span></div>}
    {catalog === null ? view.status === 'loading' ? <div className={css.empty}><IconLoadingOutlineRegular className={css.spinner} size={24} aria-label={t('loading')} /></div> : null :
      state.choosingPlatform || (catalog.nodes.length === 0 && state.draft === null) ? <div className={css.platformPicker}>
        {catalog.nodes.length > 0 && <Button variant="ghost" className={css.back} onClick={() => { actions.choosePlatform(false) }}><IconChevronLeftOutlineRegular size={16} />{t('back')}</Button>}
        <h2>{t(catalog.nodes.length === 0 ? 'empty' : 'choosePlatform')}</h2>
        <div className={css.platforms}>{platforms.map(platform => <button className={css.platformChoice} type="button" key={platform}
          disabled={view.busy || view.status !== 'ready'} aria-label={t(`platform.${platform}`)} onClick={() => {
            const node = newNode(platform)
            actions.edit({ ...node, name: t(`platform.${platform}`) }, null)
            void props.loadChoices()
          }}><PlatformLogo platform={platform} /><span>{t(`platform.${platform}`)}</span><IconChevronRightOutlineRegular size={16} /></button>)}</div>
      </div> :
        state.draft !== null ? <div className={css.wizard}><Button variant="ghost" className={css.back} disabled={view.busy} onClick={closeEditor}><IconChevronLeftOutlineRegular size={16} />{t('back')}</Button>
          {state.ifRevision === null && <ol className={css.wizardSteps}><li>{t('stepPlatform')}</li><li aria-current="step">{t('stepConfigure')}</li><li>{t('stepConnect')}</li></ol>}
          <BotEditor key={state.draft.id} {...props} node={state.draft} ifRevision={state.ifRevision} choices={choices} busy={view.busy || view.status !== 'ready'} onChange={actions.change} onClose={closeEditor} onSaved={() => { if (state.draft) actions.saved(state.draft.id) }} />
        </div> :
          <div className={css.columns} data-single={catalog.nodes.length === 1}><aside className={css.list} aria-label={t('title')}>
            {catalog.nodes.map((node) => {
              const status = catalog.statuses.find(item => item.id === node.id)
              const stateKey = botState(node, status)
              return <button className={css.node} type="button" data-bot-id={node.id} key={node.id} aria-pressed={selected?.id === node.id} disabled={view.busy} onClick={() => { actions.select(node.id) }}><PlatformLogo platform={node.platform} /><span className={css.nodeText}><strong>{node.name}</strong><small>{t(`platform.${node.platform}`)}</small><span className={css.state} data-state={stateKey}><i />{t(`state.${stateKey}`)}</span></span></button>
            })}</aside>
          {selected && <BotDetail key={selected.id} {...props} node={selected} catalog={catalog} view={view} confirm={confirm} />}
          </div>}
    <Modal open={confirmation !== null} title={t('confirmAction')} closeLabel={t('keep')} onClose={() => { if (!view.busy) setConfirmation(null) }}
      footer={<><Button disabled={view.busy} onClick={() => { setConfirmation(null) }}>{t('keep')}</Button><Button variant="primary" disabled={view.busy} onClick={() => { if (confirmation) void confirmation.run().then((ok) => { if (ok) setConfirmation(null) }) }}>{t('confirm')}</Button></>}>
      <p>{confirmation?.text}</p>{view.notice?.ok === false && <p className={css.error} role="alert">{t(failureKey(view.notice.code))}</p>}
    </Modal>
  </section>
}

function BotDetail(props: BotPanelProps & {
  readonly node: ChannelNode
  readonly catalog: ChannelCatalog
  readonly view: ChannelView
  readonly confirm: (text: string, action: () => Promise<boolean>) => void
}) {
  const { node, catalog, view, t, actions, confirm } = props
  const tab = props.useStore(value => value.tab)
  const workspaces = props.useWorkspaces(value => value.items)
  const choices = props.useChoices(value => value)
  const [filter, setFilter] = useState<DeliveryGroup | null>(null)
  const id = useId()
  const status = catalog.statuses.find(item => item.id === node.id)
  const workspaceLabel = node.globalWorkspace ? t('globalWorkspace') : (workspaces.find(workspace => workspace.path === node.cwd)?.title ??
    (node.cwd.split('/').filter(Boolean).at(-1) || node.cwd))
  const modelLabel = choices.models.find(model => model.provider === node.provider && model.model === node.model)?.label ?? node.model
  const presetLabel = props.presetLabel(node.agentPreset, choices.presets.find(preset => preset.value === node.agentPreset)?.name)
  const permissionLabel = props.permissionLabel(node.permissionPreset,
    choices.permissions.find(permission => permission.value === node.permissionPreset)?.name)
  const check = view.checks[node.id]
  const deliveries = catalog.deliveries.filter(item => item.nodeId === node.id)
  const bindings = catalog.bindings.filter(item => item.sourceNodeId === node.id)
  const counts = Object.fromEntries(deliveryGroups.map(group => [group, deliveries.filter(item => deliveryGroup(item) === group).length]))
  const statusKey = botState(node, status)
  const activeConnection = statusKey !== 'stopped'
  const busy = view.busy || view.status !== 'ready'
  const endpoints = [
    { key: 'callback' as const, path: status?.callbackPath },
    { key: 'abpPath' as const, path: node.transport === 'abp' ? status?.abpPath : undefined },
  ]
  const openConfiguration = (): void => { actions.tab('configuration') }
  const tabItem = (value: BotTab) => ({ value, label: t(value), id: `${id}-${value}`, panelId: `${id}-content` })
  const selectFilter = (group: DeliveryGroup | null): void => { setFilter(group); actions.tab('sessions') }
  return <section className={css.detail} data-bot-detail={node.id}>
    <Button className={css.mobileBack} variant="ghost" onClick={() => { actions.select(null) }}><IconChevronLeftOutlineRegular size={16} />{t('back')}</Button>
    <header className={css.detailHeader}><div className={css.identity}><PlatformLogo platform={node.platform} /><div><h2>{node.name}</h2><span className={css.platformName}>{t(`platform.${node.platform}`)}</span><span className={css.state} data-state={statusKey}><i />{t(`state.${statusKey}`)}</span></div></div><div className={css.actions}>
      {activeConnection && node.desired === 'running'
        ? <Button variant="outline" size="sm" disabled={busy} onClick={() => { void props.control(node.id, 'paused') }}>
          <IconPauseOutlineRegular size={16} />{t('pause')}
        </Button>
        : <Button variant="primary" size="sm" disabled={busy || !node.enabled} onClick={() => { void props.control(node.id, 'running') }}>
          <IconPlayOutlineRegular size={16} />{t(activeConnection && node.desired === 'paused' ? 'resume' : 'start')}
        </Button>}
      {activeConnection && <Tooltip label={t('stop')} portal><Button variant="ghost" size="sm" aria-label={t('stop')} disabled={busy} onClick={() => { void props.control(node.id, 'stopped') }}><IconStopFillRegular size={16} /></Button></Tooltip>}
    </div></header>
    <SegmentedTabs className={css.tabs} size="sm" label={node.name} value={tab}
      items={[tabItem('overview'), tabItem('sessions'), tabItem('configuration'), tabItem('diagnostics')]}
      onChange={(value) => { actions.tab(value); setFilter(null) }} />
    <div id={`${id}-content`} role="tabpanel" aria-labelledby={`${id}-${tab}`}>
      {status?.error && <p className={css.notice} role="alert">{t(failureKey(status.error))}<code className={css.errorCode}>{status.error}</code></p>}
      {tab === 'overview' && <>
        <div className={css.overview}>
          <section className={css.activity}>
            <div className={css.row}><h3>{t('recentDelivery')}</h3><span className={css.hint}>{t('recordCount', { count: deliveries.length })}</span></div>
            {deliveries.length === 0 ? <p className={css.quiet}>{t('noHistory')}</p> : <>
              <div className={css.outcomes} aria-label={t('deliveryTotal', { count: deliveries.length })}>
                {deliveryGroups.map(group => counts[group] ? <button type="button" key={group} className={css.outcome} data-group={group}
                  style={{ flexGrow: counts[group] }} aria-label={t('filteredRecords', { state: t(`group.${group}`), count: counts[group] ?? 0 })} onClick={() => { selectFilter(group) }} /> : null)}
              </div>
              <div className={css.legend}>{deliveryGroups.map(group => counts[group] ? <button type="button" key={group}
                aria-label={t('filteredRecords', { state: t(`group.${group}`), count: counts[group] ?? 0 })} onClick={() => { selectFilter(group) }}>
                <i data-group={group} /><span>{t(`group.${group}`)}</span><span>{counts[group]}</span></button> : null)}</div>
            </>}
            {bindings.length > 0 && <section className={css.recent}>
              <div className={css.row}><h3>{t('recentConversations')}</h3><Button variant="ghost" size="sm" onClick={() => { selectFilter(null) }}>{t('viewAll')}<IconChevronRightOutlineRegular size={14} /></Button></div>
              {bindings.slice(-3).reverse().map(binding => <button className={css.recentConversation} type="button" key={binding.key} onClick={() => { props.open(binding.sessionId) }}>
                <IconQueueOutlineRegular size={18} /><span>{binding.conversation}</span><span className={css.hint}>{t(binding.mode === 'bot' ? 'automatic' : 'manual')}</span><IconChevronRightOutlineRegular size={14} />
              </button>)}
            </section>}
          </section>
          <section className={css.execution}>
            <div className={css.row}><h3>{t('execution')}</h3><Button variant="ghost" size="sm" onClick={openConfiguration}>{t('viewConfiguration')}<IconChevronRightOutlineRegular size={14} /></Button></div>
            <dl>
              <div><dt>{t('cwd')}</dt><dd title={node.cwd}>{workspaceLabel}</dd></div>
              <div><dt>{t('model')}</dt><dd title={`${node.provider} / ${node.model}`}>{modelLabel}</dd></div>
              <div><dt>{t('preset')}</dt><dd>{presetLabel}</dd></div>
            </dl>
          </section>
        </div>
        <details className={css.connectionRecord}><summary>{t('connectionRecord')}</summary>
          <ol className={css.connectionSteps} aria-label={t('connection')}>
            <li data-complete="true"><IconCheckOutlineRegular size={18} /><span>{t('savedStep')}</span></li>
            {([
              { key: 'authenticatedStep', pending: 'unverifiedStep', complete: status?.connected === true, icon: IconShieldOutlineRegular },
              { key: 'receivedStep', pending: 'noReceivedStep', complete: deliveries.length > 0, icon: IconQueueOutlineRegular },
              { key: 'deliveredStep', pending: 'noDeliveredStep', complete: (counts.delivered ?? 0) > 0, icon: IconSendOutlineRegular },
            ] as const).map(step => <li key={step.key} data-complete={step.complete}>
              <step.icon size={18} /><span>{t(step.complete ? step.key : step.pending)}</span>
            </li>)}
          </ol>
        </details>
      </>}
      {tab === 'sessions' && <BotSessions key={`${node.id}:${filter ?? 'all'}`} {...props} filter={filter} onFilter={setFilter} busy={busy} />}
      {tab === 'configuration' && <><BotCredentials key={node.id} {...props} busy={busy} /><section className={css.block}><div className={css.row}><h3>{t('execution')}</h3><Button size="sm" variant="outline" disabled={busy} onClick={() => { actions.edit(structuredClone(node), node.revision); void props.loadChoices() }}>{t('configuration')}</Button></div><dl className={css.facts}><div><dt>{t('cwd')}</dt><Tooltip label={node.cwd} openOnClick portal><dd tabIndex={0}>{workspaceLabel}</dd></Tooltip></div><div><dt>{t('model')}</dt><Tooltip label={`${node.provider} / ${node.model}`} openOnClick portal><dd tabIndex={0}>{modelLabel}</dd></Tooltip></div><div><dt>{t('preset')}</dt><Tooltip label={node.agentPreset} openOnClick portal><dd tabIndex={0}>{presetLabel}</dd></Tooltip></div><div><dt>{t('permission')}</dt><Tooltip label={node.permissionPreset} openOnClick portal><dd tabIndex={0}>{permissionLabel}</dd></Tooltip></div></dl></section><BotRoutes {...props} busy={busy} /><div className={css.deleteArea}><Button size="sm" disabled={busy} onClick={() => { confirm(t('confirmDeleteNode'), async () => { const ok = await props.deleteNode(node.id); if (ok) actions.select(null); return ok }) }}>{t('delete')}</Button></div></>}
      {tab === 'diagnostics' && <><section className={css.block}><div className={css.row}><div className={css.heading}><h3>{t('connection')}</h3><Tooltip label={t('checkScope')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('checkScope')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div><Button size="sm" variant="outline" disabled={busy} onClick={() => { void props.test(node.id) }}><IconRefreshOutlineRegular size={14} />{t('test')}</Button></div>{check && <div className={css.checkResult} role="status"><time dateTime={new Date(check.at).toISOString()}>{t('lastCheck', { time: new Date(check.at).toLocaleString() })}</time><p className={check.ok ? css.hint : css.error}>{t(check.ok ? successKey(check.code) : failureKey(check.code))}</p></div>}<dl className={css.checks}><div><dt>{t('savedStep')}</dt><dd><IconCheckOutlineRegular aria-label={t('savedStep')} size={16} /></dd></div><div><dt>{t('authenticatedStep')}</dt><dd>{t(`state.${statusKey}`)}</dd></div><div><dt>{t('receivedStep')}</dt><dd>{deliveries.length}</dd></div><div><dt>{t('deliveredStep')}</dt><dd>{counts.delivered ?? 0}</dd></div></dl></section><section className={css.block}><h3>{t('details')}</h3>{endpoints.map(endpoint => endpoint.path ? <div className={css.address} key={endpoint.key}><span className={css.hint}>{t(endpoint.key)}</span><code>{props.address(endpoint.path, endpoint.key)}</code><Button size="sm" variant="outline" onClick={() => { if (endpoint.path) void props.copyAddress(endpoint.path, endpoint.key) }}>{t('copy')}</Button></div> : null)}</section></>}
    </div>
  </section>
}

/**
 * 全局反馈独立于页面生命周期，删除或导航后仍可读。
 * @param props 目录反馈与词典。
 * @returns 操作结果 Toast。
 */
export function BotNotice(props: PropsLocale<'atlas.channels'> & InjectFace<{ hooks: { catalog: HostObservable<ChannelView> }; dismiss: () => void }>) {
  const notice = props.useCatalog(value => value.notice)
  if (!notice) return null
  const text = props.t(notice.ok ? successKey(notice.code) : failureKey(notice.code))
  return <Toast key={notice.id} text={text} {...notice.ok ? { tone: 'success' as const } : { icon: <IconWarningOutlineRegular size={16} /> }} onDone={props.dismiss} />
}
