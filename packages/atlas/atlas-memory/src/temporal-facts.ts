/** 已确认事实的有效时间和记录时间均从同一次持久事务读取。 @module */
import type { AtlasMemoryId, MemoryEntry, MemoryFactObservation, MemoryRelation, MemorySnapshot, MemoryTimeQuery } from './types.ts'
import { isActiveMemory, isDatedFact, memoryPeriodsOverlap, sameMemoryScope } from './entry-state.ts'
import { isExcludedMemorySource } from './source-permissions.ts'

function relationIndex(relations: readonly MemoryRelation[]): Map<AtlasMemoryId, MemoryRelation[]> {
  const index = new Map<AtlasMemoryId, MemoryRelation[]>()
  for (const relation of relations) {
    const list = index.get(relation.memoryId)
    if (list === undefined) index.set(relation.memoryId, [relation])
    else list.push(relation)
  }
  return index
}

function evidence(entry: MemoryEntry, relations: readonly MemoryRelation[]) {
  const { title, text, source, validFrom, validUntil, version, revision, entities } = entry
  return { title, text, source, validFrom, validUntil, version, revision, entities,
    relations: relations.filter(relation => (relation.revision ?? 1) === revision) }
}

/** 在事实变化和证据关系变化时保存旧视图。范围变更和遗忘会切断旧视图的访问。
 * @param before 上次已提交状态。
 * @param after 本次待提交状态。
 * @param now 本次事务的时钟。
 */
export function recordFactObservations(before: MemorySnapshot, after: MemorySnapshot, now: number): void {
  const earlier = new Map(before.entries.map(entry => [entry.id, entry]))
  const priorRelations = relationIndex(before.relations)
  const nextRelations = relationIndex(after.relations)
  const recordedAt = before.entries.reduce((at, entry) => Math.max(at, (entry.recordedFrom ?? -1) + 1,
    (entry.observations?.at(-1)?.recordedUntil ?? -1) + 1), now)
  for (const entry of after.entries) {
    if (entry.kind !== 'fact') continue
    const old = earlier.get(entry.id)
    const fact = entry.fact
    if (fact !== undefined && (entry.status === 'forgotten' || !entry.text.includes(fact.value) ||
      !after.entities.some(entity => entity.id === fact.subjectId && !entity.removed && sameMemoryScope(entity.scope, entry.scope)))) {
      delete entry.fact
    }
    if (entry.status === 'forgotten' || old !== undefined && !sameMemoryScope(old.scope, entry.scope)) {
      delete entry.recordedFrom; delete entry.observations
    }
    if (entry.status === 'forgotten') continue
    const available = entry.enabled && entry.status === 'confirmed'
    if (old?.recordedFrom === undefined || !sameMemoryScope(old.scope, entry.scope)) {
      if (available) entry.recordedFrom = recordedAt
      continue
    }
    const previous = evidence(old, priorRelations.get(entry.id) ?? [])
    const next = evidence(entry, nextRelations.get(entry.id) ?? [])
    if (available && JSON.stringify(previous) === JSON.stringify(next)) continue
    const observation: MemoryFactObservation = { ...previous, recordedFrom: old.recordedFrom, recordedUntil: recordedAt }
    ;(entry.observations ??= []).push(observation)
    if (available) entry.recordedFrom = recordedAt
    else delete entry.recordedFrom
  }
}

/** 返回对查询时点可见的事实、有效区间和当时已记录的关系。
 * @param state 当前授权快照。
 * @param query 事实时间及可选的证据截止时间。
 * @param allowed 按当前授权范围过滤。
 * @returns 每条事实最多一个可见版本。
 */
export function projectTemporalFacts(state: MemorySnapshot, query: MemoryTimeQuery, allowed: (entry: MemoryEntry) => boolean): {
  entries: MemoryEntry[]
  relations: MemoryRelation[]
} {
  const at = query.asOf ?? query.knownAt ?? Date.now()
  const entries: MemoryEntry[] = []
  const relations: MemoryRelation[] = []
  const links = relationIndex(state.relations)
  for (const entry of state.entries) {
    if (!entry.enabled || entry.status !== 'confirmed' || !allowed(entry)) continue
    let version = entry
    let evidenceRelations = links.get(entry.id) ?? []
    if (query.knownAt !== undefined && (entry.recordedFrom === undefined || entry.recordedFrom > query.knownAt)) {
      const knownAt = query.knownAt
      const previous = entry.observations?.findLast(value => value.recordedFrom <= knownAt && knownAt < value.recordedUntil)
      if (previous === undefined) continue
      const { relations: earlierRelations, recordedUntil: _recordedUntil, ...earlier } = previous
      // JSON 会省略未设置的时点。旧视图必须恢复自己的有效期边界。
      version = { ...entry, ...earlier, validFrom: earlier.validFrom, validUntil: earlier.validUntil }
      evidenceRelations = earlierRelations
    }
    if (!isDatedFact(version) && version.seriesId === undefined) continue
    if (query.until === undefined ? !isActiveMemory(version, at) :
      !memoryPeriodsOverlap(version, { validFrom: at, validUntil: query.until })) continue
    if (version.source.refs?.some(ref => state.governance !== undefined && isExcludedMemorySource(state.governance, ref, 'explicit'))) continue
    const { observations: _observations, history: _history, ...visible } = version
    entries.push({ ...visible, history: [] })
    relations.push(...evidenceRelations)
  }
  return { entries, relations }
}
