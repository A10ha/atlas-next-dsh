/** 按屏幕像素排布节点名称和关系标签；避开节点与已占用文字。 @module */

/** 屏幕坐标中的矩形。 */
export interface LabelRect { x: number; y: number; width: number; height: number }
/** 按优先级尝试的一组文字位置。 */
export interface LabelRequest { key: string; priority: number; positions: readonly LabelRect[] }
/** 已接受的位置及其候选序号。 */
export interface PlacedLabel { key: string; rect: LabelRect; slot: number }

/**
 * 优先保留上帧位置，再寻找无重叠空位；拥挤时省略低优先级标签。
 * @param requests 当前可见标签及其候选位置。
 * @param bounds 可绘制文字的屏幕范围。
 * @param obstacles 当前节点的屏幕占用范围。
 * @param previous 上帧采用的候选序号，减少拖动期间的位置抖动。
 * @returns 按优先级排列且互不重叠的标签。
 */
export function placeLabels(
  requests: readonly LabelRequest[], bounds: LabelRect, obstacles: readonly LabelRect[], previous: ReadonlyMap<string, number>,
): PlacedLabel[] {
  const occupied = [...obstacles]
  const placed: PlacedLabel[] = []
  for (const request of [...requests].sort((a, b) => b.priority - a.priority || a.key.localeCompare(b.key))) {
    const cached = previous.get(request.key)
    const slots = request.positions.map((_, index) => index)
    if (cached !== undefined && cached < slots.length) slots.unshift(...slots.splice(cached, 1))
    for (const slot of slots) {
      const rect = request.positions[slot]
      if (rect === undefined || rect.x < bounds.x || rect.y < bounds.y ||
        rect.x + rect.width > bounds.x + bounds.width || rect.y + rect.height > bounds.y + bounds.height) continue
      if (occupied.some(other => rect.x < other.x + other.width + 3 && rect.x + rect.width + 3 > other.x &&
        rect.y < other.y + other.height + 3 && rect.y + rect.height + 3 > other.y)) continue
      occupied.push(rect); placed.push({ key: request.key, rect, slot }); break
    }
  }
  return placed
}

/**
 * 在节点四周以统一间距贴近排布名称，不使用文字引线或远处空位。
 * @param x 节点屏幕横坐标。
 * @param y 节点屏幕纵坐标。
 * @param radius 节点屏幕半径。
 * @param width 标签宽度。
 * @param height 标签高度。
 * @returns 下、上、右、左四个等间距候选矩形。
 */
export function nodeLabelPositions(x: number, y: number, radius: number, width: number, height: number): LabelRect[] {
  const gap = 7
  return [
    { x: x - width / 2, y: y + radius + gap, width, height },
    { x: x - width / 2, y: y - radius - gap - height, width, height },
    { x: x + radius + gap, y: y - height / 2, width, height },
    { x: x - radius - gap - width, y: y - height / 2, width, height },
  ]
}

/**
 * 关系标签沿实际曲线寻找空位，保持水平文字便于阅读。
 * @param from 起点的屏幕坐标。
 * @param to 终点的屏幕坐标。
 * @param curve 连线曲率；自关联使用右上方环形区域。
 * @param width 标签宽度。
 * @param height 标签高度。
 * @returns 线段两侧的候选矩形。
 */
export function relationLabelPositions(
  from: { x: number; y: number }, to: { x: number; y: number }, curve: number, width: number, height: number,
): LabelRect[] {
  const dx = to.x - from.x; const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < 1) return nodeLabelPositions(from.x + 26, from.y - 26, 12, width, height)
  return [0.5, 0.35, 0.65, 0.22, 0.78].flatMap((t) => {
    const x = from.x + dx * t + 2 * (1 - t) * t * dy * curve
    const y = from.y + dy * t - 2 * (1 - t) * t * dx * curve
    return [-1, 1].map(side => ({ x: x - width / 2 + side * dy / length * 10,
      y: y - height / 2 - side * dx / length * 10, width, height }))
  })
}
