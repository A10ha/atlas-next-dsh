/** 同一 Host 分类任务的进度与控制，不随页面卸载取消。 @module */
import { useId, useState } from 'react'
import { Button, IconChecklistOutlineRegular, IconChevronDownOutlineRegular, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryPageProps } from './MemoryPage.tsx'
import { sameEntityScope } from './entity-ui.ts'
import css from './EntityManagement.module.css'

type Props = Pick<MemoryPageProps, 'useMemory' | 'useModels' | 'useClassification' | 'onLoadModels' |
  'onStartClassification' | 'onControlClassification' | 'onReadClassification' | 't'> & { scope: MemoryScope }

/** 有依据的类型自动应用；暂停、继续和停止控制确切任务。
 * @param props 当前范围、任务读回及模型目录。
 * @returns 可折叠的分类任务面板。
 */
export function EntityBackfillPanel({ scope, useMemory, useModels, useClassification, onLoadModels,
  onStartClassification, onControlClassification, onReadClassification, t }: Props) {
  const { catalog } = useMemory(value => value)
  const models = useModels(value => value)
  const view = useClassification(value => value)
  const task = view.status
  const [expanded, setExpanded] = useState(false)
  const [provider, setProvider] = useState('')
  const bodyId = useId()
  const eligible = catalog?.entities.filter(entity => !entity.removed && !entity.mergedInto &&
    (entity.type ?? 'unclassified') === 'unclassified' && sameEntityScope(entity.scope, scope)) ?? []
  const routes = models.items.filter(item => item.model === 'deepseek-flash')
  const configured = catalog?.governance?.learning.model
  const preferred = configured?.kind === 'specific' && configured.model === 'deepseek-flash' ? configured.provider : models.selection?.provider
  const route = routes.find(item => item.provider === provider) ?? routes.find(item => item.provider === preferred) ??
    (routes.length === 1 ? routes[0] : undefined)
  const active = task !== null && ['running', 'pausing', 'paused', 'stopping'].includes(task.state)
  const locked = active || view.busy || !view.verified
  const readingModels = models.status === 'loading' || models.status === 'idle'
  const modelIssue = models.status === 'error' || models.partial ? 'modelCatalogFailed' : !routes.length ? 'backfill.route' : null
  if (!eligible.length && !expanded && task === null) return null
  return <section className={css.backfill} aria-label={t('backfill.title')}>
    <Button size="sm" variant="ghost" className={css.backfillToggle} aria-expanded={expanded} aria-controls={expanded ? bodyId : undefined}
      onClick={() => { setExpanded(!expanded) }}><IconChecklistOutlineRegular size={16} aria-hidden="true" />
      <strong>{t('backfill.title')}</strong><span className={css.hint}>{t('backfill.pending', { count: eligible.length })}</span>
      <IconChevronDownOutlineRegular size={14} aria-hidden="true" /></Button>
    {task !== null && <div className={css.backfillStatus} role="status">
      <span>{t(`backfill.state.${task.state}`)} · {t('backfill.stats', {
        done: task.done, total: task.total, skipped: task.skipped, failed: task.failed,
      })} · {t('backfill.saved', { count: task.applied })}</span>
      <progress value={task.done} max={Math.max(1, task.total)} aria-label={t('backfill.title')} />
      {!sameEntityScope(task.scope, scope) && <p>{t('backfill.otherScope')} · {t(`scope.${task.scope.kind}`)}
        {task.scope.kind !== 'personal' && <code>{task.scope.key}</code>}</p>}
    </div>}
    {expanded && <div id={bodyId} className={css.form}>
      <div className={css.backfillToolbar}>
        {routes.length > 1 ? <Select aria-label={t('model')} value={route?.provider ?? ''} placeholder={t('chooseModel')} disabled={locked}
          options={routes.map(item => ({ value: item.provider, label: item.label }))} onChange={setProvider} /> :
          <span className={css.hint}>{active || task?.state === 'failed' ?
            routes.find(item => item.provider === task.provider)?.label ?? task.provider : readingModels ? t('loadingModels') : route?.label}</span>}
        <div className={css.actions}>
          {task?.state === 'running' && <Button size="sm" variant="outline" disabled={view.busy || !view.verified}
            onClick={() => { void onControlClassification({ id: task.id, action: 'pause' }) }}>{t('backfill.pause')}</Button>}
          {(task?.state === 'paused' || task?.state === 'failed') && <Button size="sm" variant="primary" disabled={view.busy || !view.verified}
            onClick={() => { void onControlClassification({ id: task.id, action: 'resume' }) }}>{t(task.state === 'failed' ? 'backfill.retry' : 'backfill.resume')}</Button>}
          {task !== null && (active || task.state === 'failed') && <Button size="sm" variant="outline" disabled={view.busy || !view.verified || task.state === 'stopping' || task.state === 'pausing'}
            onClick={() => { void onControlClassification({ id: task.id, action: 'stop' }) }}>{t('backfill.stop')}</Button>}
          {!active && task?.state !== 'failed' && <Button size="sm" variant="primary"
            disabled={locked || !eligible.length || !route || models.status !== 'ready'}
            onClick={() => { if (route) void onStartClassification({ scope, provider: route.provider }) }}>{t('backfill.run')}</Button>}
        </div>
      </div>
      <p className={css.hint}>{t('backfill.autoHint')}</p>
      {!readingModels && modelIssue && <div className={css.actions}><span className={css.hint} role="status">{t(modelIssue)}</span>
        <Button size="sm" variant="outline" disabled={locked} onClick={() => { void onLoadModels() }}>{t('refresh')}</Button></div>}
      {(view.error !== null || task?.error != null) && <div className={css.actions}>
        <span role="alert">{t(view.error === 'read' || !view.verified ? 'backfill.readFailed' : 'backfill.failure')}</span>
        <Button size="sm" variant="outline" disabled={view.busy} onClick={() => { void onReadClassification() }}>{t('refresh')}</Button>
      </div>}
    </div>}
  </section>
}
