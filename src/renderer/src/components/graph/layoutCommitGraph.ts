/**
 * 纯 TypeScript 提交图 DAG 布局引擎（与 Vue Flow 渲染层解耦）。
 *
 * 核心策略（业界通用的 Git 地铁图 / 动态轨道回收算法）：
 * 1. 拓扑排序（newest → oldest）：保证每条父子边严格满足 x(parent) < x(child)，即使存在时间错位或 rebase 也不倒流。
 * 2. 主干优先：HEAD / 当前分支的 first-parent 链优先占据第 0 轨（水平直线贯通）。
 * 3. 动态轨道分配与即时回收：维护活跃轨道槽位数组，分支合并结束或到达根提交后立刻释放槽位给新支线复用；
 *    被合并后删除的历史匿名分支同样获得独立临时轨道，不再全部挤进同一条 null 轨。
 * 4. 锚定右侧最新提交：分页追加更早历史时，最新提交保持在右侧原点附近，已浏览区域不跳出视口。
 * 5. 确定性配色：沿轨道继承颜色，新开支线尽量避开当前相邻活跃轨道的颜色。
 */
import type { CommitDto } from '@src/shared/repository-types'

export const GRAPH_LANE_GAP = 56
export const GRAPH_ORIGIN_X = 60
export const GRAPH_ORIGIN_Y = 120

export const BRANCH_COLORS = [
  'var(--color-accent)',
  'var(--color-green)',
  'var(--color-purple)',
  'var(--color-orange)',
  'var(--color-cyan)',
  'var(--color-pink)',
  'var(--color-yellow)'
] as const

export interface LayoutNode {
  commit: CommitDto
  column: number
  lane: number
  x: number
  y: number
  color: string
}

export interface LayoutEdge {
  id: string
  sourceHash: string
  targetHash: string
  parentIndex: number
  sourceLane: number
  targetLane: number
  /** 该边在水平延伸阶段所在的轨道（用于地铁图式直角圆角绕行）。 */
  railLane: number
  color: string
  isMain: boolean
}

export interface DagLayoutResult {
  /** 严格按 x 递增排列（旧在左、新在右），便于 nearestCommit 二分命中。 */
  nodes: LayoutNode[]
  edges: LayoutEdge[]
  laneCount: number
}

interface LaneSlot {
  expectedHash: string | null
  colorIndex: number
}

/**
 * 拓扑排序（返回 newest → oldest，即子提交一定排在父提交之前）。
 * 在入度为 0 的候选节点中优先选择：HEAD 分支优先（仅影响无依赖并列起点），其次按输入列表顺序（保持 git log 稳定顺序）。
 */
function topoSortNewestFirst(commits: readonly CommitDto[]): CommitDto[] {
  const byHash = new Map<string, CommitDto>()
  const inputOrder = new Map<string, number>()
  for (let i = 0; i < commits.length; i++) {
    byHash.set(commits[i].hash, commits[i])
    inputOrder.set(commits[i].hash, i)
  }

  // childCount[h] = 已加载提交中有多少个子提交指向 h
  const childCount = new Map<string, number>()
  for (const commit of commits) {
    if (!childCount.has(commit.hash)) childCount.set(commit.hash, 0)
  }
  for (const commit of commits) {
    const seen = new Set<string>()
    for (const parent of commit.parentHashes) {
      if (byHash.has(parent) && !seen.has(parent)) {
        seen.add(parent)
        childCount.set(parent, (childCount.get(parent) ?? 0) + 1)
      }
    }
  }

  const ready: CommitDto[] = []
  for (const commit of commits) {
    if ((childCount.get(commit.hash) ?? 0) === 0) ready.push(commit)
  }

  const priority = (commit: CommitDto): number => (inputOrder.get(commit.hash) ?? 0)
  ready.sort((a, b) => priority(a) - priority(b))

  const ordered: CommitDto[] = []
  const visited = new Set<string>()

  while (ready.length > 0) {
    const current = ready.shift()!
    if (visited.has(current.hash)) continue
    visited.add(current.hash)
    ordered.push(current)

    const seen = new Set<string>()
    for (const parentHash of current.parentHashes) {
      const parent = byHash.get(parentHash)
      if (!parent || seen.has(parentHash)) continue
      seen.add(parentHash)
      const next = (childCount.get(parentHash) ?? 1) - 1
      childCount.set(parentHash, next)
      if (next === 0) {
        // 二分插入以保持 ready 列表按原始顺序递增（稳定且高效）
        const key = priority(parent)
        let lo = 0
        let hi = ready.length
        while (lo < hi) {
          const mid = (lo + hi) >>> 1
          if (priority(ready[mid]) <= key) lo = mid + 1
          else hi = mid
        }
        ready.splice(lo, 0, parent)
      }
    }
  }

  // 防御性兜底：异常循环图（正常 Git DAG 不会触发）按原始顺序补齐
  if (ordered.length < commits.length) {
    for (const commit of commits) {
      if (!visited.has(commit.hash)) ordered.push(commit)
    }
  }
  return ordered
}

function pickColorIndex(slots: readonly LaneSlot[], nearLane: number, nextSeq: number): number {
  const neighborColors = new Set<number>()
  for (const idx of [nearLane - 1, nearLane + 1]) {
    if (idx >= 0 && idx < slots.length && slots[idx].expectedHash !== null) {
      neighborColors.add(slots[idx].colorIndex)
    }
  }
  for (let offset = 0; offset < BRANCH_COLORS.length; offset++) {
    const candidate = (nextSeq + offset) % BRANCH_COLORS.length
    if (!neighborColors.has(candidate)) return candidate
  }
  return nextSeq % BRANCH_COLORS.length
}

function findFreeSlot(slots: LaneSlot[], allowLaneZero: boolean, nextColorSeq: () => number): number {
  const start = allowLaneZero ? 0 : 1
  for (let i = start; i < slots.length; i++) {
    if (slots[i].expectedHash === null) return i
  }
  if (!allowLaneZero && slots.length === 0) {
    slots.push({ expectedHash: null, colorIndex: 0 })
  }
  const index = slots.length
  const colorIndex = index === 0 ? 0 : pickColorIndex(slots, index, nextColorSeq())
  slots.push({ expectedHash: null, colorIndex })
  return index
}

export function layoutCommitDag(
  commits: readonly CommitDto[],
  columnGap: number,
  laneGap = GRAPH_LANE_GAP
): DagLayoutResult {
  if (commits.length === 0) return { nodes: [], edges: [], laneCount: 0 }

  const byHash = new Map<string, CommitDto>(commits.map((commit) => [commit.hash, commit]))
  const ordered = topoSortNewestFirst(commits)
  const lanes: LaneSlot[] = []
  let colorSeq = 1
  const takeColorSeq = (): number => colorSeq++

  const nodeByHash = new Map<string, LayoutNode>()
  const edgeSpecs: Array<{
    id: string
    sourceHash: string
    targetHash: string
    parentIndex: number
    targetLane: number
    preferredRailLane: number
    color: string
    isMain: boolean
  }> = []

  // 若存在 HEAD，先确保其占第 0 轨的主干身份；否则第一个尖端拿第 0 轨
  const headHash = commits.find((commit) => commit.isHead)?.hash ?? null
  let maxLaneUsed = 0

  const total = ordered.length
  for (let rank = 0; rank < total; rank++) {
    const commit = ordered[rank]
    const matchingSlots: number[] = []
    for (let i = 0; i < lanes.length; i++) {
      if (lanes[i].expectedHash === commit.hash) matchingSlots.push(i)
    }

    let lane: number
    let colorIndex: number
    if (matchingSlots.length > 0) {
      // 多条支线汇向同一个祖先提交时，保留最小轨道号，释放其余重复槽位实现轨道回收
      lane = matchingSlots[0]
      colorIndex = lanes[lane].colorIndex
      for (let m = 1; m < matchingSlots.length; m++) {
        lanes[matchingSlots[m]].expectedHash = null
      }
    } else if (headHash === commit.hash || (!headHash && rank === 0)) {
      if (lanes.length === 0) {
        lanes.push({ expectedHash: commit.hash, colorIndex: 0 })
      }
      lane = 0
      colorIndex = 0
      if (lanes[0].expectedHash !== null && lanes[0].expectedHash !== commit.hash) {
        // 原第 0 轨上的支线被让位给一个空闲轨道，保证 HEAD 始终钉在主轨
        const displaced = lanes[0].expectedHash
        const displacedColor = lanes[0].colorIndex
        const moveTo = findFreeSlot(lanes, false, takeColorSeq)
        lanes[moveTo] = { expectedHash: displaced, colorIndex: displacedColor }
      }
      lanes[0] = { expectedHash: commit.hash, colorIndex: 0 }
    } else {
      // 其他分支尖端或已删除分支的匿名链：存在 HEAD 时不抢占第 0 轨主干，保持主干视觉清晰
      const allowZero = !headHash
      lane = findFreeSlot(lanes, allowZero, takeColorSeq)
      colorIndex = lane === 0 ? 0 : pickColorIndex(lanes, lane, takeColorSeq())
      lanes[lane] = { expectedHash: commit.hash, colorIndex }
    }

    if (lane > maxLaneUsed) maxLaneUsed = lane
    const column = total - 1 - rank
    const x = -rank * columnGap + GRAPH_ORIGIN_X
    const y = lane * laneGap + GRAPH_ORIGIN_Y
    const nodeColor = BRANCH_COLORS[colorIndex % BRANCH_COLORS.length]
    nodeByHash.set(commit.hash, { commit, column, lane, x, y, color: nodeColor })

    // 先释放当前槽位，再把父提交（尤其是 first-parent）重新挂进轨道
    lanes[lane].expectedHash = null

    if (commit.parentHashes.length === 0) {
      // 到达真正的根提交：槽位立即保持 null，供后续新分支复用
      continue
    }

    // 即使 first-parent 尚未加载到当前页，也保留该轨道占用，避免分页加载后既有匿名节点跳轨
    const firstParent = commit.parentHashes[0]
    if (!byHash.has(firstParent)) {
      const existingSlot = lanes.findIndex((slot) => slot.expectedHash === firstParent)
      if (existingSlot === -1) {
        lanes[lane] = { expectedHash: firstParent, colorIndex }
      }
    }

    const loadedParents = commit.parentHashes
      .map((hash, parentIndex) => ({ hash, parentIndex }))
      .filter(({ hash }) => byHash.has(hash))

    for (const { hash: parentHash, parentIndex } of loadedParents) {
      if (parentIndex === 0) {
        // first-parent 优先沿本线继续；若另一条更低轨道已在等待此父提交，则释放本轨并汇入
        const existingSlot = lanes.findIndex((slot) => slot.expectedHash === parentHash)
        if (existingSlot === -1) {
          lanes[lane] = { expectedHash: parentHash, colorIndex }
          edgeSpecs.push({
            id: `${parentHash}:${commit.hash}:${parentIndex}`,
            sourceHash: parentHash,
            targetHash: commit.hash,
            parentIndex,
            targetLane: lane,
            preferredRailLane: lane,
            color: nodeColor,
            isMain: true
          })
        } else {
          // 已有轨道在等待这个父提交（常见于支线分叉点）：连向那个更主干的轨道
          const targetColor = BRANCH_COLORS[lanes[existingSlot].colorIndex % BRANCH_COLORS.length]
          edgeSpecs.push({
            id: `${parentHash}:${commit.hash}:${parentIndex}`,
            sourceHash: parentHash,
            targetHash: commit.hash,
            parentIndex,
            targetLane: lane,
            preferredRailLane: lane,
            color: nodeColor === BRANCH_COLORS[0] ? targetColor : nodeColor,
            isMain: true
          })
        }
      } else {
        // 次父（merge / octopus merge）：若尚无轨道跟踪该分支尖端，分配最紧凑的空闲槽位
        let branchSlot = lanes.findIndex((slot) => slot.expectedHash === parentHash)
        if (branchSlot === -1) {
          branchSlot = findFreeSlot(lanes, false, takeColorSeq)
          const branchColor = pickColorIndex(lanes, branchSlot, takeColorSeq())
          lanes[branchSlot] = { expectedHash: parentHash, colorIndex: branchColor }
        }
        if (branchSlot > maxLaneUsed) maxLaneUsed = branchSlot
        edgeSpecs.push({
          id: `${parentHash}:${commit.hash}:${parentIndex}`,
          sourceHash: parentHash,
          targetHash: commit.hash,
          parentIndex,
          targetLane: lane,
          preferredRailLane: branchSlot,
          color: BRANCH_COLORS[lanes[branchSlot].colorIndex % BRANCH_COLORS.length],
          isMain: false
        })
      }
    }
  }

  // 输出按 x 递增排列（旧在左、新在右），保证 nearestCommit 二分命中严格成立
  const nodes = [...nodeByHash.values()].sort((a, b) => a.x - b.x || a.y - b.y)
  const edges: LayoutEdge[] = edgeSpecs.map((spec) => {
    const source = nodeByHash.get(spec.sourceHash)!
    return {
      id: spec.id,
      sourceHash: spec.sourceHash,
      targetHash: spec.targetHash,
      parentIndex: spec.parentIndex,
      sourceLane: source.lane,
      targetLane: spec.targetLane,
      railLane: spec.preferredRailLane,
      color: spec.color,
      isMain: spec.isMain
    }
  })

  return { nodes, edges, laneCount: maxLaneUsed + 1 }
}
