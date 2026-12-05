/** 实体表单的类型、范围与时间显示。 @module */
import type { MemoryEntity, MemoryEntitySelection, MemoryEntitySuggestion, MemoryEntityType, MemoryScope } from '@deepseek-ai/dsh-atlas-memory/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'

/** 界面按稳定的领域类型排列选项。 */
export const entityTypes: readonly MemoryEntityType[] = ['person', 'organization', 'project', 'product', 'tool', 'resource', 'concept', 'unclassified']
/** 生成本地化类型选项。
 * @param t 文案读取。
 * @returns 类型选项。
 */
export function entityTypeOptions(t: TranslateNS<'atlas.memory'>): { value: MemoryEntityType; label: string }[] {
  return entityTypes.map(value => ({ value, label: t(`entity.type.${value}`) }))
}
/** 比较两个明确的知识范围。
 * @param left 左范围。
 * @param right 右范围。
 * @returns 是否相同。
 */
export function sameEntityScope(left: MemoryScope, right: MemoryScope): boolean {
  return left.kind === right.kind && (left.kind === 'personal' || (right.kind !== 'personal' && left.key === right.key))
}
/** 为审核表单预选新建实体或唯一同名同类型对象，歧义名称保持独立。
 * @param suggestions 已由 Host 核对准确来源的命名对象。
 * @param entities 当前实体快照。
 * @param scope 审核草稿的适用范围。
 * @returns 用户可调整、包含观察修订的选择。
 */
export function suggestedEntitySelections(suggestions: readonly MemoryEntitySuggestion[], entities: readonly MemoryEntity[],
  scope: MemoryScope): MemoryEntitySelection[] {
  return suggestions.map((suggestion) => {
    const matches = entities.filter(entity => !entity.removed && entity.mergedInto === undefined &&
      entity.type === suggestion.type && sameEntityScope(entity.scope, scope) &&
      entity.name.normalize('NFKC').trim().toLowerCase() === suggestion.name.normalize('NFKC').trim().toLowerCase())
    const entity = matches.length === 1 ? matches[0] : undefined
    return entity === undefined ? { key: suggestion.key } : { key: suggestion.key, entityId: entity.id, ifRevision: entity.revision ?? 1 }
  })
}
/** 同名对象的选择名称始终包含类型及说明。
 * @param entity 当前实体。
 * @param t 文案读取。
 * @returns 可区分的名称。
 */
export function entityChoiceLabel(entity: MemoryEntity, t: TranslateNS<'atlas.memory'>): string {
  return [entity.name, t(`entity.type.${entity.type ?? 'unclassified'}`), entity.description].filter(Boolean).join(' · ')
}
/** 将已保存时刻转为本地表单值。
 * @param value 毫秒时刻。
 * @returns 无时区后缀的本地时间或空值。
 */
export function localDateTime(value: number | null | undefined): string {
  if (value == null) return ''
  const date = new Date(value)
  const pad = (part: number): string => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
