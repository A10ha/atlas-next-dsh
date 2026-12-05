/** 按本人选择保存素材原句或待审候选。 @module */
import { useState } from 'react'
import { Button, Input, Modal, IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AtlasNote } from '@deepseek-ai/dsh-atlas-workbench/types'
import type { MemoryCreateRequest, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryMaterialsOwnerProps } from '@deepseek-ai/dsh-client-ui-atlas-memory/client'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import css from './Page.module.css'

/** 来源快照与编辑草稿由本次整理操作拥有。 @param props 素材版本与记忆库操作。 @returns 候选表单。 */
export function CandidateEditor({ note, onCandidate, onViewCandidates, onClose, renderFactorySlot, t }: Pick<MemoryMaterialsOwnerProps, 'onCandidate' | 'onViewCandidates'> & PropsRenderFactories & {
  note: AtlasNote
  onClose(this: void): void
  t: TranslateNS<'atlas.workbench'>
}) {
  const initial = note.text
  const initialLabel = `${note.title} · ${t('revision', { version: note.version })} · ${note.id}`
  const [title, setTitle] = useState(note.title)
  const [text, setText] = useState(initial)
  const [label, setLabel] = useState(initialLabel)
  const [scope, setScope] = useState<MemoryScope>({ kind: 'personal' })
  const [scopeChosen, setScopeChosen] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'failed' | 'unknown'>('idle')
  const [submitted, setSubmitted] = useState<MemoryCreateRequest | null>(null)
  const canSave = (state === 'idle' || state === 'failed') && text.trim() !== '' &&
    scopeChosen && (scope.kind === 'personal' || scope.key !== '')
  const request = (): MemoryCreateRequest => ({ title: title.trim() || note.title, text, kind: 'fact', candidate: true,
    source: { text: note.text, label: label.trim() || initialLabel }, scope })
  const submit = async (checkOnly: boolean): Promise<void> => {
    if (checkOnly) {
      if (state !== 'unknown' || submitted === null) return
    } else if (!canSave) return
    const value = checkOnly && submitted !== null ? submitted : request()
    setSubmitted(value); setState('busy')
    try { setState(await onCandidate(value, checkOnly)) } catch (_error) { setState('unknown') }
  }
  const dirty = title !== note.title || text !== initial || label !== initialLabel || scope.kind !== 'personal'
  const close = (): void => { if (state === 'busy') return; if (state !== 'saved' && (dirty || state === 'unknown')) setDiscarding(true); else onClose() }
  return <section className={`${css.editor} ${css.candidateEditor}`} aria-label={t('makeCandidate')}>
    <header className={css.editorHeader}><div><h1>{t('makeCandidate')}</h1><p className={css.hint}>{t('candidateHint')}</p></div>
    </header>
    <form onSubmit={(event) => { event.preventDefault(); void submit(false) }}>
      <fieldset disabled={state === 'busy' || state === 'saved' || state === 'unknown'} className={`${css.fields} ${css.candidateFields}`}>
        <label className={css.field}>{t('factText')}<textarea required rows={4} value={text} onChange={(event) => { setText(event.target.value) }} /></label>
        <div className={css.editorScope}>
          <span aria-hidden="true">{t('scope')}</span>
          {renderFactorySlot('atlas.memory.scope', { value: scope, onChange: (value) => { setScope(value); setScopeChosen(true) },
            compact: true, unselected: !scopeChosen, disabled: state !== 'idle' && state !== 'failed' })}
        </div>
        <details className={css.candidateOptions}><summary>{t('properties')}</summary><div className={css.fields}>
          <label className={css.field}>{t('name')}<Input value={title} placeholder={note.title} onChange={(event) => { setTitle(event.target.value) }} /></label>
          <details className={css.sourceBlock}><summary>{t('sourceSnapshot')}</summary><blockquote>{note.text}</blockquote>
            <label className={css.field}>{t('sourceLabel')}<Input value={label} placeholder={initialLabel}
              onChange={(event) => { setLabel(event.target.value) }} /></label>
          </details>
        </div></details>
      </fieldset>
      {state === 'failed' && <p role="alert" className={css.error}>{t('candidateFailed')}</p>}
      {state === 'unknown' && <p role="alert" className={css.error}>{t('candidateUnknown')}</p>}
      {state === 'saved' && <p role="status">{t('candidateSaved')}</p>}
      <footer className={css.editorFooter}><Button type="button" variant="outline" disabled={state === 'busy'} onClick={close}>{t(state === 'saved' ? 'close' : 'cancel')}</Button>
        {state === 'unknown' ? <Button type="button" variant="primary" onClick={() => { void submit(true) }}>{t('checkCandidate')}</Button> :
          state === 'saved' ? <Button type="button" variant="primary" onClick={() => { onClose(); onViewCandidates() }}>{t('viewCandidate')}</Button> :
            <Button type="submit" variant="primary" disabled={!canSave}><IconCheckOutlineRegular size={16} />{t('saveCandidate')}</Button>}
      </footer>
    </form>
    <Modal open={discarding} title={t('discardTitle')} description={t(state === 'unknown' ? 'candidateUnknown' : 'discardHint')} closeLabel={t('close')} onClose={() => { setDiscarding(false) }} footer={<div className={css.actions}><Button variant="outline" onClick={() => { setDiscarding(false) }}>{t('keepEditing')}</Button><Button variant="primary" onClick={onClose}>{t('discard')}</Button></div>} />
  </section>
}
