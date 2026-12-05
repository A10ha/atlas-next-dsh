/** 同一知识提案中的默认实体关联允许逐项取消或调整。 @module */
import { Button, Select, Tooltip, IconInfoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { MemoryEntity, MemoryEntitySelection, MemoryEntitySuggestion, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { entityChoiceLabel, sameEntityScope } from './entity-ui.ts'
import { EntityTypeLabel } from './EntityTypeLabel.tsx'
import css from './EntityManagement.module.css'

/** 提案工作区保存选择，来源和实体仍读取权威数据。 */
export interface EntitySuggestionReview {
  suggestions: readonly MemoryEntitySuggestion[]
  entities: readonly MemoryEntity[]
  selections: readonly MemoryEntitySelection[]
  scope: MemoryScope
  onSelection(this: void, selections: MemoryEntitySelection[]): void
}

/** 实体关联与知识正文一起等待确认。 @param props 准确来源建议与用户选择。 @returns 实体核对区。 */
export function EntitySuggestions({ review, disabled, t }: {
  review: EntitySuggestionReview
  disabled: boolean
  t: TranslateNS<'atlas.memory'>
}) {
  const allowed = review.entities.filter(entity => !entity.removed && entity.mergedInto === undefined &&
    sameEntityScope(entity.scope, review.scope))
  return <section className={css.suggestions} aria-label={t('entity.suggestions')}>
    <div className={css.heading}><h3>{t('entity.suggestions')}</h3><Tooltip label={t('entity.suggestionsHint')} openOnClick portal><Button size="sm" variant="ghost" aria-label={t('help')}><IconInfoOutlineRegular size={14} /></Button></Tooltip></div>
    {review.suggestions.map((suggestion) => {
      const selection = review.selections.find(value => value.key === suggestion.key)
      const value = selection === undefined ? '' : selection.entityId === undefined ? 'new' : `existing:${selection.entityId}`
      return <article className={css.reviewSuggestion} key={suggestion.key}>
        <header><strong>{suggestion.name}</strong><EntityTypeLabel type={suggestion.type} t={t} /></header>
        {suggestion.description !== '' && <p className={css.hint}>{suggestion.description}</p>}
        <details><summary>{t('viewSource')}</summary><blockquote>{suggestion.quote}</blockquote></details>
        <Select aria-label={`${t('entity.references')} · ${suggestion.name}`} disabled={disabled} value={value}
          options={[{ value: '', label: t('entity.skipSuggestion') }, { value: 'new', label: t('entity.newSuggestion') },
            ...allowed.map(entity => ({ value: `existing:${entity.id}`, label: entityChoiceLabel(entity, t) }))]}
          onChange={(next) => {
            const kept = review.selections.filter(item => item.key !== suggestion.key)
            if (next === '') review.onSelection(kept)
            else if (next === 'new') review.onSelection([...kept, { key: suggestion.key }])
            else {
              const entity = allowed.find(item => `existing:${item.id}` === next) as MemoryEntity
              review.onSelection([...kept,
                { key: suggestion.key, entityId: entity.id, ifRevision: entity.revision ?? 1 }])
            }
          }} />
      </article>
    })}
  </section>
}
