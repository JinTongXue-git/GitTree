<script setup lang="ts">
// GraphCanvas 只负责渲染图，不持有 Git 或仓库状态。
import { computed, markRaw, onUnmounted, shallowRef, watch } from 'vue'
import { useVueFlow, VueFlow } from '@vue-flow/core'
import type { EdgeTypesObject, NodeTypesObject } from '@vue-flow/core'
import type { CommitDto } from '@src/shared/repository-types'
import { registerAgentHooks } from '@renderer/agent/bridge'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import CommitNode from './graph/CommitNode.vue'
import CommitEdge from './graph/CommitEdge.vue'
import { buildCommitGraph, type CommitGraphNode } from './graph/buildCommitGraph'
import { CLICK_SLOP, MAX_ZOOM, MIN_ZOOM, NODE_RADIUS, movedBeyondClick, nearestCommit, nodeScale } from './graph/graphInteraction'

const props = defineProps<{
  commits: CommitDto[]
  selectedHash: string | null
  focusHash: string | null
}>()

const nodeTypes = { commit: markRaw(CommitNode) } as NodeTypesObject
const edgeTypes = { 'commit-edge': markRaw(CommitEdge) } as EdgeTypesObject
const emit = defineEmits<{ selectCommit: [hash: string] }>()
const graph = computed(() => buildCommitGraph(props.commits, props.selectedHash))
const { fitView, setCenter, screenToFlowCoordinate, viewport, zoomTo } = useVueFlow()
const zoom = computed(() => viewport.value.zoom)

const unregisterAgentGraph = registerAgentHooks({
  getZoom: () => zoom.value,
  setZoom: (mode, target) => {
    if (mode === 'in') void zoomTo(Math.min(MAX_ZOOM, zoom.value * 1.4))
    else if (mode === 'out') void zoomTo(Math.max(MIN_ZOOM, zoom.value / 1.4))
    else if (mode === 'reset') void zoomTo(1)
    else if (mode === 'fit') void fitView({ padding: 0.16 })
    else if (typeof target === 'number' && Number.isFinite(target)) {
      void zoomTo(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, target)))
    }
  }
})
onUnmounted(unregisterAgentGraph)
const nearby = shallowRef<CommitGraphNode | null>(null)
const marker = computed(() => {
  const node = nearby.value
  if (!node) return undefined
  return {
    left: `${viewport.value.x + (node.position.x + NODE_RADIUS) * zoom.value}px`,
    top: `${viewport.value.y + (node.position.y + NODE_RADIUS) * zoom.value}px`,
    borderColor: node.data?.color
  }
})
watch([graph, () => viewport.value.x, () => viewport.value.y, zoom], () => { nearby.value = null })

watch(
  () => props.focusHash,
  (hash) => {
    const node = graph.value.nodes.find((item) => item.id === hash)
    if (node) void setCenter(node.position.x + NODE_RADIUS, node.position.y + NODE_RADIUS, { zoom: 1 })
  },
  { flush: 'post' }
)

function hit(event: MouseEvent): CommitGraphNode | null {
  const point = screenToFlowCoordinate({ x: event.clientX, y: event.clientY })
  return nearestCommit(graph.value.nodes, point, zoom.value)
}

// 不捕获指针、不拦截滚轮。由 Vue Flow 处理平移，只有未越过阈值的单指点击才选择。
let press: { x: number; y: number } | null = null
function start(event: PointerEvent): void {
  nearby.value = null
  press = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY } : null
}
function move(event: PointerEvent): void {
  if (event.buttons) {
    if (press && movedBeyondClick(press, { x: event.clientX, y: event.clientY })) press = null
    return
  }
  nearby.value = hit(event)
}
function cancelPress(): void {
  nearby.value = null
  press = null
}
function selectNearby(event: MouseEvent): void {
  const origin = press
  press = null
  if (!origin || event.button !== 0 || movedBeyondClick(origin, { x: event.clientX, y: event.clientY })) return
  const node = hit(event)
  if (node) emit('selectCommit', node.id)
}
function onNodeClick(payload: { event: MouseEvent | TouchEvent; node: { id: string } }): void {
  // 语义点击没有 pointerdown 和坐标，直接按目标节点处理。
  if (payload.event.detail === 0) emit('selectCommit', payload.node.id)
}
</script>

<template>
  <div class="canvas-root" :style="{ '--commit-size': `${NODE_RADIUS * 2}px`, '--commit-scale': nodeScale(zoom) }">
    <div
      class="graph-surface"
      :class="{ 'near-commit': nearby }"
      :title="nearby?.data?.label"
      @pointerdown.capture="start"
      @pointermove.capture="move"
      @pointercancel="cancelPress"
      @pointerleave="cancelPress"
      @click.capture="selectNearby"
    >
      <VueFlow
        :nodes="graph.nodes"
        :edges="graph.edges"
        :node-types="nodeTypes"
        :edge-types="edgeTypes"
        :min-zoom="MIN_ZOOM"
        :max-zoom="MAX_ZOOM"
        :pane-click-distance="CLICK_SLOP"
        :nodes-connectable="false"
        :nodes-draggable="false"
        :elements-selectable="true"
        :delete-key-code="null"
        fit-view-on-init
        @node-click="onNodeClick"
      />
      <span v-if="nearby" class="hit-preview" :style="marker" aria-hidden="true" />
    </div>
    <div v-if="commits.length" class="zoom-controls" role="group" aria-label="提交图缩放">
      <button aria-label="缩小提交图" :disabled="zoom <= MIN_ZOOM" @click="zoomTo(Math.max(MIN_ZOOM, zoom / 1.4))">−</button>
      <button class="zoom-level" aria-label="恢复为 100%" title="恢复为 100%" @click="zoomTo(1)">{{ Math.round(zoom * 100) }}%</button>
      <button aria-label="放大提交图" :disabled="zoom >= MAX_ZOOM" @click="zoomTo(Math.min(MAX_ZOOM, zoom * 1.4))">+</button>
    </div>
    <div v-if="props.commits.length === 0" class="empty-graph">
      这个仓库还没有可展示的提交
    </div>
  </div>
</template>

<style scoped>
.canvas-root {
  width: 100%;
  height: 100%;
  background-color: var(--color-canvas);
  background-image: radial-gradient(var(--color-canvas-dot) 1px, transparent 1px);
  background-size: 22px 22px;
  transition: background-color 0.25s ease;
}
.graph-surface { position: absolute; inset: 0; overflow: hidden; }
.near-commit :deep(.vue-flow__pane), .near-commit :deep(.vue-flow__edge) { cursor: pointer; }
.hit-preview {
  position: absolute;
  width: 30px;
  height: 30px;
  transform: translate(-50%, -50%);
  pointer-events: none;
  border: 1px dashed;
  border-radius: 50%;
  opacity: 0.7;
}
.zoom-controls {
  position: absolute;
  z-index: 7;
  bottom: 16px;
  right: 16px;
  display: flex;
  padding: 3px;
  border: 1px solid var(--color-border-strong);
  border-radius: 10px;
  background: var(--color-panel);
  box-shadow: var(--shadow-panel);
}
.zoom-controls button {
  width: 30px;
  height: 28px;
  background: transparent;
  border: 0;
  border-radius: 6px;
  color: var(--color-text-primary);
  font-size: 18px;
  cursor: pointer;
}
.zoom-controls .zoom-level { width: 50px; font-size: 12px; font-variant-numeric: tabular-nums; }
.zoom-controls button:hover:not(:disabled) { background: var(--color-panel-hover); }
.zoom-controls button:disabled { opacity: 0.4; cursor: default; }
.empty-graph {
  position: absolute;
  inset: 50% auto auto 50%;
  transform: translate(-50%, -50%);
  color: var(--color-text-muted);
  font-size: 13px;
  pointer-events: none;
}
</style>
