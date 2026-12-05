/** 搜索当前范围的实体与关系证据，不改变图谱拓扑。 @module */
import type { AtlasEntityId, MemoryGraphSnapshot, MemoryEntityType } from '@deepseek-ai/dsh-atlas-memory/types'
import { relationKey } from './graph-model.ts'

/** 可定位的实体或关系结果。 */
export type GraphMatch = { kind: 'entity'; id: AtlasEntityId; type: MemoryEntityType; label: string } |
  { kind: 'relation'; key: string; from: AtlasEntityId; to: AtlasEntityId; label: string }

/**
 * 在当前可信投影中按名称、别名、关系及其记忆正文检索。
 * @param graph 当前范围及修订的投影。
 * @param query 用户输入。
 * @returns 完整命中列表；展示层可限制下拉条数。
 */
export function searchGraph(graph: MemoryGraphSnapshot | null, query: string): GraphMatch[] {
  const term = query.trim().toLocaleLowerCase()
  if (graph === null || term === '') return []
  const names = new Map(graph.entities.map(entity => [entity.id, entity.name]))
  const entries = new Map(graph.entries.map(entry => [entry.id, entry]))
  const entities: GraphMatch[] = graph.entities.filter(entity => [entity.name, ...entity.aliases]
    .some(value => value.toLocaleLowerCase().includes(term))).map(entity => ({ kind: 'entity', id: entity.id, type: entity.type ?? 'unclassified', label: entity.name }))
  const relations: GraphMatch[] = graph.relations.filter((row) => {
    const entry = entries.get(row.memoryId)
    return [row.label, entry?.title ?? '', entry?.text ?? ''].some(value => value.toLocaleLowerCase().includes(term))
  }).map(row => ({ kind: 'relation', key: relationKey(row), from: row.from, to: row.to,
    label: `${names.get(row.from) ?? row.from} → ${row.label} → ${names.get(row.to) ?? row.to}` }))
  return [...entities, ...relations]
}
