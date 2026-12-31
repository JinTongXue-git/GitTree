import type { Edge, Node } from '@vue-flow/core'
import type { CommitDto } from '@src/shared/repository-types'
import { COLUMN_GAP } from './graphInteraction'

export interface CommitNodeData {
  label: string
  color: string
  hash: string
  subject: string
  isMerge: boolean
  isHead: boolean
  isSelected: boolean
}

export interface CommitEdgeData {
  color: string
  isMain?: boolean
}

export type CommitGraphNode = Node<CommitNodeData>
export type CommitGraphEdge = Edge<CommitEdgeData>

const COLORS = [
  'var(--color-accent)',
  'var(--color-green)',
  'var(--color-purple)',
  'var(--color-orange)',
  'var(--color-cyan)',
  'var(--color-pink)',
  'var(--color-yellow)',
]

interface CommitGraph {
  nodes: CommitGraphNode[]
  edges: CommitGraphEdge[]
}

/**
 * 把主进程返回的不可变提交 DTO 转成 Vue Flow 图数据。
 * git log 默认按新到旧返回，因此这里反转为旧提交在左、新提交在右。
 */
export function buildCommitGraph(commits: CommitDto[], selectedHash: string | null): CommitGraph {
  const ordered = [...commits].reverse()
  const byHash = new Map(commits.map((commit) => [commit.hash, commit]))
  // 匿名轨道用 null 而不是合法分支名。当前分支优先，其余按首次出现分配，追加旧页只会新增轨道。
  const branchOf = (commit: CommitDto): string | null => commit.ownerBranchName ?? commit.headBranchName
  const branchNames = [
    ...new Set([
      ...commits.filter((commit) => commit.headBranchName).map((commit) => commit.headBranchName as string),
      ...commits.map(branchOf),
    ]),
  ]
  const laneByBranch = new Map(branchNames.map((name, index) => [name, index]))
  const colorByBranch = new Map(
    branchNames.map((name, index) => [name, COLORS[index % COLORS.length]]),
  )
  const indexByHash = new Map(ordered.map((commit, index) => [commit.hash, index]))

  const nodes: CommitGraphNode[] = ordered.map((commit, index) => {
    const branch = branchOf(commit)
    const lane = laneByBranch.get(branch) ?? 0
    const color = colorByBranch.get(branch) ?? COLORS[0]
    return {
      id: commit.hash,
      type: 'commit',
      // 以最新一条为原点，向左追加历史时，已显示的节点不会整页跳出视口。
      position: { x: (index - ordered.length + 1) * COLUMN_GAP + 60, y: lane * 92 + 120 },
      data: {
        label: `${commit.shortHash} ${commit.subject}`,
        color,
        hash: commit.hash,
        subject: commit.subject,
        isMerge: commit.isMerge,
        isHead: commit.isHead,
        isSelected: commit.hash === selectedHash,
      },
      selectable: true,
      deletable: false,
      ariaLabel: `${commit.shortHash} ${commit.subject}`,
    }
  })

  const edges: CommitGraphEdge[] = []
  for (const child of ordered) {
    const childIndex = indexByHash.get(child.hash) ?? 0
    const childBranch = branchOf(child)
    for (const [parentIndex, parentHash] of child.parentHashes.entries()) {
      if (!byHash.has(parentHash)) continue
      const parent = byHash.get(parentHash)
      if (!parent) continue
      const branch = parentIndex === 0 ? childBranch : branchOf(parent)
      edges.push({
        id: `${parentHash}:${child.hash}:${parentIndex}`,
        type: 'commit-edge',
        source: parentHash,
        target: child.hash,
        data: {
          color: colorByBranch.get(branch) ?? COLORS[0],
          isMain: parentIndex === 0,
        },
        animated: false,
        zIndex: childIndex,
      })
    }
  }

  return { nodes, edges }
}
