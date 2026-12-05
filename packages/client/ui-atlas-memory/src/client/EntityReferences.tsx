/** 以可查看的标签配置记忆引用的实体。 @module */
import { useState } from 'react'
import { Button, Input, IconCloseOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AtlasEntityId, MemoryEntity, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { entityChoiceLabel, sameEntityScope } from './entity-ui.ts'
import palette from './EntityType.module.css'
import { EntityTypeLabel } from './EntityTypeLabel.tsx'
import css from './EntityManagement.module.css'

type ReferenceProps = {
  entities: readonly MemoryEntity[]
  scope: MemoryScope
  scopeLabel?: string | undefined
  value: readonly AtlasEntityId[]
  t: TranslateNS<'atlas.memory'>
}

/** 显示实体名称、类型和可区分同名实体的资料。
 * @param props 已选实体与本地化文案。
 * @returns 节点或标签共用的只读详情。
 */
export function EntityInfo({ entity, scopeLabel, t }: { entity: MemoryEntity; scopeLabel?: string | undefined; t: ReferenceProps['t'] }) {
  return <section className={css.entityInfo} aria-label={t('nodeDetails')}>
    <header className={css.entityHeader}>
      <strong>{entity.name}</strong>
      <small className={css.entityMeta}>
        <EntityTypeLabel type={entity.type} t={t} />
        <span>{scopeLabel ?? t(`scope.${entity.scope.kind}`)}</span>
        {entity.mergedInto !== undefined && <span>{t('entity.merged')}</span>}
      </small>
    </header>
    {entity.description && <p>{entity.description}</p>}
    {entity.aliases.length > 0 && <p>{t('entityAliases')} · {entity.aliases.join(' · ')}</p>}
  </section>
}

/** 标签名称打开实体详情，独立移除按钮只解除本条引用。
 * @param props 引用次序、可见实体及可选的移除操作。
 * @returns 已选标签和当前展开的资料。
 */
export function EntityTags({ entities, scope, scopeLabel, value, onRemove, disabled, t }: ReferenceProps & {
  onRemove?: (id: AtlasEntityId) => void
  disabled?: boolean
}) {
  const [selected, setSelected] = useState<AtlasEntityId | null>(null)
  if (!value.length) return null
  const byId = new Map(entities.filter(entity => !entity.removed && sameEntityScope(entity.scope, scope))
    .map(entity => [entity.id, entity]))
  const current = selected !== null && value.includes(selected) ? byId.get(selected) : undefined
  return <div className={css.references}>
    <div className={css.tags} role="group" aria-label={t('entity.references')}>{value.map((id, index) => {
      const entity = byId.get(id)
      const name = entity === undefined ? `${t('entity.referenceUnavailable')} · ${index + 1}` : entity.name
      const label = entity === undefined ? name : entityChoiceLabel(entity, t)
      return <span key={id} className={`${css.tag} ${palette.tone} ${palette.chip}`} data-entity-type={entity && (entity.type ?? 'unclassified')}>
        {entity === undefined ? <span>{name}</span> :
          <button type="button" aria-label={label} aria-expanded={current?.id === id}
            onClick={() => { setSelected(current?.id === id ? null : id) }}>{name}</button>}
        {onRemove && <button type="button" disabled={disabled} aria-label={t('entity.detach', { name: label })}
          onClick={() => { onRemove(id); if (selected === id) setSelected(null) }}><IconCloseOutlineRegular size={12} /></button>}
      </span>
    })}</div>
    {current && <EntityInfo entity={current} scopeLabel={scopeLabel} t={t} />}
  </div>
}

/** 在同范围内查找和添加标签，保留已失效引用供用户解除。
 * @param props 当前草稿、实体快照和选择操作。
 * @returns 标签编辑区与有界搜索结果。
 */
export function EntityReferences({ entities, scope, scopeLabel, value, onChange, disabled, initiallyOpen = false, t }: ReferenceProps & {
  onChange(this: void, value: AtlasEntityId[]): void
  disabled: boolean
  initiallyOpen?: boolean
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(initiallyOpen)
  const term = query.trim().toLocaleLowerCase()
  const matches = open ? entities.filter(entity => !entity.removed && entity.mergedInto === undefined &&
    sameEntityScope(entity.scope, scope) && !value.includes(entity.id) &&
    [entity.name, ...entity.aliases, entity.description ?? ''].some(text => text.toLocaleLowerCase().includes(term))) : []
  return <section className={css.references} aria-label={t('entity.references')}>
    <div className={css.heading}><h3>{t('entity.references')}</h3>
      <Button type="button" size="sm" variant="ghost" aria-expanded={open} disabled={disabled}
        onClick={() => { setOpen(!open) }}><IconPlusOutlineRegular size={14} />{t('entity.manageReferences')}</Button>
    </div>
    <EntityTags entities={entities} scope={scope} scopeLabel={scopeLabel} value={value} disabled={disabled} t={t}
      onRemove={(id) => { onChange(value.filter(item => item !== id)) }} />
    {open && <>
      <Input type="search" aria-label={t('entity.find')} placeholder={t('entity.find')} value={query} disabled={disabled}
        onChange={(event) => { setQuery(event.target.value) }} />
      {matches.length === 0 ? <p className={css.hint}>{t('noEntityMatches')}</p> :
        <div className={css.referenceList}>{matches.slice(0, 20).map(entity => <button key={entity.id} type="button"
          className={css.option} disabled={disabled} aria-label={entityChoiceLabel(entity, t)}
          onClick={() => { onChange([...value, entity.id]) }}>
          <span>{entity.name}</span><small><EntityTypeLabel type={entity.type} t={t} />{entity.description && ` · ${entity.description}`}</small>
        </button>)}</div>}
      {matches.length > 20 && <p className={css.hint}>{t('entity.moreMatches')}</p>}
    </>}
  </section>
}
