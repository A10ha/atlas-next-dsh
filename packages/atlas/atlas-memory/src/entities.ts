/** 实体身份、来源支撑、管理提交与同范围查询。 @module */
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AtlasEntityId, MemoryEntity, MemoryEntry, MemoryResult, MemoryScope, MemorySnapshot } from './types.ts'
import type { MemoryEntityCommand, MemoryEntityCreateRequest, MemoryEntityPage, MemoryEntityQuery,
  MemoryEntitySelection, MemoryEntitySuggestion } from './entity-types.ts'
import { isActiveMemory } from './entry-state.ts'
import { projectTemporalFacts } from './temporal-facts.ts'
import { invalidateMemoryDependencies } from './dependencies.ts'

function sameScope(left: MemoryScope, right: MemoryScope): boolean {
  return left.kind === right.kind && (left.kind === 'personal' || right.kind !== 'personal' && left.key === right.key)
}
function validScope(scope: MemoryScope): boolean {
  return scope.kind !== 'project' || isAbsolute(scope.key) && resolve(scope.key) === scope.key
}
function fail(code: 'invalid' | 'not-found' | 'conflict'): MemoryResult<never> { return { ok: false, code } }
function ok<T>(value: T): MemoryResult<T> { return { ok: true, value } }
function nextRevision(entity: MemoryEntity): void { entity.revision = (entity.revision ?? 1) + 1 }

function entityLookup(state: MemorySnapshot): {
  entities: Map<AtlasEntityId, MemoryEntity>
  resolve(id: AtlasEntityId): AtlasEntityId | undefined
} {
  const entities = new Map(state.entities.map(entity => [entity.id, entity]))
  const resolved = new Map<AtlasEntityId, AtlasEntityId | undefined>()
  return { entities, resolve(id) {
    if (resolved.has(id)) return resolved.get(id)
    const seen = new Set<AtlasEntityId>()
    let entity = entities.get(id)
    let canonical: AtlasEntityId | undefined
    while (entity !== undefined && !entity.removed && !seen.has(entity.id)) {
      if (resolved.has(entity.id)) { canonical = resolved.get(entity.id); break }
      seen.add(entity.id)
      if (entity.mergedInto === undefined) { canonical = entity.id; break }
      const target = entities.get(entity.mergedInto)
      if (target === undefined || !sameScope(entity.scope, target.scope)) break
      entity = target
    }
    for (const reference of seen) resolved.set(reference, canonical)
    resolved.set(id, canonical)
    return canonical
  } }
}

/** 解析当前实体身份，缺失、移除、循环或跨范围映射均不可读取。
 * @param state 当前权威快照。
 * @param id 原始实体身份。
 * @returns 当前规范身份；不可读取时为空。
 */
export function resolveMemoryEntityId(state: MemorySnapshot, id: AtlasEntityId): AtlasEntityId | undefined {
  return entityLookup(state).resolve(id)
}

/** 一次性解析完整快照的实体身份，供批量检索复用而不反复扫描数组。
 * @param state 本次读取的权威快照，调用期间不得修改。
 * @returns 可读取原身份到规范身份的映射；不可读取对象不包含在内。
 */
export function resolveMemoryEntityIds(state: MemorySnapshot): ReadonlyMap<AtlasEntityId, AtlasEntityId> {
  const lookup = entityLookup(state)
  const ids = new Map<AtlasEntityId, AtlasEntityId>()
  for (const entity of state.entities) {
    const canonical = lookup.resolve(entity.id)
    if (canonical !== undefined) ids.set(entity.id, canonical)
  }
  return ids
}

/** 返回同范围的只读实体投影，合并来源名称仅作为规范对象的派生别名。
 * @param state 当前权威快照。
 * @param scope 确切范围。
 * @param includeMerged 是否额外包含已合并原对象供管理。
 * @returns 不含已移除或无效映射的实体副本。
 */
export function projectMemoryEntities(state: MemorySnapshot, scope: MemoryScope, includeMerged = false): MemoryEntity[] {
  const lookup = entityLookup(state)
  const mergedAliases = new Map<AtlasEntityId, Set<string>>()
  for (const source of state.entities) {
    const canonical = lookup.resolve(source.id)
    if (canonical === undefined) continue
    let aliases = mergedAliases.get(canonical)
    if (aliases === undefined) { aliases = new Set(); mergedAliases.set(canonical, aliases) }
    if (canonical !== source.id) aliases.add(source.name)
    for (const alias of source.aliases) aliases.add(alias)
  }
  return state.entities.filter(entity => sameScope(entity.scope, scope) && !entity.removed &&
    lookup.resolve(entity.id) !== undefined && (includeMerged || entity.mergedInto === undefined)).map((entity) => {
    const aliases = entity.mergedInto === undefined ? mergedAliases.get(entity.id) as Set<string> : new Set(entity.aliases)
    aliases.delete(entity.name)
    return structuredClone({ ...entity, aliases: [...aliases], type: entity.type ?? 'unclassified', revision: entity.revision ?? 1 })
  })
}

function relationEntities(lookup: ReturnType<typeof entityLookup>, relation: MemorySnapshot['relations'][number],
  entry: MemoryEntry): [AtlasEntityId, AtlasEntityId] | undefined {
  if ((relation.revision ?? 1) !== entry.revision) return undefined
  const fromId = lookup.resolve(relation.from); const toId = lookup.resolve(relation.to)
  const from = fromId === undefined ? undefined : lookup.entities.get(fromId)
  const to = toId === undefined ? undefined : lookup.entities.get(toId)
  return from !== undefined && to !== undefined && sameScope(from.scope, entry.scope) && sameScope(to.scope, entry.scope)
    ? [from.id, to.id] : undefined
}

/** 取得完整遗忘影响集合，包含候选、停用及撤回记录，排除已遗忘及过期关系版本。
 * @param state 当前权威快照。
 * @param id 已选实体或其合并来源。
 * @returns 同范围关联的当前记录引用，不复制正文。
 */
export function entityRelatedEntries(state: MemorySnapshot, id: AtlasEntityId): MemoryEntry[] {
  const lookup = entityLookup(state)
  const canonical = lookup.resolve(id)
  const entity = canonical === undefined ? undefined : lookup.entities.get(canonical)
  if (entity === undefined) return []
  const entries = state.entries.filter(entry => entry.status !== 'forgotten' && sameScope(entry.scope, entity.scope))
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  const related = new Set(entries.filter(entry => entry.entities.some(reference => lookup.resolve(reference) === canonical))
    .map(entry => entry.id))
  for (const relation of state.relations) {
    const entry = byId.get(relation.memoryId)
    const ids = entry === undefined ? undefined : relationEntities(lookup, relation, entry)
    if (ids?.includes(entity.id)) related.add(relation.memoryId)
  }
  return entries.filter(entry => related.has(entry.id))
}

/** 在完整集合中筛选名称、别名、类型与说明后分页，数量只统计当前活动知识。
 * @param state 当前权威快照。
 * @param request 已解析的查询。
 * @param limits 部署规定的默认及最大页长。
 * @returns 同一领域修订的分页值，范围或页长不合法时拒绝。
 */
export function queryMemoryEntities(state: MemorySnapshot, request: MemoryEntityQuery,
  limits: { defaultLimit: number; maxLimit: number }): MemoryResult<MemoryEntityPage> {
  const limit = request.limit ?? limits.defaultLimit; const offset = request.offset ?? 0
  if (!validScope(request.scope) || limit > limits.maxLimit) return fail('invalid')
  const term = request.query?.normalize('NFKC').trim().toLocaleLowerCase() ?? ''
  const entities = projectMemoryEntities(state, request.scope, request.includeMerged).filter(entity =>
    (request.type === undefined || entity.type === request.type) && (term === '' ||
      [entity.name, ...entity.aliases, entity.description ?? ''].some(value => value.normalize('NFKC').toLocaleLowerCase().includes(term))))
    .toSorted((left, right) => left.name.localeCompare(right.name, 'zh-CN') || left.id.localeCompare(right.id))
  const lookup = entityLookup(state)
  const historical = request.asOf !== undefined || request.knownAt !== undefined
  const allowed = (entry: MemoryEntry) => sameScope(entry.scope, request.scope)
  const selected = historical ? projectTemporalFacts(state, request, allowed) : {
    entries: state.entries.filter(entry => allowed(entry) && isActiveMemory(entry)), relations: state.relations,
  }
  const entries = new Map(selected.entries.map(entry => [entry.id, entry]))
  const memoryIds = new Map<AtlasEntityId, Set<MemoryEntry['id']>>()
  const relationCounts = new Map<AtlasEntityId, number>()
  const remember = (id: AtlasEntityId, entry: MemoryEntry): void => {
    let ids = memoryIds.get(id)
    if (ids === undefined) { ids = new Set(); memoryIds.set(id, ids) }
    ids.add(entry.id)
  }
  for (const entry of entries.values()) for (const reference of entry.entities) {
    const canonical = lookup.resolve(reference)
    const entity = canonical === undefined ? undefined : lookup.entities.get(canonical)
    if (canonical !== undefined && entity !== undefined && sameScope(entity.scope, entry.scope)) remember(canonical, entry)
  }
  for (const relation of selected.relations) {
    const entry = entries.get(relation.memoryId)
    if (entry === undefined) continue
    const endpoints = relationEntities(lookup, relation, entry)
    if (endpoints === undefined) continue
    for (const id of new Set(endpoints)) {
      remember(id, entry); relationCounts.set(id, (relationCounts.get(id) ?? 0) + 1)
    }
  }
  const visible = historical ? entities.filter(entity => memoryIds.has(lookup.resolve(entity.id) ?? entity.id)) : entities
  const items = visible.slice(offset, offset + limit).map((entity) => {
    const canonical = lookup.resolve(entity.id) as AtlasEntityId
    return { entity, memoryCount: memoryIds.get(canonical)?.size ?? 0, relationCount: relationCounts.get(canonical) ?? 0 }
  })
  return ok({ revision: state.revision, scope: request.scope, items, offset, limit, total: visible.length,
    hasMore: offset + items.length < visible.length })
}

/** 在调用方原子事务中新增实体；同名对象保持独立，重复稳定 ID 只接受相同创建值。
 * @param state 可变事务副本。
 * @param request 已解析的新增载荷。
 * @returns 创建或幂等读回的实体，身份冲突或无效支撑时拒绝。
 */
export function createMemoryEntity(state: MemorySnapshot, request: MemoryEntityCreateRequest): MemoryResult<MemoryEntity> {
  if (!validScope(request.scope)) return fail('invalid')
  const support = request.support
  if (support !== undefined && !state.entries.some(entry => entry.id === support.memoryId && entry.revision === support.revision &&
    entry.status !== 'forgotten' && sameScope(entry.scope, request.scope))) return fail('invalid')
  const aliases = [...new Set(request.aliases)]
  const existing = request.id === undefined ? undefined : state.entities.find(entity => entity.id === request.id)
  if (existing !== undefined) return !existing.removed && existing.mergedInto === undefined && sameScope(existing.scope, request.scope) &&
    existing.name === request.name && (existing.type ?? 'unclassified') === (request.type ?? 'unclassified') &&
    (existing.description ?? '') === (request.description ?? '') && JSON.stringify(existing.aliases) === JSON.stringify(aliases) &&
    (support === undefined ? existing.evidence === undefined || existing.independent?.name === true :
      existing.evidence?.some(value => value.memoryId === support.memoryId && value.revision === support.revision))
    ? ok(existing) : fail('conflict')
  const entity: MemoryEntity = { id: request.id ?? brandString<AtlasEntityId>(randomUUID()), name: request.name, aliases,
    scope: request.scope, type: request.type ?? 'unclassified', description: request.description ?? '', revision: 1,
    ...(support === undefined ? { independent: { name: true, aliases,
      type: request.type ?? 'unclassified', description: request.description ?? '' } } :
      { independent: { name: false, aliases: [] }, evidence: [{ ...support, name: true, aliases,
        type: request.type ?? 'unclassified', description: request.description ?? '' }] }) }
  state.entities.push(entity)
  return ok(entity)
}

/** 在调用方原子事务中处理管理操作，遗忘回调由知识领域持有。
 * @param state 可变事务副本，失败结果不得提交。
 * @param command 已经 memoryEntityCommandSchema 解码的管理载荷。
 * @param operations 遗忘知识及来源排除的事务操作。
 * @returns 是否发生写入，版本和完整影响集合不匹配时拒绝。
 */
export function applyEntityCommand(state: MemorySnapshot, command: MemoryEntityCommand,
  operations: { forget(state: MemorySnapshot, entry: MemoryEntry): void }): MemoryResult<boolean> {
  if (command.action === 'references') {
    const entry = state.entries.find(value => value.id === command.memoryId && value.status !== 'forgotten')
    if (entry === undefined) return fail('not-found')
    if (entry.version !== command.ifVersion) return fail('conflict')
    const ids = [...new Set(command.entities)]
    const lookup = entityLookup(state)
    const selected: MemoryEntity[] = []
    for (const id of ids) {
      const target = lookup.resolve(id)
      const entity = lookup.entities.get(id)
      if (target === undefined || entity === undefined || !sameScope(entity.scope, entry.scope)) return fail('invalid')
      selected.push(structuredClone(entity))
    }
    const rebound = rebindMemoryEntities(state, entry, selected)
    if (!rebound.ok) return rebound
    entry.entities = ids; entry.version = randomUUID(); entry.updatedAt = Date.now()
    return ok(true)
  }
  const entity = state.entities.find(value => value.id === command.id && !value.removed)
  if (entity === undefined) return fail('not-found')
  if ((entity.revision ?? 1) !== command.ifRevision) return fail('conflict')
  switch (command.action) {
    case 'revise':
      if (entity.mergedInto !== undefined) return fail('invalid')
      entity.name = command.name; entity.type = command.type; entity.aliases = [...new Set(command.aliases)]
      entity.description = command.description
      entity.independent = { name: true, aliases: [...entity.aliases], type: command.type, description: command.description }
      nextRevision(entity); return ok(true)
    case 'merge': {
      const target = state.entities.find(value => value.id === command.targetId && !value.removed)
      if (target === undefined) return fail('not-found')
      if ((target.revision ?? 1) !== command.ifTargetRevision) return fail('conflict')
      if (target.id === entity.id || target.mergedInto !== undefined || entity.mergedInto !== undefined ||
        !sameScope(entity.scope, target.scope) || state.entities.some(value => !value.removed && value.mergedInto === entity.id)) {
        return fail('invalid')
      }
      entity.mergedInto = target.id; nextRevision(entity); nextRevision(target); return ok(true)
    }
    case 'undo-merge': {
      if (entity.mergedInto === undefined) return fail('invalid')
      const target = state.entities.find(value => value.id === entity.mergedInto)
      delete entity.mergedInto; nextRevision(entity)
      if (target !== undefined) nextRevision(target)
      return ok(true)
    }
    case 'remove': {
      if (entity.mergedInto !== undefined) return fail('invalid')
      const resolved = resolveMemoryEntityIds(state)
      const ids = new Set(state.entities.filter(value => resolved.get(value.id) === entity.id).map(value => value.id))
      for (const member of state.entities) if (ids.has(member.id)) { member.removed = true; nextRevision(member) }
      for (const entry of state.entries) if (entry.entities.some(id => ids.has(id))) {
        entry.entities = entry.entities.filter(id => !ids.has(id)); entry.version = randomUUID(); entry.updatedAt = Date.now()
      }
      state.relations = state.relations.filter(relation => !ids.has(relation.from) && !ids.has(relation.to))
      return ok(true)
    }
    case 'forget-related': {
      if (entity.mergedInto !== undefined) return fail('invalid')
      const entries = entityRelatedEntries(state, entity.id)
      if (new Set(command.memories.map(value => value.id)).size !== command.memories.length || command.memories.length !== entries.length ||
        entries.some(entry => !command.memories.some(value => value.id === entry.id && value.version === entry.version))) {
        return fail('conflict')
      }
      const resolved = resolveMemoryEntityIds(state)
      const members = state.entities.filter(value => resolved.get(value.id) === entity.id)
      const ids = new Set(members.map(value => value.id))
      for (const entry of entries) { operations.forget(state, entry); invalidateMemoryDependencies(state, entry.id) }
      for (const member of members) {
        member.name = ''; member.aliases = []; member.description = ''; member.type = 'unclassified'; member.removed = true
        delete member.independent; member.evidence = []; delete member.mergedInto; nextRevision(member)
        if (!state.entities.some(value => value.id === member.id)) state.entities.push(member)
      }
      for (const entry of state.entries) entry.entities = entry.entities.filter(id => !ids.has(id))
      state.relations = state.relations.filter(relation => !ids.has(relation.from) && !ids.has(relation.to))
      return ok(true)
    }
  }
}

function attachSupport(entity: MemoryEntity, entry: MemoryEntry, aliases: string[], type = entity.type): void {
  if (entity.independent === undefined && entity.evidence === undefined) {
    entity.independent = { name: true, aliases: [...entity.aliases], type: entity.type, description: entity.description }
  }
  entity.evidence ??= []
  const support = entity.evidence.find(value => value.memoryId === entry.id && value.revision === entry.revision)
  if (support === undefined) entity.evidence.push({ memoryId: entry.id, revision: entry.revision, name: true, aliases,
    ...(type === undefined ? {} : { type }) })
  else { support.name = true; support.aliases = [...new Set([...support.aliases, ...aliases])] }
  entity.aliases = [...new Set([...entity.aliases, ...aliases])]
  nextRevision(entity)
}

/** 为接受的提案应用用户选中的实体建议，未选择建议保持不绑定。
 * @param state 可变事务副本，失败结果不得提交。
 * @param entry 本次提交的当前知识。
 * @param suggestions 已通过准确引用验证的来源建议。
 * @param selections 用户选择创建或已核对版本的现有对象。
 * @returns 是否建立引用；缺少建议、来源或目标修订时拒绝。
 */
export function applyMemoryEntitySuggestions(state: MemorySnapshot, entry: MemoryEntry, suggestions: readonly MemoryEntitySuggestion[],
  selections: readonly MemoryEntitySelection[]): MemoryResult<boolean> {
  if (selections.length === 0) return ok(false)
  if (new Set(selections.map(value => value.key)).size !== selections.length ||
    new Set(suggestions.map(value => value.key)).size !== suggestions.length) return fail('invalid')
  const selected: { suggestion: MemoryEntitySuggestion; existing: MemoryEntity | undefined }[] = []
  for (const selection of selections) {
    const suggestion = suggestions.find(value => value.key === selection.key)
    if (suggestion === undefined || !entry.source.refs?.some(ref => ref.id === suggestion.sourceId) ||
      !entry.source.text.includes(suggestion.quote)) return fail('invalid')
    const existing = selection.entityId === undefined ? undefined : state.entities.find(value => value.id === selection.entityId)
    if (selection.entityId !== undefined && (existing === undefined || existing.removed || existing.mergedInto !== undefined ||
      !sameScope(existing.scope, entry.scope))) return fail('invalid')
    if (existing !== undefined && (existing.revision ?? 1) !== selection.ifRevision) return fail('conflict')
    selected.push({ suggestion, existing })
  }
  for (const { suggestion, existing } of selected) {
    let entity = existing
    if (entity === undefined) {
      const result = createMemoryEntity(state, { name: suggestion.name, type: suggestion.type, aliases: suggestion.aliases,
        description: suggestion.description, scope: entry.scope, support: { memoryId: entry.id, revision: entry.revision } })
      if (!result.ok) return result
      entity = result.value
    } else attachSupport(entity, entry, suggestion.aliases)
    if (!entry.entities.includes(entity.id)) entry.entities.push(entity.id)
  }
  return ok(selected.length > 0)
}

/** 为明确引用的对象建立当前来源支撑，不恢复旧描述及未出现的别名；合并原身份保持映射。
 * @param state 人工绑定或已失效旧来源的可变事务副本。
 * @param entry 当前知识。
 * @param previousSelectedEntities Host 已核对并复制的原始选中对象。
 * @param previousCanonicalEntities 失效前复制的规范对象，仅支撑映射恢复，不新增规范引用。
 * @returns 是否重绑；成功时全部选中身份已存在并具有写后修订；身份冲突或范围不匹配时拒绝。
 */
export function rebindMemoryEntities(state: MemorySnapshot, entry: MemoryEntry,
  previousSelectedEntities: readonly MemoryEntity[], previousCanonicalEntities: readonly MemoryEntity[] = []): MemoryResult<boolean> {
  const selected = new Map(previousSelectedEntities.map(entity => [entity.id, entity]))
  const canonicals = new Map(previousCanonicalEntities.map(entity => [entity.id, entity]))
  const previousEntities = new Map(selected)
  const targets: { previous: MemoryEntity; current: MemoryEntity | undefined }[] = []
  const lookup = entityLookup(state)
  for (const previous of selected.values()) if (previous.mergedInto !== undefined) {
    const canonical = selected.get(previous.mergedInto) ?? canonicals.get(previous.mergedInto) ?? lookup.entities.get(previous.mergedInto)
    if (canonical === undefined || canonical.mergedInto !== undefined || canonical.removed ||
      !sameScope(canonical.scope, entry.scope)) return fail('conflict')
    previousEntities.set(canonical.id, canonical)
  }
  for (const previous of previousEntities.values()) {
    if (previous.removed || !sameScope(previous.scope, entry.scope)) return fail('invalid')
    const current = lookup.entities.get(previous.id)
    const detachedByInvalidation = current?.mergedInto === undefined && previous.mergedInto !== undefined &&
      !lookup.entities.has(previous.mergedInto) && previousEntities.has(previous.mergedInto)
    if (current !== undefined && (current.removed ||
      current.mergedInto !== previous.mergedInto && !detachedByInvalidation ||
      !sameScope(current.scope, entry.scope))) return fail('conflict')
    targets.push({ previous, current })
  }
  for (const { previous, current } of targets.toSorted((left, right) =>
    Number(left.previous.mergedInto !== undefined) - Number(right.previous.mergedInto !== undefined))) {
    const aliases = previous.aliases.filter(alias => entry.source.text.includes(alias))
    const entity = current ?? { id: previous.id, name: previous.name, aliases: [], scope: entry.scope,
      type: previous.type ?? 'unclassified', description: '', revision: previous.revision ?? 1,
      independent: { name: false, aliases: [] }, evidence: [],
      ...(previous.mergedInto === undefined ? {} : { mergedInto: previous.mergedInto }) }
    if (current === undefined) state.entities.push(entity)
    if (previous.mergedInto !== undefined) entity.mergedInto = previous.mergedInto
    attachSupport(entity, entry, aliases)
    if (selected.has(entity.id) && !entry.entities.includes(entity.id)) entry.entities.push(entity.id)
  }
  return ok(selected.size > 0)
}
