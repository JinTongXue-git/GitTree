import type { Edge, Node } from '@vue-flow/core'
import type { CommitDto } from '@src/shared/repository-types'
import { COLUMN_GAP } from './graphInteraction'
import { GRAPH_LANE_GAP, layoutCommitDag } from './layoutCommitGraph'

export interface CommitNodeData {
  label: string
  color: string
  hash: string
  subject: string
  isMerge: boolean
  isHead: boolean
  isSelected: boolean
  lane: number
}

export interface CommitEdgeData {
  color: string
  isMain?: boolean
  railY?: number
  sourceLane?: number
  targetLane?: number
  railLane?: number
}

export type CommitGraphNode = Node<CommitNodeData>
export type CommitGraphEdge = Edge<CommitEdgeData>

interface CommitGraph {
  nodes: CommitGraphNode[]
  edges: CommitGraphEdge[]
  laneCount: number
}

/**
 * 把主进程返回的不可变提交 DTO 转成 Vue Flow 图数据。
 * 布局由纯函数 layoutCommitDag 计算：拓扑排序 + 主干优先 + 动态轨道回收。
 */
export function buildCommitGraph(commits: CommitDto[], selectedHash: string | null): CommitGraph {
  const layout = layoutCommitDag(commits, COLUMN_GAP, GRAPH_LANE_GAP)

  const nodes: CommitGraphNode[] = layout.nodes.map((item) => ({
    id: item.commit.hash,
    type: 'commit',
    position: { x: item.x, y: item.y },
    data: {
      label: `${item.commit.shortHash} ${item.commit.subject}`,
      color: item.color,
      hash: item.commit.hash,
      subject: item.commit.subject,
      isMerge: item.commit.isMerge,
      isHead: item.commit.isHead,
      isSelected: item.commit.hash === selectedHash,
      lane: item.lane
    },
    selectable: true,
    deletable: false,
    ariaLabel: `${item.commit.shortHash} ${item.commit.subject}`
  }))

  const edges: CommitGraphEdge[] = layout.edges.map((edge, index) => ({
    id: edge.id,
    type: 'commit-edge',
    source: edge.sourceHash,
    target: edge.targetHash,
    data: {
      color: edge.color,
      isMain: edge.isMain,
      sourceLane: edge.sourceLane,
      targetLane: edge.targetLane,
      railLane: edge.railLane
    },
    animated: false,
    zIndex: edge.isMain ? index + 100 : index
  }))

  return { nodes, edges, laneCount: layout.laneCount }
}
