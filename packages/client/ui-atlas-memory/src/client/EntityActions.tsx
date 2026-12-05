/** 实体身份与遗忘操作分别预览，提交仍比较观察版本。 @module */
import { useState } from 'react'
import { Button, Modal, Select } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntity, MemorySnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { MemoryInjected } from './MemoryPage.tsx'
import { EntityEditor } from './EntityEditor.tsx'
import { entityChoiceLabel, sameEntityScope } from './entity-ui.ts'
import css from './EntityManagement.module.css'

type Preview = { kind: 'remove' | 'forget'; revision: number; memories: { id: AtlasMemoryId; version: string }[] }
type Merge = { kind: 'merge'; revision: number; target?: { id: AtlasEntityId; revision: number } }
type ReadyPreview = Preview | Omit<Merge, 'target'> & { target: NonNullable<Merge['target']> }

/** 操作使用完整目录计算影响，不受可视化节点上限影响。 @param props 当前对象与领域操作。 @returns 管理操作及必要预览。 */
export function EntityActions({ entity, catalog, busy, onEntityCommand, renderFactorySlot, t }: PropsRenderFactories & {
  entity: MemoryEntity
  catalog: MemorySnapshot
  busy: boolean
  onEntityCommand: MemoryInjected['onEntityCommand']
  t: TranslateNS<'atlas.memory'>
}) {
  const [editing, setEditing] = useState(false)
  const [preview, setPreview] = useState<Preview | Merge | null>(null)
  const merged = catalog.entities.filter(value => !value.removed && value.mergedInto === entity.id)
  const group = new Set([entity.id, ...merged.map(value => value.id)])
  const affected = catalog.entries.filter(entry => entry.status !== 'forgotten' && sameEntityScope(entry.scope, entity.scope) &&
    (entry.entities.some(id => group.has(id)) || catalog.relations.some(relation => relation.memoryId === entry.id &&
      (group.has(relation.from) || group.has(relation.to)))))
  const choices = catalog.entities.filter(value => value.id !== entity.id && !value.removed && value.mergedInto === undefined &&
    sameEntityScope(value.scope, entity.scope))
  const stale = preview !== null && (preview.revision !== (entity.revision ?? 1) || (preview.kind === 'merge' ?
    preview.target !== undefined && !choices.some(value => value.id === preview.target?.id &&
      (value.revision ?? 1) === preview.target.revision) :
    preview.memories.length !== affected.length || preview.memories.some(item =>
      !affected.some(entry => entry.id === item.id && entry.version === item.version))))
  const close = (): void => { if (!busy) setPreview(null) }
  const apply = (current: ReadyPreview): void => {
    const request = current.kind === 'merge' ? onEntityCommand({ action: 'merge',
      id: entity.id, ifRevision: current.revision, targetId: current.target.id, ifTargetRevision: current.target.revision }) :
      current.kind === 'remove' ? onEntityCommand({ action: 'remove', id: entity.id, ifRevision: current.revision }) :
        onEntityCommand({ action: 'forget-related', id: entity.id, ifRevision: current.revision, memories: current.memories })
    void request.then((success) => { if (success) setPreview(null) })
  }
  return <>
    <div className={css.actions}>
      {entity.mergedInto === undefined ? <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditing(true) }}>{t('entity.edit')}</Button>
        <Button size="sm" variant="ghost" disabled={busy || choices.length === 0 || merged.length > 0}
          onClick={() => { setPreview({ kind: 'merge', revision: entity.revision ?? 1 }) }}>{t('entity.merge')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setPreview({ kind: 'remove', revision: entity.revision ?? 1,
          memories: affected.map(({ id, version }) => ({ id, version })) }) }}>{t('entity.remove')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setPreview({ kind: 'forget', revision: entity.revision ?? 1,
          memories: affected.map(({ id, version }) => ({ id, version })) }) }}>{t('entity.forgetRelated')}</Button>
      </> : <Button size="sm" variant="outline" disabled={busy}
        onClick={() => { void onEntityCommand({ action: 'undo-merge', id: entity.id, ifRevision: entity.revision ?? 1 }) }}>{t('entity.undoMerge')}</Button>}
    </div>
    {merged.length > 0 && <section className={css.form}><h4>{t('entity.mergedFrom')}</h4>{merged.map(value =>
      <div className={css.actions} key={value.id}><span>{entityChoiceLabel(value, t)}</span><Button size="sm" variant="ghost" disabled={busy}
        onClick={() => { void onEntityCommand({ action: 'undo-merge', id: value.id, ifRevision: value.revision ?? 1 }) }}>{t('entity.undoMerge')}</Button></div>)}</section>}
    {editing && <EntityEditor key={entity.id} entity={entity} busy={busy} onEntityCommand={onEntityCommand}
      onClose={() => { setEditing(false) }} renderFactorySlot={renderFactorySlot} t={t} />}
    <Modal open={preview !== null} title={t(preview?.kind === 'merge' ? 'entity.merge' : preview?.kind === 'forget' ? 'entity.forgetTitle' : 'entity.removeTitle')}
      description={t(preview?.kind === 'merge' ? 'entity.mergeHint' : preview?.kind === 'forget' ? 'entity.forgetHint' : 'entity.removeHint')}
      closeLabel={t('close')} onClose={close} footer={<div className={css.actions}>
        <Button variant="outline" disabled={busy} onClick={close}>{t('cancel')}</Button>
        <Button variant="primary" disabled={busy || stale || preview === null || (preview.kind === 'merge' && preview.target === undefined)}
          onClick={() => { apply(preview as ReadyPreview) }}>{t(preview?.kind === 'merge' ? 'entity.merge' : preview?.kind === 'forget' ? 'forget' : 'entity.remove')}</Button>
      </div>}>
      {preview?.kind === 'merge' ? <label className={css.form}>{t('entity.mergeTarget')}<Select value={preview.target?.id ?? ''}
        aria-label={t('entity.mergeTarget')} placeholder={t('chooseEntity')} disabled={busy}
        options={choices.map(value => ({ value: value.id, label: entityChoiceLabel(value, t) }))}
        onChange={(id) => {
          const target = choices.find(value => value.id === id) as MemoryEntity
          setPreview({ ...preview, target: { id: target.id, revision: target.revision ?? 1 } })
        }} /></label> : preview !== null && <section className={css.form} aria-label={t('entity.affected')}>
        <h4>{t('entity.affected')}</h4>{preview.memories.length === 0 ? <p className={css.hint}>{t('entity.noAffected')}</p> :
          <ul className={css.preview}>{preview.memories.map((item) => {
            const entry = catalog.entries.find(value => value.id === item.id && value.version === item.version && value.status !== 'forgotten')
            return <li key={item.id}>{entry === undefined ? t('review.beforeUnavailable') : <><strong>{entry.title}</strong><p className={css.hint}>{entry.text}</p></>}</li>
          })}</ul>}
      </section>}
      {stale && <p role="alert">{t('error.conflict')}</p>}
    </Modal>
  </>
}
