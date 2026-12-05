/** 供应商余额与独立查询配置，复用原生连接凭据。 @module */
import { useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Input, Select, Toast, Tooltip, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { BalanceQuery, ProviderBalanceView } from '@deepseek-ai/dsh-atlas-balances/types'
import type { BalancesState } from './balances-state.ts'
import css from './Page.module.css'

/** 所有查询及秘密写入均通过各自原生 Remote。 */
export interface BalancesInjected {
  hooks: { balances: HostObservable<BalancesState> }
  read(this: void): Promise<void>
  refreshBalance(this: void, provider: string): Promise<void>
  cancelBalance(this: void, provider: string): Promise<void>
  configureBalance(this: void, provider: string, query: BalanceQuery | null,
    revision: number): Promise<{ revision: number; query: BalanceQuery | null } | null>
  saveBalanceCredential(this: void, provider: string, ref: string, value: string): Promise<boolean>
  dismissBalanceNotice(this: void): void
}
type Props = PropsRuntime<'settings.models.provider-info'> & InjectFace<BalancesInjected> & PropsLocale<'atlas.costs'>
type ReadingProps = InjectFace<BalancesInjected> & PropsLocale<'atlas.costs'> &
  Pick<Props, 'credentialRef' | 'presentation'> & { providerId: string; heading?: string }

/** 摘要与详情读取同一路由、同一份查询状态。 @param props 原生供应商身份与查询源。 @returns 余额信息。 */
export function ProviderBalances(props: Props) {
  return <ProviderBalanceReading {...props} providerId={props.provider.provider} />
}

/** 用量统计按供应商展示远端余额与查询配置。
 * @param props 余额视图和动作。
 * @returns 按供应商展开的余额配置和读数。
 */
export function ProviderBalancesFooter(props: PropsRuntime<'atlas.usage.balance'> & InjectFace<BalancesInjected> & PropsLocale<'atlas.costs'>) {
  const { t } = props
  const { catalog, failed } = props.useBalances(value => value)
  const [provider, setProvider] = useState('')
  const providers = catalog?.providers ?? []
  const active = providers.find(row => row.provider === provider)
  return <details className={css.balanceOverview}>
    <summary>{t('remoteBalance')}</summary>
    {providers.length > 0 && <Select value={active?.provider ?? ''} placeholder={t('records.provider')}
      aria-label={t('records.provider')} onChange={setProvider}
      options={providers.map(row => ({ value: row.provider, label: row.provider }))} />}
    {active !== undefined && <ProviderBalanceReading key={active.provider} {...props} providerId={active.provider}
      presentation="detail" heading={active.provider} />}
    {active === undefined && failed && <div className={css.actions}>
      <span role="alert">{t('balanceReadFailed')}</span>
      <Button onClick={() => { void props.read() }}>{t('readBalanceState')}</Button>
    </div>}
  </details>
}

function ProviderBalanceReading(props: ReadingProps) {
  const { t } = props
  const state = props.useBalances(value => value)
  const provider = props.providerId
  const value = state.catalog?.providers.find(row => row.provider === provider)
  const pending = state.pending[provider]
  if (props.presentation === 'summary') {
    if (!state.failed && (value?.status === 'unconfigured' || value?.status === 'unsupported')) return null
    return <p className={css.balanceSummary}>
      <span>{t('remoteBalance')}</span><span>{state.failed ? t('balanceReadFailed') : pending === 'query' ? t('balance.loading') :
        value === undefined ? t('balanceMetadataLoading') : t(`balance.${value.status}`)}</span>
      {value?.values.map(item => <span key={item.currency}>{item.currency} {item.remaining}{(value.stale || state.failed) && ` · ${t('oldBalance')}`}</span>)}
    </p>
  }
  return <details className={css.balancePanel} aria-label={t('remoteBalance')}>
    <summary>{props.heading ?? t('remoteBalance')}</summary>
    <header><Tooltip label={t('balanceSourceHint')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('balanceSourceHint')}><IconInfoOutlineRegular size={14} /></Button></Tooltip><Button disabled={pending !== undefined} onClick={() => { void props.read() }}>{t('readBalanceState')}</Button></header>
    {state.failed && <p role="alert">{t('balanceReadFailed')}</p>}
    {value !== undefined && <BalanceReading value={value} t={t} outdated={state.failed} />}
    <div className={css.actions}><Button variant="outline" disabled={pending !== undefined || value?.status === 'loading' || value?.query === null || value === undefined || state.failed}
      onClick={() => { void props.refreshBalance(provider) }}>{t('refreshBalance')}</Button>
    {(pending === 'query' || value?.status === 'loading') && <Button onClick={() => { void props.cancelBalance(provider) }}>{t('cancelBalance')}</Button>}</div>
    {value !== undefined && state.catalog !== null && <BalanceForm key={provider} {...props} value={value} revision={state.catalog.revision}
      writable={state.catalog.writable && !state.failed} busy={pending !== undefined} />}
  </details>
}
function BalanceReading({ value, t, outdated }: { value: ProviderBalanceView; t: Props['t']; outdated: boolean }) {
  return <div className={css.balanceReading}>
    <span>{t(`balance.${value.status}`)}</span>
    {value.values.map(item => <div key={item.currency}>
      <strong>{item.currency} {item.remaining}</strong>{(value.stale || outdated) && <span> · {t('oldBalance')}</span>}
      {item.available === false && <p>{t('balanceUnavailable')}</p>}
      <details><summary>{t('balanceBreakdown')}</summary>
        {item.granted !== undefined && <p>{t('grantedBalance')}: {item.currency} {item.granted}</p>}
        {item.toppedUp !== undefined && <p>{t('toppedUpBalance')}: {item.currency} {item.toppedUp}</p>}
        {item.purchased !== undefined && <p>{t('purchasedCredits')}: {item.currency} {item.purchased}</p>}
        {item.used !== undefined && <p>{t('remoteUsage')}: {item.currency} {item.used}</p>}
      </details>
    </div>)}
    {value.updatedAt !== null && <p className={css.hint}>{t('balanceUpdated')}: {new Date(value.updatedAt).toLocaleString()}</p>}
    {value.checkedAt !== null && value.checkedAt !== value.updatedAt && <p className={css.hint}>{t('balanceChecked')}: {new Date(value.checkedAt).toLocaleString()}</p>}
    {value.error !== null && <p role="alert">{t(`balanceError.${value.error}`, { status: value.httpStatus ?? '' })}</p>}
  </div>
}
function sameBalanceQuery(left: BalanceQuery | null, right: BalanceQuery | null): boolean {
  return left?.adapter === right?.adapter && left?.endpoint === right?.endpoint && left?.credentialRef === right?.credentialRef
}
function BalanceForm(props: ReadingProps & { value: ProviderBalanceView; revision: number; writable: boolean; busy: boolean }) {
  const { t, value } = props
  const [adapter, setAdapter] = useState<BalanceQuery['adapter'] | ''>(value.query?.adapter ?? '')
  const [endpoint, setEndpoint] = useState(value.query?.endpoint ?? '')
  const [ref, setRef] = useState(value.query?.credentialRef ?? props.credentialRef ?? '')
  const [observed, setObserved] = useState({ revision: props.revision, query: value.query })
  // 其他路由也会更新整个设置的修订。只在本路由仍匹配草稿基线时采用新修订。
  const revision = sameBalanceQuery(observed.query, value.query) ? props.revision : observed.revision
  const [secret, setSecret] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  return <details className={css.queryConfig}><summary>{t('balanceQuerySettings')}</summary>
    <fieldset disabled={props.busy || !props.writable} className={css.queryFields}>
      <label>{t('balanceAdapter')}<select value={adapter} onChange={(event) => {
        const next = event.target.value
        if (next !== 'deepseek' && next !== 'openrouter' && next !== '') return
        setAdapter(next)
        setEndpoint(next === 'deepseek' ? 'https://api.deepseek.com/user/balance' : next === 'openrouter' ? 'https://openrouter.ai/api/v1/credits' : '')
      }}><option value="">{t('chooseBalanceAdapter')}</option><option value="deepseek">{t('deepseekBalanceFormat')}</option><option value="openrouter">{t('openrouterBalanceFormat')}</option></select></label>
      {adapter === 'openrouter' && <p className={css.hint}>{t('managementKeyHint')}</p>}
      <label>{t('balanceEndpoint')}<Input type="url" value={endpoint} onChange={(event) => { setEndpoint(event.target.value) }} /></label>
      <label>{t('balanceCredentialRef')}<Input value={ref} onChange={(event) => { setRef(event.target.value) }} /></label>
      <details><summary>{t('separateBalanceKey')}</summary><p className={css.hint}>{t('separateBalanceKeyHint')}</p>
        <label>{t('balanceNewSecret')}<Input type="password" autoComplete="new-password" value={secret} onChange={(event) => { setSecret(event.target.value) }} /></label>
        <Button disabled={secret.trim() === ''} onClick={() => {
          const next = 'ATLAS_BALANCE_' + randomUUID().replaceAll('-', '_')
          void props.saveBalanceCredential(value.provider, next, secret).then((saved) => { if (saved) { setRef(next); setSecret('') } })
        }}>{t('saveBalanceKey')}</Button>
      </details>
      <div className={css.actions}><Button variant="primary" disabled={adapter === '' || endpoint.trim() === '' || ref.trim() === ''}
        onClick={() => {
          if (adapter === '') return
          setUnconfirmed(false)
          void props.configureBalance(value.provider, { adapter, endpoint, credentialRef: ref }, revision).then((next) => {
            if (next === null) setUnconfirmed(true)
            else setObserved(next)
          })
        }}>{t('saveBalanceSettings')}</Button>
      <Button onClick={() => {
        void props.configureBalance(value.provider, null, revision).then((next) => {
          if (next === null) setUnconfirmed(true)
          else { setObserved(next); setAdapter(next.query?.adapter ?? ''); setEndpoint(next.query?.endpoint ?? ''); setRef(next.query?.credentialRef ?? props.credentialRef ?? '') }
        })
      }}>{t('resetBalanceSettings')}</Button><Tooltip label={t('balanceConfigHint')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('balanceConfigHint')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div>
    </fieldset>
    {unconfirmed && <p role="alert">{t('balanceSaveUnconfirmed')}</p>}
    <Button disabled={props.busy} onClick={() => {
      setAdapter(value.query?.adapter ?? ''); setEndpoint(value.query?.endpoint ?? ''); setRef(value.query?.credentialRef ?? props.credentialRef ?? '')
      setObserved({ revision: props.revision, query: value.query }); setUnconfirmed(false)
    }}>{t('reloadBalanceForm')}</Button>
  </details>
}
/** 查询反馈在设置关闭后仍可显示。 @param props 共享反馈源。 @returns 全局反馈。 */
export function BalanceNotice({ useBalances, dismissBalanceNotice, t }: PropsRuntime<'shell.overlay'> & InjectFace<BalancesInjected> & PropsLocale<'atlas.costs'>) {
  const notice = useBalances(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={t(notice.key)} onDone={dismissBalanceNotice} />
}
