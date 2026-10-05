<template>
  <!-- 收起时 translateX 滑出屏幕；open 类 = activeTool 非空 -->
  <aside class="left-sidebar" :class="{ open: activeTool !== null }">
    <!-- 每个工具一块内容，activeTool 指谁谁显示 -->
    <template v-if="activeTool === 'commits'">
      <h3 class="panel-title">提交历史</h3>
      <ul class="plain-list">
        <li v-for="c in COMMITS" :key="c.hash" class="commit-row">
          <span class="commit-hash">{{ c.hash }}</span>
          <span class="commit-msg">{{ c.msg }}</span>
        </li>
      </ul>
    </template>

    <template v-else-if="activeTool === 'branches'">
      <h3 class="panel-title">分支</h3>
      <ul class="plain-list">
        <li
          v-for="b in BRANCHES"
          :key="b.name"
          class="branch-row"
          :class="{ current: b.current }"
        >
          <span class="branch-dot" />
          <span class="branch-name">{{ b.name }}</span>
          <span v-if="b.current" class="branch-mark">HEAD</span>
        </li>
      </ul>
    </template>

    <template v-else-if="activeTool === 'tags'">
      <h3 class="panel-title">标签</h3>
      <ul class="plain-list">
        <li v-for="t in TAGS" :key="t" class="tag-row">
          <span class="tag-badge">{{ t }}</span>
        </li>
      </ul>
    </template>

    <template v-else-if="activeTool === 'remote'">
      <h3 class="panel-title">远程</h3>
      <ul class="plain-list">
        <li v-for="r in REMOTES" :key="r.name" class="remote-row">
          <span class="remote-name">{{ r.name }}</span>
          <span class="remote-url">{{ r.url }}</span>
        </li>
      </ul>
      <div class="remote-actions">
        <button class="sb-btn">Fetch</button>
        <button class="sb-btn">Pull</button>
        <button class="sb-btn">Push</button>
      </div>
    </template>

    <template v-else-if="activeTool === 'settings'">
      <h3 class="panel-title">设置</h3>
      <ul class="plain-list">
        <li class="setting-row">默认拉取策略：--ff-only</li>
        <li class="setting-row">主题：跟随系统</li>
        <li class="setting-row">语言：简体中文</li>
      </ul>
    </template>
  </aside>
</template>
<script setup lang="ts">
// LeftSidebar —— 左侧边栏（可收起）
// 行为完全由父组件传入的 activeTool 决定：
//   activeTool = 'branches' → 展示分支面板并滑出
//   activeTool = null      → 整体滑出屏幕（收起）
// 内容全是静态占位数据，后续每一块各自接真实数据源

interface Props {
  activeTool: string | null
}
defineProps<Props>()

interface BranchItem {
  name: string
  current: boolean
}
const BRANCHES: BranchItem[] = [
  { name: 'main', current: false },
  { name: 'develop', current: true },
  { name: 'release/1.0', current: false },
  { name: 'hotfix/xss', current: false },
]

interface CommitItem {
  hash: string
  msg: string
}
const COMMITS: CommitItem[] = [
  { hash: 'a1b2c3d', msg: '项目里程碑' },
  { hash: 'e4f5a6b', msg: '新版本路由注册' },
  { hash: 'c7d8e9f', msg: '增强 XSS 过滤' },
  { hash: '0f1a2b3', msg: '修复依赖漏洞' },
]

const TAGS: string[] = ['v1.0.0', 'v1.0.1']

const REMOTES: { name: string; url: string }[] = [
  { name: 'origin', url: 'github.com/JinTongXue-git/test-test-test' },
]
</script>
<style scoped>
.left-sidebar {
  width: 240px;
  height: 100%;
  padding: 12px;
  background-color: var(--color-panel);
  border-right: 1px solid var(--color-border);
  /* 收起：整体滑到屏幕左侧外；open 时归位 */
  transform: translateX(-110%);
  transition:
    transform 0.2s ease,
    background-color 0.25s ease,
    border-color 0.25s ease;
  overflow-y: auto;
}
.left-sidebar.open {
  transform: translateX(0);
}
.panel-title {
  margin: 4px 0 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-primary);
}
.plain-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.commit-row {
  display: flex;
  flex-direction: column;
  padding: 6px 8px;
  border-radius: 6px;
}
.commit-row:hover {
  background: var(--color-panel-raised);
}
.commit-hash {
  font-family: Consolas, monospace;
  font-size: 11px;
  color: var(--color-pink);
}
.commit-msg {
  font-size: 12px;
  color: var(--color-text-primary);
}
.branch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--color-text-primary);
}
.branch-row:hover {
  background: var(--color-panel-raised);
}
.branch-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-text-muted);
}
.branch-row.current .branch-dot {
  background: var(--color-accent);
}
.branch-row.current .branch-name {
  color: var(--color-accent);
  font-weight: 500;
}
.branch-mark {
  margin-left: auto;
  font-size: 10px;
  color: #ffffff;
  background: var(--color-accent);
  border-radius: 4px;
  padding: 1px 6px;
}
.tag-row {
  padding: 6px 8px;
}
/* 标签徽标：黄色 chip 样式（同风格样板的 tag 徽标） */
.tag-badge {
  font-family: Consolas, monospace;
  font-size: 12px;
  color: var(--color-yellow);
  background: color-mix(in srgb, var(--color-yellow) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-yellow) 45%, transparent);
  border-radius: 6px;
  padding: 2px 8px;
}
.remote-row {
  display: flex;
  flex-direction: column;
  padding: 6px 8px;
}
.remote-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-primary);
}
.remote-url {
  font-size: 11px;
  color: var(--color-text-muted);
}
.remote-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.sb-btn {
  flex: 1;
  height: 26px;
  font-size: 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  background-color: var(--color-panel-raised);
  color: var(--color-text-primary);
  cursor: pointer;
  transition: filter 0.15s ease;
}
.sb-btn:hover {
  filter: brightness(1.12);
}
.setting-row {
  padding: 6px 8px;
  font-size: 12px;
  color: var(--color-text-primary);
}
</style>
