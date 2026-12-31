export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 2
export const CLICK_SLOP = 4
export const NODE_RADIUS = 9
export const COLUMN_GAP = 110

type Point = { x: number; y: number }

// 只补偿圆点，不放大轨道和边锚点。密集时留出相邻圆点间隙。
export function nodeScale(zoom: number): number {
  return Math.max(1, Math.min(15 / zoom, COLUMN_GAP * 0.8) / (2 * NODE_RADIUS))
}

export function movedBeyondClick(start: Point, point: Point): boolean {
  return (point.x - start.x) ** 2 + (point.y - start.y) ** 2 > CLICK_SLOP ** 2
}

// point 是画布坐标。以 CSS 像素计算容错，再转到画布坐标；与屏幕 DPI 无关。
// buildCommitGraph 从左到右排列，二分后只检查命中半径内的列。
export function nearestCommit<T extends { position: Point }>(nodes: readonly T[], point: Point, zoom: number): T | null {
  const radius = Math.max(18, NODE_RADIUS * zoom + 8) / zoom
  const x = point.x - NODE_RADIUS
  const y = point.y - NODE_RADIUS
  let low = 0
  let high = nodes.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (nodes[mid].position.x < x - radius) low = mid + 1
    else high = mid
  }
  let best: T | null = null
  let distance = radius ** 2
  for (let i = low; i < nodes.length; i++) {
    const position = nodes[i].position
    if (position.x > x + radius) break
    const squared = (position.x - x) ** 2 + (position.y - y) ** 2
    if (squared <= distance) {
      distance = squared
      best = nodes[i]
    }
  }
  return best
}
