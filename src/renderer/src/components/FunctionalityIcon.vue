
<template>
  <div class="rail">
    <!-- 图标直接手写内联 SVG（stroke 描线风格，不引图标库） -->
    <button
      class="rail-btn workspace-tool"
      :class="{ active: activeTool === 'workspace', changed: dirty }"
      :aria-pressed="activeTool === 'workspace'"
      title="工作区"
      @click="onToggle('workspace')"
    >
      <svg viewBox="0 0 24 24">
        <path d="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
        <path d="M7 12h10M7 16h6" />
      </svg>
    </button>

    <button
      class="rail-btn"
      :class="{ active: activeTool === 'stash' }"
      :aria-pressed="activeTool === 'stash'"
      title="Stash"
      @click="onToggle('stash')"
    >
      <svg viewBox="0 0 24 24">
        <rect x="3" y="4" width="18" height="4" rx="1" />
        <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M9 12h6" />
      </svg>
    </button>

    <button
      class="rail-btn"
      :class="{ active: activeTool === 'commits' }"
      title="提交历史"
      @click="onToggle('commits')"
    >
      <svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="2.2" /><circle cx="18" cy="12" r="2.2" /><path d="M8.2 12h7.6" /></svg>
    </button>

    <button
      class="rail-btn"
      :class="{ active: activeTool === 'branches' }"
      title="分支"
      @click="onToggle('branches')"
    >
      <svg viewBox="0 0 24 24"><path d="M6 6v8a5 5 0 0 0 5 5h7" /><circle cx="6" cy="6" r="2.2" /><circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="19" r="2.2" /></svg>
    </button>

    <button
      class="rail-btn"
      :class="{ active: activeTool === 'tags' }"
      title="标签"
      @click="onToggle('tags')"
    >
      <svg viewBox="0 0 24 24"><path d="M4 11V4h7l9 9-7 7-9-9z" /><circle cx="8.5" cy="8.5" r="1.3" /></svg>
    </button>

    <button
      class="rail-btn"
      :class="{ active: activeTool === 'remote' }"
      title="远程"
      @click="onToggle('remote')"
    >
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" /><path d="M4 12h16M12 4c2.6 2.6 2.6 11.4 0 16M12 4c-2.6 2.6-2.6 11.4 0 16" /></svg>
    </button>

    <div class="rail-spacer" />

    <button
      class="rail-btn"
      :class="{ active: activeTool === 'settings' }"
      title="设置"
      @click="onToggle('settings')"
    >
      <svg viewBox="0 0 24 24"><path d="M4 7h8M18 7h2M4 17h4M12 17h8M4 12h10M20 12h0" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /><circle cx="17" cy="12" r="2" /></svg>
    </button>
  </div>
</template>
<script setup lang="ts">
// IconRail —— 最左侧的图标按钮列（常显，48px 宽）
// 职责：点一下 → 工作区弹出对应的左侧边栏；再点同一个 → 收起
// "当前哪个被激活"不归它管，归父组件（RepoWorkspaceView）管，它只负责上报点击

interface Props {
  // 当前激活的工具 id（用于高亮），null = 全部收起
  activeTool: string | null
  dirty: boolean
}
defineProps<Props>()

const emit = defineEmits<{ toggle: [id: string] }>()

function onToggle(id: string): void {
  emit('toggle', id)
}
</script>
<style scoped>
.rail {
  width: 48px;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 0;
  gap: 4px;
  background-color: var(--color-panel);
  border-right: 1px solid var(--color-border);
  transition:
    background-color 0.25s ease,
    border-color 0.25s ease;
}
.rail-btn {
  width: 36px;
  height: 36px;
  border: none;
  border-radius: 8px;
  background: transparent;
  /* 默认用最弱一级文字色：图标列整体"退后"，悬停才亮起来 */
  color: var(--color-text-faint);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}
.rail-btn:hover {
  background: var(--color-panel-raised);
  color: var(--color-text-secondary);
}
.workspace-tool.changed {
  position: relative;
}
.workspace-tool.changed::after {
  content: '';
  position: absolute;
  top: 5px;
  right: 4px;
  width: 7px;
  height: 7px;
  border: 2px solid var(--color-panel);
  border-radius: 50%;
  background: var(--color-yellow);
}
/* 激活态：界面强调色（炽橙）半透明底 + 同色图标 + 左侧橙条 */
.rail-btn.active {
  background: var(--color-accent-soft);
  color: var(--color-accent-ui);
  position: relative;
}
.rail-btn.active::before {
  content: '';
  position: absolute;
  left: -6px;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 2px;
  background: var(--color-accent-ui);
}
.rail-btn svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rail-spacer {
  flex: 1;
}
</style>
