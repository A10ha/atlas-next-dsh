/** 周期用量、模型热力图与原生会话明细。 @module */
import { useId, useState } from 'react'
import { Button, Input, SegmentedTabs, Select, Tooltip, IconInfoOutlineRegular, IconRefreshOutlineRegular, StateDot, Toast } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PriceWrite } from '@deepseek-ai/dsh-atlas-costs/types'
import { customUsageQuery, type UsageMonitorState, type UsageRange, type UsageDates } from './usage-monitor.ts'
import { modelTrends, totalTokens } from './usage-charts.ts'
import { UsageHeatmap } from './UsageHeatmap.tsx'
import { currentPrices } from './usage-records.ts'
import { Cost } from './Cost.tsx'
import { UsageDetails } from './UsageDetails.tsx'
import type { PricingActions } from './PricingControls.tsx'
import css from './UsagePage.module.css'

/** 统计与参考定价操作由插件闭包注入。 */
export interface UsageInjected extends PricingActions {
  readonly hooks: { readonly usage: HostObservable<UsageMonitorState> }
  readonly refreshUsage: () => Promise<void>
  readonly selectUsageScope: (scope: UsageMonitorState['scope']) => void
  readonly selectUsageRange: (range: UsageRange) => void
  readonly setUsageDates: (dates: UsageDates) => void
  readonly savePrice: (price: PriceWrite) => Promise<boolean>
  readonly dismissUsageNotice: () => void
  readonly open: (id: SessionId) => void
}
type Props = InjectFace<UsageInjected> & PropsLocale<'atlas.costs'>
function format(value: number): string { return new Intl.NumberFormat(undefined, { notation: value >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value) }
/** 展示跨供应商原生调用的图表与按需明细。
 * @param props 统计源、周期操作和原生会话导航。
 * @returns 用量监测面板。
 */
export function UsagePage(props: PropsRuntime<'settings.section'> & Props & PropsRenderSlots<'atlas.usage.balance'>) {
  const { t } = props
  const id = useId()
  const state = props.useUsage(value => value)
  const [dates, setDates] = useState(state.dates)
  if (state.status === 'idle') void props.refreshUsage()
  const report = state.report
  const known = report?.totals
  const prompt = known === undefined ? 0 : known.input + known.cacheRead + known.cacheWrite
  const hitRate = prompt === 0 || known === undefined ? null : Math.round(known.cacheRead / prompt * 100)
  const trend = report === null ? null : modelTrends(report)
  const custom = customUsageQuery(dates, new Date())
  return <section className={css.page} aria-label={t('monitor.title')}>
    <header className={css.header}><div className={css.heading}><h2>{t('monitor.title')}</h2>
      <Tooltip label={t(state.scope === 'learning' ? 'monitor.learningSource' : 'monitor.source')} openOnClick portal maxWidth={300}>
        <Button variant="ghost" size="sm" aria-label={t('monitor.about')}><IconInfoOutlineRegular size={14} /></Button>
      </Tooltip></div><div className={css.actions}>
      <Select className={css.period} aria-label={t('monitor.range')} value={state.range} onChange={(next) => {
        if (next === 'today' || next === '7d' || next === '30d' || next === 'all' || next === 'custom') props.selectUsageRange(next)
      }} options={(['today', '7d', '30d', 'all', 'custom'] as const).map(value => ({ value, label: t(`monitor.range.${value}`) }))} />
      <Tooltip label={report === null ? t('refresh') : t('monitor.refreshedAt', { time: new Date(report.updatedAt).toLocaleTimeString() })} portal><Button variant="ghost" size="sm" aria-label={t('refresh')} disabled={state.status === 'loading'}
        onClick={() => { void props.refreshUsage() }}><IconRefreshOutlineRegular size={14} /></Button></Tooltip>
    </div></header>
    <SegmentedTabs size="sm" className={css.tabs} label={t('monitor.scope')} value={state.scope} onChange={props.selectUsageScope}
      items={[
        { value: 'all', label: t('monitor.scope.all'), id: `${id}-all`, panelId: id },
        { value: 'learning', label: t('monitor.scope.learning'), id: `${id}-learning`, panelId: id },
      ]} />
    <div role="tabpanel" id={id} aria-labelledby={`${id}-${state.scope}`}>
      {state.range === 'custom' && <form className={css.dateRange} aria-label={t('monitor.customDates')} onSubmit={(event) => {
        event.preventDefault(); if (custom !== null) props.setUsageDates(dates)
      }}>
        <label>{t('monitor.from')}<Input type="date" value={dates.from} onChange={(event) => { setDates({ ...dates, from: event.target.value }) }} /></label>
        <label>{t('monitor.to')}<Input type="date" value={dates.to} onChange={(event) => { setDates({ ...dates, to: event.target.value }) }} /></label>
        <Button type="submit" size="sm" variant="outline" disabled={custom === null}>{t('monitor.applyDates')}</Button>
        {custom === null && <p className={css.error} role="alert">{t('monitor.invalidDates')}</p>}
      </form>}
      {state.status === 'loading' && report === null && <div role="status" className={css.loading}><StateDot state="ongoing" /></div>}
      {state.status === 'error' && <p role="alert" className={css.error}>{t('monitor.failed')}</p>}
      {report !== null && known !== undefined && trend !== null && <>
        <div className={css.metrics}>
          <div className={css.spend}><span>{t('records.periodCost')}</span><Cost calls={report.requests} prices={currentPrices(report.prices)} t={t} /></div>
          <div className={css.counters}>
            <div><span>{t('monitor.tokens')}</span><strong>{format(totalTokens(known))}</strong></div>
            <div><span>{t('monitor.calls')}</span><strong>{format(known.calls)}</strong></div>
            <div><span>{t('monitor.sessions')}</span><strong>{format(report.sessions.length)}</strong></div>
            <div><span>{t('monitor.cacheHit')}</span><strong>{hitRate === null ? t('monitor.noRatio') : `${hitRate}%`}</strong></div>
          </div>
        </div>
        {report.truncated && <p role="alert" className={css.error}>{t('monitor.incomplete', { omitted: report.omittedSessions, failed: report.failedSessions })}</p>}
        <UsageHeatmap points={trend.points} series={trend.series} interval={trend.interval}
          empty={known.calls === 0 && !report.truncated} t={t} />
        <UsageDetails report={report} t={t} savePrice={props.savePrice}
          pricingActions={{ syncPricing: props.syncPricing, configurePricing: props.configurePricing,
            cancelPricing: props.cancelPricing, loadPricingCatalog: props.loadPricingCatalog }}
          open={(id) => { props.open(id); props.close() }} />
      </>}
      {props.renderSlot('atlas.usage.balance', {})}
    </div>
  </section>
}

/** 保存操作的提示由设置页之外的宿主持有。
 * @param props 插件统计源与提示关闭操作。
 * @returns 当前保存结果提示。
 */
export function UsageNotice({ useUsage, dismissUsageNotice, t }: PropsRuntime<'shell.overlay'> & InjectFace<UsageInjected> & PropsLocale<'atlas.costs'>) {
  const notice = useUsage(value => value.notice)
  return notice === undefined ? null : <Toast key={notice.id} text={t(notice.key)} onDone={dismissUsageNotice} />
}
