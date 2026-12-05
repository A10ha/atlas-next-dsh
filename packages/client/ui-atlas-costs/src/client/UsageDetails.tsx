/** 请求日志、供应商、模型与参考定价使用同一份原生统计。 @module */
import { useId, useState } from 'react'
import { Button, Input, SegmentedTabs, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { PriceWrite, SyncedPriceSource, UsageReport, UsageTotals } from '@deepseek-ai/dsh-atlas-costs/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { currentPrices } from './usage-records.ts'
import { Cost } from './Cost.tsx'
import { tokenFields, totalTokens } from './usage-charts.ts'
import { PricingControls, PriceSource, type PricingActions } from './PricingControls.tsx'
import css from './UsagePage.module.css'

type Copy = PropsLocale<'atlas.costs'>['t']
type EditablePrice = PriceWrite & { readonly source?: SyncedPriceSource }
type Tab = 'requests' | 'providers' | 'models' | 'pricing'
const priceFields = { input: 'inputMicroPerMillion', output: 'outputMicroPerMillion',
  cacheRead: 'cacheReadMicroPerMillion', cacheWrite: 'cacheWriteMicroPerMillion' } as const
function rate(value: string | undefined): number { return Math.round(Number(value) * 1e6) }
function PriceEditor({ initial, save, cancel, t }: {
  initial: EditablePrice
  save: (price: PriceWrite) => Promise<boolean>
  cancel: () => void
  t: Copy
}) {
  const [draft, setDraft] = useState(initial)
  const [values, setValues] = useState(tokenFields.map(field => initial.source?.missing.some(missing => missing === field) ? '' : String(initial[priceFields[field]] / 1e6)))
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const valid = draft.provider.trim() !== '' && draft.model.trim() !== '' && values.every(value =>
    /^(?:\d+\.?\d{0,6}|\.\d{1,6})$/.test(value) && Number.isSafeInteger(rate(value)) && rate(value) >= 0)
  return <form className={css.priceForm} aria-label={t('records.editPrice')} onSubmit={(event) => {
    event.preventDefault()
    if (!valid || pending) return
    setPending(true); setFailed(false)
    void save({ currency: draft.currency, provider: draft.provider.trim(), model: draft.model.trim(),
      inputMicroPerMillion: rate(values[0]), outputMicroPerMillion: rate(values[1]),
      cacheReadMicroPerMillion: rate(values[2]), cacheWriteMicroPerMillion: rate(values[3]) }).then((ok) => {
      setPending(false); if (ok) cancel(); else setFailed(true)
    })
  }}>
    <fieldset disabled={pending}>
      <label>{t('records.provider')}<Input value={draft.provider} maxLength={200} required onChange={(event) => { setDraft({ ...draft, provider: event.target.value }) }} /></label>
      <label>{t('records.model')}<Input value={draft.model} maxLength={200} required onChange={(event) => { setDraft({ ...draft, model: event.target.value }) }} /></label>
      <label>{t('records.currency')}<Select value={draft.currency} onChange={(currency) => { setDraft({ ...draft, currency }) }} options={[...new Set([draft.currency, 'USD', 'CNY', 'EUR'])].map(value => ({ value, label: value }))} /></label>
      {tokenFields.map((field, index) => <label key={field}>{t(`monitor.${field}`)}<Input type="number" inputMode="decimal" min="0" step="0.000001" value={values[index]} required onChange={(event) => {
        setValues(values.map((value, position) => position === index ? event.target.value : value))
      }} /></label>)}
    </fieldset>
    <p className={css.hint}>{t('records.priceUnit')}</p>
    {failed && <p className={css.error} role="alert">{t('records.saveFailed')}</p>}
    <div className={css.actions}><Button type="submit" size="sm" disabled={!valid || pending}>{t('records.save')}</Button>
      <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={cancel}>{t('records.cancel')}</Button></div>
  </form>
}
function TokenBreakdown({ row, t }: { row: UsageTotals; t: Copy }) {
  return <details className={css.tokenDetail}>
    <summary>{totalTokens(row).toLocaleString()}</summary>
    <dl>{tokenFields.map(field => <div key={field}><dt>{t(`monitor.${field}`)}</dt><dd>{row[field].toLocaleString()}</dd></div>)}</dl>
  </details>
}
/** 表格保留完整数值，窄屏仅在表格内横向滚动；分页不改变总计。
 * @param props 原生报告、参考价格保存与会话导航。
 * @returns 分页明细与定价编辑器。
 */
export function UsageDetails({ report, open, savePrice, pricingActions, t }: {
  report: UsageReport
  open: (id: SessionId) => void
  savePrice: (price: PriceWrite) => Promise<boolean>
  pricingActions?: PricingActions
  t: Copy
}) {
  const id = useId()
  const [tab, setTab] = useState<Tab>('requests')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(0)
  const [source, setSource] = useState<{ provider: string; model: string } | null>(null)
  const [editing, setEditing] = useState<EditablePrice | null>(null)
  const prices = currentPrices(report.prices)
  const matches = (provider: string, model: string): boolean => `${provider} ${model}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  const requests = report.requests.filter(row => matches(row.provider, row.model) && (status === 'all' || row.status === status))
  const groups = (tab === 'providers' ? report.providers : report.models).filter(row => matches(row.provider, row.model ?? ''))
  const models = new Map(report.models.map(row => [JSON.stringify([row.provider, row.model]), { provider: row.provider, model: row.model ?? '' }]))
  for (const price of prices) models.set(JSON.stringify([price.provider, price.model]), price)
  const pricing = [...models.values()].filter(row => matches(row.provider, row.model))
  const count = tab === 'requests' ? requests.length : tab === 'pricing' ? pricing.length : groups.length
  const lastPage = Math.max(0, Math.ceil(count / 20) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * 20
  return <section className={css.details} aria-label={t('monitor.details')}>
    <SegmentedTabs size="sm" className={css.tabs} label={t('monitor.details')} value={tab} onChange={(value) => { setTab(value); setPage(0) }}
      items={(['requests', 'providers', 'models', 'pricing'] as const).map(value => ({ value, label: t(`records.${value}`), id: `${id}-${value}`, panelId: `${id}-panel` })) as [
        { value: Tab; label: string; id: string; panelId: string }, ...{ value: Tab; label: string; id: string; panelId: string }[]]} />
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
      {tab === 'pricing' && report.pricing !== undefined && pricingActions !== undefined && <PricingControls view={report.pricing} actions={pricingActions} t={t} />}
      <div className={css.recordsToolbar}>
        <Input className={css.search as string} type="search" aria-label={t('records.search')} placeholder={t('records.search')} value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} />
        {tab === 'requests' && <Select aria-label={t('records.status')} value={status} onChange={(value) => { setStatus(value); setPage(0) }} options={['all', 'completed', 'interrupted'].map(value => ({ value, label: t(`records.${value as 'all' | 'completed' | 'interrupted'}`) }))} />}
        {tab === 'pricing' && pricingActions !== undefined && <Button size="sm" variant="outline" onClick={() => { setSource({ provider: '', model: '' }); setEditing(null) }}>{t('pricing.import')}</Button>}
        {tab === 'pricing' && <Button size="sm" variant="outline" onClick={() => { setSource(null); setEditing({ provider: '', model: '', currency: 'USD', inputMicroPerMillion: 0, outputMicroPerMillion: 0, cacheReadMicroPerMillion: 0, cacheWriteMicroPerMillion: 0 }) }}>{t('records.addPrice')}</Button>}
      </div>
      {source !== null && tab === 'pricing' && pricingActions !== undefined && <PriceSource key={JSON.stringify(source)} route={source} actions={pricingActions} close={() => { setSource(null) }} t={t} />}
      {editing !== null && tab === 'pricing' && <PriceEditor key={JSON.stringify([editing.provider, editing.model])} initial={editing} save={savePrice} cancel={() => { setEditing(null) }} t={t} />}
      {tab === 'pricing' ? <div className={css.priceList}>
        {pricing.slice(start, start + 20).map((row) => {
          const price = prices.find(value => value.provider === row.provider && value.model === row.model)
          const calls = report.requests.filter(call => call.provider === row.provider && call.model === row.model)
          const unmatched = report.pricing?.state.unmatched.some(value => value.provider === row.provider && value.model === row.model)
          return <article className={css.priceCard} key={JSON.stringify([row.provider, row.model])}>
            <header><div><span className={css.muted}>{row.provider}</span><h4>{row.model}</h4></div>
              <div><span className={css.muted}>{t('records.periodCost')}</span>
                <Cost calls={calls} prices={prices} t={t} /></div></header>
            {price !== undefined && <>
              <p className={css.hint}>{t('pricing.rateUnit', { currency: price.currency })}</p>
              <dl>{tokenFields.map(field => <div key={field}><dt>{t(`monitor.${field}`)}</dt>
                <dd>{(field === 'cacheRead' || field === 'cacheWrite') && price.source?.missing.includes(field)
                  ? t('pricing.notQuoted') : (price[priceFields[field]] / 1e6).toLocaleString(undefined, { maximumFractionDigits: 6 })}</dd></div>)}</dl>
            </>}
            <footer><span className={css.muted}>{price === undefined ? t('records.unpriced') : price.source === undefined
              ? t('pricing.manual') : t('pricing.sourceLabel', { provider: price.source.provider, model: price.source.model })}</span>
            {unmatched && price !== undefined && <span className={css.partial}>{t('pricing.unmatched')}</span>}
            <div className={css.actions}>{pricingActions !== undefined && <Button size="sm" variant="outline" onClick={() => { setSource(row); setEditing(null) }}>{t('pricing.chooseSource')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => { setSource(null); setEditing(price ?? { ...row, currency: 'USD', inputMicroPerMillion: 0, outputMicroPerMillion: 0, cacheReadMicroPerMillion: 0, cacheWriteMicroPerMillion: 0 }) }}>{t('records.editPrice')}</Button></div>
            </footer></article>
        })}
        {count === 0 && <p className={css.chartEmpty}>{t('records.empty')}</p>}
      </div> : <div className={css.tableScroll} role="region" aria-label={t(`records.${tab}`)} tabIndex={0}>
        <table className={css.table}>
          <thead><tr>
            {tab === 'requests' && <th scope="col">{t('records.time')}</th>}
            <th className={css.identity} scope="col">{t(tab === 'providers' ? 'records.provider' : 'records.model')}</th>
            {tab !== 'requests' && <th scope="col">{t('monitor.calls')}</th>}
            <th scope="col">{t('monitor.tokens')}</th><th scope="col">{t('records.cost')}</th>
            {tab === 'requests' && <th className={css.statusColumn} scope="col">{t('records.status')}</th>}
          </tr></thead>
          <tbody>
            {tab === 'requests' && requests.slice(start, start + 20).map((row) => {
              const date = new Date(row.time)
              const timestamp = <time className={css.timestamp} dateTime={date.toISOString()}>{date.toLocaleTimeString()}
                <small>{date.toLocaleDateString()}</small></time>
              return <tr key={JSON.stringify([row.sessionId, row.seq])}>
                <td>{row.auditOnly ? timestamp : <button type="button" className={css.sessionLink}
                  aria-label={t('records.openSessionAt', { time: new Date(row.time).toLocaleString() })}
                  title={t('records.openSession')} onClick={() => { open(row.sessionId) }}>
                  {timestamp}</button>}</td>
                <td className={css.identity}>{row.model || t('unknown')}<small>{row.provider || t('unknown')}</small>
                  <span className={css.inlineStatus} data-status={row.status}>{t(`records.${row.status}`)}</span></td>
                <td><TokenBreakdown row={row} t={t} /></td>
                <td><Cost calls={[row]} prices={prices} individual t={t} /></td>
                <td className={css.statusColumn}><span data-status={row.status}>{t(`records.${row.status}`)}</span></td>
              </tr>
            })}
            {(tab === 'models' || tab === 'providers') && groups.slice(start, start + 20).map(row => <tr key={JSON.stringify([row.provider, row.model])}>
              <td className={css.identity}>{(tab === 'models' ? row.model : row.provider) || t('unknown')}
                {tab === 'models' && <small>{row.provider || t('unknown')}</small>}</td>
              <td>{row.calls.toLocaleString()}</td><td><TokenBreakdown row={row} t={t} /></td>
              <td><Cost calls={report.requests.filter(call =>
                call.provider === row.provider && (row.model === null || row.model === call.model))} prices={prices} t={t} /></td>
            </tr>)}
          </tbody>
        </table>
        {count === 0 && <p className={css.chartEmpty}>{t('records.empty')}</p>}
      </div>}
      <footer className={css.pagination}><span>{t('records.count', { count })}</span>{count > 20 && <div className={css.actions}>
        <Button size="sm" variant="ghost" disabled={currentPage === 0} onClick={() => { setPage(currentPage - 1) }}>{t('records.previous')}</Button>
        <span>{currentPage + 1} / {lastPage + 1}</span><Button size="sm" variant="ghost" disabled={currentPage === lastPage} onClick={() => { setPage(currentPage + 1) }}>{t('records.next')}</Button>
      </div>}</footer>
    </div>
  </section>
}
