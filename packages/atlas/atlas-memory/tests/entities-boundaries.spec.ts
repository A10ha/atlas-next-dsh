/** 旧实体、无效持久关联与独立元数据失效通过领域提交验证。 */
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionId } from '@deepseek-ai/dsh-session'
import { applyEntityCommand, applyMemoryEntitySuggestions, createMemoryEntity, entityRelatedEntries, projectMemoryEntities,
  queryMemoryEntities, rebindMemoryEntities, resolveMemoryEntityId } from '../src/entities.ts'
import { invalidateMemoryDependencies } from '../src/dependencies.ts'
import { memoryEntityCommandSchema } from '../src/entity-schema.ts'
import type { AtlasEntityId, AtlasMemoryId, AtlasMemoryMaterialId, AtlasMemorySourceId, MemoryEntity, MemoryEntry,
  MemoryResult, MemoryScope, MemorySnapshot } from '../src/types.ts'

const personal: MemoryScope = { kind: 'personal' }
const project: MemoryScope = { kind: 'project', key: resolve(tmpdir(), 'atlas-domain-project') }
const otherProject: MemoryScope = { kind: 'project', key: resolve(tmpdir(), 'atlas-domain-other') }
const entityId = brandString<AtlasEntityId>
function unwrap<T>(result: MemoryResult<T>): T { if (!result.ok) throw new Error(result.code); return result.value }
function snapshot(): MemorySnapshot {
  return { revision: 1, entries: [], entities: [], relations: [], controls: { recall: true, capture: true, sessions: {} } }
}
function remember(state: MemorySnapshot, id: string, scope: MemoryScope = personal): MemoryEntry {
  const value: MemoryEntry = { id: brandString<AtlasMemoryId>(id), kind: 'fact', title: id, text: id,
    source: { text: id, label: '合成来源' }, scope, revision: 1, version: 'v1', status: 'confirmed', enabled: true,
    entities: [], validations: [], history: [], reusedSessions: [], createdAt: 1, updatedAt: 1 }
  state.entries.push(value); return value
}
function entity(state: MemorySnapshot, id: string, scope: MemoryScope = personal): MemoryEntity {
  return unwrap(createMemoryEntity(state, { id: entityId(id), name: '王', aliases: [], scope }))
}
const operations = { forget: (_state: MemorySnapshot, entry: MemoryEntry): void => {
  entry.status = 'forgotten'; entry.title = ''; entry.text = ''; entry.source = { text: '', label: '已遗忘' }
  entry.entities = []; entry.history = []
} }

it('rejects an unknown wire action before the closed domain command can be called', () => {
  expect(memoryEntityCommandSchema.safeParse({ action: 'future-entity-command', id: 'entity', ifRevision: 1 }).success).toBe(false)
})

it('pages same-name scoped identities and counts incoming, legacy and invalid relation endpoints conservatively', () => {
  const state = snapshot(); const first = entity(state, 'a', project); const second = entity(state, 'b', project)
  const foreign = entity(state, 'foreign', otherProject)
  const legacy: MemoryEntity = { id: entityId('legacy'), name: '旧对象', aliases: [], scope: project }; state.entities.push(legacy)
  const fact = remember(state, 'fact', project); fact.entities = [first.id, entityId('missing'), foreign.id]
  const incoming = remember(state, 'incoming', project)
  state.relations.push({ from: second.id, to: first.id, memoryId: incoming.id, label: '关联' },
    { from: entityId('missing'), to: first.id, memoryId: fact.id, revision: 1, label: '失效起点' },
    { from: first.id, to: entityId('missing'), memoryId: fact.id, revision: 1, label: '失效终点' },
    { from: foreign.id, to: first.id, memoryId: fact.id, revision: 1, label: '跨范围起点' },
    { from: first.id, to: foreign.id, memoryId: fact.id, revision: 1, label: '跨范围终点' },
    { from: first.id, to: first.id, memoryId: brandString<AtlasMemoryId>('missing'), label: '失效知识' })
  const page = unwrap(queryMemoryEntities(state, { scope: project, query: '王' }, { defaultLimit: 10, maxLimit: 10 }))
  expect(page.items.map(item => item.entity.id)).toEqual([first.id, second.id])
  expect(page.items[0]).toMatchObject({ memoryCount: 2, relationCount: 1 })
  expect(entityRelatedEntries(state, first.id).map(entry => entry.id)).toEqual([fact.id, incoming.id])
  expect(entityRelatedEntries(state, entityId('absent'))).toEqual([])
  const empty = unwrap(queryMemoryEntities(state, { scope: project, query: '不存在' }, { defaultLimit: 10, maxLimit: 10 }))
  expect(empty.items).toEqual([])
  const legacyPage = unwrap(queryMemoryEntities(state, { scope: project, query: '旧对象' }, { defaultLimit: 10, maxLimit: 10 }))
  expect(legacyPage.items).toMatchObject([{ entity: { type: 'unclassified', revision: 1 }, memoryCount: 0, relationCount: 0 }])
  expect(projectMemoryEntities(state, { kind: 'session', key: SessionId('different') })).toEqual([])
})

it('reconciles stable supported creations and independently maintained entities without an implicit name upsert', () => {
  const state = snapshot(); const first = remember(state, 'first'); const second = remember(state, 'second')
  const request = { id: entityId('source-only'), name: '客户', aliases: [], scope: personal,
    support: { memoryId: first.id, revision: 1 } }
  const created = unwrap(createMemoryEntity(state, request))
  expect(unwrap(createMemoryEntity(state, request)).id).toBe(created.id)
  expect(createMemoryEntity(state, { ...request, support: { memoryId: second.id, revision: 1 } }))
    .toEqual({ ok: false, code: 'conflict' })
  const manual = entity(state, 'manual'); manual.evidence = [{ memoryId: first.id, revision: 1, name: true, aliases: [] }]
  expect(unwrap(createMemoryEntity(state, { id: manual.id, name: manual.name, aliases: [], scope: personal })).id).toBe(manual.id)
})

it('rejects missing identities, targets and references and prevents edits to merged source metadata', () => {
  const state = snapshot(); const first = entity(state, 'first'); const second = entity(state, 'second')
  const fact = remember(state, 'fact')
  expect(applyEntityCommand(state, { action: 'references', memoryId: brandString<AtlasMemoryId>('missing'),
    ifVersion: 'v1', entities: [] }, operations)).toEqual({ ok: false, code: 'not-found' })
  expect(applyEntityCommand(state, { action: 'remove', id: entityId('missing'), ifRevision: 1 }, operations))
    .toEqual({ ok: false, code: 'not-found' })
  expect(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: entityId('missing'),
    ifRevision: 1, ifTargetRevision: 1 }, operations)).toEqual({ ok: false, code: 'not-found' })
  unwrap(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: second.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
  expect(applyEntityCommand(state, { action: 'revise', id: first.id, ifRevision: 2, name: '新名称', type: 'person',
    aliases: [], description: '' }, operations)).toEqual({ ok: false, code: 'invalid' })
  expect(applyEntityCommand(state, { action: 'forget-related', id: first.id, ifRevision: 2, memories: [] }, operations))
    .toEqual({ ok: false, code: 'invalid' })
  const third = entity(state, 'third'); second.mergedInto = third.id
  expect(applyEntityCommand(state, { action: 'references', memoryId: fact.id, ifVersion: fact.version,
    entities: [first.id] }, operations)).toEqual({ ok: false, code: 'conflict' })
  expect(fact.entities).toEqual([])
})

it('can undo an orphan legacy merge and removes a selected group while preserving unrelated records and relations', () => {
  const state = snapshot(); const legacy: MemoryEntity = { id: entityId('legacy'), name: '旧名', aliases: [], scope: personal,
    mergedInto: entityId('missing') }; state.entities.push(legacy)
  unwrap(applyEntityCommand(state, { action: 'undo-merge', id: legacy.id, ifRevision: 1 }, operations))
  expect(legacy).toMatchObject({ revision: 2 }); expect(resolveMemoryEntityId(state, legacy.id)).toBe(legacy.id)
  const legacyTarget: MemoryEntity = { id: entityId('legacy-target'), name: '旧目标', aliases: [], scope: personal }
  state.entities.push(legacyTarget)
  unwrap(applyEntityCommand(state, { action: 'merge', id: legacy.id, targetId: legacyTarget.id,
    ifRevision: 2, ifTargetRevision: 1 }, operations))
  const unrelated = entity(state, 'unrelated'); const related = remember(state, 'related'); const other = remember(state, 'other')
  related.entities = [legacy.id, unrelated.id]; other.entities = [unrelated.id]
  state.relations.push({ from: legacy.id, to: unrelated.id, memoryId: related.id, label: '起点关联' },
    { from: unrelated.id, to: legacy.id, memoryId: related.id, label: '终点关联' },
    { from: unrelated.id, to: unrelated.id, memoryId: other.id, label: '保留关联' })
  unwrap(applyEntityCommand(state, { action: 'remove', id: legacyTarget.id, ifRevision: 2 }, operations))
  expect(related.entities).toEqual([unrelated.id])
  expect(other.entities).toEqual([unrelated.id]); expect(other.version).toBe('v1')
  expect(state.relations.map(value => value.label)).toEqual(['保留关联'])
})

it('forgets an independent group with no current records and clears stale forgotten references without touching another group', () => {
  const state = snapshot(); const first = entity(state, 'first'); const target = entity(state, 'target'); const other = entity(state, 'other')
  const forgotten = remember(state, 'forgotten'); forgotten.status = 'forgotten'; forgotten.entities = [first.id]
  const retained = remember(state, 'retained'); retained.entities = [other.id]
  state.relations.push({ from: target.id, to: other.id, memoryId: forgotten.id, label: '旧关联' },
    { from: other.id, to: first.id, memoryId: forgotten.id, label: '旧反向关联' },
    { from: other.id, to: other.id, memoryId: retained.id, label: '保留关联' })
  unwrap(applyEntityCommand(state, { action: 'merge', id: first.id, targetId: target.id, ifRevision: 1, ifTargetRevision: 1 }, operations))
  expect(entityRelatedEntries(state, target.id)).toEqual([])
  unwrap(applyEntityCommand(state, { action: 'forget-related', id: target.id, ifRevision: 2, memories: [] }, operations))
  expect(forgotten.entities).toEqual([]); expect(retained.entities).toEqual([other.id])
  expect(state.relations.map(value => value.label)).toEqual(['保留关联'])
})

it('removes an unreferenced object without revising empty or unrelated record references', () => {
  const state = snapshot(); const removed = entity(state, 'unreferenced'); const retained = entity(state, 'retained')
  const empty = remember(state, 'empty'); const other = remember(state, 'other'); other.entities = [retained.id]
  unwrap(applyEntityCommand(state, { action: 'remove', id: removed.id, ifRevision: 1 }, operations))
  expect(removed.removed).toBe(true)
  expect(empty.entities).toEqual([]); expect(empty.version).toBe('v1')
  expect(other.entities).toEqual([retained.id]); expect(other.version).toBe('v1')
})

it('rebinds legacy source-only identity defaults and refuses to restore a merge without a valid observed canonical object', () => {
  const state = snapshot(); const fact = remember(state, 'fact'); fact.source.text = '客户负责项目'
  const legacy: MemoryEntity = { id: entityId('legacy'), name: '客户', aliases: [], scope: personal,
    independent: { name: false, aliases: [] }, evidence: [{ memoryId: fact.id, revision: 1, name: true, aliases: [] }] }
  const observed = structuredClone(legacy)
  state.entities.push(legacy); fact.revision = 2; invalidateMemoryDependencies(state, fact.id)
  unwrap(rebindMemoryEntities(state, fact, [observed]))
  expect(state.entities).toMatchObject([{ id: legacy.id, type: 'unclassified', revision: 2 }])
  const source = { ...legacy, id: entityId('merged'), mergedInto: entityId('not-observed') }
  expect(rebindMemoryEntities(state, fact, [source])).toEqual({ ok: false, code: 'conflict' })
})

it('refuses source suggestion construction for an invalid project scope without creating an identity', () => {
  const state = snapshot(); const fact = remember(state, 'fact', { kind: 'project', key: 'relative' })
  const id = brandString<AtlasMemorySourceId>('material-source')
  fact.source = { text: '客户负责项目', label: '合成来源', refs: [{ kind: 'material', id, version: 'v1',
    materialId: brandString<AtlasMemoryMaterialId>('material') }] }
  expect(applyMemoryEntitySuggestions(state, fact, [{ key: 'customer', name: '客户', type: 'person', aliases: [], description: '',
    sourceId: id, quote: fact.source.text }], [{ key: 'customer' }])).toEqual({ ok: false, code: 'invalid' })
  expect(state.entities).toEqual([])
})

it('invalidates absent dependencies, preserves removed tombstones and detaches legacy surviving sources using default revisions', () => {
  const state = snapshot(); const fact = remember(state, 'fact')
  const gone = brandString<AtlasMemoryId>('gone')
  const tombstone: MemoryEntity = { id: entityId('removed'), name: '', aliases: [], scope: personal, removed: true,
    evidence: [{ memoryId: gone, revision: 1, name: true, aliases: [] }] }
  const target: MemoryEntity = { id: entityId('target'), name: '来源', aliases: [], scope: personal,
    evidence: [{ memoryId: gone, revision: 1, name: true, aliases: [] }] }
  const source: MemoryEntity = { id: entityId('source'), name: '手动名', aliases: [], scope: personal, mergedInto: target.id,
    independent: { name: true, aliases: [] }, evidence: [{ memoryId: fact.id, revision: 1, name: true, aliases: [] }] }
  const legacySource: MemoryEntity = { id: entityId('legacy-source'), name: '旧手动名', aliases: [], scope: personal, mergedInto: target.id }
  state.entities.push(tombstone, target, source, legacySource)
  invalidateMemoryDependencies(state, gone)
  expect(state.entities).toContain(tombstone); expect(tombstone.evidence).toEqual([])
  expect(source.mergedInto).toBeUndefined(); expect(source.revision).toBe(3)
  expect(legacySource.mergedInto).toBeUndefined(); expect(legacySource.revision).toBe(2)
})
