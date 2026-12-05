/** 渲染器独占的可变坐标；领域实体和来源保持只读。 @module */
import type { AtlasEntityId, MemoryEntity, MemoryEntry, MemoryRelation } from '@deepseek-ai/dsh-atlas-memory/types'

/** 当前投影中的实体及其实际连接数。 */
export interface EntityNode { entity: MemoryEntity; degree: number }
/** 当前投影中的真实关系。 */
export interface EntityLink { value: MemoryRelation; candidate: boolean }
/**
 * 按真实端点投影节点、连线及证据的确认状态。
 * @param entities 当前视图的实体。
 * @param edges 保存的关系。
 * @param entries 关系的来源记录。
 * @returns 可绘制的节点和连线。
 */
export function graphScene(entities: readonly MemoryEntity[], edges: readonly MemoryRelation[],
  entries: readonly Pick<MemoryEntry, 'id' | 'status'>[]): { nodes: EntityNode[]; relations: EntityLink[] } {
  const ids = new Set(entities.map(entity => entity.id))
  const candidates = new Set(entries.filter(entry => entry.status === 'candidate').map(entry => entry.id))
  const degrees = new Map<AtlasEntityId, number>()
  const relations = edges.filter(row => ids.has(row.from) && ids.has(row.to)).map((value) => {
    for (const id of new Set([value.from, value.to])) degrees.set(id, (degrees.get(id) ?? 0) + 1)
    return { value, candidate: candidates.has(value.memoryId) }
  })
  return { nodes: entities.map(entity => ({ entity, degree: degrees.get(entity.id) ?? 0 })), relations }
}
/** 物理引擎可修改的独立节点。 */
export interface GraphNode { id: AtlasEntityId; x: number; y: number; vx?: number; vy?: number; fx?: number; fy?: number }
/** 连线端点可被引擎解析为节点对象。 */
export interface GraphLink {
  key: string
  from: AtlasEntityId
  to: AtlasEntityId
  source: AtlasEntityId | GraphNode
  target: AtlasEntityId | GraphNode
  curve: number
}
/** 仅包含绘制与模拟状态，不复制记忆正文。 */
export interface CanvasGraph { nodes: GraphNode[]; links: GraphLink[] }

/**
 * 用已保存关系的端点、标签和证据定位同一关系。
 * @param relation 已保存关系。
 * @returns 本图内稳定的关系键。
 */
export function relationKey(relation: MemoryRelation): string {
  return JSON.stringify([relation.memoryId, relation.from, relation.to, relation.label])
}

/**
 * 仅在拓扑变化时创建新容器，复用仍存在节点的坐标与固定位置。
 * @param previous 上次引擎数据。
 * @param entities 当前领域实体。
 * @param relations 当前领域关系。
 * @returns 引擎独占的节点和连线。
 */
export function reconcileGraph(
  previous: CanvasGraph, entities: readonly MemoryEntity[], relations: readonly MemoryRelation[],
): CanvasGraph {
  const oldNodes = new Map(previous.nodes.map(node => [node.id, node]))
  const nodes = entities.map((entity, index) => oldNodes.get(entity.id) ?? {
    id: entity.id, x: Math.cos(index * 2.4) * Math.sqrt(index + 1) * 28, y: Math.sin(index * 2.4) * Math.sqrt(index + 1) * 28,
  })
  const ids = new Set(nodes.map(node => node.id))
  const oldLinks = new Map(previous.links.map(link => [link.key, link]))
  const valid = relations.filter(row => ids.has(row.from) && ids.has(row.to))
  const pairs = new Map<string, string[]>()
  for (const row of valid) {
    const pair = JSON.stringify([row.from, row.to].sort())
    const group = pairs.get(pair) ?? []; group.push(relationKey(row)); pairs.set(pair, group)
  }
  const links = valid.map((row) => {
    const key = relationKey(row)
    const group = pairs.get(JSON.stringify([row.from, row.to].sort())) as string[]
    const curve = row.from === row.to ? 0.65 : group.length === 1 ? 0 : 0.18 * (group.indexOf(key) + 1) * (row.from < row.to ? 1 : -1)
    const old = oldLinks.get(key)
    return old?.curve === curve ? old : { key, from: row.from, to: row.to, source: row.from, target: row.to, curve }
  })
  return nodes.length === previous.nodes.length && links.length === previous.links.length &&
    nodes.every((node, index) => node === previous.nodes[index]) && links.every((link, index) => link === previous.links[index])
    ? previous : { nodes, links }
}

/**
 * 为当前可见节点计算等比相机，右侧浮层只占安全区，不改变节点坐标。
 * @param nodes 当前可见节点。
 * @param width 画布 CSS 像素宽度。
 * @param height 画布 CSS 像素高度。
 * @param right 右侧浮层安全间距。
 * @returns 世界坐标中心与缩放倍率。
 */
export function fitCamera(
  nodes: readonly GraphNode[], width: number, height: number, right: number,
): { x: number; y: number; zoom: number } {
  if (nodes.length === 0) return { x: 0, y: 0, zoom: 1 }
  const minX = Math.min(...nodes.map(node => node.x)); const maxX = Math.max(...nodes.map(node => node.x))
  const minY = Math.min(...nodes.map(node => node.y)); const maxY = Math.max(...nodes.map(node => node.y))
  const usable = Math.max(120, width - right)
  const zoom = Math.min(1.5, Math.max(0.25, Math.min(
    (usable - 80) / Math.max(160, maxX - minX), (height - 120) / Math.max(160, maxY - minY),
  )))
  return { x: (minX + maxX) / 2 + right / (2 * zoom), y: (minY + maxY) / 2, zoom }
}
