/** 用实际运行与准入状态说明学习是否可用。 @module */
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasLearningBatchId, MemoryLearningSettings } from '@deepseek-ai/dsh-atlas-memory/types'
import type { LearningView } from './learning-controller.ts'
import css from './LearningPreferences.module.css'

/** 不将策略选择或未知读回显示成自动生效。 @param props 运行状态和明确的恢复操作。 @returns 紧凑学习状态。 */
export function LearningStatus({ view, mode, failedBatch, hideIdle = false, onRefresh, onCancel, onRetry, t }: {
  view: LearningView
  mode: MemoryLearningSettings['mode']
  failedBatch?: AtlasLearningBatchId | undefined
  hideIdle?: boolean
  onRefresh(this: void): Promise<void>
  onCancel(this: void): Promise<void>
  onRetry(this: void, id: AtlasLearningBatchId): Promise<void>
  t: TranslateNS<'atlas.memory'>
}) {
  const status = view.status
  const idle = status?.state === 'idle' && status.queued === 0 && !status.active && !status.error && !view.error && !failedBatch
  if (hideIdle && idle) return null
  if (mode === 'manual' && status?.state === 'manual' && status.queued === 0 && !status.active && !status.error && !view.error && !failedBatch) return null
  return <div className={css.runtime}>
    {(!hideIdle || !idle) && <div className={css.runtimeControls}>
      {status === null ? view.reading ? <span role="status" aria-label={t('loading')}><StateDot state="ongoing" /></span> :
        view.error === null && <span className={css.hint}>{t('learning.runtimeUnavailable')}</span> :
        <span className={css.hint} role="status">{status.state === 'running' && status.active !== null ?
          t(`learning.phase.${status.active.phase}`) : t(`learning.state.${status.state}`)}
        {status.queued > 0 && ` · ${t('learning.queued', { count: status.queued })}`}</span>}
      {status?.active !== null && status?.active !== undefined &&
        <Button variant="ghost" size="sm" disabled={view.busy} onClick={() => { void onCancel() }}>{t('cancel')}</Button>}
      {failedBatch !== undefined && <Button variant="ghost" size="sm" disabled={view.busy}
        onClick={() => { void onRetry(failedBatch) }}>{t('learning.retry')}</Button>}
      {view.error !== null && <Button variant="ghost" size="sm" disabled={view.reading}
        onClick={() => { void onRefresh() }}>{t('refresh')}</Button>}
      {status !== null && mode === 'automatic' && status.automaticAdmission !== 'ready' &&
        <span className={css.hint}>{t(`learning.admission.${status.automaticAdmission}`)}</span>}
    </div>}
    {status?.error !== null && status?.error !== undefined && <p className={css.error}>{t(`learning.failure.${status.error}`)}</p>}
    {view.error !== null && <p className={css.error} role="alert">{t(view.error === 'read' ? 'learning.runtimeUnavailable' : 'learning.operationUnknown')}</p>}
  </div>
}
