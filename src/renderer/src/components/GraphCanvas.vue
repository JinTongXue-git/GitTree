<script setup lang="ts">
// GraphCanvas —— 画布层：Vue Flow 铺满整个工作区（最底层）
// 节点/边长相 = 文档/look-Git风格样板④：圆点提交节点 + 彩色贝塞尔连线
// 演示数据 = 样板④的分支图：main 居中主干 + feature/login 上方（已合回）+ feature/ui 下方（开放端）
// 接通 git:log 后，nodes/edges 换成提交实体的转换产物

import { markRaw } from 'vue'
import { VueFlow } from '@vue-flow/core'
// NodeTypesObject / EdgeTypesObject：Vue Flow 对 types 注册表的类型定义
import type { EdgeTypesObject, NodeTypesObject } from '@vue-flow/core'
// Vue Flow 基础样式必须引（连线/端点定位全在里面），theme-default 是默认主题
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import CommitNode from './graph/CommitNode.vue'
import CommitEdge from './graph/CommitEdge.vue'

// 自定义节点/边类型注册：type === 'commit' / 'commit-edge' 用对应组件渲染
// markRaw：组件对象不要做成响应式（Vue Flow 官方要求）
// as xxx：Vue Flow 的类型定义对组件要求过严（要求带全 Props 字段），
// 实际运行没问题，这里显式断言放行（Vue Flow 社区通用写法）
const nodeTypes = { commit: markRaw(CommitNode) } as NodeTypesObject
const edgeTypes = { 'commit-edge': markRaw(CommitEdge) } as EdgeTypesObject

// ---- 数据形状 ----
// color 全部传主题变量的全称引用（如 'var(--color-green)'），
// 好处：暗/亮主题切换时节点和连线自动换色，不用重新生成数据
interface CommitNodeData {
  label: string
  color: string
  isMerge?: boolean
}
interface CommitEdgeData {
  color: string
  isMain?: boolean
}
interface DemoNode {
  id: string
  type: string
  position: { x: number; y: number }
  data: CommitNodeData
}
interface DemoEdge {
  id: string
  type: string
  source: string
  target: string
  data: CommitEdgeData
}

// 分支色（CSS 变量全称引用）
const ACCENT = 'var(--color-accent)'
const GREEN = 'var(--color-green)'
const PURPLE = 'var(--color-purple)'

// 节点坐标照搬风格样板④的 SVG 布局（左→右时间轴，主分支居中，功能分支上下交替）
const nodes: DemoNode[] = [
  { id: 'm1', type: 'commit', position: { x: 60, y: 150 }, data: { label: 'main(1) 初始化仓库', color: ACCENT } },
  { id: 'm2', type: 'commit', position: { x: 150, y: 150 }, data: { label: 'main(2) 发布 v1.0.0', color: ACCENT } },
  { id: 'l1', type: 'commit', position: { x: 230, y: 70 }, data: { label: 'login(1) 手机号校验', color: GREEN } },
  { id: 'l2', type: 'commit', position: { x: 300, y: 70 }, data: { label: 'login(2) 登录表单完善', color: GREEN } },
  { id: 'mg', type: 'commit', position: { x: 380, y: 150 }, data: { label: 'merge: login → main', color: GREEN, isMerge: true } },
  { id: 'm3', type: 'commit', position: { x: 470, y: 150 }, data: { label: 'main(3) 日常提交', color: ACCENT } },
  { id: 'u1', type: 'commit', position: { x: 550, y: 230 }, data: { label: 'ui(1) 界面骨架', color: PURPLE } },
  { id: 'u2', type: 'commit', position: { x: 620, y: 230 }, data: { label: 'ui(2) 主题变量', color: PURPLE } },
  { id: 'm4', type: 'commit', position: { x: 720, y: 150 }, data: { label: 'main(4) 最新提交', color: ACCENT } }
]

// 连线：主干 accent 2.5px；feature/login 绿色 2px（分出→两提交→合回）；feature/ui 紫色 2px（开放端）
const edges: DemoEdge[] = [
  { id: 'e-m1-m2', type: 'commit-edge', source: 'm1', target: 'm2', data: { color: ACCENT, isMain: true } },
  { id: 'e-m2-mg', type: 'commit-edge', source: 'm2', target: 'mg', data: { color: ACCENT, isMain: true } },
  { id: 'e-mg-m3', type: 'commit-edge', source: 'mg', target: 'm3', data: { color: ACCENT, isMain: true } },
  { id: 'e-m3-m4', type: 'commit-edge', source: 'm3', target: 'm4', data: { color: ACCENT, isMain: true } },
  { id: 'e-m2-l1', type: 'commit-edge', source: 'm2', target: 'l1', data: { color: GREEN } },
  { id: 'e-l1-l2', type: 'commit-edge', source: 'l1', target: 'l2', data: { color: GREEN } },
  { id: 'e-l2-mg', type: 'commit-edge', source: 'l2', target: 'mg', data: { color: GREEN } },
  { id: 'e-m3-u1', type: 'commit-edge', source: 'm3', target: 'u1', data: { color: PURPLE } },
  { id: 'e-u1-u2', type: 'commit-edge', source: 'u1', target: 'u2', data: { color: PURPLE } }
]

// 把"点了个节点"冒泡给工作区 → 右侧详情栏显示
// Vue Flow 的 node-click 回调参数是 { event, node }，这里只关心 node
const emit = defineEmits<{ nodeClick: [node: { data: { label: string } }] }>()

function onNodeClick(payload: { node: { data: { label: string } } }): void {
  emit('nodeClick', payload.node)
}
</script>

<template>
  <div class="canvas-root">
    <VueFlow :nodes="nodes" :edges="edges" :node-types="nodeTypes" :edge-types="edgeTypes" :nodes-connectable="false" :nodes-draggable="false" fit-view-on-init @node-click="onNodeClick" />
  </div>
</template>

<style scoped>
.canvas-root {
  width: 100%;
  height: 100%;
  /* 22px 点阵画布（颜色走主题变量，暗/亮自动切换），省掉 @vue-flow/background 依赖 */
  background-color: var(--color-canvas);
  background-image: radial-gradient(var(--color-canvas-dot) 1px, transparent 1px);
  background-size: 22px 22px;
  transition: background-color 0.25s ease;
}
</style>
