/** 顶部以小图标展示状态，详情仅在明确点击后打开。 @module */
import { useEffect, useRef, useState } from 'react'
import { Button, AnchoredPanel, IconCloseOutlineRegular, IconChevronRightOutlineRegular, Tooltip,
  IconDataOutlineRegular, IconBrainOutlineRegular, IconClockOutlineRegular,
  IconShieldOutlineRegular, IconLinkOutlineRegular, IconNewChatOutlineRegular, IconBookOpenOutlineRegular,
  IconHardDriveOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { ModelCatalogState, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { DashboardView, ModelCheck } from './model.ts'
import { indicators, type Feature, type Indicator, type IndicatorState } from './projection.ts'
import css from './Dashboard.module.css'

/** 根插槽自行接入可选会话；无会话仍显示全部全局状态。 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** 注册一个接收可选会话身份的仪表内容；替换同一单项入口，无贡献时顶栏为空。 */
    'atlas.dashboard': { kind: 'single'; scope: 'session-maybe' }
  }
}
/** 当前模型与领域状态使用框架绑定的稳定观察源。 */
export interface DashboardInjected {
  hooks: {
    dashboard: HostObservable<DashboardView>
    modelCheck: HostObservable<ModelCheck | null>
    catalog: HostObservable<ModelCatalogState>
    directory: HostObservable<ModelDirectoryState | null>
  }
  watchModel(this: void, provider: string, model: string): () => void
  open(this: void, feature: Feature | 'model' | 'classification'): void
  canOpen?(this: void, feature: Feature | 'model' | 'classification'): boolean
  showBackup?: boolean
}
/** 不改变内容区或会话身份。
 * @param props 声明的可选会话子插槽。
 * @returns 独立的顶部状态内容。
 */
export function DashboardRoot({ renderSlot }: PropsRenderSlots<'atlas.dashboard'>) { return renderSlot('atlas.dashboard', {}) }

type ModelItem = Omit<Indicator, 'id'> & { id: 'model'; statusLabel: string }
const probeStates: Record<ModelCheck['result'], IndicatorState> = {
  connected: 'available', 'connection-failed': 'unavailable', 'credential-required': 'unavailable',
  'account-unavailable': 'unavailable', 'connection-unverified': 'partial', listed: 'available',
  'not-listed': 'partial', 'catalog-unavailable': 'partial', 'check-unavailable': 'unknown',
}
const icons = { model: IconDataOutlineRegular, memory: IconBrainOutlineRegular, jobs: IconClockOutlineRegular,
  decision: IconShieldOutlineRegular, mcp: IconLinkOutlineRegular, bots: IconNewChatOutlineRegular,
  learning: IconBookOpenOutlineRegular, backup: IconHardDriveOutlineRegular }

/** 显示真实会话请求、官方鉴权及第三方目录各自能确认的状态。
 * @param props 原生可选会话、三份只读快照、本地化与导航。
 * @returns 紧凑图标带及用户打开的详情。
 */
export function Dashboard({ useDashboard, useCatalog, useDirectory, useModelCheck, sessionId, t, watchModel, open,
  canOpen = () => true, showBackup = true }:
  PropsRuntime<'atlas.dashboard'> & PropsLocale<'atlas.dashboard'> & InjectFace<DashboardInjected>) {
  const view = useDashboard(value => value), catalog = useCatalog(value => value), directory = useDirectory(value => value)
  const anchor = useRef<HTMLButtonElement | null>(null)
  const [selected, setSelected] = useState<Feature | 'model' | null>(null)
  const selection = directory?.current ?? catalog.value?.default
  const empty = selection === undefined || selection.provider === '' || selection.model === ''
  const unresolved = !view.verified || empty && catalog.status !== 'ready'
  const evidence = !unresolved && !empty && view.snapshot?.models.available ? view.snapshot.models.value.find(item =>
    item.sessionId === sessionId && item.provider === selection.provider && item.model === selection.model) : undefined
  const observed = useModelCheck(value => value)
  const provider = selection?.provider, modelId = selection?.model
  const needsCheck = !unresolved && !empty
  useEffect(() => {
    if (needsCheck && provider && modelId) return watchModel(provider, modelId)
  }, [needsCheck, provider, modelId, catalog.value, catalog.status, watchModel])
  const check = needsCheck && observed?.provider === provider && observed?.model === modelId ? observed : null
  const outcome = evidence?.result
  const probe = check !== null && (outcome == null || (probeStates[check.result] === 'unavailable' &&
    check.checkedAt > (evidence?.checkedAt ?? 0))) ? check.result : undefined
  const loading = !view.verified && (view.reading || view.reconnecting) || catalog.status === 'loading' || catalog.status === 'idle'
  const modelState: IndicatorState = unresolved ? (loading ? 'checking' : 'unknown') : empty ? 'disabled'
    : probe !== undefined ? probeStates[probe] : outcome === 'failure' ? 'unavailable' : outcome === 'success' ? 'available' : 'checking'
  const model: ModelItem = { id: 'model', state: modelState, busy: evidence?.busy === true,
    statusLabel: t(probe === 'connected' ? 'modelApiConnected' : probe === 'listed' ? 'modelListed' : modelState),
    ...unresolved || empty ? {} : { metric: { label: t('selectedModel'), value: selection.model } },
    rows: unresolved ? [] : [{ label: t('modelScope'), value: t(sessionId === undefined ? 'defaultModel' : 'currentConversation') },
      { label: t('provider'), value: empty ? t('modelEmpty') : selection.provider },
      { label: t('lastRequest'), value: evidence?.checkedAt == null ? t('notRecorded') : new Date(evidence.checkedAt).toLocaleString() },
      ...check ? [{ label: t('lastCheck'), value: new Date(check.checkedAt).toLocaleString() }] : []],
    note: t(modelState === 'checking' ? 'modelChecking' : unresolved ? 'modelReadFailed' : empty ? 'modelEmpty'
      : probe !== undefined ? `modelProbe.${probe}`
        : outcome === 'failure' ? 'modelRequestFailed' : 'modelReady') }
  const items = [model, ...indicators(view, sessionId, t, showBackup)]
  const current = items.find(item => item.id === selected)
  const changedAt = current && current.id !== 'model' && view.verified ? view.since?.[current.id] : undefined
  const close = () => { setSelected(null) }
  const facts = (rows: Indicator['rows']) => <dl className={css.facts}>{rows.map((row, i) =>
    <div key={`${row.label}:${i}`}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>
  return <>
    <section className={css.bar} aria-label={t('title')} data-atlas-dashboard data-window-drag>
      {items.map((item) => {
        const Icon = icons[item.id]
        const learning = 'learning' in item && item.learning.busy === true
        const status = item.id === 'model' ? item.statusLabel : t(item.state)
        const label = `${t('open', { feature: t(item.id) })} · ${status}${item.busy ? ` · ${t('working')}` : ''}${learning ? ` · ${t('learningRunning')}` : ''}${item.reading === undefined ? '' : ` · ${item.reading}`}`
        return <Tooltip key={item.id} label={label} portal><Button variant="ghost" size="sm" className={css.indicator}
          aria-label={label} aria-haspopup="dialog" aria-expanded={item.id === selected} data-busy={item.busy || undefined} data-feature={item.id} data-state={item.state} data-learning={learning || undefined} data-reading={item.reading === undefined ? undefined : true}
          onClick={(event) => { anchor.current = event.currentTarget; setSelected(selected === item.id ? null : item.id) }}>
          <span className={css.glyph} aria-hidden="true"><Icon size={16} /><span className={css.dot} /></span>
          {item.reading !== undefined && <span className={css.reading}>{item.reading}</span>}
          {item.busy && item.progress !== undefined && <progress className={css.progress} value={item.progress.value}
            max={item.progress.max} aria-label={t(item.id === 'jobs' ? 'classification' : 'task')} />}
        </Button></Tooltip>
      })}
      {view.reconnecting && view.snapshot !== null && <span role="status" className={css.reconnect}>{t('reconnecting')}</span>}
    </section>
    {current !== undefined && <AnchoredPanel key={current.id} anchorRef={anchor} label={t(current.id)} role="dialog" side="bottom"
      onClose={close} className={css.dialog}>
      <header className={css.header}><h2>{t(current.id)}</h2>
        <span className={css.badge} data-state={current.state}>{current.id === 'model' ? current.statusLabel : t(current.state)}</span>
        <Button variant="ghost" size="sm" aria-label={t('close')} onClick={() => { anchor.current?.focus(); close() }}><IconCloseOutlineRegular size={16}/></Button></header>
      <p className={css.impact}>{current.note}</p>
      {current.metric && <div className={css.metric}><strong>{current.metric.value}</strong><span>{current.metric.label}</span></div>}
      {current.progress && <progress className={css.detailProgress} value={current.progress.value} max={current.progress.max}
        aria-label={t(current.id === 'jobs' ? 'classification' : 'task')} />}
      {current.rows.length > 0 && facts(current.rows.slice(0, 4))}
      {current.rows.length > 4 && <details className={css.more}><summary>{t('more')}</summary>{facts(current.rows.slice(4))}</details>}
      {current.learning && <details className={css.more} open={current.learning.busy || current.learning.state === 'unavailable' || undefined}>
        <summary>{t('learning')} · {t(current.learning.busy ? 'learningRunning' : current.learning.state)}</summary>
        {current.learning.rows.length > 0 && facts(current.learning.rows)}
        <p className={css.impact}>{current.learning.note}</p>
        {canOpen('learning') && <Button variant="outline" size="sm" onClick={() => { close(); open('learning') }}>{t('page.learning')}<IconChevronRightOutlineRegular size={12}/></Button>}
      </details>}
      <footer className={css.actions}>
        {changedAt !== undefined && <time className={css.time} dateTime={new Date(changedAt).toISOString()}>{t('lastChange')} · {new Date(changedAt).toLocaleTimeString()}</time>}
        {current.openClassification && canOpen('classification') && <Button variant="outline" size="sm" onClick={() => { close(); open('classification') }}>
          {t('page.classification')}<IconChevronRightOutlineRegular size={12}/></Button>}
        {current.id !== 'jobs' && canOpen(current.id) && <Button variant="outline" size="sm" onClick={() => { close(); open(current.id) }}>{t(`page.${current.id}`)}<IconChevronRightOutlineRegular size={12}/></Button>}
      </footer>
    </AnchoredPanel>}
  </>
}
