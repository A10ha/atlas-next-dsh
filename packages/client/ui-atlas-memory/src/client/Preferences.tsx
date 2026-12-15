/** 长期记忆读取、来源许可与后台学习方式。 @module */
import { Button, Checkbox, Select, Tooltip, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryGovernance, MemoryLearningSettings, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { MemoryInjected } from './MemoryPage.tsx'
import { LearningStrategy } from './LearningStrategy.tsx'
import { LearningStatus } from './LearningStatus.tsx'
import { LearningRules, type LearningRuleActions } from './LearningRules.tsx'
import { ExistingRestrictions } from './ExistingRestrictions.tsx'
import { EmbeddingIndexControls, type EmbeddingIndexInjected } from './EmbeddingIndex.tsx'
import type { EmbeddingInjected } from './EmbeddingSettings.tsx'
import css from './LearningPreferences.module.css'

/** 使用观察到的策略代次保存，设置本身不发送来源文本。 @param props 权威策略、模型目录与操作。 @returns 记忆偏好。 */
export function MemoryPreferences({ useMemory, useModels, useLearning, useSessions, onControls, onLearning, onRefresh, onLoadModels,
  openModels, onReadLearning, onCancelLearning, onRetryLearning, onRetrievalStatus, onRebuildIndex, useEmbedding, useEmbeddingIndex,
  selectEmbeddingIndexScope, readEmbeddingIndex, startEmbeddingIndex, cancelEmbeddingIndex, learningRuleActions, renderFactorySlot, t }:
  PropsRuntime<'settings.section'> & PropsLocale<'atlas.memory'> & PropsRenderFactories &
  InjectFace<Pick<MemoryInjected, 'hooks' | 'onControls' | 'onLearning' | 'onRefresh' | 'onLoadModels' |
    'onReadLearning' | 'onCancelLearning' | 'onRetryLearning' | 'onRetrievalStatus' | 'onRebuildIndex'> &
    Pick<EmbeddingInjected, 'hooks'> & EmbeddingIndexInjected> &
  { openModels?: ((this: void) => void) | undefined; learningRuleActions?: LearningRuleActions | undefined }) {
  const view = useMemory(value => value)
  const models = useModels(value => value)
  const runtime = useLearning(value => value)
  const embedding = useEmbedding(value => value)
  const index = useEmbeddingIndex(value => value)
  const current = useSessions(value => Object.values(value.byId).find(session => (session.retainedBy.mainView ?? 0) > 0))
  const snapshot = view.catalog
  const governance = snapshot?.governance
  const settings = governance?.learning
  const modelValue = settings?.model.kind === 'specific' ? JSON.stringify([settings.model.provider, settings.model.model]) : 'current'
  const modelOptions = [{ value: 'current', label: t('learning.currentModel') }, ...models.items.map(item => ({
    value: JSON.stringify([item.provider, item.model]), label: item.label,
  }))]
  if (!modelOptions.some(option => option.value === modelValue)) modelOptions.push({ value: modelValue, label: t('learning.modelUnavailable') })
  const update = (value: MemoryLearningSettings): void => {
    void onLearning({ ifPolicyRevision: (governance as MemoryGovernance).policyRevision, value })
  }
  const restrictions = snapshot === null ? null : <ExistingRestrictions key={current?.id ?? 'none'} controls={snapshot.controls}
    revision={snapshot.revision} currentSessionId={current?.id} currentSessionTitle={current?.displayTitle}
    busy={view.busy} onControls={onControls} t={t} />
  return <section className={css.preferences} aria-label={t('preferences')}>
    <div className={css.heading}><h2>{t('preferences')}</h2><Tooltip label={t('learning.explicitHint')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('help')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div>
    <div className={css.recall}>
      <Checkbox label={t('recall')} checked={snapshot?.controls.recall ?? false} disabled={view.busy || snapshot === null}
        onChange={(recall) => {
          const current = snapshot as MemorySnapshot
          void onControls({ ifRevision: current.revision, value: { ...current.controls, recall } })
        }} />
    </div>
    {runtime !== null && (settings === undefined ? <p className={css.hint}>{t('learning.unavailable')}
      <Button variant="ghost" onClick={() => { void onRefresh() }}>{t('refresh')}</Button></p> : <>
      <LearningStrategy mode={settings.mode} paused={settings.paused} disabled={view.busy}
        onMode={(mode) => { update({ ...settings, mode }) }} onPaused={(paused) => { update({ ...settings, paused }) }} t={t} />
      <LearningStatus view={runtime} mode={settings.mode}
        failedBatch={governance?.batches.findLast(value => value.status === 'failed')?.id}
        onRefresh={onReadLearning} onCancel={onCancelLearning} onRetry={onRetryLearning} t={t} />
      {settings.mode !== 'manual' && <section className={css.sources} aria-label={t('learning.sources')}>
        <h3>{t('learning.sources')}</h3>
        <div className={css.choices}><Checkbox label={t('learning.conversations')} checked={settings.conversations} disabled={view.busy}
          onChange={(conversations) => { update({ ...settings, conversations }) }} />
        <Checkbox label={t('learning.materials')} checked={settings.materials} disabled={view.busy}
          onChange={(materials) => { update({ ...settings, materials }) }} /></div>
        <p className={css.hint}>{t('learning.sourcesHint')}</p>
      </section>}
      {governance !== undefined && learningRuleActions !== undefined &&
        <LearningRules governance={governance} actions={learningRuleActions} busy={view.busy} t={t} />}
      <details className={css.preferenceGroup}><summary>{t('preferences.advanced')}</summary>
        <div className={css.strategyControls}><label className={css.mode}>{t('learning.model')}
          <Select aria-label={t('learning.model')} disabled={view.busy}
            value={modelValue} options={modelOptions} onChange={(value) => {
              if (value === 'current') update({ ...settings, model: { kind: 'current' } })
              else {
                const selected = models.items.find(item => JSON.stringify([item.provider, item.model]) === value)
                if (selected !== undefined) update({ ...settings, model: { kind: 'specific', provider: selected.provider, model: selected.model } })
              }
            }} />
        </label>
        {openModels !== undefined && <Button variant="ghost" size="sm" onClick={openModels}>{t('semantic.models')}</Button>}
        </div>
        {restrictions}
      </details>
      {(models.status === 'error' || models.partial) && <div className={css.runtimeControls} role="alert">
        <span className={css.error}>{t('modelCatalogFailed')}</span>
        <Button variant="ghost" size="sm" disabled={models.status === 'loading'}
          onClick={() => { void onLoadModels() }}>{t('refresh')}</Button>
      </div>}
    </>)}
    {runtime === null && restrictions}
    <details className={css.preferenceGroup}>
      <summary>{t('preferences.retrieval')}{view.retrievalFailed && ` · ${t('retrieval.unavailable')}`}</summary>
      <section className={css.indexSection} aria-label={t('retrieval.title')}>
        <h3>{t('retrieval.title')}</h3>
        {!view.retrievalFailed && view.retrieval !== undefined ? <div role="status">
          <p>{t(`retrieval.state.${view.retrieval.state}`)}</p>
          <p className={css.hint}>{t('retrieval.indexed', { count: view.retrieval.indexedEntries })} · {t('retrieval.vectors', { count: view.retrieval.cachedVectors })}</p>
        </div> : <p className={css.hint} role="status">{t(view.retrievalLoading ? 'loading' : 'retrieval.unavailable')}</p>}
        <div className={css.runtimeControls}>
          <Button size="sm" variant="outline" disabled={view.retrievalLoading} onClick={() => { void onRebuildIndex() }}>{t('retrieval.rebuild')}</Button>
          <Button size="sm" variant="ghost" disabled={view.retrievalLoading} onClick={() => { void onRetrievalStatus() }}>{t('refresh')}</Button>
        </div>
      </section>
      <EmbeddingIndexControls index={index} embedding={embedding} openModels={openModels}
        selectEmbeddingIndexScope={selectEmbeddingIndexScope}
        readEmbeddingIndex={readEmbeddingIndex} startEmbeddingIndex={startEmbeddingIndex} cancelEmbeddingIndex={cancelEmbeddingIndex}
        renderFactorySlot={renderFactorySlot} t={t} />
    </details>
    {view.error !== null && <p className={css.error} role="alert">{t(view.error)}
      <Button variant="ghost" onClick={() => { void onRefresh() }}>{t('refresh')}</Button></p>}
  </section>
}
