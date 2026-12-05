/** 在有实际引用的回答下核对当轮证据，只展示当前仍有效的原文。 @module */
import { useId, useState } from 'react'
import { isActiveMemory, methodCheckState, isExcludedMemorySource, memoryContainsSecret } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import { Button, IconBrainOutlineRegular, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular,
  IconCloseOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { AnswerFeedbackRequest, MemoryEditRequest, MemoryEntry } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryView } from './controller.ts'
import { MemoryCorrection, type MemoryCorrectionDraft } from './MemoryCorrection.tsx'
import css from './TurnMemoryReferences.module.css'
import { PracticeText } from './PracticeText.tsx'

function ReferenceRow({ entry, edit, exclude, excludeDisabled, hintId, t }: {
  entry: MemoryEntry
  edit?: (() => void) | undefined
  exclude?: (() => void) | undefined
  excludeDisabled: boolean
  hintId: string
  t: TranslateNS<'atlas.memory'>
}) {
  const [showSource, setShowSource] = useState(false)
  const sourceId = useId()
  const title = entry.title.trim()
  const showTitle = title !== '' && title !== entry.text.trim()
  const method = entry.kind === 'method'
  const Chevron = showSource ? IconChevronUpOutlineRegular : IconChevronDownOutlineRegular

  return <li className={css.reference}>
    <div className={css.referenceHeader}>
      {showTitle && <h3>{title}</h3>}
      <div className={css.tags}>
        {method && <span>{t(`practice.check.${methodCheckState(entry)}`)}</span>}
        <span>{t(`answer.scope.${entry.scope.kind}`)}</span>
      </div>
    </div>
    {method && <p className={css.meta}>{t('practice.reference')}</p>}
    {method ? <PracticeText text={entry.text} t={t} /> : <p className={css.text}>{entry.text}</p>}
    <div className={css.actions}>
      <Button variant="ghost" size="sm" aria-expanded={showSource} aria-controls={sourceId}
        onClick={() => { setShowSource(!showSource) }}>
        <Chevron size={14} aria-hidden="true" />{t('viewSource')}
      </Button>
      {(edit || exclude) && <div className={css.referenceControls}>
        {edit && <Button variant="ghost" size="sm" onClick={edit}>{t('editMemory')}</Button>}
        {exclude && <Button variant="ghost" size="sm" aria-describedby={hintId} disabled={excludeDisabled} onClick={exclude}>
          {t(method ? 'practice.notApplicable' : 'answer.wrongRecall')}
        </Button>}
      </div>}
    </div>
    <div className={css.source} id={sourceId} hidden={!showSource}>
      {entry.source.label && (!showTitle || entry.source.label !== title) && <p className={css.meta}>{entry.source.label}</p>}
      <blockquote className={css.text}>{entry.source.text}</blockquote>
    </div>
  </li>
}

/** 展示对应回答收到的最近一次记忆快照。
 * @param props 已完成轮次、会话读权限和记忆目录。
 * @returns 有当前可读依据时显示查看入口，否则不占用空间。
 */
export function TurnMemoryReferences({ turn, seq, sessionId, useSessions, useMemory, useAccess, mark, edit, t }:
  PropsRuntime<'conversation.chat.turnTail'> & PropsLocale<'atlas.memory'> & InjectFace<{ hooks: { memory: HostObservable<MemoryView> }; mark(request: AnswerFeedbackRequest): Promise<boolean>; edit(request: MemoryEditRequest): Promise<boolean> }>) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<MemoryCorrectionDraft | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const hintId = useId()
  const canMark = useAccess('atlasLearning/markAnswer')
  const canEdit = useAccess('atlasMemory/edit')
  const canRead = useAccess('atlasMemory/catalog')
  const catalog = useMemory(view => view.catalog)
  const evidence = turn.steps.map(step => step.data.get('atlas-recall-answer')).find(value => value?.seq === seq)
  const cwd = useSessions(sessions => sessions.byId[sessionId]?.cwd)
  const policy = catalog?.governance
  if (!canRead || !catalog || !evidence || policy?.temporarySessions.includes(sessionId) ||
    policy?.conversationExclusions?.some(range => range.sessionId === sessionId && !range.captureOnly && seq <= range.throughSeq) ||
    policy?.exclusions.some(rule => rule.sessionId === sessionId)) return null
  const entries = evidence.rows.flatMap(ref => catalog.entries.filter(entry => entry.id === ref.id && entry.text === ref.text &&
    (entry.scope.kind === 'personal' || entry.scope.key === (entry.scope.kind === 'project' ? cwd : sessionId)) &&
    entry.revision === ref.revision && isActiveMemory(entry) && !memoryContainsSecret(entry.text) &&
    !entry.source.refs?.some(origin => policy && isExcludedMemorySource(policy, origin, 'explicit'))))
  const current = draft === null ? undefined : catalog.entries.find(entry => entry.id === draft.entry.id &&
    isActiveMemory(entry) && !memoryContainsSecret(entry.text) &&
    !entry.source.refs?.some(origin => policy && isExcludedMemorySource(policy, origin, 'explicit')) &&
    (entry.scope.kind === 'personal' || entry.scope.key === (entry.scope.kind === 'project' ? cwd : sessionId)))
  if (!entries.length && current === undefined) return null
  const feedback = catalog.answerFeedback?.find(row => row.sessionId === sessionId && row.messageId === evidence.messageId)
  const title = t('answer.references', { count: entries.length || 1 })
  const close = () => { setOpen(false) }
  const exclude = async (entry: MemoryEntry): Promise<void> => {
    setSaving(true); setFailed(false)
    try {
      const ok = await mark({ sessionId, messageId: evidence.messageId, ifVersion: feedback?.version ?? null,
        action: 'negative', recallId: entry.id, recallVersion: entry.version })
      if (ok) setOpen(false); else setFailed(true)
    } catch (_error) { setFailed(true) } finally { setSaving(false) }
  }
  return <>
    <Button size="sm" variant="ghost" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setFailed(false); setOpen(true) }}><IconBrainOutlineRegular size={14} />{title}</Button>
    {open && <Modal open headless title={title} className={css.dialog as string} onClose={close}>
      <header className={css.dialogHeader}>
        <h2>{draft !== null && current !== undefined ? t('editMemory') : title}</h2>
        <Button size="sm" variant="ghost" className={css.close} aria-label={t('close')} onClick={close}>
          <IconCloseOutlineRegular size={16} />
        </Button>
      </header>
      <div className={css.body}>
        {draft !== null && current !== undefined ? <MemoryCorrection draft={draft} currentVersion={current.version}
          busy={saving} discarding={discarding} onDiscarding={setDiscarding} onChange={setDraft} onEdit={edit}
          onClose={() => { setDraft(null); setDiscarding(false); setOpen(false) }} t={t} /> : <>
          <ul className={css.references} role="list">
            {entries.map(entry => <ReferenceRow key={entry.id} entry={entry} hintId={hintId} t={t}
              edit={canEdit ? () => { setDraft({ entry: structuredClone(entry), text: entry.text }); setDiscarding(false) } : undefined}
              exclude={canMark ? () => { void exclude(entry) } : undefined}
              excludeDisabled={saving || feedback?.wrongRecall?.id === entry.id} />)}
          </ul>
          {canMark && <p id={hintId} className={css.hint}>{t('answer.referenceFeedbackScope')}</p>}
        </>}
        {failed && <p role="alert" className={css.error}>{t('answer.error')}</p>}
      </div>
    </Modal>}
  </>
}
