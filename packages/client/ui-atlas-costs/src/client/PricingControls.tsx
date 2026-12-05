/** 公开价格目录、人民币汇率与用户手动覆盖的操作界面。 @module */
import { useState } from 'react'
import { Button, Input, Select, Switch, Tooltip, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CatalogPrice, PricingBinding, PricingView } from '@deepseek-ai/dsh-atlas-costs/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './UsagePage.module.css'

type Copy = PropsLocale<'atlas.costs'>['t']
/** 网络与写入由所属插件提供，组件不访问 Remote。 */
export interface PricingActions {
  syncPricing: (binding?: PricingBinding) => Promise<boolean>
  configurePricing: (automatic: boolean) => Promise<boolean>
  cancelPricing: () => Promise<void>
  loadPricingCatalog: () => Promise<readonly CatalogPrice[] | null>
}
/** 同步偏好、成功时间、参考汇率和失败重试在同一处可见。
 * @param props 当前同步视图、操作和本地化文案。
 * @returns 定价页的同步工具栏。
 */
export function PricingControls({ view, actions, t }: { view: PricingView; actions: PricingActions; t: Copy }) {
  const [pending, setPending] = useState(false)
  const run = (operation: () => Promise<unknown>): void => { setPending(true); void operation().finally(() => { setPending(false) }) }
  const busy = view.pending || pending
  return <section className={css.pricingSync} aria-label={t('pricing.sync')}>
    <div className={css.recordsToolbar}><div className={css.syncTitle}><strong>{t('pricing.sync')}</strong>
      <span className={css.muted}>{t(view.state.automatic ? 'pricing.enabled' : 'pricing.disabled')}</span></div>
    <Switch checked={view.state.automatic} disabled={busy} label={t('pricing.automatic')}
      onChange={(enabled) => { run(() => actions.configurePricing(enabled)) }} />
    {view.pending ? <Button size="sm" variant="outline" onClick={() => { void actions.cancelPricing() }}>{t('pricing.cancelSync')}</Button> :
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { run(() => actions.syncPricing()) }}>{t('pricing.syncNow')}</Button>}
    </div>
    <div className={css.syncMetadata}>
      <span>{t('pricing.lastSync')}: {view.state.lastSyncedAt === null ? t('pricing.never') : new Date(view.state.lastSyncedAt).toLocaleString()}</span>
      {view.state.exchange !== null && <span>{t('pricing.exchange', { rate: view.state.exchange.rate, date: view.state.exchange.date })}</span>}
      {view.state.lastSyncedAt !== null && <span>{t('pricing.summary', { matched: view.state.matched, manual: view.state.protectedManual, missing: view.state.unmatched.length })}</span>}
    </div>
    {view.failure !== null && <p className={view.failure === 'cancelled' ? css.muted : css.error}
      role={view.failure === 'cancelled' ? 'status' : 'alert'}>{t(`pricing.error.${view.failure}`)}</p>}
  </section>
}
/** 将原生路由绑定到明确的公开目录模型，不按名字猜测中转价格。
 * @param props 所选路由、目录操作、结束操作及本地化文案。
 * @returns 价格来源选择表单。
 */
export function PriceSource({ route, actions, close, t }: {
  route: { provider: string; model: string }
  actions: PricingActions
  close: () => void
  t: Copy
}) {
  const [native, setNative] = useState(route)
  const [catalog, setCatalog] = useState<readonly CatalogPrice[] | null>(null)
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  const load = (): void => {
    setPending(true); setFailed(false)
    void actions.loadPricingCatalog().then((value) => {
      setCatalog(value); setPending(false); setFailed(value === null)
      if (value === null) return
      const exact = value.find(row => row.provider === route.provider && row.model === route.model)
      setProvider(exact?.provider ?? ''); setModel(exact?.model ?? '')
    })
  }
  const providers = catalog === null ? [] : [...new Map(catalog.map(row => [row.provider, row.providerName])).entries()]
  const models = catalog?.filter(row => row.provider === provider) ?? []
  return <form className={css.priceForm} aria-label={t('pricing.chooseSource')} onSubmit={(event) => {
    event.preventDefault()
    if (provider === '' || model === '' || native.provider.trim() === '' || native.model.trim() === '' || pending) return
    setPending(true); setFailed(false)
    void actions.syncPricing({ provider: native.provider.trim(), model: native.model.trim(),
      catalogProvider: provider, catalogModel: model }).then((ok) => {
      setPending(false); if (ok) close(); else setFailed(true)
    })
  }}>
    {route.provider !== '' && route.model !== '' ? <p>{route.provider} / {route.model}</p> : <fieldset disabled={pending}>
      <label>{t('pricing.localProvider')}<Input value={native.provider} maxLength={200} onChange={(event) => { setNative({ ...native, provider: event.target.value }) }} /></label>
      <label>{t('pricing.localModel')}<Input value={native.model} maxLength={200} onChange={(event) => { setNative({ ...native, model: event.target.value }) }} /></label>
    </fieldset>}
    {catalog === null ? <Button size="sm" variant="outline" disabled={pending} onClick={load}>{t('pricing.loadCatalog')}</Button> : <fieldset disabled={pending}>
      <label>{t('pricing.sourceProvider')}<Select value={provider} placeholder={t('pricing.selectProvider')}
        onChange={(value) => { setProvider(value); setModel(''); if (native.provider === '') setNative({ ...native, provider: value }) }} options={providers.map(([value, label]) => ({ value, label }))} /></label>
      <label>{t('pricing.sourceModel')}<Select value={model} placeholder={t('pricing.selectModel')} disabled={provider === ''}
        onChange={(value) => { setModel(value); if (native.model === '') setNative({ ...native, model: value }) }} options={models.map(row => ({ value: row.model, label: `${row.name} · ${row.model}` }))} /></label>
    </fieldset>}
    {failed && <p className={css.error} role="alert">{t('pricing.sourceFailed')}</p>}
    <div className={css.actions}><Button type="submit" size="sm" disabled={pending || provider === '' || model === '' || native.provider.trim() === '' || native.model.trim() === ''}>{t('pricing.useSource')}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={close}>{t('records.cancel')}</Button><Tooltip label={t('pricing.bindingHint')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('pricing.bindingHint')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div>
  </form>
}
