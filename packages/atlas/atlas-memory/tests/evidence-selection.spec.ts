/** 正文覆盖、对象限制与真实分数选择使用小型独立值测试。 */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { memoryEvidenceFacet, selectMemoryEvidence } from '../src/evidence-selection.ts'
import type { MemoryEvidenceInput } from '../src/evidence-selection.ts'
import type { AtlasEntityId, AtlasMemoryId } from '../src/types.ts'
import type { MemoryRetrievalCandidate } from '../src/retrieval-types.ts'

const a = brandString<AtlasMemoryId>('a'); const b = brandString<AtlasMemoryId>('b'); const c = brandString<AtlasMemoryId>('c')
const entity = brandString<AtlasEntityId>('person')
const candidate = (id: AtlasMemoryId): MemoryRetrievalCandidate => ({ id, version: 'v1', score: 1, channels: ['lexical'] })
const select = (extra: Partial<MemoryEvidenceInput> = {}) => selectMemoryEvidence({ query: '升级',
  candidates: [candidate(a)], documents: new Map([[a, new Set(['数据库', '升级'])]]), identityNames: [], objects: undefined,
  semantic: [], limits: { candidateLimit: 128, expansionLimit: 32, rrfK: 60, minLexicalCoverage: 0.5,
    minSemanticSimilarity: 0.6, minSemanticSeparation: 0.1, semanticScoreWindow: 0.05 }, ...extra })

it('normalizes complete identity names and retains only query content words', () => {
  expect(memoryEvidenceFacet('项目Ａ００ 在何时 升级', ['项目A00', 'A00'])).toBe('在何时 升级')
  expect(memoryEvidenceFacet('王', ['王'])).toBe('')
})

it('requires weighted content coverage and ignores candidates outside current documents', () => {
  expect(select().map(row => row.id)).toEqual([a])
  expect(select({ candidates: [candidate(a), candidate(b)], query: '火星推进燃料', documents: new Map([[a, new Set(['在'])]]) })).toEqual([])
  expect(select({ query: '如何' })).toEqual([])
  expect(select({ query: '升级', documents: new Map([[a, new Set(['升级'])], [b, new Set(['升级'])]]) }).map(row => row.id)).toEqual([a])
})

it('allows identity-only lookup while refusing unrelated objects and unsupported attributes', () => {
  const documents = new Map([[a, new Set(['负责'])], [b, new Set(['专利'])]])
  expect(select({ query: '星河', identityNames: ['星河'], objects: new Set([a]), documents,
    candidates: [candidate(a), candidate(b)] }).map(row => row.id)).toEqual([a])
  expect(select({ query: '星河专利', identityNames: ['星河'], objects: new Set([a]), documents,
    candidates: [candidate(a), candidate(b)] })).toEqual([])
})

it('does not treat a location question as an identity-only lookup', () => {
  expect(select({ query: '星河在哪里', identityNames: ['星河'], objects: new Set([a]),
    documents: new Map([[a, new Set(['负责'])]]) })).toEqual([])
})

it('retains an explicit bridge only when its linked endpoint supports the facet', () => {
  const linked = { ...candidate(b), path: { entityId: entity, seedId: a } }
  const unrelated = { ...candidate(c), path: { entityId: entity, seedId: c } }
  expect(select({ query: '星河沟通', identityNames: ['星河'], objects: new Set([a]), candidates: [candidate(a), linked, unrelated],
    documents: new Map([[a, new Set(['负责'])], [b, new Set(['沟通'])], [c, new Set(['沟通'])]]) }).map(row => row.id)).toEqual([a, b])
  expect(select({ query: '星河专利', identityNames: ['星河'], objects: new Set([a]), candidates: [candidate(a), linked],
    documents: new Map([[a, new Set(['负责'])], [b, new Set(['沟通'])]]) })).toEqual([])
})

it('requires strong separated scores for semantic-only discovery in the full allowed domain', () => {
  const candidates = [candidate(a), candidate(b), candidate(c)]
  const documents = new Map([[a, new Set<string>()], [b, new Set<string>()], [c, new Set<string>()]])
  expect(select({ candidates, documents, semantic: [{ id: a, score: 0.9 }, { id: b, score: 0.3 }, { id: c, score: 0.2 }] })
    .map(row => row.id)).toEqual([a])
  expect(select({ candidates, documents, semantic: [{ id: a, score: 0.38 }, { id: b, score: 0.37 }] })).toEqual([])
  expect(select({ candidates, documents, semantic: [{ id: a, score: 0.8 }, { id: b, score: 0.8 }] })).toEqual([])
  expect(select({ documents, semantic: [{ id: a, score: 0.9 }] }).map(row => row.id)).toEqual([a])
  expect(select({ candidates, documents, semantic: [{ id: a, score: 0.9 }, { id: b, score: 0.75 },
    { id: c, score: 0.4 }, { id: brandString<AtlasMemoryId>('background'), score: 0.3 }] }).map(row => row.id)).toEqual([a])
})

it('uses the bounded facet scores without confusing identity lookup with content support', () => {
  expect(select({ query: '星河讨论时间', identityNames: ['星河'], objects: new Set([a]),
    documents: new Map([[a, new Set<string>()]]), semantic: [{ id: a, score: 0.8 }] }).map(row => row.id)).toEqual([a])
})

it('keeps both independently supported topics even when their semantic scores are far apart', () => {
  expect(select({ query: '周报和备份', candidates: [candidate(a), candidate(b)],
    documents: new Map([[a, new Set(['周报'])], [b, new Set(['备份'])]]),
    semantic: [{ id: a, score: 0.9 }, { id: b, score: 0.5 }] }).map(row => row.id)).toEqual([a, b])
})
