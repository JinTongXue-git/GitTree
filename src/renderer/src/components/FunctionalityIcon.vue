
<template>
  <div class="rail">
    <!-- 五个入口：图标直接手写内联 SVG（stroke 描线风格，不引图标库） -->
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
// 职责：五个工具入口。点一下 → 工作区弹出对应的左侧边栏；再点同一个 → 收起
// "当前哪个被激活"不归它管，归父组件（RepoWorkspaceView）管，它只负责上报点击

interface Props {
  // 当前激活的工具 id（用于高亮），null = 全部收起
  activeTool: string | null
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
  color: var(--color-text-secondary);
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
}
/* 激活态：主色半透明底色 + 主色图标 + 左侧色条 */
.rail-btn.active {
  background: color-mix(in srgb, var(--color-accent) 14%, transparent);
  color: var(--color-accent);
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
  background: var(--color-accent);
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
