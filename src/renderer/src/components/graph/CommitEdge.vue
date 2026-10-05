<script setup lang="ts">
// CommitEdge —— 提交连线（Vue Flow 自定义边）
// 还原风格样板的连线规格：贝塞尔曲线过渡；主干 2.5px、分支 2px；颜色 = 分支色
// 分支色由边数据 data.color 传入（CSS 变量全称引用，主题切换自动跟随）
import { computed } from 'vue'
import { BaseEdge, getBezierPath } from '@vue-flow/core'
import type { Position } from '@vue-flow/core'

// 边数据形状（由 GraphCanvas 构造边时传入）
interface CommitEdgeData {
  // 连线颜色（CSS 变量引用，如 var(--color-accent)）
  color: string
  // 是否主干连线（main 2.5px，普通分支 2px）
  isMain?: boolean
}

interface Props {
  // Vue Flow 计算好的两端坐标和出线/进线方向，原样用于生成路径
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  sourcePosition: Position
  targetPosition: Position
  data?: CommitEdgeData
}
const props = defineProps<Props>()

// 生成贝塞尔曲线路径
// getBezierPath 接收单个对象参数，返回 [路径, 标签x, 标签y, 偏移x, 偏移y]，这里只用路径
const edgePath = computed(() => {
  return getBezierPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    sourcePosition: props.sourcePosition,
    targetX: props.targetX,
    targetY: props.targetY,
    targetPosition: props.targetPosition
  })
})

// 连线样式：颜色 = 分支色，粗细 = 主干 2.5 / 分支 2
const edgeStyle = computed(() => {
  return {
    stroke: props.data?.color ?? 'var(--color-accent)',
    strokeWidth: props.data?.isMain ? 2.5 : 2
  }
})
</script>

<template>
  <BaseEdge :path="edgePath[0]" :style="edgeStyle" />
</template>
