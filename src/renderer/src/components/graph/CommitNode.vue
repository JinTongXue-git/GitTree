<script setup lang="ts">
// CommitNode —— 提交节点（Vue Flow 自定义节点）
// 还原风格样板里的提交圆点长相：
//   普通提交 = 分支色实心圆 + 画布底色 3px"挖边"
//   merge 提交 = 文字色亮底 + 来源分支色 3px 描边
//   悬停 = 圆点放大 1.22 倍 + 同色光晕；选中 = 外圈 2px 同色高亮环
// 分支色不写死在组件里，由节点数据 data.color 传入
// （值是 CSS 变量全称引用，例如 'var(--color-green)'，主题切换自动跟着变）
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'

// 节点数据形状（由 GraphCanvas 构造节点时传入）
interface CommitNodeData {
  // 节点名牌文字（点节点后右侧详情栏显示）
  label: string
  // 分支色（CSS 变量引用，如 var(--color-accent)）
  color: string
  // 是否为 merge 提交（长相不同：亮底 + 分支色描边）
  isMerge?: boolean
  isHead?: boolean
  isSelected?: boolean
}

interface Props {
  // Vue Flow 会把 node.data 原样传进来
  data: CommitNodeData
}
const props = defineProps<Props>()

// 把分支色灌进 CSS 变量 --commit-color，模板里的三层圆全靠它取色
// 好处：组件内部不用写 if else 判断颜色，merge / 选中的变化全在 CSS 里
const cssVariables = computed(() => ({ '--commit-color': props.data.color }))
</script>

<template>
  <div
    class="commit-node"
    :class="{ 'is-merge': data.isMerge, 'is-head': data.isHead, 'is-selected': data.isSelected }"
    :style="cssVariables"
    :title="data.label"
    :aria-label="data.label"
  >
    <span class="commit-visual">
      <span class="commit-halo" />
      <span class="commit-selected-ring" />
      <span class="commit-core" />
    </span>
    <!-- 边的锚点：左进右出；纯视觉隐藏，也不响应鼠标 -->
    <Handle type="target" :position="Position.Left" class="commit-handle" />
    <Handle type="source" :position="Position.Right" class="commit-handle" />
  </div>
</template>

<style scoped>
/* 节点根容器：一个 18px 的定位框，三层圆都绝对定位在它上面 */
.commit-node {
  position: relative;
  width: var(--commit-size, 18px);
  height: var(--commit-size, 18px);
  /* 点击可选中节点 */
  cursor: pointer;
}
.commit-visual {
  position: absolute;
  inset: 0;
  transform: scale(var(--commit-scale, 1));
}
.commit-halo, .commit-selected-ring {
  pointer-events: none;
}

/* 圆点本体：分支色实心 + 画布底色挖边 */
.commit-core {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background-color: var(--commit-color);
  border: 3px solid var(--color-node-ring);
  transition: transform 0.15s ease;
}

/* merge 提交：亮底（文字色）+ 分支色描边 */
.commit-node.is-merge .commit-core {
  background-color: var(--color-text-primary);
  border-color: var(--commit-color);
}

/* 悬停放大（只在圆点上做，不碰 Vue Flow 的外层包装） */
.commit-node:hover .commit-core {
  transform: scale(1.22);
}

/* 光晕：比圆点大一圈的实心圆，悬停时半透明浮现 */
.commit-halo {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 30px;
  height: 30px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background-color: var(--commit-color);
  opacity: 0;
  transition: opacity 0.15s ease;
}
.commit-node:hover .commit-halo {
  opacity: 0.5;
}

/* 选中高亮环：空心圆环，选中时浮现 */
.commit-selected-ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 30px;
  height: 30px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  border: 2px solid var(--commit-color);
  opacity: 0;
  transition: opacity 0.15s ease;
}
.commit-node.is-selected .commit-selected-ring {
  opacity: 0.85;
}

/* 边锚点：视觉隐藏 + 不响应鼠标（连线已禁用，这里只是加固） */
.commit-handle {
  opacity: 0;
  pointer-events: none;
}
</style>
