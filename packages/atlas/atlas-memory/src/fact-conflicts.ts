/** 按确切的主体、属性、范围和重叠时段判断事实冲突。 @module */
import type { AtlasEntityId, MemoryEntry, MemoryFactClaim, MemoryFactIdentity, MemoryScope, MemorySnapshot } from './types.ts'
import { memoryPeriodsOverlap, sameMemoryScope } from './entry-state.ts'

const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

function canonicalFactSubject(state: MemorySnapshot, scope: MemoryScope, id: AtlasEntityId): AtlasEntityId | undefined {
  const visited = new Set<AtlasEntityId>()
  let current = id
  while (!visited.has(current)) {
    visited.add(current)
    const entity = state.entities.find(candidate =>
      candidate.id === current && !candidate.removed && sameMemoryScope(candidate.scope, scope))
    if (entity === undefined) return undefined
    if (entity.mergedInto === undefined) return entity.id
    current = entity.mergedInto
  }
  return undefined
}

/** 从同范围唯一实体绑定事实主体。
 * @param state 可见目录。
 * @param scope 事实的授权范围。
 * @param claim 来源支持的主体、属性和值。
 * @returns 同名主体不唯一时保持待确认。
 */
export function bindMemoryClaim(state: MemorySnapshot, scope: MemoryScope, claim: MemoryFactClaim): MemoryFactIdentity | undefined {
  const name = normalize(claim.subject)
  const matches = new Set(state.entities.filter(entity => !entity.removed && sameMemoryScope(entity.scope, scope) &&
    [entity.name, ...entity.aliases].some(value => normalize(value) === name))
    .map(entity => canonicalFactSubject(state, scope, entity.id)).filter(id => id !== undefined))
  const subjectId = matches.size === 1 ? matches.values().next().value : undefined
  return subjectId === undefined ? undefined : { subjectId, property: normalize(claim.property),
    value: claim.value, multiple: claim.multiple }
}

/** 已有显式关系可为未结构化的旧事实提供主体和属性。
 * @param state 可见目录和已确认关系。
 * @param entry 现有事实。
 * @param proposed 待审核事实身份。
 * @returns 同一属性的现有值，或无法确定时为空。
 */
export function comparableMemoryFact(state: MemorySnapshot, entry: MemoryEntry,
  proposed: MemoryFactIdentity): MemoryFactIdentity | undefined {
  if (entry.fact !== undefined) {
    const subjectId = canonicalFactSubject(state, entry.scope, entry.fact.subjectId)
    return subjectId === undefined ? undefined : { ...entry.fact, subjectId }
  }
  const edges = state.relations.filter(edge => edge.memoryId === entry.id && (edge.revision ?? 1) === entry.revision &&
    canonicalFactSubject(state, entry.scope, edge.from) === proposed.subjectId && normalize(edge.label) === proposed.property)
  const target = edges.length === 1 ? state.entities.find(entity => entity.id === edges[0]?.to &&
    !entity.removed && entity.mergedInto === undefined && sameMemoryScope(entity.scope, entry.scope)) : undefined
  return target === undefined ? undefined : { ...proposed, value: target.name }
}

/** 判断已确认的事实能否复用同一实体、属性和值。
 * @param state 当前目录和合并映射。
 * @param entry 可能已有的事实。
 * @param proposed 新事实身份。
 * @returns 确切值一致时允许有依据补证。
 */
export function sameMemoryFactValue(state: MemorySnapshot, entry: MemoryEntry, proposed: MemoryFactIdentity): boolean {
  const existing = comparableMemoryFact(state, entry, proposed)
  return existing !== undefined && existing.subjectId === proposed.subjectId && existing.property === proposed.property &&
    existing.multiple === proposed.multiple && normalize(existing.value) === normalize(proposed.value)
}

/** 返回需要人工处理的重叠冲突，等值和明确可多值的属性可共存。
 * @param state 可见目录和关系。
 * @param scope 当前项目、会话或个人范围。
 * @param fact 要写入的结构化事实。
 * @param period 新事实拟生效的区间。
 * @returns 当前存在冲突的事实及其确切版本。
 */
export function conflictingMemoryFacts(state: MemorySnapshot, scope: MemoryScope, fact: MemoryFactIdentity,
  period: Pick<MemoryEntry, 'validFrom' | 'validUntil'>): MemoryEntry[] {
  return state.entries.filter((entry) => {
    if (entry.kind !== 'fact' || !entry.enabled || entry.status !== 'confirmed' || !sameMemoryScope(entry.scope, scope) ||
      !memoryPeriodsOverlap(entry, period)) return false
    const other = comparableMemoryFact(state, entry, fact)
    return other !== undefined && other.subjectId === fact.subjectId && other.property === fact.property &&
      !(other.multiple && fact.multiple) && normalize(other.value) !== normalize(fact.value)
  })
}
