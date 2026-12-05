/** 实体身份、完整遗忘影响与来源失效使用独立内存快照验证。 */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AtlasEntityId, AtlasMemoryId, AtlasMemorySourceId, AtlasMemoryMaterialId, MemoryEntity, MemoryEntry, MemoryResult, MemoryScope, MemorySnapshot } from '../src/types.ts'
import { applyEntityCommand, applyMemoryEntitySuggestions, createMemoryEntity, entityRelatedEntries, projectMemoryEntities,
  queryMemoryEntities, rebindMemoryEntities, resolveMemoryEntityId, resolveMemoryEntityIds } from '../src/entities.ts'
import { invalidateMemoryDependencies } from '../src/dependencies.ts'
import { memoryEntityCommandSchema, memoryEntityCreateSchema, memoryEntityQuerySchema, memoryEntitySchema,
  memoryEntitySelectionSchema, memoryEntitySuggestionSchema } from '../src/entity-schema.ts'

const personal: MemoryScope = { kind: 'personal' }
const project: MemoryScope = { kind: 'project', key: '/synthetic/project' }
const entityId = brandString<AtlasEntityId>
const memoryId = brandString<AtlasMemoryId>
const sourceId = brandString<AtlasMemorySourceId>
function unwrap<T>(result: MemoryResult<T>): T { if (!result.ok) throw new Error(result.code); return result.value }
function snapshot(): MemorySnapshot {
  return { revision: 0, entities: [], entries: [], relations: [], controls: { recall: true, capture: true, sessions: {} } }
}
function remember(state: MemorySnapshot, id: string, scope: MemoryScope = personal): MemoryEntry {
  const entry: MemoryEntry = { id: memoryId(id), kind: 'fact', title: id, text: '合成知识', source: { text: '合成来源', label: id },
    scope, revision: 1, version: `${id}-v1`, status: 'confirmed', enabled: true, history: [], entities: [], validations: [],
    reusedSessions: [], createdAt: 1, updatedAt: 1 }
  state.entries.push(entry); return entry
}
function entity(state: MemorySnapshot, id: string, name = id, scope: MemoryScope = personal): MemoryEntity {
  return unwrap(createMemoryEntity(state, { id: entityId(id), name, aliases: [], scope }))
}
const operations = { forget(_state: MemorySnapshot, entry: MemoryEntry): void {
  entry.status = 'forgotten'; entry.text = ''; entry.title = ''; entry.source = { text: '', label: '已遗忘' }; entry.history = []; entry.entities = []
} }

describe('实体身份与管理', () => {
  it('keeps same-name identities distinct and reads a stable creation without duplicating it', () => {
    const state = snapshot()
    const first = entity(state, 'first', 'Atlas')
    const second = unwrap(createMemoryEntity(state, { id: entityId('second'), name: 'Atlas', aliases: [], scope: personal, type: 'project' }))
    expect(first.id).not.toBe(second.id)
    expect(unwrap(createMemoryEntity(state, { id: second.id, name: 'Atlas', aliases: [], scope: personal, type: 'project' })).id).toBe(second.id)
    expect(state.entities).toHaveLength(2)
    expect(createMemoryEntity(state, { id: second.id, name: '另一个', aliases: [], scope: personal })).toEqual({ ok: false, code: 'conflict' })
    expect(createMemoryEntity(state, { name: '非法范围', aliases: [], scope: { kind: 'project', key: 'relative' } })).toEqual({ ok: false, code: 'invalid' })
    expect(createMemoryEntity(state, { name: '不存在依据', aliases: [], scope: personal,
      support: { memoryId: memoryId('missing'), revision: 1 } })).toEqual({ ok: false, code: 'invalid' })
  })

  it('revises only an observed identity and preserves explicit metadata when its old source is invalidated', () => {
    const state = snapshot(); const entry = remember(state, 'fact')
    const value = unwrap(createMemoryEntity(state, { name: '旧名称', aliases: ['旧别名'], scope: personal, type: 'person',
      support: { memoryId: entry.id, revision: entry.revision } }))
    expect(applyEntityCommand(state, { action: 'revise', id: value.id, ifRevision: 2, name: '新名称', aliases: [], type: 'project', description: '' }, operations))
      .toEqual({ ok: false, code: 'conflict' })
    unwrap(applyEntityCommand(state, { action: 'revise', id: value.id, ifRevision: 1, name: '新名称', aliases: ['明确别名'],
      type: 'project', description: '用户区分说明' }, operations))
    invalidateMemoryDependencies(state, entry.id)
    expect(state.entities[0]).toMatchObject({ id: value.id, name: '新名称', aliases: ['明确别名'], type: 'project', description: '用户区分说明' })
    expect(value.revision).toBeGreaterThan(1)
  })

  it('projects merged aliases without rewriting original references and restores them on undo', () => {
    const state = snapshot(); const entry = remember(state, 'fact')
    const first = entity(state, 'first', '小陈'); first.aliases = ['陈工']
    const target = entity(state, 'target', '陈敏'); entry.entities = [first.id]
    unwrap(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: target.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
    expect(resolveMemoryEntityId(state, first.id)).toBe(target.id)
    expect(entry.entities).toEqual([first.id])
    expect(target.aliases).toEqual([])
    expect(projectMemoryEntities(state, personal)).toMatchObject([{ id: target.id, aliases: ['小陈', '陈工'] }])
    const page = unwrap(queryMemoryEntities(state, { scope: personal, query: '陈工' }, { defaultLimit: 10, maxLimit: 20 }))
    expect(page.items).toMatchObject([{ entity: { id: target.id }, memoryCount: 1 }])
    expect(projectMemoryEntities(state, personal, true)).toHaveLength(2)
    unwrap(applyEntityCommand(state, { action: 'undo-merge', id: first.id, ifRevision: 2 }, operations))
    expect(resolveMemoryEntityId(state, first.id)).toBe(first.id)
    expect(projectMemoryEntities(state, personal)).toMatchObject([{ id: first.id }, { id: target.id, aliases: [] }])
    expect(entry.entities).toEqual([first.id])
    expect(applyEntityCommand(state, { action: 'undo-merge', id: first.id, ifRevision: 3 }, operations)).toEqual({ ok: false, code: 'invalid' })
  })

  it('refuses cross-scope identities, stale targets, self merges and merge chains', () => {
    const state = snapshot(); const first = entity(state, 'first'); const target = entity(state, 'target'); const third = entity(state, 'third')
    const foreign = entity(state, 'foreign', 'first', project)
    expect(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: foreign.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
      .toEqual({ ok: false, code: 'invalid' })
    expect(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: target.id, ifRevision: 1, ifTargetRevision: 5 }, operations))
      .toEqual({ ok: false, code: 'conflict' })
    expect(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: first.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
      .toEqual({ ok: false, code: 'invalid' })
    unwrap(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: target.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
    expect(applyEntityCommand(state, { action: 'merge', id: target.id, targetId: third.id, ifRevision: 2, ifTargetRevision: 1 }, operations))
      .toEqual({ ok: false, code: 'invalid' })
    first.mergedInto = foreign.id
    expect(resolveMemoryEntityId(state, first.id)).toBeUndefined()
    first.mergedInto = target.id; target.mergedInto = first.id
    expect(resolveMemoryEntityId(state, first.id)).toBeUndefined()
    expect(projectMemoryEntities(state, personal)).toMatchObject([{ id: third.id }])
  })

  it('changes references without invalidating method checks or accepting stale and foreign identities', () => {
    const state = snapshot(); const entry = remember(state, 'method'); entry.kind = 'method'
    const value = entity(state, 'person'); const foreign = entity(state, 'foreign', '人', project)
    const previousVersion = entry.version
    const previous = structuredClone(entry)
    expect(applyEntityCommand(state, { action: 'references', memoryId: entry.id, ifVersion: 'stale', entities: [value.id] }, operations))
      .toEqual({ ok: false, code: 'conflict' })
    expect(applyEntityCommand(state, { action: 'references', memoryId: entry.id, ifVersion: entry.version, entities: [foreign.id] }, operations))
      .toEqual({ ok: false, code: 'invalid' })
    unwrap(applyEntityCommand(state, { action: 'references', memoryId: entry.id, ifVersion: entry.version, entities: [value.id, value.id] }, operations))
    expect(entry.entities).toEqual([value.id])
    expect(entry.version).not.toBe(previousVersion)
    expect(entry).toMatchObject({ revision: previous.revision, text: previous.text,
      source: previous.source, validations: previous.validations })
  })

  it('supports an explicit reference only with aliases present in that memory and forgets a name after its last support', () => {
    const state = snapshot(); const first = remember(state, 'first'); const second = remember(state, 'second')
    first.source.text = '陈敏也称老陈、小陈。'; second.source.text = '小陈负责项目。'
    const value = unwrap(createMemoryEntity(state, { name: '陈敏', aliases: ['老陈', '小陈'], scope: personal,
      support: { memoryId: first.id, revision: 1 } }))
    first.entities = [value.id]
    unwrap(applyEntityCommand(state, { action: 'references', memoryId: second.id,
      ifVersion: second.version, entities: [value.id] }, operations))
    expect(value.independent?.name).toBe(false)
    expect(value.evidence).toMatchObject([{ memoryId: first.id }, { memoryId: second.id, aliases: ['小陈'] }])
    operations.forget(state, first); invalidateMemoryDependencies(state, first.id)
    expect(state.entities).toMatchObject([{ id: value.id, name: '陈敏', aliases: ['小陈'] }])
    expect(second.entities).toEqual([value.id])
    operations.forget(state, second); invalidateMemoryDependencies(state, second.id)
    expect(state.entities).toEqual([])
  })

  it('keeps the original merged reference and its source support when manually binding it elsewhere', () => {
    const state = snapshot(); const first = remember(state, 'first'); const second = remember(state, 'second')
    second.source.text = '小陈负责项目。'
    const source = unwrap(createMemoryEntity(state, { name: '陈工', aliases: ['小陈', '老陈'], scope: personal,
      support: { memoryId: first.id, revision: 1 } }))
    const target = entity(state, 'target', '陈敏')
    unwrap(applyEntityCommand(state, { action: 'merge', id: source.id, targetId: target.id,
      ifRevision: 1, ifTargetRevision: 1 }, operations))
    unwrap(applyEntityCommand(state, { action: 'references', memoryId: second.id,
      ifVersion: second.version, entities: [source.id] }, operations))
    expect(second.entities).toEqual([source.id]); expect(source.mergedInto).toBe(target.id)
    operations.forget(state, first); invalidateMemoryDependencies(state, first.id)
    expect(source.aliases).toEqual(['小陈']); expect(source.mergedInto).toBe(target.id)
    expect(resolveMemoryEntityId(state, second.entities[0]!)).toBe(target.id)
  })

  it('removes a merged object group and its references while retaining the knowledge body', () => {
    const state = snapshot(); const entry = remember(state, 'fact'); const first = entity(state, 'first'); const target = entity(state, 'target')
    entry.entities = [first.id]
    state.relations.push({ from: first.id, to: target.id, memoryId: entry.id, revision: 1, label: '关联' })
    unwrap(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: target.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
    expect(applyEntityCommand(state, { action: 'remove', id: first.id, ifRevision: 2 }, operations)).toEqual({ ok: false, code: 'invalid' })
    unwrap(applyEntityCommand(state, { action: 'remove', id: target.id, ifRevision: 2 }, operations))
    expect(state.entities.every(value => value.removed)).toBe(true)
    expect(projectMemoryEntities(state, personal, true)).toEqual([])
    expect(state.relations).toEqual([])
    expect(entry.entities).toEqual([])
    expect(entry.text).toBe('合成知识')
    expect(entry.status).toBe('confirmed')
  })

  it('requires the complete current forgetting preview and clears independent names as well as supported metadata', () => {
    const state = snapshot(); const first = entity(state, 'first', '小陈'); const target = entity(state, 'target', '陈敏')
    first.aliases = ['陈工']; target.description = '客户联系人'
    const one = remember(state, 'one'); one.entities = [first.id]
    const two = remember(state, 'two'); two.status = 'candidate'
    const other = entity(state, 'other'); const foreign = remember(state, 'foreign', project); foreign.entities = [first.id]
    state.relations.push({ from: target.id, to: other.id, memoryId: two.id, revision: 1, label: '合作' })
    unwrap(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: target.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
    expect(entityRelatedEntries(state, target.id).map(value => value.id)).toEqual([one.id, two.id])
    const before = structuredClone(state)
    expect(applyEntityCommand(state, { action: 'forget-related', id: target.id, ifRevision: 2,
      memories: [{ id: one.id, version: one.version }] }, operations)).toEqual({ ok: false, code: 'conflict' })
    expect(state).toEqual(before)
    unwrap(applyEntityCommand(state, { action: 'forget-related', id: target.id, ifRevision: 2,
      memories: [one, two].map(({ id, version }) => ({ id, version })) }, operations))
    expect([one, two].every(value => value.status === 'forgotten' && value.text === '')).toBe(true)
    expect(state.entities.filter(value => value.id === first.id || value.id === target.id)).toMatchObject([
      { name: '', aliases: [], description: '', removed: true }, { name: '', aliases: [], description: '', removed: true },
    ])
    expect(state.entities.find(value => value.id === target.id)?.independent).toBeUndefined()
    expect(foreign.status).toBe('confirmed')
    expect(state.entities.find(value => value.id === other.id)?.removed).not.toBe(true)
    expect(memoryEntitySchema.safeParse(state.entities.find(value => value.id === target.id)).success).toBe(true)
  })
})

describe('实体来源与完整集合查询', () => {
  it('filters before pagination and counts only active, current-revision evidence', () => {
    const state = snapshot(); entity(state, 'a', 'A'); const person = entity(state, 'b', 'B'); person.type = 'person'
    const last = entity(state, 'c', 'C'); last.type = 'person'; last.description = '匹配说明'
    const one = remember(state, 'one'); one.entities = [last.id]
    const candidate = remember(state, 'candidate'); candidate.status = 'candidate'; candidate.entities = [last.id]
    const withdrawn = remember(state, 'withdrawn'); withdrawn.status = 'withdrawn'; withdrawn.entities = [last.id]
    const disabled = remember(state, 'disabled'); disabled.enabled = false; disabled.entities = [last.id]
    const expired = remember(state, 'expired'); expired.validUntil = 1; expired.entities = [last.id]
    const staleRelation = remember(state, 'stale'); staleRelation.revision = 2
    state.relations.push({ from: last.id, to: person.id, memoryId: one.id, revision: 1, label: '合作' },
      { from: last.id, to: person.id, memoryId: staleRelation.id, revision: 1, label: '旧依据' })
    const page = unwrap(queryMemoryEntities(state, { scope: personal, type: 'person', offset: 1, limit: 1 }, { defaultLimit: 10, maxLimit: 20 }))
    expect(page).toMatchObject({ total: 2, offset: 1, limit: 1, hasMore: false,
      items: [{ entity: { id: last.id }, memoryCount: 1, relationCount: 1 }] })
    expect(unwrap(queryMemoryEntities(state, { scope: personal, query: '匹配说明' }, { defaultLimit: 1, maxLimit: 20 })).total).toBe(1)
    expect(entityRelatedEntries(state, last.id).map(value => value.id)).not.toContain(staleRelation.id)
    expect(queryMemoryEntities(state, { scope: personal, limit: 21 }, { defaultLimit: 10, maxLimit: 20 })).toEqual({ ok: false, code: 'invalid' })
  })

  it('binds only selected source suggestions and preserves legacy independent metadata', () => {
    const state = snapshot(); const entry = remember(state, 'source')
    const id = sourceId('source-identity')
    entry.source = { text: '陈敏是客户联系人，别名小陈。', label: '来源', refs: [{ kind: 'material', id, version: 'source-v1', materialId: brandString<AtlasMemoryMaterialId>('material') }] }
    const suggestion = { key: 'person', name: '陈敏', type: 'person' as const, aliases: ['小陈'], description: '客户联系人', sourceId: id, quote: entry.source.text }
    expect(unwrap(applyMemoryEntitySuggestions(state, entry, [suggestion], []))).toBe(false)
    expect(state.entities).toEqual([])
    expect(applyMemoryEntitySuggestions(state, entry, [suggestion], [{ key: 'missing' }])).toEqual({ ok: false, code: 'invalid' })
    unwrap(applyMemoryEntitySuggestions(state, entry, [suggestion], [{ key: 'person' }]))
    const created = state.entities[0]
    expect(created).toMatchObject({ type: 'person', description: '客户联系人', evidence: [{ memoryId: entry.id, revision: 1 }] })
    expect(entry.entities).toEqual([created?.id])
    const legacy: MemoryEntity = { id: entityId('legacy'), name: '陈敏', aliases: ['独立称呼'], scope: personal }
    state.entities.push(legacy)
    expect(applyMemoryEntitySuggestions(state, entry, [suggestion], [{ key: 'person', entityId: legacy.id, ifRevision: 5 }]))
      .toEqual({ ok: false, code: 'conflict' })
    unwrap(applyMemoryEntitySuggestions(state, entry, [suggestion], [{ key: 'person', entityId: legacy.id, ifRevision: 1 }]))
    invalidateMemoryDependencies(state, entry.id)
    expect(state.entities.find(value => value.id === created?.id)).toBeUndefined()
    expect(state.entities.find(value => value.id === legacy.id)).toMatchObject({ name: '陈敏', aliases: ['独立称呼'] })
  })

  it('recomputes inferred type, description and aliases from remaining support', () => {
    const state = snapshot(); const old = remember(state, 'old'); const next = remember(state, 'next')
    const value: MemoryEntity = { id: entityId('supported'), name: 'Atlas', aliases: ['旧别名', '新别名'], scope: personal,
      type: 'tool', description: '新说明', revision: 1, independent: { name: false, aliases: [] }, evidence: [
        { memoryId: old.id, revision: 1, name: true, aliases: ['旧别名'], type: 'project', description: '旧说明' },
        { memoryId: next.id, revision: 1, name: true, aliases: ['新别名'], type: 'tool', description: '新说明' },
      ] }
    state.entities.push(value)
    invalidateMemoryDependencies(state, next.id)
    expect(value).toMatchObject({ type: 'project', description: '旧说明', aliases: ['旧别名'], revision: 2 })
    invalidateMemoryDependencies(state, old.id)
    expect(state.entities).toEqual([])
  })

  it('rejects ambiguous suggestion keys, unavailable excerpts and foreign selections before creating anything', () => {
    const state = snapshot(); const entry = remember(state, 'source'); const id = sourceId('source-identity')
    entry.source = { text: '陈敏负责项目。', label: '来源', refs: [{ kind: 'material', id, version: 'v1', materialId: brandString<AtlasMemoryMaterialId>('material') }] }
    const suggestion = { key: 'person', name: '陈敏', type: 'person' as const, aliases: [], description: '', sourceId: id, quote: entry.source.text }
    const foreign = entity(state, 'foreign', '陈敏', project)
    const before = structuredClone(state)
    expect(applyMemoryEntitySuggestions(state, entry, [suggestion, suggestion], [{ key: 'person' }])).toEqual({ ok: false, code: 'invalid' })
    expect(applyMemoryEntitySuggestions(state, entry, [{ ...suggestion, quote: '不在来源中' }], [{ key: 'person' }])).toEqual({ ok: false, code: 'invalid' })
    expect(applyMemoryEntitySuggestions(state, entry, [suggestion], [{ key: 'person', entityId: foreign.id, ifRevision: 1 }]))
      .toEqual({ ok: false, code: 'invalid' })
    expect(applyMemoryEntitySuggestions(state, entry, [suggestion], [{ key: 'person' }, { key: 'person' }])).toEqual({ ok: false, code: 'invalid' })
    expect(state).toEqual(before)
  })

  it('retains cleared tombstones when the forgotten record was the sole entity support', () => {
    const state = snapshot(); const entry = remember(state, 'fact')
    const value = unwrap(createMemoryEntity(state, { name: '来源人物', aliases: ['来源别名'], description: '来源说明', type: 'person', scope: personal,
      support: { memoryId: entry.id, revision: 1 } }))
    entry.entities = [value.id]
    unwrap(applyEntityCommand(state, { action: 'forget-related', id: value.id, ifRevision: 1,
      memories: [{ id: entry.id, version: entry.version }] }, operations))
    expect(state.entities).toMatchObject([{ id: value.id, name: '', aliases: [], description: '', evidence: [], removed: true }])
    expect(resolveMemoryEntityIds(state).size).toBe(0)
  })

  it('resolves a complete large merged collection without changing stored aliases or references', () => {
    const state = snapshot(); const target = entity(state, 'target', '规范对象')
    for (let index = 0; index < 1000; index++) {
      const value: MemoryEntity = { id: entityId(`source-${index}`), name: `别名${index}`, aliases: [], scope: personal, mergedInto: target.id }
      state.entities.push(value)
    }
    const before = structuredClone(state)
    const ids = resolveMemoryEntityIds(state)
    expect(ids.size).toBe(1001)
    expect(ids.get(entityId('source-999'))).toBe(target.id)
    expect(projectMemoryEntities(state, personal)).toMatchObject([{ id: target.id }])
    expect(projectMemoryEntities(state, personal)[0]?.aliases).toHaveLength(1000)
    expect(state).toEqual(before)
  })

  it('rebinds a selected source-only identity to the new revision without reviving unsupported aliases or descriptions', () => {
    const state = snapshot(); const entry = remember(state, 'fact')
    const value = unwrap(createMemoryEntity(state, { name: '陈敏', aliases: ['小陈', '老陈'], type: 'person', description: '旧职务', scope: personal,
      support: { memoryId: entry.id, revision: 1 } }))
    const observed = structuredClone(value)
    entry.revision = 2; entry.source.text = '陈敏也称小陈，负责新项目。'
    invalidateMemoryDependencies(state, entry.id)
    expect(state.entities).toEqual([])
    unwrap(rebindMemoryEntities(state, entry, [observed]))
    expect(state.entities).toMatchObject([{ id: observed.id, name: '陈敏', type: 'person', description: '', aliases: ['小陈'],
      revision: 2, evidence: [{ memoryId: entry.id, revision: 2, aliases: ['小陈'] }] }])
    expect(entry.entities).toEqual([observed.id])
    state.entities[0]!.removed = true
    expect(rebindMemoryEntities(state, entry, [observed])).toEqual({ ok: false, code: 'conflict' })
    expect(rebindMemoryEntities(state, { ...entry, scope: project }, [observed])).toEqual({ ok: false, code: 'invalid' })
  })

  it('detaches surviving merge sources when their only canonical support disappears', () => {
    const state = snapshot(); const entry = remember(state, 'fact')
    const target = unwrap(createMemoryEntity(state, { name: '来源名称', aliases: [], scope: personal,
      support: { memoryId: entry.id, revision: 1 } }))
    const source = entity(state, 'manual', '用户名称')
    unwrap(applyEntityCommand(state, { action: 'merge', id: source.id, targetId: target.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
    invalidateMemoryDependencies(state, entry.id)
    expect(state.entities).toMatchObject([{ id: source.id, name: '用户名称' }])
    expect(source.mergedInto).toBeUndefined()
    expect(resolveMemoryEntityId(state, source.id)).toBe(source.id)
  })

  it('restores a missing merge target before its retained raw reference and preserves removal barriers', () => {
    const state = snapshot(); const entry = remember(state, 'fact'); const other = remember(state, 'other')
    const target = unwrap(createMemoryEntity(state, { name: '陈敏', aliases: [], scope: personal,
      support: { memoryId: entry.id, revision: 1 } }))
    const source = unwrap(createMemoryEntity(state, { name: '陈工', aliases: [], scope: personal,
      support: { memoryId: other.id, revision: 1 } }))
    unwrap(applyEntityCommand(state, { action: 'merge', id: source.id, targetId: target.id,
      ifRevision: 1, ifTargetRevision: 1 }, operations))
    const selected = structuredClone(source); const canonical = structuredClone(target)
    entry.entities = [source.id]; entry.revision++
    invalidateMemoryDependencies(state, entry.id)
    expect(source.mergedInto).toBeUndefined()
    unwrap(rebindMemoryEntities(state, entry, [selected], [canonical]))
    expect(entry.entities).toEqual([source.id]); expect(resolveMemoryEntityId(state, source.id)).toBe(target.id)
    const currentTarget = state.entities.find(value => value.id === target.id)!
    unwrap(applyEntityCommand(state, { action: 'remove', id: target.id, ifRevision: currentTarget.revision! }, operations))
    const before = structuredClone(state)
    expect(rebindMemoryEntities(state, entry, [selected], [canonical])).toEqual({ ok: false, code: 'conflict' })
    expect(state).toEqual(before)
  })

  it('validates wire discriminants, finite revisions and observed selections while accepting legacy entities', () => {
    expect(memoryEntitySchema.safeParse({ id: 'legacy', name: '旧对象', aliases: [], scope: personal }).success).toBe(true)
    expect(memoryEntityCreateSchema.safeParse({ name: '陈敏', aliases: [], scope: personal, type: 'person' }).success).toBe(true)
    expect(memoryEntityCreateSchema.safeParse({ name: '陈敏', aliases: [], scope: personal, type: 'customer' }).success).toBe(false)
    expect(memoryEntityCommandSchema.safeParse({ action: 'merge', id: 'one', targetId: 'two', ifRevision: 1, ifTargetRevision: 1 }).success).toBe(true)
    expect(memoryEntityCommandSchema.safeParse({ action: 'merge', id: 'one', targetId: 'two', ifRevision: 1 }).success).toBe(false)
    expect(memoryEntityQuerySchema.safeParse({ scope: personal, offset: -1 }).success).toBe(false)
    expect(memoryEntitySelectionSchema.safeParse({ key: 'person', entityId: 'id' }).success).toBe(false)
    expect(memoryEntitySelectionSchema.safeParse({ key: 'person' }).success).toBe(true)
    expect(memoryEntitySuggestionSchema.safeParse({ key: 'person', name: '陈敏', type: 'person', aliases: [], description: '', sourceId: 'source', quote: '陈敏' }).success).toBe(true)
  })
})
