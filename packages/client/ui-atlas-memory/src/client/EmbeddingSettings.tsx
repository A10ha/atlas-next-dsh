/** 对话模型之外的记忆向量化配置；秘密不进入设置快照。 @module */
import { useEffect, useState } from 'react'
import { Button, IconChevronDownOutlineRegular, IconInfoOutlineRegular, IconRefreshOutlineRegular, Input, Select, Switch, StateDot, Toast, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type { MemoryEmbeddingConfigureRequest, MemoryEmbeddingSettings, MemoryEmbeddingStatus } from '@deepseek-ai/dsh-atlas-memory/types'
import type { EmbeddingView } from './embedding-settings.ts'
import css from './EmbeddingSettings.module.css'

/** 设置读写全部由插件注入，组件只持有草稿。 */
export interface EmbeddingInjected {
  hooks: { embedding: HostObservable<EmbeddingView> }
  readEmbedding(): Promise<void>
  saveEmbedding(request: MemoryEmbeddingConfigureRequest, secret: string): Promise<MemoryEmbeddingStatus | null>
  testEmbedding(): Promise<void>
  cancelEmbedding(): Promise<void>
  dismissEmbeddingNotice(): void
}
type Props = PropsRuntime<'settings.models.footer'> & InjectFace<EmbeddingInjected> & PropsLocale<'atlas.memory'>
const OWN_REF = 'ATLAS_MEMORY_EMBEDDING_API_KEY'

/** 显示当前召回方式，并按需展开配置。 @param props 状态、供应商凭据引用和操作。 @returns 向量化设置卡。 */
export function MemoryEmbeddingCard(props: Props) {
  const { t, readEmbedding } = props
  useEffect(() => { void readEmbedding() }, [readEmbedding])
  const view = props.useEmbedding(value => value)
  const [open, setOpen] = useState(false)
  const [visited, setVisited] = useState(false)
  const status = view.status
  return <section className={css.card} aria-label={t('embedding.title')}>
    <header className={css.header}>
      <h3>{t('embedding.title')}</h3>
      {status !== null && <Tooltip label={t(view.status?.value.enabled === true ? 'embedding.semantic' : 'embedding.lexical')} openOnClick portal side="bottom">
        <button type="button" className={css.mode}>{t(view.status?.value.enabled === true ? 'embedding.mode.semantic' : 'embedding.mode.lexical')}</button>
      </Tooltip>}
      <Tooltip label={`${t('embedding.disclosure')} ${t('embedding.cacheHint')}`} openOnClick portal side="bottom">
        <Button size="sm" className={css.iconButton} aria-label={t('embedding.about')}><IconInfoOutlineRegular size={16} /></Button>
      </Tooltip>
      <Button size="sm" variant="outline" className={css.configure} aria-expanded={open} onClick={() => { setOpen(!open); setVisited(true) }}>
        {t(open ? 'embedding.collapse' : 'embedding.configure')}<IconChevronDownOutlineRegular className={css.chevron} size={14} />
      </Button>
    </header>
    {status !== null && <div className={css.modelSummary}>
      <span>{status.value.model || t('embedding.emptyModel')}</span>
      <span role={!open && status.state === 'failed' ? 'alert' : undefined}><StateDot size={8}
        state={status.state === 'ready' ? 'done' : status.state === 'failed' ? 'error' : status.state === 'loading' ? 'ongoing' : 'idle'} />
      {t(`embedding.state.${status.state}`)}</span>
    </div>}
    {view.failed && <p className={css.error} role="alert">{t('embedding.readFailed')} <Button onClick={() => { void props.readEmbedding() }}>{t('refresh')}</Button></p>}
    {visited && <div hidden={!open}>
      {view.status === null ? !view.failed && <Button onClick={() => { void props.readEmbedding() }}>{t('refresh')}</Button> :
        <EmbeddingForm {...props} view={view} status={view.status} />}
    </div>}
  </section>
}

function EmbeddingForm(props: Props & { view: EmbeddingView; status: MemoryEmbeddingStatus }) {
  const { t, view, status } = props
  const [original, setOriginal] = useState(status)
  const [draft, setDraft] = useState<MemoryEmbeddingSettings>(status.value)
  const [secret, setSecret] = useState('')
  const ref = draft.credentialRef
  const [credentialMode, setCredentialMode] = useState(ref === OWN_REF ? 'own' : ref === '' ? 'none' : ref)
  const dirty = JSON.stringify(original.value) !== JSON.stringify(draft) || secret !== ''
  const outdated = original.revision !== status.revision
  const disabled = view.busy || !status.writable || view.failed
  const complete = draft.endpoint.trim() !== '' && draft.model.trim() !== ''
  const invalidKey = secret !== '' && !/^[!-~]+$/.test(secret.trim())
  const references = new Map((props.connections ?? []).flatMap(connection => connection.credentialRef === undefined ? [] :
    [[connection.credentialRef, connection.displayName] as const]))
  const options = [{ value: 'own', label: t('embedding.ownKey') }, { value: 'none', label: t('embedding.noKey') },
    ...Array.from(references, ([value, label]) => ({ value, label }))]
  if (!options.some(option => option.value === credentialMode)) options.push({ value: credentialMode, label: credentialMode })
  const change = <K extends keyof MemoryEmbeddingSettings>(key: K, value: MemoryEmbeddingSettings[K]): void => {
    setDraft({ ...draft, [key]: value })
  }
  return <div className={css.form}>
    <div className={css.toggle}><span>{t('embedding.enable')}</span><Switch label={t('embedding.enable')} checked={draft.enabled}
      disabled={disabled} onChange={(value) => { change('enabled', value) }} /></div>
    {draft.enabled && dirty && <p className={css.hint}>{t('embedding.disclosure')}</p>}
    <fieldset className={css.fields} disabled={disabled}>
      <label className={css.fullField}>{t('embedding.endpoint')}<Input type="url" value={draft.endpoint} placeholder={t('embedding.endpointPlaceholder')}
        onChange={(event) => { change('endpoint', event.target.value) }} /></label>
      <label>{t('embedding.model')}<Input value={draft.model} placeholder={t('embedding.modelPlaceholder')}
        onChange={(event) => { change('model', event.target.value) }} /></label>
      <label>{t('embedding.credential')}<Select aria-label={t('embedding.credential')} value={credentialMode} options={options} onChange={(mode) => {
        setCredentialMode(mode); setSecret(''); change('credentialRef', mode === 'own' ? OWN_REF : mode === 'none' ? '' : mode)
      }} /></label>
      {credentialMode === 'own' && <label>{t('embedding.apiKey')}<Input type="password" autoComplete="new-password" value={secret}
        placeholder={t(view.credentialConfigured === true && status.value.credentialRef === OWN_REF ? 'embedding.keepKey' : 'embedding.enterKey')}
        onChange={(event) => { setSecret(event.target.value) }} /></label>}
      {invalidKey && <p className={css.error} role="alert">{t('embedding.invalidKey')}</p>}
      {ref !== '' && <p className={css.hint}>{t(ref !== status.value.credentialRef ? 'embedding.verifyAfterSave' :
        view.credentialConfigured === true ? 'embedding.keyConfigured' :
          view.credentialConfigured === false ? 'embedding.keyMissing' : 'embedding.keyUnchecked')}</p>}
      <details className={css.advanced}><summary>{t('embedding.advanced')}</summary>
        <label>{t('embedding.threshold')}<Input type="number" min="0" max="1" step="0.05" value={String(draft.minSimilarity)}
          onChange={(event) => { change('minSimilarity', Number(event.target.value)) }} /></label>
        <p className={css.hint}>{t('embedding.thresholdHint')}</p>
      </details>
    </fieldset>
    {outdated && <p className={css.error} role="alert">{t('embedding.changed')}</p>}
    <div className={css.actions}>
      <Button size="sm" variant="primary" disabled={disabled || outdated || !dirty || invalidKey || (draft.enabled && !complete)} onClick={() => {
        const request = { ifRevision: original.revision, value: { ...draft, endpoint: draft.endpoint.trim(), model: draft.model.trim() } }
        void props.saveEmbedding(request, secret.trim()).then((saved) => {
          if (saved !== null) { setOriginal(saved); setDraft(saved.value); setSecret('') }
        })
      }}>{t('embedding.save')}</Button>
      <Button size="sm" variant="outline" disabled={disabled || outdated || dirty || !complete} onClick={() => { void props.testEmbedding() }}>{t('embedding.test')}</Button>
      {(view.testing || status.state === 'loading') && <Button size="sm" onClick={() => { void props.cancelEmbedding() }}>{t('embedding.cancel')}</Button>}
      {!view.failed && <Tooltip label={t('embedding.refreshStatus')} portal side="bottom">
        <Button size="sm" className={css.iconButton} aria-label={t('embedding.refreshStatus')} disabled={view.busy}
          onClick={() => { void props.readEmbedding() }}><IconRefreshOutlineRegular size={16} /></Button>
      </Tooltip>}
      {(dirty || outdated) && <Button size="sm" disabled={view.busy} onClick={() => {
        setOriginal(status); setDraft(status.value); setSecret('')
        setCredentialMode(status.value.credentialRef === OWN_REF ? 'own' :
          status.value.credentialRef === '' ? 'none' : status.value.credentialRef)
      }}>{t('embedding.reload')}</Button>}
    </div>
    <div className={css.diagnostics} role="status">
      {status.dimensions !== null && <span>{t('embedding.dimensions', { count: status.dimensions })}</span>}
      {status.cachedEntries > 0 && <span>{t('embedding.cached', { count: status.cachedEntries })}</span>}
      {status.checkedAt !== null && <span>{new Date(status.checkedAt).toLocaleString()}</span>}
    </div>
    {status.error !== null && <p className={css.error} role="alert">{t(`embedding.error.${status.error}`, { status: status.httpStatus ?? '' })}</p>}
  </div>
}

/** 全局提示在设置关闭后保留。 @param props 共享反馈与关闭操作。 @returns 临时提示。 */
export function EmbeddingNotice({ useEmbedding, dismissEmbeddingNotice, t }: PropsRuntime<'shell.overlay'> & InjectFace<EmbeddingInjected> & PropsLocale<'atlas.memory'>) {
  const notice = useEmbedding(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={t(notice.key)} onDone={dismissEmbeddingNotice} />
}
