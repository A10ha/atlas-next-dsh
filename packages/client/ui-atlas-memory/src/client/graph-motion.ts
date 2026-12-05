/** 拖动时只释放真实关联组件；静止、搜索与选择不运行布局。 @module */
import type { AtlasEntityId } from '@deepseek-ai/dsh-atlas-memory/types'
import type { CanvasGraph } from './graph-model.ts'

/**
 * 保存静止位置，并释放所拖节点的关联组件供弹性力重新平衡。
 * @param graph 渲染器独占的节点和关系。
 * @param dragged 正由指针固定位置的节点。
 * @returns 每个节点拖动前的位置，供弱位置力约束整体漂移。
 */
export function releaseConnectedNodes(graph: CanvasGraph, dragged: AtlasEntityId): Map<AtlasEntityId, { x: number; y: number }> {
  const anchors = new Map(graph.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
  const adjacency = new Map<AtlasEntityId, AtlasEntityId[]>()
  for (const link of graph.links) {
    adjacency.set(link.from, [...adjacency.get(link.from) ?? [], link.to])
    adjacency.set(link.to, [...adjacency.get(link.to) ?? [], link.from])
  }
  const connected = new Set([dragged]); const queue = [dragged]
  for (const id of queue) {
    for (const neighbor of adjacency.get(id) ?? []) if (!connected.has(neighbor)) { connected.add(neighbor); queue.push(neighbor) }
  }
  for (const node of graph.nodes) if (node.id !== dragged && connected.has(node.id)) {
    delete node.fx; delete node.fy; node.vx = 0; node.vy = 0
  }
  return anchors
}
