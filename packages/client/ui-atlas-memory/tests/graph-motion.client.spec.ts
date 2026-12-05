/** 真实 D3 连线力只牵动释放后的关联节点，独立组件保持原位。 @module */
import { expect, it } from 'vitest'
import { forceLink, forceSimulation, forceX, forceY } from 'd3-force'
import type { AtlasEntityId } from '@deepseek-ai/dsh-atlas-memory/types'
import { releaseConnectedNodes } from '../src/client/graph-motion.ts'
import type { CanvasGraph, GraphLink, GraphNode } from '../src/client/graph-model.ts'

it('allows elastic connected motion while preserving the dragged anchor and disconnected nodes', () => {
  const nodes: GraphNode[] = ['a', 'b', 'c', 'isolated'].map((id, index) => ({ id: id as AtlasEntityId,
    x: index * 100, y: 0, fx: index * 100, fy: 0 }))
  const [a, b, c, isolated] = nodes
  if (a === undefined || b === undefined || c === undefined || isolated === undefined) throw new Error('缺少运动样例')
  const links: GraphLink[] = [[a, b], [b, c]].map(([from, to], index) => {
    if (from === undefined || to === undefined) throw new Error('缺少关系端点')
    return { key: String(index), from: from.id, to: to.id, source: from, target: to, curve: 0 }
  })
  const graph: CanvasGraph = { nodes, links }
  const anchors = releaseConnectedNodes(graph, a.id)
  expect(anchors.get(b.id)).toEqual({ x: 100, y: 0 })
  expect(a.fx).toBe(0); expect(b.fx).toBeUndefined(); expect(c.fx).toBeUndefined(); expect(isolated.fx).toBe(300)
  a.x = 0; a.y = 90; a.fx = 0; a.fy = 90
  const simulation = forceSimulation(nodes).stop().velocityDecay(0.22)
    .force('link', forceLink<GraphNode, GraphLink>(links).id(node => node.id).distance(100).strength(0.3))
    .force('x', forceX<GraphNode>(node => anchors.get(node.id)?.x ?? node.x).strength(0.04))
    .force('y', forceY<GraphNode>(node => anchors.get(node.id)?.y ?? node.y).strength(0.04))
  simulation.tick(50)
  expect(b.y).toBeGreaterThan(1); expect(c.y).toBeGreaterThan(0)
  expect(a.y).toBe(90); expect(isolated).toMatchObject({ x: 300, y: 0, fx: 300, fy: 0 })
  for (const node of nodes) { node.fx = node.x; node.fy = node.y }
  const settled = nodes.map(node => [node.x, node.y])
  simulation.tick(20)
  expect(nodes.map(node => [node.x, node.y])).toEqual(settled)
})

it('keeps every fixed position when dragging an isolated object', () => {
  const graph: CanvasGraph = { links: [], nodes: [
    { id: 'isolated' as AtlasEntityId, x: 10, y: 20, fx: 10, fy: 20 },
    { id: 'other' as AtlasEntityId, x: 30, y: 40, fx: 30, fy: 40 },
  ] }
  expect(releaseConnectedNodes(graph, 'isolated' as AtlasEntityId)).toEqual(new Map([
    ['isolated', { x: 10, y: 20 }], ['other', { x: 30, y: 40 }],
  ]))
  expect(graph.nodes.map(node => [node.fx, node.fy])).toEqual([[10, 20], [30, 40]])
})
