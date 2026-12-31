<script setup lang="ts">
// CommitEdge —— Git 地铁图式圆角正交轨道连线
// - 同轨直连：纯水平直线，干净利落
// - 分叉（isMain = true）：紧贴父节点右侧平滑拐到子分支轨道，再水平直行
// - 汇入（isMain = false）：沿来源分支轨道水平直行，紧贴合并节点左侧平滑汇入
import { computed } from 'vue'
import { BaseEdge } from '@vue-flow/core'
import type { Position } from '@vue-flow/core'

interface CommitEdgeData {
  color: string
  isMain?: boolean
  sourceLane?: number
  targetLane?: number
  railLane?: number
}

interface Props {
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  sourcePosition: Position
  targetPosition: Position
  data?: CommitEdgeData
}
const props = defineProps<Props>()

const edgePath = computed(() => {
  const sx = props.sourceX
  const sy = props.sourceY
  const tx = props.targetX
  const ty = props.targetY
  const dy = ty - sy
  const dx = tx - sx

  // 同轨或极近距离：直连
  if (Math.abs(dy) < 0.5 || dx <= 0) {
    return `M ${sx} ${sy} L ${tx} ${ty}`
  }

  const signY = dy > 0 ? 1 : -1
  const corner = Math.min(14, Math.abs(dy) / 2, Math.max(4, dx * 0.28))
  const bendOffset = Math.min(30, Math.max(corner * 1.4, dx * 0.35))
  // 汇入边靠右拐弯（保留分支自身轨道直行），分叉边靠左拐弯（离开父节点立刻进入分支轨道）
  const bendX = props.data?.isMain === false ? tx - bendOffset : sx + bendOffset

  const x1 = Math.max(sx, Math.min(tx, bendX - corner))
  const x2 = Math.max(sx, Math.min(tx, bendX + corner))
  return [
    `M ${sx} ${sy}`,
    `L ${x1} ${sy}`,
    `Q ${bendX} ${sy} ${bendX} ${sy + signY * corner}`,
    `L ${bendX} ${ty - signY * corner}`,
    `Q ${bendX} ${ty} ${x2} ${ty}`,
    `L ${tx} ${ty}`
  ].join(' ')
})

const edgeStyle = computed(() => ({
  stroke: props.data?.color ?? 'var(--color-accent)',
  strokeWidth: props.data?.isMain ? 2.5 : 2,
  fill: 'none',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
}))
</script>

<template>
  <BaseEdge :path="edgePath" :style="edgeStyle" />
</template>
