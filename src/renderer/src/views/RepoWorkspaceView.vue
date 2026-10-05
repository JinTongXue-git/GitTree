<script setup lang="ts">
// RepoWorkspaceView —— 仓库工作区（路由页：/repo）
// 职责 = 布局 + 状态中枢：
//   布局：GraphCanvas 铺满全屏打底，Toolbar / IconRail / LeftSidebar /
//         CommitDetailPanel / StatusBar 全部 absolute 浮在画布上面
//   状态：activeTool（左侧栏开/关 + 显示哪块）、selectedLabel（点选的节点）
// 组件不互相通信，全部"子 → view 上报，view → 子 下发"（props/emit，单向数据流）

import { ref } from 'vue'
import GraphCanvas from '@renderer/components/GraphCanvas.vue'
import Topbar from '@renderer/components/workspace/Topbar.vue'
import FunctionalityIcon from '@renderer/components/FunctionalityIcon.vue'
import LeftSidebar from '@renderer/components/LeftSidebar.vue'
import CommitDetailPanel from '@renderer/components/CommitDetailPanel.vue'
import StatusBar from '@renderer/components/StatusBar.vue'

// 演示用的仓库路径（接通"选仓库页"后由路由参数/全局状态传入）
const REPOSITORY_PATH = 'D:/GithubOpen/look-Git/remoteGIT_80'

// 左侧栏状态：null = 收起；'branches' / 'commits' / ... = 展开对应面板
const activeTool = ref<string | null>(null)

// 右侧详情栏状态：null = 未选中节点；否则是节点名牌文字
const selectedLabel = ref<string | null>(null)

// IconRail 上报点击：同一个再点一次 = 收起，不同的 = 切换面板
function toggleTool(id: string): void {
  activeTool.value = activeTool.value === id ? null : id
}

// GraphCanvas 上报节点点击 → 右侧详情栏显示
function onSelectNode(node: { data: { label: string } }): void {
  selectedLabel.value = node.data.label
}
</script>

<template>
  <div class="workspace">
    <!-- 第 0 层：画布，铺满全屏（栏都浮在它上面） -->
    <GraphCanvas class="layer inset0" @node-click="onSelectNode" />

    <!-- 第 1 层：顶栏（常显） -->
    <Topbar class="layer topbar-layer" :repo-path="REPOSITORY_PATH" />

    

    <!-- 第 1 层：左图标列（常显）+ 可收起的左侧边栏（垫在图标列右边） -->
    <FunctionalityIcon class="layer rail-layer" :active-tool="activeTool" @toggle="toggleTool" />
    <LeftSidebar class="layer left-panel-layer" :active-tool="activeTool" />

    <!-- 第 1 层：右侧详情栏（常显）+ 底部状态栏（常显） -->
    <CommitDetailPanel class="layer right-panel-layer" :selected-label="selectedLabel" />
    <StatusBar class="layer status-layer" />
  </div>
</template>

<style scoped>
.workspace {
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background-color: var(--color-canvas);
}
.layer {
  position: absolute;
}
/* 画布：全屏打底 */
.inset0 {
  /* 画布：全屏打底，栏都浮在它上面 */
  inset: 0;
}
/* 顶栏：贴顶 */
.topbar-layer {
  top: 0;
  left: 0;
  right: 0;
  height: 52px;
  z-index: 100;
}
/* 左图标列：顶栏之下、底栏之上，贴左 */
.rail-layer {
  top: 44px;
  bottom: 28px;
  left: 0;
  z-index: 10;
}
/* 左侧边栏：从图标列右侧滑出 */
.left-panel-layer {
  top: 44px;
  bottom: 28px;
  left: 48px;
  z-index: 9;
}
/* 右侧详情栏：贴右 */
.right-panel-layer {
  top: 44px;
  bottom: 28px;
  right: 0;
  z-index: 10;
}
/* 底部状态栏：贴底 */
.status-layer {
  bottom: 0;
  left: 0;
  right: 0;
  height: 28px;
  z-index: 10;
}
</style>
