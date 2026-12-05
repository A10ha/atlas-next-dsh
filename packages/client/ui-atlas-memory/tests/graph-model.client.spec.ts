/** 坐标属于渲染器，查询与显示变化不改变领域记录。 @module */
import { expect, it } from 'vitest'
import type { AtlasEntityId, AtlasMemoryId, MemoryEntity, MemoryRelation } from '@deepseek-ai/dsh-atlas-memory/types'
import { fitCamera, reconcileGraph, relationKey } from '../src/client/graph-model.ts'

function entities(): MemoryEntity[] {
  return ['a', 'b', 'c'].map(id => ({ id: id as AtlasEntityId, name: id, aliases: [], scope: { kind: 'personal' } }))
}
function relation(from = 'a', to = 'b', label = 'links'): MemoryRelation {
  return { from: from as AtlasEntityId, to: to as AtlasEntityId, label, memoryId: 'evidence' as AtlasMemoryId }
}
it('preserves coordinates and engine references across metadata updates', () => {
  const source = entities(); const rows = [relation()]
  const before = JSON.stringify({ source, rows })
  const graph = reconcileGraph({ nodes: [], links: [] }, source, rows)
  const node = graph.nodes[0]
  if (node === undefined) throw new Error('缺少节点')
  node.x = 144; node.y = -33; node.fx = 144; node.fy = -33
  const link = graph.links[0]
  if (link === undefined) throw new Error('缺少关系')
  link.source = node
  expect(reconcileGraph(graph, source.map(entity => ({ ...entity, name: 'renamed' })), [...rows])).toBe(graph)
  expect(node).toMatchObject({ x: 144, y: -33, fx: 144, fy: -33 })
  expect(JSON.stringify({ source, rows })).toBe(before)
})
it('retains surviving nodes when topology changes and distinguishes parallel and self relations', () => {
  const source = entities()
  const initial = reconcileGraph({ nodes: [], links: [] }, source.slice(0, 2), [relation()])
  const updated = reconcileGraph(initial, source, [relation(), relation('b', 'a'), relation('a', 'a')])
  expect(updated.nodes[0]).toBe(initial.nodes[0])
  expect(updated.nodes[1]).toBe(initial.nodes[1])
  expect(new Set(updated.links.map(row => row.key)).size).toBe(3)
  expect(updated.links[0]?.curve).not.toBe(updated.links[1]?.curve)
  expect(updated.links[2]?.curve).toBeGreaterThan(0)
  const removed = reconcileGraph(updated, source.slice(0, 1), [relation('a', 'a')])
  expect(removed.nodes).toHaveLength(1)
  expect(removed.links).toHaveLength(1)
  expect(relationKey(relation())).not.toBe(relationKey({ ...relation(), memoryId: 'other' as AtlasMemoryId }))
})
it('fits with a single scale and offsets the camera for the inspector without changing world coordinates', () => {
  const nodes = [{ id: 'a' as AtlasEntityId, x: -100, y: -50 }, { id: 'b' as AtlasEntityId, x: 100, y: 50 }]
  const before = JSON.stringify(nodes)
  const plain = fitCamera(nodes, 1000, 600, 0)
  const detail = fitCamera(nodes, 1000, 600, 320)
  expect(detail.x).toBeCloseTo(320 / (2 * detail.zoom))
  expect(detail.y).toBe(plain.y)
  expect(1000 / 2 + (0 - detail.x) * detail.zoom).toBeCloseTo((1000 - 320) / 2)
  expect(JSON.stringify(nodes)).toBe(before)
  expect(fitCamera([], 400, 300, 0)).toEqual({ x: 0, y: 0, zoom: 1 })
})
