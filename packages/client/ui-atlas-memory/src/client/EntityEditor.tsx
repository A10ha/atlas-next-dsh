/** 从实体视图按需打开的短表单。 @module */
import { useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, Input, Modal, Select, IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsRenderFactories, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { AtlasEntityId, MemoryEntity, MemoryEntityType, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { MemoryInjected } from './MemoryPage.tsx'
import { entityTypeOptions } from './entity-ui.ts'
import css from './MemoryPage.module.css'

/** 新增实体时使用与记忆相同的范围选择。 @param props 保存操作与范围呈现。 @returns 实体表单。 */
export function EntityEditor(props: PropsRenderFactories & {
  onClose(this: void): void
  busy: boolean
  t: TranslateNS<'atlas.memory'>
} & ({ entity?: undefined; onEntity: MemoryInjected['onEntity'] } | { entity: MemoryEntity; onEntityCommand: MemoryInjected['onEntityCommand'] })) {
  const { entity, onClose, busy, t, renderFactorySlot } = props
  const [original] = useState(entity)
  const [id] = useState(() => randomUUID() as AtlasEntityId)
  const [name, setName] = useState(entity?.name ?? '')
  const [type, setType] = useState<MemoryEntityType>(entity?.type ?? 'unclassified')
  const [description, setDescription] = useState(entity?.description ?? '')
  const [aliases, setAliases] = useState<string[]>(entity?.aliases ?? [])
  const [alias, setAlias] = useState('')
  const [scope, setScope] = useState<MemoryScope>(entity?.scope ?? { kind: 'personal' })
  const [discarding, setDiscarding] = useState(false)
  const dirty = name !== (original?.name ?? '') || type !== (original?.type ?? 'unclassified') ||
    description !== (original?.description ?? '') || JSON.stringify(aliases) !== JSON.stringify(original?.aliases ?? []) ||
    alias !== '' || (original === undefined && scope.kind !== 'personal')
  const stale = original !== undefined && entity !== undefined && (original.revision ?? 1) !== (entity.revision ?? 1)
  const close = (): void => { if (busy) return; if (dirty) setDiscarding(true); else onClose() }
  const addAlias = (): void => { const value = alias.trim(); if (value !== '' && !aliases.includes(value)) setAliases([...aliases, value]); setAlias('') }
  return <><Modal open title={t(entity === undefined ? 'addEntity' : 'entity.edit')} closeLabel={t('close')} onClose={close}>
    <form className={css.fields} onSubmit={(event) => { event.preventDefault()
      const values = { name: name.trim(), type, description: description.trim(),
        aliases: [...new Set([...aliases, alias.trim()].filter(Boolean))] }
      const request = props.entity === undefined ? props.onEntity({ ...values, id, scope }) :
        props.onEntityCommand({ action: 'revise', id: props.entity.id, ifRevision: original?.revision ?? 1, ...values })
      void request.then((saved) => { if (saved) onClose() }) }}>
      <fieldset className={css.fields} disabled={busy}>
        <label>{t('entityName')}<Input required value={name} onChange={(event) => { setName(event.target.value) }} /></label>
        <label>{t('entity.type')}<Select aria-label={t('entity.type')} value={type} options={entityTypeOptions(t)}
          onChange={(value) => { setType(value as MemoryEntityType) }} /></label>
        <label>{t('entity.description')}<Input maxLength={2000} value={description}
          onChange={(event) => { setDescription(event.target.value) }} /></label>
        <p className={css.meta}>{t('entity.sameName')}</p>
        <div className={css.inlineField}><label>{t('entityAliases')}<Input value={alias} onChange={(event) => { setAlias(event.target.value) }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); addAlias() } }} /></label><Button type="button" variant="outline" onClick={addAlias}>{t('add')}</Button></div>
        {aliases.length > 0 && <div className={css.actions}>{aliases.map(value => <Button type="button" variant="outline" size="sm" key={value} aria-label={t('removeAlias', { alias: value })} onClick={() => { setAliases(aliases.filter(item => item !== value)) }}>{value}<IconCloseOutlineRegular size={12} /></Button>)}</div>}
        {entity === undefined ? renderFactorySlot('atlas.memory.scope', { value: scope, onChange: setScope, disabled: busy }) :
          <p className={css.meta}>{t('scope')}: {t(`scope.${scope.kind}`)}{scope.kind !== 'personal' && ` · ${scope.key}`}</p>}
      </fieldset>
      {stale && <p role="alert">{t('error.conflict')}</p>}
      <div className={css.actions}><Button type="button" variant="outline" disabled={busy} onClick={close}>{t('cancel')}</Button><Button type="submit" variant="primary" disabled={busy || stale || (entity !== undefined && !dirty)}>{t(entity === undefined ? 'addEntity' : 'revise')}</Button></div>
    </form>
  </Modal><Modal open={discarding} title={t('discardTitle')} description={t('discardHint')} closeLabel={t('close')} onClose={() => { setDiscarding(false) }} footer={<div className={css.actions}><Button variant="outline" onClick={() => { setDiscarding(false) }}>{t('keepEditing')}</Button><Button variant="primary" onClick={onClose}>{t('discard')}</Button></div>} /></>
}
