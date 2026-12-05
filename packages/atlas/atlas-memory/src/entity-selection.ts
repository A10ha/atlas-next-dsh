/** 根据同范围的确切名称准备可审阅的实体关联。 @module */
import type { MemoryEntity, MemoryEntitySelection, MemoryEntitySuggestion, MemoryScope } from './types.ts'

/** 唯一同名同类型对象默认复用，歧义对象保持独立，不合并身份。
 * @param suggestions 已经原文核对的命名对象。
 * @param entities 当前实体快照。
 * @param scope 知识的确切范围。
 * @returns 创建或带当前修订的关联选择，用户可在提交前取消。
 */
export function suggestedEntitySelections(suggestions: readonly MemoryEntitySuggestion[], entities: readonly MemoryEntity[],
  scope: MemoryScope): MemoryEntitySelection[] {
  const normalize = (name: string): string => name.normalize('NFKC').trim().toLowerCase()
  return suggestions.map((suggestion) => {
    const matches = entities.filter(entity => !entity.removed && entity.mergedInto === undefined &&
      entity.type === suggestion.type && entity.scope.kind === scope.kind &&
      (scope.kind === 'personal' || entity.scope.kind !== 'personal' && scope.key === entity.scope.key) &&
      normalize(entity.name) === normalize(suggestion.name))
    const entity = matches.length === 1 ? matches[0] : undefined
    return entity === undefined ? { key: suggestion.key } :
      { key: suggestion.key, entityId: entity.id, ifRevision: entity.revision ?? 1 }
  })
}
