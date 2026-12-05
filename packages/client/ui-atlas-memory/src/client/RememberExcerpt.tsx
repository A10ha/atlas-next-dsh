/** 从已保存素材的原句创建明确范围的已确认记忆。 @module */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryCreateRequest, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import css from './ProposalReview.module.css'

/** 冻结传入的素材原文；未知写入只核对，不重复创建。
 * @param props 已保存来源、范围选择和记忆写入操作。
 * @returns 原句确认表单。
 */
export function RememberExcerpt({ source, onClose, onCandidate, renderFactorySlot, t }:
FactoryComponentPropsOf<'atlas.memory.remember'>) {
  const excerpts = [...new Set(source.text.split(/\r?\n/u).flatMap(line =>
    [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(line)].map(part => part.segment.trim())).filter(Boolean))]
  const [text, setText] = useState(excerpts.length === 1 ? excerpts[0] ?? '' : '')
  const [scope, setScope] = useState<MemoryScope>({ kind: 'personal' })
  const [chosen, setChosen] = useState(false)
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'failed' | 'unknown'>('idle')
  const [submitted, setSubmitted] = useState<MemoryCreateRequest | null>(null)
  const [leaving, setLeaving] = useState(false)
  const submit = async (checkOnly: boolean): Promise<void> => {
    if (state === 'busy' || !chosen || !excerpts.includes(text) || scope.kind !== 'personal' && !scope.key) return
    const value: MemoryCreateRequest = checkOnly && submitted !== null ? submitted : { kind: 'fact', candidate: false,
      title: text.slice(0, 120), text, source: { text, label: source.label }, scope }
    setSubmitted(value); setState('busy')
    try { setState(await onCandidate(value, checkOnly)) } catch (_error) { setState('unknown') }
  }
  return <form className={css.edit} aria-label={t('remember.title')} onSubmit={(event) => { event.preventDefault(); void submit(false) }}>
    <h3>{t('remember.title')}</h3>
    {state === 'saved' ? <p role="status">{t('saved')} · {t(`answer.scope.${scope.kind}`)}</p> : <>
      <fieldset disabled={state === 'busy' || state === 'unknown'}>
        <div role="radiogroup" aria-label={t('remember.select')}>{excerpts.map(excerpt => <label key={excerpt}>
          <span><input type="radio" name="remember-excerpt" checked={text === excerpt} onChange={() => { setText(excerpt) }} /> {excerpt}</span>
        </label>)}</div>
        {renderFactorySlot('atlas.memory.scope', { value: scope, unselected: !chosen, onChange: (value) => { setScope(value); setChosen(true) } })}
      </fieldset>
      {!chosen && <p className={css.hint}>{t('editor.selectScope')}</p>}
      {(state === 'unknown' || state === 'failed') && <p role="alert" className={css.error}>{t('error.generic')}</p>}
    </>}
    <div className={css.actions}>
      <Button type="button" variant="outline" disabled={state === 'busy'} onClick={() => {
        if (state === 'unknown') setLeaving(true); else onClose()
      }}>{t(state === 'saved' ? 'close' : 'back')}</Button>
      {state !== 'saved' && (state === 'unknown' ? <Button type="button" onClick={() => { void submit(true) }}>{t('remember.check')}</Button> :
        <Button type="submit" variant="primary" disabled={state === 'busy' || !chosen || !text || scope.kind !== 'personal' && !scope.key}>
          {t(state === 'busy' ? 'saving' : 'remember.title')}{chosen && ` · ${t(`answer.scope.${scope.kind}`)}`}
        </Button>)}
    </div>
    {leaving && <div role="group" aria-label={t('remember.unknownHint')}>
      <p className={css.hint}>{t('remember.unknownHint')}</p>
      <Button type="button" variant="outline" onClick={() => { setLeaving(false); void submit(true) }}>{t('remember.check')}</Button>
      <Button type="button" onClick={onClose}>{t('close')}</Button>
    </div>}
  </form>
}
