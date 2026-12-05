/** 一句话配置、可读方案审阅与独立 JSON 样例检查。 @module */
import { methodCaseResults, methodCheckState } from '@deepseek-ai/dsh-atlas-memory/recall-evidence'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useEffect, useRef, useState } from 'react'
import { Button, IconSparkleRegular, IconChecklistOutlineRegular, Input, Select, Modal, IconChevronLeftOutlineRegular, IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AtlasPreparationId, MemoryScope, MethodPlan } from '@deepseek-ai/dsh-atlas-memory/types'
import type { InjectFace, PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MethodPlanDraft, MethodWorkspace } from './method-draft.ts'
import type { MemoryInjected } from './MemoryPage.tsx'
import css from './MemoryPage.module.css'
import methodCss from './MethodEditor.module.css'

/** 原生模型生成持久候选；用户调整、检查后明确采纳。 @param props 当前候选与领域操作。 @returns 方法配置区。 */
export function MethodEditor({ workspace, actions, t, busy, error, onClose, renderFactorySlot }: PropsRenderFactories & {
  workspace: MethodWorkspace
  actions: InjectFace<MemoryInjected>
  t: TranslateNS<'atlas.memory'>
  busy: boolean
  error: string | null
  onClose(this: void): void
}) {
  const models = actions.useModels(value => value)
  const catalog = actions.useMemory(value => value.catalog)
  const pending = actions.useMemory(value => value.methodPreparation)
  const [prepared, setPrepared] = useState(workspace.entry)
  const id = workspace.id
  const catalogEntry = catalog?.entries.find(item => item.id === id)
  const current = prepared !== null && (catalogEntry === undefined || prepared.revision > catalogEntry.revision) ?
    prepared : catalogEntry ?? null
  const [instruction, setInstruction] = useState(workspace.instruction)
  const [scope, setScope] = useState<MemoryScope>(workspace.scope)
  const [route, setRoute] = useState(workspace.route)
  const [preparation, setPreparation] = useState<AtlasPreparationId | null>(null)
  const activePreparationId = preparation ?? (pending?.id === id ? pending.preparationId : null)
  // 重试可复用准备 ID，以每次活动的对象身份隔离旧取消回包。
  const activeCancellation = useRef<{ id: AtlasPreparationId } | null>(null)
  if (activeCancellation.current?.id !== activePreparationId) {
    activeCancellation.current = activePreparationId === null ? null : { id: activePreparationId }
  }
  const preparing = activePreparationId !== null
  const [cancelError, setCancelError] = useState<{ id: AtlasPreparationId } | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [draft, setDraft] = useState<MethodPlanDraft | null>(workspace.draft)
  const [discarding, setDiscarding] = useState(false)
  const attempt = useRef(workspace.attempt)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [actions.onCancelPreparation])
  const savedDraft: MethodPlanDraft | null = current === null ? null : current.methodPlan === undefined ? null : {
    title: current.title, purpose: current.methodPlan.purpose, steps: current.methodPlan.steps.join('\n'),
    boundaries: current.methodPlan.boundaries.join('\n'), task: current.methodPlan.task, expectedJson: current.methodPlan.expectedJson,
    baseVersion: current.version, baseSource: current.source, basePlan: current.methodPlan,
  }
  const visiblePlan = savedDraft?.basePlan ?? draft?.basePlan
  const probe = current?.validations.filter(value => value.revision === current.revision).at(-1)
  const running = probe?.status === 'running'
  const selected = models.items.find(item => route === '' ? item.provider === models.selection?.provider && item.model === models.selection.model : JSON.stringify([item.provider, item.model]) === route)
  useEffect(() => {
    actions.onMethodWorkspace({ id, advanced: true, entry: prepared, instruction, scope, route, draft, attempt: attempt.current })
  }, [id, prepared, instruction, scope, route, draft, preparing, actions.onMethodWorkspace])
  const dirty = draft !== null || instruction !== (current?.methodPlan?.instruction ?? workspace.entry?.text ?? '')
  const close = (): void => { if (dirty) setDiscarding(true); else onClose() }
  const prepare = async (): Promise<void> => {
    if (selected === undefined || preparing || busy || draft !== null) return
    const signature = JSON.stringify([id, current?.version ?? null, instruction, scope, selected.provider, selected.model])
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: randomUUID() as AtlasPreparationId }
    const preparationId = attempt.current.id
    setPreparation(preparationId); setLocalError(null)
    try {
      const result = await actions.onPrepare({ id, ifVersion: current?.version ?? null, preparationId, instruction,
        scope: current?.scope ?? scope, provider: selected.provider, model: selected.model })
      if (mounted.current && result !== null) { setPrepared(result); setDraft(null) }
    } finally { if (mounted.current) setPreparation(null) }
  }
  const saveDraft = async (draft: MethodPlanDraft): Promise<void> => {
    const steps = draft.steps.split('\n').map(value => value.trim()).filter(Boolean)
    const boundaries = draft.boundaries.split('\n').map(value => value.trim()).filter(Boolean)
    let expectedJson: string
    try { expectedJson = JSON.stringify(JSON.parse(draft.expectedJson)) }
    catch (_error) { setLocalError(t('error.invalid')); return }
    const revised: MethodPlan = { ...draft.basePlan, purpose: draft.purpose, steps, boundaries, task: draft.task, expectedJson }
    const text = [revised.purpose, ...steps.map((step, index) => `${index + 1}. ${step}`), ...boundaries].join('\n')
    if (await actions.onEdit({ id, ifVersion: draft.baseVersion, action: 'revise', title: draft.title, text, source: draft.baseSource, methodPlan: revised })) setDraft(null)
  }
  const visibleError = localError ?? (cancelError !== null && activeCancellation.current === cancelError ? t('error.generic') : error)
  return <section className={`${css.editor} ${methodCss.editor}`} aria-label={t('methods')}>
    <header className={css.editorHeader}><Button variant="ghost" onClick={close} disabled={busy || preparing}><IconChevronLeftOutlineRegular size={16} />{t('back')}</Button>
      <h1>{t(current === null ? 'newMethod' : 'kind.method')}</h1></header>
    <form className={methodCss.composer} onSubmit={(event) => { event.preventDefault(); void prepare() }}>
      <label>{t('methodInstruction')}<textarea required maxLength={8000} rows={3} value={instruction} placeholder={t('methodInstructionHint')} disabled={busy || preparing || running || draft !== null} onChange={(event) => { setInstruction(event.target.value) }} /></label>
      <div className={methodCss.toolbar}>
        <label>{t('model')}<Select aria-label={t('model')} disabled={busy || preparing || running || draft !== null} value={selected === undefined ? '' : JSON.stringify([selected.provider, selected.model])} onChange={setRoute}
          placeholder={t(models.status === 'loading' ? 'loadingModels' : 'chooseModel')} options={models.items.map(item => ({ value: JSON.stringify([item.provider, item.model]), label: item.label }))} /></label>
        <Button type="button" variant="ghost" aria-label={t('refresh')} disabled={busy || preparing} onClick={() => { void actions.onLoadModels() }}><IconRefreshOutlineRegular size={16} /></Button>
        <Button type="submit" variant="primary" disabled={busy || preparing || running || draft !== null || selected === undefined || instruction.trim() === ''}><IconSparkleRegular size={16} />{t(preparing ? 'preparingMethod' : 'prepareMethod')}</Button>
        {activePreparationId !== null && <Button type="button" variant="outline" onClick={() => {
          const cancellation = activeCancellation.current
          if (cancellation === null) return
          setCancelError(null)
          void actions.onCancelPreparation(cancellation.id)
            .then((confirmed) => {
              if (!confirmed && mounted.current && activeCancellation.current === cancellation) setCancelError(cancellation)
            })
            .catch((_error: unknown) => {
              if (mounted.current && activeCancellation.current === cancellation) setCancelError(cancellation)
            })
        }}>{t('cancel')}</Button>}
      </div>
      {current === null && renderFactorySlot('atlas.memory.scope', { value: scope, onChange: setScope, disabled: busy || preparing, compact: true })}
      {(models.status === 'error' || models.partial) && <p className={css.error} role="alert">{t('modelCatalogFailed')}</p>}
      {models.status === 'ready' && !models.partial && models.items.length === 0 && <p role="status">{t('noModels')}</p>}
    </form>
    {visiblePlan === undefined ? <p className={css.meta}>{t('methodPlanMissing')}</p> : <section className={methodCss.preview} aria-label={t('kind.method')}>
      {draft === null ? <>
        <div className={methodCss.previewHeader}><h2>{current?.title}</h2><Button variant="ghost" disabled={busy || preparing || running} onClick={() => { setDraft(savedDraft) }}>{t('edit')}</Button></div>
        <h3>{t('methodPurpose')}</h3><p>{visiblePlan.purpose}</p>
        <h3>{t('methodSteps')}</h3><ol>{visiblePlan.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
        {visiblePlan.boundaries.length > 0 && <><h3>{t('methodBoundaries')}</h3><ul>{visiblePlan.boundaries.map((value, index) => <li key={index}>{value}</li>)}</ul></>}
        <h3>{t('methodExample')}</h3><p className={methodCss.pre}>{visiblePlan.task}</p>
        <details><summary>{t('methodExpectedJson')}</summary><pre>{visiblePlan.expectedJson}</pre></details>
      </> : <form className={methodCss.planForm} onSubmit={(event) => {
        event.preventDefault(); setLocalError(null); void saveDraft(draft)
      }}>
        <fieldset disabled={busy || preparing} className={css.fields}>
          <label>{t('titleField')}<Input required maxLength={240} value={draft.title} onChange={(event) => { setDraft({ ...draft, title: event.target.value }) }} /></label>
          {(['purpose', 'steps', 'boundaries', 'task', 'expectedJson'] as const).map(field => <label key={field}>{t(({ purpose: 'methodPurpose', steps: 'methodSteps', boundaries: 'methodBoundaries', task: 'methodExample', expectedJson: 'methodExpectedJson' } as const)[field])}
            <textarea required={field !== 'boundaries'} rows={field === 'steps' ? 5 : 3} value={draft[field]} onChange={(event) => { setDraft({ ...draft, [field]: event.target.value }) }} /></label>)}
        </fieldset>
        <div className={css.actions}><Button type="button" variant="outline" disabled={busy} onClick={() => { setDraft(null); setLocalError(null) }}>{t('cancel')}</Button><Button type="submit" variant="primary" disabled={busy}>{t('revise')}</Button></div>
      </form>}
      <p className={css.meta}>{t('methodJsonOnly')}</p>
      {draft === null && current !== null && <div className={css.actions}>
        {running ? <Button variant="outline" onClick={() => { void actions.onCancelValidation(probe.id) }}>{t('cancelProbe')}</Button> :
          <Button variant="outline" disabled={busy || preparing || selected === undefined || dirty} onClick={selected === undefined ? undefined : () => { void actions.onValidate({ id, ifVersion: current.version, format: 'json', provider: selected.provider, model: selected.model }) }}><IconChecklistOutlineRegular size={16} />{t('validate')}</Button>}
        {current.status !== 'confirmed' && <Button variant="primary" disabled={busy || preparing || running || dirty || methodCheckState(current) === 'failed'} onClick={() => { void actions.onEdit({ id, ifVersion: current.version, action: 'confirm' }).then((saved) => { if (saved) onClose() }) }}>{t('adopt')}</Button>}
      </div>}
    </section>}
    {current !== null && draft === null && methodCaseResults(current).filter(item => item.status === 'failed').map(item =>
      <div className={methodCss.result} key={item.id}>
        <p>{t('probe.failed')} · {item.prompt}</p>
        <Button variant="outline" size="sm" disabled={busy || preparing || running || dirty || !selected} onClick={() => {
          if (selected) void actions.onValidate({ id, ifVersion: current.version, provider: selected.provider, model: selected.model,
            ...(item.format === 'json' ? { format: 'json', sample: { task: item.prompt, expectedJson: item.expected } } :
              { prompt: item.prompt, expected: item.expected }) })
        }}>{t('methodRetryExample')}</Button>
      </div>)}
    {current !== null && draft === null && <details className={methodCss.preview}>
      <summary>{t('methodOwnExample')}</summary>
      <form className={methodCss.planForm} onSubmit={(event) => {
        event.preventDefault()
        if (!selected) return
        const fields = new FormData(event.currentTarget)
        const task = fields.get('task')
        const expectedJson = fields.get('expectedJson')
        if (typeof task !== 'string' || typeof expectedJson !== 'string') { setLocalError(t('error.invalid')); return }
        try { JSON.parse(expectedJson) } catch (_error) { setLocalError(t('error.invalid')); return }
        setLocalError(null)
        void actions.onValidate({ id, ifVersion: current.version, provider: selected.provider, model: selected.model,
          format: 'json', sample: { task: task.trim(), expectedJson: expectedJson.trim() } })
      }}>
        <fieldset className={css.fields} disabled={busy || preparing || running || dirty || !selected}>
          <label>{t('methodExample')}<textarea name="task" required maxLength={32000} rows={2} /></label>
          <label>{t('methodExpectedJson')}<textarea name="expectedJson" required maxLength={32000} rows={2} /></label>
          <Button type="submit" variant="outline">{t('methodRunExample')}</Button>
        </fieldset>
      </form>
    </details>}
    {probe !== undefined && <div className={methodCss.result} role="status"><strong>{t(`probe.${probe.status}`)}</strong>
      <details><summary>{t('validationDetails')}</summary><p>{probe.prompt}</p><pre>{probe.output}</pre>
        <p className={css.meta}>{t('usage')}: {probe.inputTokens} / {probe.outputTokens}</p></details>
      {running && !visiblePlan && <Button variant="outline" onClick={() => { void actions.onCancelValidation(probe.id) }}>{t('cancelProbe')}</Button>}
    </div>}
    {visibleError !== null && <div><p className={css.error} role="alert">{visibleError}</p><Button variant="outline" disabled={busy || preparing} onClick={() => { setLocalError(null); void actions.onRefresh() }}>{t('refresh')}</Button></div>}
    <Modal open={discarding} title={t('discardTitle')} description={t('discardHint')} closeLabel={t('close')} onClose={() => { setDiscarding(false) }} footer={<div className={css.actions}><Button variant="outline" onClick={() => { setDiscarding(false) }}>{t('keepEditing')}</Button><Button variant="primary" onClick={onClose}>{t('discard')}</Button></div>} />
  </section>
}
