/** 在引用或详情中修订正文，保留打开时的版本和其他属性。 @module */
import { useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryEntry, MemoryEditRequest, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import css from './ProposalReview.module.css'

/** 关闭阅读面板时仍由调用方保留的正文草稿。 */
export interface MemoryCorrectionDraft { entry: MemoryEntry; text: string; scope?: MemoryScope | undefined }

/** 保存确切版本的正文，不改变范围、实体和有效期。
 * @param props 草稿、当前版本及修订操作。
 * @returns 原位置的轻量编辑与放弃确认。
 */
export function MemoryCorrection({ draft, currentVersion, busy, discarding, onDiscarding, onChange, onEdit, onClose,
  scopeField, entityTags, t }: {
  draft: MemoryCorrectionDraft
  currentVersion: string
  busy: boolean
  entityTags?: ReactNode
  scopeField?: ReactNode | undefined
  discarding: boolean
  onDiscarding(this: void, value: boolean): void
  onChange(this: void, value: MemoryCorrectionDraft): void
  onEdit(this: void, value: MemoryEditRequest): Promise<boolean>
  onClose(this: void): void
  t: TranslateNS<'atlas.memory'>
}) {
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const stale = currentVersion !== draft.entry.version
  const scopeChanged = draft.scope !== undefined && JSON.stringify(draft.scope) !== JSON.stringify(draft.entry.scope)
  const dirty = draft.text !== draft.entry.text || scopeChanged
  const save = async (): Promise<void> => {
    if (saving || busy || stale || !dirty || !draft.text.trim() || draft.scope?.kind !== undefined && draft.scope.kind !== 'personal' && !draft.scope.key) return
    setSaving(true); setFailed(false)
    try {
      const saved = await onEdit({ id: draft.entry.id, ifVersion: draft.entry.version, action: 'revise', text: draft.text,
        source: draft.entry.source, ...(draft.scope === undefined ? {} : { scope: draft.scope }),
        entities: scopeChanged ? [] : draft.entry.entities,
        ...(draft.entry.kind === 'method' ? { adoptMethod: true as const } : {}) })
      if (saved) onClose(); else setFailed(true)
    } catch (_error) { setFailed(true) } finally { setSaving(false) }
  }
  return <form className={css.edit} aria-label={t('editMemory')} onSubmit={(event) => { event.preventDefault(); void save() }}>
    <label><span className={css.correctionLabel}>{t('text')}
      {entityTags === undefined && <small>{t(`answer.scope.${draft.entry.scope.kind}`)}</small>}
    </span><textarea aria-label={t('text')} required rows={5} value={draft.text} disabled={busy || saving}
      onChange={(event) => { onChange({ ...draft, text: event.target.value }) }} /></label>
    {scopeField}
    {entityTags}
    {stale && <p role="alert" className={css.error}>{t('error.conflict')}</p>}
    {failed && !stale && <p role="alert" className={css.error}>{t('error.generic')}</p>}
    {discarding ? <div role="group" aria-label={t('discardTitle')}>
      <p>{t('discardHint')}</p><div className={css.actions}>
        <Button type="button" variant="outline" onClick={() => { onDiscarding(false) }}>{t('keepEditing')}</Button>
        <Button type="button" onClick={onClose}>{t('discard')}</Button>
      </div>
    </div> : <div className={`${css.actions} ${css.editDecision}`}>
      <Button type="button" variant="ghost" disabled={busy || saving} onClick={() => {
        if (dirty) onDiscarding(true); else onClose()
      }}>{t('cancel')}</Button>
      <Button type="submit" variant="primary" disabled={busy || saving || stale || !dirty || !draft.text.trim()}>{t(saving ? 'saving' : draft.entry.kind === 'method' ? 'practice.saveAndUse' : 'revise')}</Button>
    </div>}
  </form>
}
