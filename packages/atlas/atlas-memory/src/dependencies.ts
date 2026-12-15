/** 知识修订、范围变化与遗忘的支撑失效。 @module */
import type { AtlasMemoryId, MemorySnapshot } from './types.ts'
/** 只保留仍由相同知识版本支撑的名称和别名，旧手动实体独立保留。
 * @param state 单次原子提交的可变副本。
 * @param changedId 已修订或遗忘的知识。
 */
export function invalidateMemoryDependencies(state: MemorySnapshot, changedId: AtlasMemoryId): void {
  state.relations = state.relations.filter(relation => relation.memoryId !== changedId)
  if (state.knowledgeLinks !== undefined) state.knowledgeLinks = state.knowledgeLinks.flatMap((link) => {
    if ([link.from, link.to].some(endpoint => endpoint.kind === 'method' && endpoint.id === changedId)) return []
    const evidence = link.evidence.filter(item => item.memoryId !== changedId)
    return evidence.length === 0 ? [] : evidence.length === link.evidence.length ? [link] :
      [{ ...link, evidence, revision: link.revision + 1 }]
  })
  const changed = state.entries.find(entry => entry.id === changedId)
  if (changed !== undefined) changed.entities = []
  for (const entity of state.entities) {
    if (entity.evidence === undefined) continue
    const previous = JSON.stringify({ aliases: entity.aliases, type: entity.type,
      description: entity.description, evidence: entity.evidence })
    entity.evidence = entity.evidence.filter(source => source.memoryId !== changedId
      && state.entries.some(entry => entry.id === source.memoryId &&
      entry.status !== 'forgotten' && entry.revision === source.revision))
    if (entity.removed) continue
    entity.aliases = [...new Set([...(entity.independent?.aliases ?? []), ...entity.evidence.flatMap(source => source.aliases)])]
    entity.type = entity.independent?.type ?? entity.evidence.findLast(source => source.type !== undefined)?.type ?? 'unclassified'
    entity.description = entity.independent?.description ??
      entity.evidence.findLast(source => source.description !== undefined)?.description ?? ''
    if (previous !== JSON.stringify({ aliases: entity.aliases, type: entity.type,
      description: entity.description, evidence: entity.evidence })) {
      entity.revision = (entity.revision ?? 1) + 1
    }
  }
  state.entities = state.entities.filter(entity => entity.removed || entity.evidence === undefined || entity.independent?.name === true ||
    entity.evidence.some(source => source.name))
  for (const entity of state.entities) if (!entity.removed && entity.mergedInto !== undefined &&
    !state.entities.some(target => target.id === entity.mergedInto && !target.removed)) {
    delete entity.mergedInto
    entity.revision = (entity.revision ?? 1) + 1
  }
  const ids = new Set(state.entities.filter(entity => !entity.removed).map(entity => entity.id))
  for (const entry of state.entries) entry.entities = entry.entities.filter(id => ids.has(id))
  state.relations = state.relations.filter(relation => ids.has(relation.from) && ids.has(relation.to))
}
