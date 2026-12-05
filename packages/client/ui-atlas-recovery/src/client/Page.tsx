/** 当前应用的备份设置、恢复点列表及独立恢复确认。 @module */
import { useId, useRef, useState } from 'react'
import { Button, Checkbox, Switch, Input, Select, Tooltip, Modal, StateDot, Toast, EmptyIllustration, IconDownloadOutlineRegular, IconUploadOutlineRegular, IconInfoOutlineRegular, IconRefreshOutlineRegular, IconHardDriveOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsRuntime, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { BackupId, BackupPreferences, BackupPreview, RecoveryStatus, RestoreResult } from '@deepseek-ai/dsh-atlas-recovery/types'
import type { RecoveryState } from './model.ts'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import css from './page.module.css'

/** 恢复来源在预览后保持固定，执行时再次校验摘要。 */
export interface RestoreSource { readonly id?: BackupId; readonly document?: string }
/** 页面的数据与操作通过框架注入。 */
export interface RecoveryInjected {
  readonly hooks: { readonly recovery: HostObservable<RecoveryState> }
  /** 独立归档只包含 Atlas 领域数据。 */
  readonly portable?: boolean
  readonly refresh: () => Promise<void>
  readonly configure: (preferences: BackupPreferences, revision: string) => Promise<RecoveryStatus | null>
  readonly backup: () => Promise<void>
  readonly download: (id: BackupId, name: string) => Promise<void>
  readonly exportPluginData?: () => Promise<void>
  readonly preview: (source: RestoreSource) => Promise<BackupPreview | null>
  readonly restore: (source: RestoreSource, digest: string) => Promise<RestoreResult | null>
  readonly cancelRestore: () => Promise<void>
  readonly dismissNotice: () => void
}
type Locale = PropsLocale<'atlas.recovery'>
type Props = PropsRuntime<'settings.section'> & Locale & InjectFace<RecoveryInjected>
type Selection = { readonly source: RestoreSource; readonly preview: BackupPreview; readonly label: string }

function size(bytes: number): string {
  const unit = bytes >= 1048576 ? 'MB' : bytes >= 1024 ? 'KB' : 'B'
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / (unit === 'MB' ? 1048576 : unit === 'KB' ? 1024 : 1))} ${unit}`
}
function date(time: number): string { return new Date(time).toLocaleString() }

function Strategy({ initial, revision, busy, configure, t }: Locale & {
  initial: BackupPreferences
  revision: string
  busy: boolean
  configure: RecoveryInjected['configure']
}) {
  const [draft, setDraft] = useState(initial)
  const [base, setBase] = useState({ preferences: initial, revision })
  const directoryId = useId()
  const dirty = JSON.stringify(draft) !== JSON.stringify(base.preferences)
  return <form className={css.strategy} onSubmit={(event) => {
    event.preventDefault()
    void configure(draft, base.revision).then((result) => {
      if (result !== null) { setBase({ preferences: result.preferences, revision: result.revision }); setDraft(result.preferences) }
    })
  }}>
    {base.revision !== revision && <div className={css.row}><p className={css.hint}>{t('changed')}</p><Button size="sm" variant="outline" disabled={busy}
      onClick={() => { setDraft(initial); setBase({ preferences: initial, revision }) }}>{t('reload')}</Button></div>}
    <div className={css.fieldGroup}>
      <div className={css.field}><span className={css.fieldTitle}><label htmlFor={directoryId}>{t('directory')}</label><Tooltip label={t('directoryHint')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('directoryHint')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></span><Input id={directoryId} value={draft.directory} required disabled={busy}
        onChange={(event) => { setDraft({ ...draft, directory: event.target.value }) }} /></div>
    </div>
    <label className={css.toggle}><span>{t('automatic')}</span><Switch label={t('automatic')} checked={draft.automatic} disabled={busy}
      onChange={(automatic) => { setDraft({ ...draft, automatic }) }} /></label>
    <div className={css.fields} hidden={!draft.automatic}>
      <label className={css.field}>{t('interval')}<Select aria-label={t('interval')} value={String(draft.intervalHours)} disabled={busy || !draft.automatic}
        options={[...new Set([1, 6, 12, 24, 168, draft.intervalHours])].sort((a, b) => a - b).map(value => ({ value: String(value), label: t('hours', { count: value }) }))}
        onChange={(value) => { setDraft({ ...draft, intervalHours: Number(value) }) }} /></label>
      <div className={css.field}><span className={css.fieldTitle}><span>{t('keep')}</span><Tooltip label={t('retention')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('retention')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></span><Select aria-label={t('keep')} value={String(draft.keepCount)} disabled={busy || !draft.automatic}
        options={[...new Set([3, 7, 14, 30, draft.keepCount])].sort((a, b) => a - b).map(value => ({ value: String(value), label: t('copies', { count: value }) }))}
        onChange={(value) => { setDraft({ ...draft, keepCount: Number(value) }) }} /></div>
    </div>
    <div className={css.formActions}><Button size="sm" variant="outline" type="submit" disabled={busy || !dirty || draft.directory.trim() === ''}>{t('save')}</Button></div>
  </form>
}

function RestoreDialog({ selection, busy, restore, close, portable, t }: Locale & {
  selection: Selection
  busy: boolean
  restore: RecoveryInjected['restore']
  close: () => void
  portable: boolean
}) {
  const [confirmed, setConfirmed] = useState(false)
  const value = selection.preview
  return <Modal open title={t('previewTitle')} closeLabel={t('cancel')} onClose={() => { if (!busy) close() }}
    className={css.dialog} contentClassName={css.dialogContent} footer={<div className={css.dialogActions}>
      <Button variant="outline" disabled={busy} onClick={close}>{t('cancel')}</Button>
      <Button variant="primary" disabled={busy || !confirmed} onClick={() => {
        setConfirmed(false)
        void restore(selection.source, value.digest).then((result) => { if (result !== null) close() })
      }}>{t('restore')}</Button>
    </div>}>
    <div className={css.restoreBody}>
      <p className={css.filename}>{selection.label}</p>
      <dl className={css.summary}>
        <div><dt>{t('createdAt')}</dt><dd>{date(value.createdAt)}</dd></div>
        <div><dt>{t('version')}</dt><dd>{value.appVersion}</dd></div>
        {!portable && <div><dt>{t('sessions')}</dt><dd>{value.sessions}</dd></div>}
        <div><dt>{t('size')}</dt><dd>{size(value.bytes)}</dd></div>
      </dl>
      <ul className={css.categories}>{value.categories.filter(row => !portable || row.files > 0)
        .map(row => <li key={row.name}><span>{t(`category.${row.name}`)}</span><span>{size(row.bytes)}</span></li>)}</ul>
      <p className={css.hint}>{t('restoreHint')}</p>
      <details><summary>{t('details')}</summary><p className={css.hint}>{t('files')}: {value.files} · {t('settings')}: {value.settings.length}</p><p className={css.checksum}>{t('integrity')}: {value.digest}</p></details>
      <Checkbox label={t('confirm')} checked={confirmed} disabled={busy} onChange={setConfirmed} />
    </div>
  </Modal>
}

/**
 * 按设置、文件记录与恢复确认组织当前实例的备份操作。
 * @param props 框架数据读取、真实操作和本地化。
 * @returns 设置内容；通知由全局宿主持有。
 */
export function RecoveryPage(props: Props) {
  const { t } = props
  const state = props.useRecovery(value => value)
  const fileInput = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [fileError, setFileError] = useState<'error.too-large' | 'error.invalid-backup' | null>(null)
  const [reading, setReading] = useState(false)
  const [page, setPage] = useState(0)
  if (state.status === 'idle') void props.refresh()
  const report = state.report
  const busy = state.busy || reading
  const select = async (source: RestoreSource, label: string): Promise<void> => {
    const preview = await props.preview(source)
    if (preview !== null) setSelection({ source, label, preview })
  }
  const records = report?.records ?? []
  const currentPage = Math.min(page, Math.max(0, Math.ceil(records.length / 5) - 1))
  return <section className={css.page} aria-label={t('title')} aria-busy={busy}>
    <header className={css.header}><div className={css.identity}><div className={css.heading}><h2>{t('title')}</h2>
      <Tooltip label={t('coverage')} openOnClick portal maxWidth={340}><Button variant="ghost" size="sm" className={css.iconButton} aria-label={t('about')}><IconInfoOutlineRegular size={16} /></Button></Tooltip>
    </div></div><div className={css.actions}>
      {report?.portableExportAvailable && props.exportPluginData !== undefined && <Button size="sm" variant="outline" disabled={busy || report.pendingRestore} onClick={() => { void props.exportPluginData?.() }}>
        <IconDownloadOutlineRegular size={16} />{t('exportPluginData')}</Button>}
      <Button size="sm" variant="primary" disabled={busy || report === null || report.pendingRestore} onClick={() => { void props.backup() }}>
        {busy ? <StateDot state="ongoing" /> : <IconHardDriveOutlineRegular size={16} />}{t('create')}</Button>
    </div></header>
    {state.status === 'error' && <div className={css.error} role="alert"><span>{t('loadFailed')}</span>{report === null && <Button size="sm" variant="outline" onClick={() => { void props.refresh() }}>{t('refresh')}</Button>}</div>}
    {report === null && state.status !== 'error' && <div className={css.loading}><StateDot state="ongoing" /></div>}
    {report !== null && <>
      {report.pendingRestore && <div className={css.pending} role="status"><p>{t('pending')}</p><Button size="sm" variant="outline" disabled={busy} onClick={() => { void props.cancelRestore() }}>{t('cancelPending')}</Button></div>}
      {report.pendingImport && <div className={css.pending} role="status"><p>{t('pendingImport')}</p><Button size="sm" variant="outline" disabled={busy} onClick={() => { void select({}, t('pendingImportLabel')) }}>{t('reviewPendingImport')}</Button></div>}
      <section className={css.settingsCard} aria-label={t('strategy')}>
        <h3>{t('strategy')}</h3><Strategy initial={report.preferences} revision={report.revision} busy={busy || report.pendingRestore} configure={props.configure} t={t} />
        <div className={css.schedule}><span>{t(`auto.${report.automaticState}`)}</span>
          <span>{t('last')}: {report.lastBackupAt === null ? t('never') : date(report.lastBackupAt)}</span>
          {report.nextBackupAt !== null && <span>{t('next')}: {date(report.nextBackupAt)}</span>}
        </div>
      </section>
      <section className={css.section} aria-label={t('history')}>
        <div className={css.row}><h3>{t('history')}</h3><div className={css.actions}>
          <Button size="sm" variant="outline" disabled={busy || report.pendingRestore} onClick={() => { fileInput.current?.click() }}><IconUploadOutlineRegular size={14} />{t('import')}</Button>
          <Tooltip label={t('refresh')} portal><Button size="sm" variant="ghost" className={css.iconButton} aria-label={t('refresh')} disabled={busy} onClick={() => { void props.refresh() }}><IconRefreshOutlineRegular size={16} /></Button></Tooltip>
        </div></div>
        <input ref={fileInput} type="file" className={css.fileInput} aria-label={t('file')} accept="application/json,.json" disabled={busy} onChange={(event) => {
          const file = event.target.files?.[0]; event.target.value = ''; setFileError(null); setSelection(null)
          if (file === undefined) return
          if (file.size > report.maxBackupBytes) { setFileError('error.too-large'); return }
          setReading(true)
          void file.text().then(document => select({ document }, file.name))
            .catch(() => { setFileError('error.invalid-backup') }).finally(() => { setReading(false) })
        }} />
        {fileError !== null && <p className={css.error} role="alert">{t(fileError)}</p>}
        {records.length === 0 ? <div className={css.empty}><EmptyIllustration className={css.emptyArtwork} /><p>{t('empty')}</p></div> : <ul className={css.records}>
          {records.slice(currentPage * 5, currentPage * 5 + 5).map(row => <li key={row.id}>
            <div className={css.recordInfo}><span>{date(row.createdAt)}</span><span className={css.hint}>{row.valid ? t(`kind.${row.kind}`) : t('invalid')} · {size(row.bytes)}</span></div>
            <div className={css.actions}><Tooltip label={t('download')} portal><Button size="sm" variant="ghost" className={css.iconButton} aria-label={`${t('download')} ${date(row.createdAt)}`} disabled={busy} onClick={() => { void props.download(row.id, row.name) }}><IconDownloadOutlineRegular size={16} /></Button></Tooltip>
              <Button size="sm" variant="outline" disabled={busy || !row.valid || report.pendingRestore} onClick={() => { void select({ id: row.id }, row.name) }}>{t('preview')}</Button></div>
          </li>)}
        </ul>}
        {records.length > 5 && <div className={css.pagination}><Button size="sm" variant="outline" aria-label={t('previous')} disabled={currentPage === 0} onClick={() => { setPage(currentPage - 1) }}>‹</Button><span>{currentPage + 1} / {Math.ceil(records.length / 5)}</span><Button size="sm" variant="outline" aria-label={t('nextPage')} disabled={(currentPage + 1) * 5 >= records.length} onClick={() => { setPage(currentPage + 1) }}>›</Button></div>}
      </section>
    </>}
    {selection !== null && <RestoreDialog key={selection.preview.digest} selection={selection} busy={busy}
      restore={props.restore} close={() => { setSelection(null) }} portable={props.portable === true} t={t} />}
  </section>
}

/**
 * 将操作结果呈现在设置页之外，关闭设置仍能收到最终提示。
 * @param props 框架读取源与通知关闭操作。
 * @returns 当前操作 Toast。
 */
export function RecoveryNotice({ useRecovery, dismissNotice, t }: PropsRuntime<'shell.overlay'> & Locale & InjectFace<RecoveryInjected>) {
  const notice = useRecovery(value => value.notice)
  return notice === null ? null : <Toast key={notice.id} text={t(notice.key)} onDone={dismissNotice} />
}
