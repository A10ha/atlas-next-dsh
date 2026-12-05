/** 回答下方的学习标记，在共享目录中读取整理进度和真实依据。 @module */
import { useId, useState } from 'react'
import { Button, Modal, Tooltip, IconLikeFillRegular, IconLikeOutlineRegular, IconDislikeFillRegular, IconDislikeOutlineRegular, IconBrainOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime, PropsRenderFactories, HostObservable, InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import { methodCheckState } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import type { AnswerFeedbackRequest, MemoryCreateRequest, MemoryEditRequest } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryView } from './controller.ts'
import css from './ProposalReview.module.css'
import { MemoryCorrection, type MemoryCorrectionDraft } from './MemoryCorrection.tsx'
import { PracticeText } from './PracticeText.tsx'

interface Actions {
  hooks: { memory: HostObservable<MemoryView> }
  create(request: MemoryCreateRequest): Promise<boolean>
  edit(request: MemoryEditRequest): Promise<boolean>
  openModels?: (() => void) | undefined
  mark(request: AnswerFeedbackRequest): Promise<boolean>
}

/** 显示可撤销标记、候选依据及可恢复失败。
 * @param props 会话和回答标识，以及当前目录与标记操作。
 * @returns 紧凑学习操作及按需打开的原文。
 */
export function AnswerFeedbackActions({ sessionId, messageId, useMemory, useAccess, mark, create, edit, openModels, renderFactorySlot, t }:
  PropsRuntime<'conversation.chat.answer-feedback'> & PropsRenderFactories & PropsLocale<'atlas.memory'> & InjectFace<Actions>) {
  const available = useAccess('atlasLearning/markAnswer')
  const canCreate = useAccess('atlasMemory/create')
  const canConfirm = useAccess('atlasMemory/edit')
  const catalog = useMemory(view => view.catalog)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<'answer.error' | 'error.generic' | null>(null)
  const [details, setDetails] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [noteState, setNoteState] = useState<'idle' | 'saving' | 'saved' | 'unknown'>('idle')
  const [draft, setDraft] = useState<MemoryCorrectionDraft | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const statusId = useId()
  if (!available || catalog?.governance?.temporarySessions.includes(sessionId)) return null
  const row = catalog?.answerFeedback?.find(item => item.sessionId === sessionId && item.messageId === messageId)
  const save = async (action: AnswerFeedbackRequest['action'], recallId?: AnswerFeedbackRequest['recallId']) => {
    setSaving(true); setError(null)
    try {
      const saved = await mark({ sessionId, messageId, action, ...(recallId ? { recallId } : {}), ifVersion: row?.version ?? null })
      setError(saved ? null : 'answer.error')
      if (saved && details && action === 'negative') setDetails(false)
    }
    catch (_error) { setError('answer.error') }
    finally { setSaving(false) }
  }
  const evidence = row?.entries.flatMap((link) => {
    const entry = catalog?.entries.find(item => item.id === link.id && item.status !== 'forgotten' && item.status !== 'withdrawn')
    if (!entry) return []
    const original = entry.revision === link.revision ? entry : entry.history.find(value => value.revision === link.revision)
    const confirmable = link.created && link.version === entry.version && entry.enabled &&
      entry.status === 'candidate' && (entry.kind === 'fact' || entry.kind === 'profile' ||
        entry.kind === 'method')
    return original ? [{ entry, original, link, confirmable }] : []
  }) ?? []
  const choices = row?.recalled?.flatMap(link => catalog?.entries.filter(entry =>
    entry.id === link.id && entry.version === link.version && entry.status === 'confirmed' && entry.enabled) ?? []) ?? []
  const auto = evidence.filter(({ entry, link }) => link.autoAdopted && entry.version === link.version && entry.status === 'confirmed').length
  const reviewable = evidence.some(({ entry, link }) => link.created && link.version === entry.version && entry.enabled &&
    entry.status === 'candidate' && entry.kind !== 'method')
  const pending = evidence.filter(({ entry }) => entry.status === 'candidate').length
  const scopes = new Set(evidence.map(({ entry }) => entry.scope.kind))
  const scope = scopes.size === 1 ? evidence[0]?.entry.scope.kind : undefined
  const counts = [auto ? t('answer.adoptedCount', { count: auto }) : '', pending ? t('answer.pendingCount', { count: pending }) : '']
    .filter(Boolean).join(' · ') || t(evidence.some(({ entry, link }) => link.created && entry.status === 'confirmed')
    ? 'status.confirmed' : evidence.length ? 'answer.known' : 'answer.unavailable')
  const result = scope ? counts + ' · ' + t(`answer.scope.${scope}`) : counts
  const feedback = row?.rating === 'negative' ? t(row.wrongRecall ? 'answer.wrongRecall' : 'answer.badAnswer') :
    row?.rating === 'positive' ? row.state === 'ready' ? result : t(`answer.${row.state}`) : t('answer.unavailable')
  const working = saving || noteState === 'saving' || row?.rating === 'positive' && row.state === 'working'
  const noteText = note === null ? '' : t(noteState === 'saved' ? 'answer.noteSaved' : 'answer.noteDraft')
  const statusText = error !== null ? t(error) : noteState === 'unknown' ? t('answer.noteUnknown') :
    working ? t(noteState === 'saving' ? 'saving' : 'answer.working') :
      [row === undefined ? '' : feedback, noteText].filter(Boolean).join(' · ') || feedback
  const status = error !== null || row?.rating === 'positive' && (row.state === 'failed' || row.state === 'unconfigured') ? 'failed' :
    noteState === 'unknown' ? 'unknown' : working ? 'working' : pending > 0 || note !== null && noteState === 'idle' ? 'pending' :
      noteState === 'saved' || row?.rating === 'positive' && row.state === 'ready' && evidence.length > 0 ? 'saved' :
        row?.state === 'paused' ? 'paused' : 'restricted'
  const saveNote = async () => {
    const text = note?.trim()
    if (!text || noteState !== 'idle') return
    setNoteState('saving')
    try {
      const saved = await create({ kind: 'fact', scope: { kind: 'session', key: sessionId }, text, title: text.slice(0, 120),
        source: { text, label: t('manualSource') }, candidate: false })
      setNoteState(saved ? 'saved' : 'unknown')
    } catch (_error) { setNoteState('unknown') }
  }
  const confirm = async (id: MemoryEditRequest['id'], version: string, action: 'confirm' | 'withdraw' = 'confirm'): Promise<void> => {
    setSaving(true); setError(null)
    try { setError(await edit({ id, ifVersion: version, action }) ? null : 'error.generic') }
    catch (_error) { setError('error.generic') }
    finally { setSaving(false) }
  }
  return <>
    {(['positive', 'negative'] as const).map((rating) => {
      const active = row?.rating === rating
      const label = t(active ? 'answer.undo' : rating === 'positive' ? 'answer.learn' : 'answer.exclude')
      const Icon = rating === 'positive' ? (active ? IconLikeFillRegular : IconLikeOutlineRegular) : (active ? IconDislikeFillRegular : IconDislikeOutlineRegular)
      return <Tooltip key={rating} label={label} side="bottom"><Button variant="ghost" size="sm" aria-label={label}
        aria-pressed={active} disabled={saving || !catalog} onClick={() => { void save(active ? 'clear' : rating) }}><Icon size={15} /></Button></Tooltip>
    })}
    {(row !== undefined || saving || error !== null || note !== null) && <>
      <Tooltip label={statusText} side="bottom" portal><Button className={css.feedbackStatus} variant="ghost" size="sm"
        aria-haspopup="dialog" aria-expanded={details} aria-label={t('answer.memoryStatus')} aria-describedby={statusId}
        aria-busy={working} data-memory-status={status} onClick={() => { setDetails(!details) }}>
        <IconBrainOutlineRegular size={15} /><span className={css.feedbackDot} aria-hidden="true" />
        {row?.rating === 'positive' && row.state === 'ready' && evidence.length > 0 &&
          <span className={css.feedbackCount} aria-hidden="true">{evidence.length > 9 ? '9+' : evidence.length}</span>}
      </Button></Tooltip>
      <span id={statusId} role="status" className={css.feedbackAnnounce}>{statusText}</span>
    </>}
    {details && <Modal open title={t('answer.memoryStatus')} closeLabel={t('close')}
      className={css.feedbackDialog as string} contentClassName={css.feedbackContent as string} onClose={() => {
        if (!saving && noteState !== 'saving') {
          if (draft !== null && (draft.text !== draft.entry.text || draft.scope !== undefined)) setDiscarding(true)
          else { setDetails(false); setDraft(null) }
        }
      }}>
      {(row !== undefined || note === null) && <p className={css.feedbackSummary}>{feedback}</p>}
      {error !== null && <p role="alert" className={css.error}>{t(error)}</p>}
      {row?.rating === 'negative' && <section aria-label={t('answer.reason')}>
        <Button variant="ghost" disabled={saving} aria-pressed={!row.wrongRecall}
          onClick={() => { void save('negative') }}>{t('answer.badAnswer')}</Button>
        <h3>{t('answer.wrongRecall')}</h3>
        <p className={css.hint}>{t(choices.length ? 'answer.localOnly' : 'answer.noRecall')}</p>
        <div className={css.recallChoices}>{choices.map(entry => <Button key={entry.id} variant="ghost" className={css.recallChoice}
          disabled={saving} aria-pressed={row.wrongRecall?.id === entry.id} onClick={() => { void save('negative', entry.id) }}>
          <span className={css.excerpt}>{entry.text}</span></Button>)}</div>
      </section>}
      {row?.rating === 'positive' && <>
        {row.state === 'unconfigured' && openModels !== undefined && <Button variant="ghost" size="sm" onClick={() => {
          setDetails(false); openModels()
        }}>{t('answer.models')}</Button>}
        {['failed', 'unconfigured', 'paused'].includes(row.state) && <Button variant="outline" size="sm" disabled={saving}
          onClick={() => { void save('retry') }}>{t('answer.retry')}</Button>}
      </>}
      {draft !== null ? <MemoryCorrection draft={draft}
        currentVersion={catalog?.entries.find(entry => entry.id === draft.entry.id)?.version ?? ''}
        busy={saving} discarding={discarding} onDiscarding={setDiscarding} onChange={setDraft} onEdit={edit}
        scopeField={renderFactorySlot('atlas.memory.scope', { value: draft.scope ?? draft.entry.scope, onChange: (scope) => { setDraft({ ...draft, scope }) }, disabled: saving, compact: true })}
        onClose={() => { setDraft(null); setDiscarding(false) }} t={t} /> : evidence.map(({ entry, original, link, confirmable }) => <section key={entry.id} className={css.evidence}><h3>{t(`kind.${entry.kind}`)}</h3>
        <span>{t(link.autoAdopted && entry.version === link.version ? 'answer.adopted' : entry.status === 'candidate' ? 'answer.candidate' :
          link.created && entry.status === 'confirmed' ? 'status.confirmed' : 'answer.known')}</span>
        <p className={css.hint}>{t(`answer.scope.${(original.scope ?? entry.scope).kind}`)}</p>
        <h4>{t('answer.memoryText')}</h4>{entry.kind === 'method' ? <PracticeText text={original.text} t={t} /> :
          original.text !== original.source.text && <p className={css.content}>{original.text}</p>}
        {entry.kind === 'method' ? <>
          <p className={methodCheckState(entry) === 'failed' ? css.error : css.hint}>{t(`practice.check.${methodCheckState(entry)}`)}</p>
          <details><summary>{t('viewSource')}</summary><blockquote>{original.source.text}</blockquote></details>
        </> : <><p className={css.hint}>{t(original.source.messageId === messageId ? 'answer.answerSource' : 'answer.source')}</p><blockquote>{original.source.text}</blockquote></>}
        {canConfirm && confirmable && row?.rating === 'positive' && row.state === 'ready' && <div className={css.actions}>
          <Button variant="primary" size="sm" disabled={saving || entry.kind === 'method' && methodCheckState(entry) === 'failed'} onClick={() => { void confirm(entry.id, link.version) }}>{t(entry.kind === 'method' ? 'adopt' : 'confirm')}</Button>
          {entry.kind === 'method' && <>
            <Button variant="outline" size="sm" disabled={saving} onClick={() => { setDraft({ entry: structuredClone(entry), text: entry.text }); setDiscarding(false) }}>{t('edit')}</Button>
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => { void confirm(entry.id, link.version, 'withdraw') }}>{t('practice.ignore')}</Button>
          </>}
        </div>}</section>)}
      {reviewable && row?.rating === 'positive' && <Button variant="ghost" size="sm" disabled={saving}
        onClick={() => { void save('retry') }}>{t('answer.reviewPending')}</Button>}
      {row?.rating === 'positive' && row.state === 'excluded' && canCreate && (note === null || noteState === 'saved') &&
        <Button variant="outline" size="sm" onClick={() => { setNote(''); setNoteState('idle') }}>{t('answer.write')}</Button>}
      {note !== null && <section className={css.feedbackNote} aria-label={t('answer.write')}>
        <h3>{t('answer.write')}</h3><p className={css.hint}>{t('answer.scope.session')}</p>
        {noteState === 'saved' ? <p role="status">{t('answer.noteSaved')}</p> : <form className={css.edit} aria-label={t('answer.write')}
          onSubmit={(event) => { event.preventDefault(); void saveNote() }}>
          <label>{t('answer.noteLabel')}<textarea rows={3} required maxLength={32000} value={note} disabled={noteState !== 'idle'}
            onChange={(event) => { setNote(event.target.value) }} /></label>
          {noteState === 'unknown' && <p role="alert" className={css.error}>{t('answer.noteUnknown')}</p>}
          <Button type="submit" disabled={!note.trim() || noteState !== 'idle' || !catalog}>{t('embedding.save')}</Button>
        </form>}
      </section>}
    </Modal>}
  </>
}
