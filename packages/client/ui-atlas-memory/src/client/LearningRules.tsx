/** 学习规则的发布、回退和只读试跑。 @module */
import { useState } from 'react'
import { Button, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryGovernance, MemoryLearningRuleRequest } from '@deepseek-ai/dsh-atlas-memory/types'
import type { LearningPreviewRequest, LearningPreviewResult, LearningRuleInfo } from '@deepseek-ai/dsh-atlas-learning/types'
import css from './LearningPreferences.module.css'

/** 规则预览使用明确提交的样例；发布使用当前读回代次。 */
export interface LearningRuleActions {
  onRuleInfo(this: void): Promise<LearningRuleInfo | null>
  onLearningRules(this: void, request: MemoryLearningRuleRequest): Promise<boolean>
  onPreviewRules(this: void, request: LearningPreviewRequest): Promise<LearningPreviewResult>
  onCancelPreview(this: void): Promise<void>
}

/** 在记忆偏好中从生效版本编辑草稿，只在明确操作时发送样例。
 * @param props 当前版本历史、操作及应用语言。
 * @returns 学习规则区。
 */
export function LearningRules({ governance, actions, busy, t }: {
  governance: MemoryGovernance
  actions: LearningRuleActions
  busy: boolean
  t: TranslateNS<'atlas.memory'>
}) {
  const [draft, setDraft] = useState<string>()
  const [draftBase, setDraftBase] = useState<number>()
  const [sample, setSample] = useState<string>()
  const [info, setInfo] = useState<LearningRuleInfo | null>(null)
  const [preview, setPreview] = useState<LearningPreviewResult>()
  const [running, setRunning] = useState(false)
  const [reading, setReading] = useState(false)
  const [history, setHistory] = useState('')
  const active = governance.rules?.active ?? 0
  const guidance = governance.rules?.versions.find(row => row.revision === active)?.guidance ?? ''
  const sampleText = sample ?? t('rules.sampleText')
  const editor = draft ?? guidance
  const stale = draftBase !== undefined && draftBase !== governance.policyRevision
  const versions = [{ value: '0', label: t('rules.builtin') }, ...(governance.rules?.versions ?? []).toReversed()
    .map(value => ({ value: String(value.revision), label: t('rules.revision', { revision: value.revision }) }))]
  const selected = versions.find(value => value.value === history)
  const previous = governance.rules?.versions.find(value => String(value.revision) === history)
  const readInfo = async (): Promise<void> => {
    setReading(true)
    try { setInfo(await actions.onRuleInfo()) }
    finally { setReading(false) }
  }
  const publish = async (): Promise<void> => {
    if (editor.trim() === '' || editor.trim() === guidance) return
    const saved = await actions.onLearningRules({ action: 'publish', ifPolicyRevision: draftBase ?? governance.policyRevision, guidance: editor })
    if (saved) { setDraft(undefined); setDraftBase(undefined); setHistory(''); await readInfo() }
  }
  const restore = async (): Promise<void> => {
    if (selected === undefined) return
    const saved = await actions.onLearningRules({ action: 'activate', ifPolicyRevision: governance.policyRevision, revision: Number(selected.value) })
    if (saved) { setDraft(undefined); setDraftBase(undefined); setHistory(''); setPreview(undefined); await readInfo() }
  }
  const compare = async (): Promise<void> => {
    setPreview(undefined); setRunning(true)
    try {
      setPreview(await actions.onPreviewRules({ ifPolicyRevision: governance.policyRevision, guidance: editor, text: sampleText }))
    } finally { setRunning(false) }
  }
  return <details className={css.preferenceGroup} onToggle={(event) => {
    if (event.currentTarget.open && info === null && !reading) void readInfo()
  }}>
    <summary>{t('rules.title')}</summary>
    <div className={css.rules}>
      <p className={css.hint}>{active === 0 ? t('rules.builtin') : t('rules.revision', { revision: active })}
        {guidance !== '' && ' · ' + t('rules.reviewOnly')}</p>
      <label>{t('rules.guidance')}<textarea value={editor} rows={5} maxLength={2400}
        disabled={busy || running} placeholder={t('rules.guidanceHint')} onChange={(event) => {
          if (draftBase === undefined) setDraftBase(governance.policyRevision)
          setDraft(event.target.value); setPreview(undefined)
        }} /></label>
      {stale && <div className={css.runtimeControls}>
        <p className={css.hint} role="status">{t('rules.staleDraft')}</p>
        <Button size="sm" variant="ghost" disabled={busy || running} onClick={() => {
          setDraftBase(governance.policyRevision); setPreview(undefined)
        }}>{t('rules.keepDraft')}</Button>
      </div>}
      <div className={css.runtimeControls}>
        <Button size="sm" variant="outline" disabled={busy || running || draft === undefined}
          onClick={() => { setDraft(undefined); setDraftBase(undefined); setPreview(undefined) }}>{t('cancel')}</Button>
        <Button size="sm" variant="primary" disabled={busy || running || stale || editor.trim() === '' || editor.trim() === guidance}
          onClick={() => { void publish() }}>{t('rules.publish')}</Button>
      </div>
      <details><summary>{t('rules.history')}</summary>
        <div className={css.rules}>
          <Select aria-label={t('rules.history')} placeholder={t('rules.chooseRevision')} value={history}
            disabled={busy || running} options={versions} onChange={setHistory} />
          {previous !== undefined && <p className={css.ruleText}>{previous.guidance}</p>}
          <Button size="sm" variant="outline" disabled={busy || running || selected === undefined || Number(history) === active || draft !== undefined}
            onClick={() => { void restore() }}>{t('rules.activate')}</Button>
        </div>
      </details>
      {governance.batches.length > 0 && <details><summary>{t('rules.recent')}</summary>
        <ol>{governance.batches.slice(-10).toReversed().map((batch) => {
          const proposals = governance.proposals.filter(value => value.batchId === batch.id)
          return <li key={batch.id}>
            <strong>{t(`rules.batch.${batch.status}`)}</strong>
            <p className={css.hint}>{batch.ruleRevision ? t('rules.revision', { revision: batch.ruleRevision }) : t('rules.builtin')}
              {' · '}{t(`scope.${batch.scope.kind}`)}{' · '}{t('rules.batchCount', { count: proposals.length })}
              {' · '}{new Date(batch.at).toLocaleString()}</p>
            {batch.screenedOneOff !== undefined && batch.screenedOneOff > 0 &&
              <p className={css.hint}>{t('rules.screenedOneOff', { count: batch.screenedOneOff })}</p>}
            {proposals.filter(value => value.status === 'pending').map(value => <p key={value.id}>{value.title}</p>)}
          </li>
        })}</ol>
      </details>}
      <details><summary>{t('rules.effective')}</summary>
        {info === null ? <Button size="sm" variant="ghost" disabled={reading}
          onClick={() => { void readInfo() }}>{t(reading ? 'loading' : 'refresh')}</Button> : <>
          <pre className={css.ruleText}>{info.extraction}</pre>
          {guidance !== '' && <pre className={css.ruleText}>{guidance}</pre>}
          <details><summary>{t('rules.background')}</summary><pre className={css.ruleText}>{info.background}</pre></details>
        </>}
      </details>
      <details><summary>{t('rules.compare')}</summary>
        <div className={css.rules}>
          <label>{t('rules.sample')}<textarea rows={4} value={sampleText} maxLength={12000} disabled={running}
            onChange={(event) => { setSample(event.target.value); setPreview(undefined) }} /></label>
          <p className={css.hint}>{t('rules.previewHint')}{info?.model && ' · ' + info.provider + ' / ' + info.model}</p>
          {running ? <Button size="sm" variant="outline" onClick={() => { void actions.onCancelPreview() }}>{t('cancel')}</Button> :
            <Button size="sm" variant="outline" disabled={busy || sampleText.trim() === '' || editor.trim() === guidance}
              onClick={() => { void compare() }}>{t('rules.run')}</Button>}
          {running && <p className={css.hint} role="status">{t('rules.running')}</p>}
          {preview?.ok === false && <p className={css.error} role="alert">
            {preview.code === 'invalid' || preview.code === 'busy' ? t('rules.previewFailed') : t(`learning.failure.${preview.code}`)}</p>}
          {preview?.ok === true && <>
            {preview.screenedOneOff !== undefined && preview.screenedOneOff > 0 &&
              <p className={css.hint}>{t('rules.screenedOneOff', { count: preview.screenedOneOff })}</p>}
            <div className={css.ruleResults}>
              {(['current', 'draft'] as const).map(arm => <section key={arm} aria-label={t(`rules.${arm}`)}>
                <h3>{t(`rules.${arm}`)}</h3>
                {preview[arm].failure !== undefined ? <p className={css.error} role="alert">
                  {t(`learning.failure.${preview[arm].failure}`)}</p> : preview[arm].proposals.length === 0 && <p>{t('rules.empty')}</p>}
                {preview[arm].usage !== undefined && <p className={css.hint}>
                  {t('usage')} {preview[arm].usage.input} / {preview[arm].usage.output}</p>}
                {preview[arm].rejected > 0 && <p className={css.hint}>{t('rules.rejected', { count: preview[arm].rejected })}</p>}
                {preview[arm].fromOriginal !== undefined && preview[arm].fromOriginal > 0 &&
                  <p className={css.hint}>{t('rules.fromOriginal', { count: preview[arm].fromOriginal })}</p>}
                {preview[arm].proposals.map(proposal => <details key={proposal.id}>
                  <summary>{proposal.title} · {t(`kind.${proposal.kind}`)}</summary>
                  <p className={css.ruleText}>{proposal.text}</p>
                  {proposal.citations.map((citation, index) => <blockquote key={index}>{citation.quote}</blockquote>)}
                </details>)}
              </section>)}
            </div>
          </>}
        </div>
      </details>
    </div>
  </details>
}
