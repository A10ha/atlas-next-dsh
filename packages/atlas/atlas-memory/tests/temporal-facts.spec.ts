/** 双时间投影、显式隐私操作以及关系基数的边界。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { bindMemoryClaim, conflictingMemoryFacts } from '../src/fact-conflicts.ts'
import { memoryCalendarSelection, memoryHistorySelection } from '../src/temporal-query.ts'
import { projectTemporalFacts, recordFactObservations } from '../src/temporal-facts.ts'
import { snapshotSchema } from '../src/schema.ts'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntry, MemorySnapshot } from '../src/types.ts'

const scope = { kind: 'project', key: '/workspace/a' } as const
const subjectId = brandString<AtlasEntityId>('project')
const changesId = brandString<AtlasMemoryId>('rule')

function records(): MemorySnapshot {
  return { revision: 0, controls: { recall: true, capture: true, sessions: {} },
    entities: [{ id: subjectId, name: '星河', aliases: [], scope }], relations: [],
    entries: [{ id: changesId, scope, kind: 'fact', revision: 1, version: 'v1', status: 'confirmed', enabled: true,
      title: '规则', text: '星河使用红版', source: { label: '发布', text: '星河使用红版' }, validFrom: 1, validUntil: 20,
      createdAt: 100, updatedAt: 100, entities: [subjectId], history: [], validations: [], reusedSessions: [],
      fact: { subjectId, property: '现行版本', value: '红版', multiple: false } }] }
}

it('only identifies incompatible values with the same scoped subject and overlapping validity', () => {
  const state = records()
  const alternative = bindMemoryClaim(state, scope, { subject: '星河', property: '现行版本', value: '蓝版', multiple: false })!
  const overlap = { validFrom: 19, validUntil: 30 }
  expect(conflictingMemoryFacts(state, scope, alternative, overlap).map(entry => entry.id)).toEqual([changesId])
  expect(conflictingMemoryFacts(state, scope, alternative, { ...overlap, validFrom: 20 })).toEqual([])
  expect(conflictingMemoryFacts(state, { ...scope, key: '/workspace/b' }, alternative, overlap)).toEqual([])
  expect(conflictingMemoryFacts(state, scope, { ...alternative, value: '红版' }, overlap)).toEqual([])
  expect(conflictingMemoryFacts(state, scope, { ...alternative, property: '计划版本' }, overlap)).toEqual([])
  state.entries[0]!.fact!.multiple = true
  expect(conflictingMemoryFacts(state, scope, { ...alternative, multiple: true }, overlap)).toEqual([])
  state.entities.push({ id: brandString<AtlasEntityId>('same-name'), name: '星河', aliases: [], scope })
  expect(bindMemoryClaim(state, scope, { subject: '星河', property: '现行版本', value: '蓝版', multiple: false })).toBeUndefined()
})

it('preserves what was known before a correction and filters withdrawn or moved facts at every cutoff', () => {
  const original = records()
  recordFactObservations({ ...original, entries: [] }, original, 100)
  const revised = structuredClone(original)
  Object.assign(revised.entries[0]!, { text: '星河使用蓝版', revision: 2, version: 'v2', validUntil: 15 })
  recordFactObservations(original, revised, 200)
  const loaded = snapshotSchema.parse(JSON.parse(JSON.stringify(revised)))
  const read = (state: MemorySnapshot, asOf: number, knownAt?: number) =>
    projectTemporalFacts(state, { asOf, knownAt }, entry => entry.scope.kind === 'project' && entry.scope.key === scope.key).entries
      .map(entry => entry.text)
  expect(read(loaded, 18, 99)).toEqual([])
  expect(read(loaded, 18, 199)).toEqual(['星河使用红版'])
  expect(read(loaded, 18, 200)).toEqual([])
  expect(read(loaded, 14, 200)).toEqual(['星河使用蓝版'])
  for (const replacement of [{ status: 'withdrawn' }, { enabled: false }, { status: 'forgotten' },
    { scope: { ...scope, key: '/workspace/b' } }] as const satisfies Partial<MemoryEntry>[]) {
    const changed = structuredClone(loaded)
    Object.assign(changed.entries[0]!, replacement)
    recordFactObservations(loaded, changed, 300)
    expect(read(changed, 14, 100)).toEqual([])
    if ('scope' in replacement || 'status' in replacement && replacement.status === 'forgotten') {
      expect(changed.entries[0]?.observations).toBeUndefined()
    }
  }
})

it.each([
  { before: { validFrom: 1, validUntil: undefined }, after: { validFrom: 1, validUntil: 15 }, asOf: 18 },
  { before: { validFrom: undefined, validUntil: 20 }, after: { validFrom: 5, validUntil: 20 }, asOf: 2 },
  { before: { validFrom: 1, validUntil: 20 }, after: { validFrom: null, validUntil: null }, asOf: 18 },
])('按原事实的有效期读取重新加载后的历史记录', ({ before, after, asOf }) => {
  const original = records()
  Object.assign(original.entries[0]!, before)
  recordFactObservations({ ...original, entries: [] }, original, 100)
  const revised = structuredClone(original)
  Object.assign(revised.entries[0]!, after)
  recordFactObservations(original, revised, 200)
  const loaded = snapshotSchema.parse(JSON.parse(JSON.stringify(revised)))
  const previous = projectTemporalFacts(loaded, { asOf, knownAt: 150 }, () => true).entries
  expect(previous.map(entry => entry.id)).toEqual([changesId])
  expect(previous[0]?.validFrom).toBe(before.validFrom)
  expect(previous[0]?.validUntil).toBe(before.validUntil)
})

it('parses time ranges, comparisons and distinct recorded cutoffs without swapping dates', () => {
  const at = (day: string) => Date.parse(`${day}T00:00:00`)
  expect(memoryHistorySelection('对比 2025-02-01 当天与 2025-03-01 当天，使用截至 2025-04-01 已知的事实')).toEqual({
    asOf: at('2025-02-01'), compareAt: at('2025-03-01'), knownAt: at('2025-04-01'), until: undefined,
  })
  expect(memoryHistorySelection('2025-02-01 至 2025-03-01 期间有哪些变更')).toMatchObject({
    asOf: at('2025-02-01'), until: at('2025-03-01'),
  })
  expect(memoryCalendarSelection({ asOf: '2025-03-01', until: '2025-02-01' })).toBeUndefined()
  expect(memoryCalendarSelection({ asOf: '2025-02-01', compareAt: '2025-02-01' })).toBeUndefined()
  expect(memoryCalendarSelection({ knownAt: '2025-02-31' })).toBeUndefined()
})
