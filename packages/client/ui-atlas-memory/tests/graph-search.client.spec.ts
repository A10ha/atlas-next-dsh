/** 有界图中的检索保留实体别名和缺失详情时的关系标识。 */
import { expect, it } from 'vitest'
import type { AtlasEntityId, AtlasMemoryId, MemoryGraphSnapshot } from '@deepseek-ai/dsh-atlas-memory/types'
import { searchGraph } from '../src/client/graph-search.ts'

it('does not invent results without a projection or a search term', () => {
  const graph: MemoryGraphSnapshot = { revision: 0, scope: { kind: 'personal' }, entries: [], entities: [], relations: [], truncated: false }
  expect(searchGraph(null, 'Atlas')).toEqual([])
  expect(searchGraph(graph, '   ')).toEqual([])
})

it('retains a relationship result when names and evidence are outside the bounded projection', () => {
  const graph: MemoryGraphSnapshot = { revision: 0, scope: { kind: 'personal' }, entries: [], entities: [], truncated: true,
    relations: [{ from: 'from' as AtlasEntityId, to: 'to' as AtlasEntityId, memoryId: 'outside' as AtlasMemoryId, label: 'works with' }] }
  expect(searchGraph(graph, 'works')).toEqual([{ kind: 'relation', key: '["outside","from","to","works with"]',
    from: 'from', to: 'to', label: 'from → works with → to' }])
  expect(searchGraph(graph, 'unrelated')).toEqual([])
})
