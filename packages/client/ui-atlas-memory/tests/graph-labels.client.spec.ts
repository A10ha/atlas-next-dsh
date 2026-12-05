/** 屏幕文字排布优先保留选中内容，密集时寻找空位而不覆盖节点。 @module */
import { expect, it } from 'vitest'
import { nodeLabelPositions, placeLabels, relationLabelPositions, type LabelRect } from '../src/client/graph-labels.ts'

const bounds = { x: 0, y: 0, width: 1000, height: 600 }
function overlaps(a: LabelRect, b: LabelRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}
it('shows sparse node names including isolated nodes and retains a stable free slot', () => {
  const requests = Array.from({ length: 43 }, (_, index) => ({ key: `n:${index}`, priority: 100,
    positions: nodeLabelPositions(60 + index % 9 * 105, 50 + Math.floor(index / 9) * 105, 8, 70, 19) }))
  const placed = placeLabels(requests, bounds, [], new Map())
  expect(placed).toHaveLength(43)
  expect(placed.every((label, index) => placed.slice(index + 1).every(other => !overlaps(label.rect, other.rect)))).toBe(true)
  expect(placeLabels(requests, bounds, [], new Map(placed.map(label => [label.key, label.slot])))).toEqual(placed)
})
it('protects selected names and relationship labels from lower-priority and node obstacles', () => {
  const crowded = { x: 200, y: 200, width: 80, height: 19 }
  const free = { ...crowded, y: 240 }
  const placed = placeLabels([
    { key: 'ordinary', priority: 100, positions: [crowded] },
    { key: 'selected', priority: 600, positions: [crowded] },
    { key: 'edge', priority: 450, positions: [crowded, free] },
    { key: 'over-node', priority: 100, positions: [{ ...crowded, x: 400 }] },
  ], bounds, [{ x: 400, y: 200, width: 20, height: 20 }], new Map())
  expect(placed.map(label => label.key)).toEqual(['selected', 'edge'])
  expect(placed[1]?.slot).toBe(1)
  expect(relationLabelPositions({ x: 100, y: 100 }, { x: 100, y: 100 }, 0.65, 60, 19)
    .every(rect => Number.isFinite(rect.x) && Number.isFinite(rect.y))).toBe(true)
})
it.each([80, 200])('keeps dense %i-node labels bounded and nonoverlapping', (count) => {
  const requests = Array.from({ length: count }, (_, index) => ({ key: `n:${index}`, priority: index === 0 ? 600 : 100,
    positions: nodeLabelPositions(500 + Math.cos(index * 2.4) * Math.sqrt(index) * 23,
      300 + Math.sin(index * 2.4) * Math.sqrt(index) * 16, 7, 96, 19) }))
  const placed = placeLabels(requests, bounds, [], new Map())
  expect(placed[0]?.key).toBe('n:0')
  expect(placed.every((label, index) => placed.slice(index + 1).every(other => !overlaps(label.rect, other.rect)))).toBe(true)
  expect(placed.every(({ rect }) => rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 1000 && rect.y + rect.height <= 600)).toBe(true)
})

it('places labels on both sides of a nonzero curved edge and omits empty or out-of-bounds requests', () => {
  const positions = relationLabelPositions({ x: 100, y: 100 }, { x: 500, y: 200 }, 0.2, 60, 19)
  expect(positions).toHaveLength(10)
  expect(positions[0]?.x).not.toBe(positions[1]?.x)
  expect(positions.every(rect => Number.isFinite(rect.x) && Number.isFinite(rect.y))).toBe(true)
  expect(placeLabels([
    { key: 'empty', priority: 100, positions: [] },
    { key: 'outside', priority: 100, positions: [{ x: -100, y: 10, width: 60, height: 19 }] },
    { key: 'edge', priority: 100, positions },
  ], bounds, [], new Map([['edge', 100]]))).toEqual([{ key: 'edge', slot: 0, rect: positions[0] }])
})
