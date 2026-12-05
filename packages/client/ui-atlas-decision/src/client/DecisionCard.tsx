/** 原生模型页内的共享连接设置，不接收密钥值。 @module */
import { useEffect, useId, useState } from 'react'
import { Button, Input, Switch, StateDot, Toast, Tooltip, IconChevronDownOutlineRegular, IconInfoOutlineRegular, IconRefreshOutlineRegular, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type { ConnectionView } from './controller.ts'
import type { DecisionSettings } from '@deepseek-ai/dsh-atlas-decision/types'
import css from './Decision.module.css'

/** 连接卡只依赖注入状态与操作。 */
export interface DecisionInjected {
  hooks: { decision: HostObservable<ConnectionView> }
  read(): Promise<void>
  change(value: DecisionSettings): void
  reload(): void
  save(): Promise<void>
  test(): Promise<void>
  cancelTest(): Promise<void>
  dismiss(): void
}
type Props = PropsRuntime<'settings.models.footer'> & InjectFace<DecisionInjected> & PropsLocale<'atlas.decision'>

/** 收起时展示已保存的模型及连接状态。 @param props 原生连接引用、当前草稿与操作。 @returns 连接设置卡。 */
export function DecisionCard(props: Props) {
  const { t, read } = props
  useEffect(() => { void read() }, [read])
  const view = props.useDecision(value => value)
  const [open, setOpen] = useState(false)
  const credentialList = useId()
  const { status, draft } = view
  const disabled = view.busy || view.failed || status === null || !status.writable
  const dirty = status !== null && JSON.stringify(draft) !== JSON.stringify(status.value)
  const changed = status !== null && view.revision !== status.revision
  let local = false
  try { local = draft !== null && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(draft.endpoint).hostname) }
  catch (_error) { /* 地址输入未完成时仍允许继续编辑。 */ }
  const references = [...new Set((props.connections ?? []).flatMap(connection =>
    connection.credentialRef === undefined ? [] : [connection.credentialRef]))]
  const change = (value: Partial<DecisionSettings>): void => { if (draft !== null) props.change({ ...draft, ...value }) }
  return <section className={css.card} aria-label={t('title')}>
    <header className={css.header}>
      <h3>{t('title')}</h3>
      <Tooltip label={`${t('disclosure')} ${t('testHint')}`} openOnClick portal side="bottom">
        <Button size="sm" className={css.iconButton} aria-label={t('about')}><IconInfoOutlineRegular size={16} /></Button>
      </Tooltip>
      <Button size="sm" variant="outline" className={css.configure} aria-expanded={open} onClick={() => { setOpen(!open); if (!open) void props.read() }}>
        {t(open ? 'collapse' : 'configure')}<IconChevronDownOutlineRegular className={css.chevron} size={14} />
      </Button>
    </header>
    {status !== null && <div className={css.modelSummary}>
      <span>{status.value.model || t('emptyModel')}</span>
      <span role={!open && status.state === 'failed' ? 'alert' : undefined}><StateDot size={8}
        state={status.state === 'ready' ? 'done' : status.state === 'failed' ? 'error' : status.state === 'busy' ? 'ongoing' : 'idle'} />
      {t(`state.${status.state}`)}</span>
    </div>}
    {view.failed && <p role="alert" className={css.error}>{t('readFailed')} {(!open || draft === null || status === null) && <Button onClick={() => { void props.read() }} disabled={view.busy}>{t('refresh')}</Button>}</p>}
    {open && draft !== null && status !== null && <div className={css.form}>
      <label className={css.toggle}>{t('enabled')}<Switch label={t('enabled')} checked={draft.enabled} disabled={disabled} onChange={(enabled) => { change({ enabled }) }} /></label>
      <fieldset className={css.fields} disabled={disabled}>
        <label className={css.fullField}>{t('endpoint')}<Input type="url" value={draft.endpoint} onChange={(event) => { change({ endpoint: event.target.value }) }} /><span className={css.hint}>{t('endpointHint')}</span></label>
        <label>{t('model')}<Input value={draft.model} onChange={(event) => { change({ model: event.target.value }) }} /><span className={css.hint}>{t('modelHint')}</span></label>
        <label>{t('credential')}<Input value={draft.credentialRef} autoComplete="off" list={credentialList}
          onChange={(event) => { change({ credentialRef: event.target.value }) }} /><span className={css.hint}>{t(local ? 'localCredentialHint' : 'credentialHint')}</span></label>
        <datalist id={credentialList}>{references.map(value => <option key={value} value={value} />)}</datalist>
        <div className={css.checks} role="group" aria-label={t('purposes')}>{(['knowledge', 'tool'] as const).map(purpose => <label key={purpose}><input type="checkbox" checked={draft.purposes[purpose]} onChange={(event) => { change({ purposes: { ...draft.purposes, [purpose]: event.target.checked } }) }} />{t(purpose)}</label>)}</div>
      </fieldset>
      {changed && <p role="alert" className={css.error}>{t('changed')}</p>}
      {view.validation !== null && <p role="alert" className={css.error}>{t(`validation.${view.validation}`)}</p>}
      <div className={css.actions}>
        <Button variant="primary" size="sm" disabled={disabled || (!dirty && status.error !== 'configuration-changed') || changed || view.validation !== null} onClick={() => { void props.save() }}>{t('save')}</Button>
        <Button variant="outline" size="sm" disabled={view.busy || dirty || view.failed || !status.value.endpoint || !status.value.model || (!local && !status.value.credentialRef)} onClick={() => { void props.test() }}>{t('test')}</Button>
        {view.testing !== null && <Button size="sm" onClick={() => { void props.cancelTest() }}>{t('cancelTest')}</Button>}
        <Tooltip label={t('refresh')} portal side="bottom">
          <Button size="sm" className={css.iconButton} aria-label={t('refresh')} disabled={view.busy} onClick={() => { void props.read() }}><IconRefreshOutlineRegular size={16} /></Button>
        </Tooltip>
        {(dirty || changed) && <Button size="sm" disabled={view.busy} onClick={props.reload}>{t('reload')}</Button>}
      </div>
      {view.validation === null && status.error !== null && <p role="alert" className={css.error}>{t(`error.${status.error}`)}</p>}
    </div>}
  </section>
}

/** 设置关闭后仍显示操作反馈。 @param props 全局反馈源与本地化。 @returns 原生提示。 */
export function DecisionNotice({ useDecision, dismiss, t }: PropsRuntime<'shell.overlay'> & InjectFace<DecisionInjected> & PropsLocale<'atlas.decision'>) {
  const notice = useDecision(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={t(notice.key)} {...notice.success ? { tone: 'success' as const } : { icon: <IconWarningOutlineRegular size={16} /> }} onDone={dismiss} />
}
