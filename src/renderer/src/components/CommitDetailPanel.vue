<script setup lang="ts">
// CommitDetailPanel —— 右侧详情栏（常显，不收起）
// 设计意图：将来"点画布节点 → 查该提交详情 → 显示在这里"
// 现在先用 selectedLabel 演示数据通路：点节点，右侧立刻能看到节点名牌
// 接通 git:log / cat-file 之后，这里换成 CommitEntity 的字段渲染

interface Props {
  // 当前选中节点的 label；null = 还没点过任何节点
  selectedLabel: string | null
}
defineProps<Props>()
</script>

<template>
  <aside class="detail-panel">
    <h3 class="panel-title">提交详情</h3>

    <!-- 没点节点：占位提示 -->
    <div v-if="selectedLabel === null" class="placeholder">
      <svg viewBox="0 0 24 24" class="ph-icon">
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v5M12 16v0.5" />
      </svg>
      <p>点击画布中的节点<br />查看提交详情</p>
    </div>

    <!-- 点了节点：演示数据通路（字段等接通 git 后填充） -->
    <div v-else class="detail-body">
      <div class="field">
        <span class="field-label">节点</span>
        <span class="field-value">{{ selectedLabel }}</span>
      </div>
      <div class="field">
        <span class="field-label">提交哈希</span>
        <span class="field-value mono">（待接通 git:log）</span>
      </div>
      <div class="field">
        <span class="field-label">作者 / 日期</span>
        <span class="field-value mono">（待接通 git:log）</span>
      </div>
      <div class="field">
        <span class="field-label">变更统计</span>
        <span class="field-value mono">（待接通 diff-tree）</span>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.detail-panel {
  width: 280px;
  height: 100%;
  padding: 12px;
  background-color: var(--color-panel);
  border-left: 1px solid var(--color-border);
  transition:
    background-color 0.25s ease,
    border-color 0.25s ease;
  overflow-y: auto;
}
.panel-title {
  margin: 4px 0 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-primary);
}
.placeholder {
  margin-top: 40px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  color: var(--color-text-muted);
  font-size: 12px;
  text-align: center;
}
.ph-icon {
  width: 34px;
  height: 34px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
}
.detail-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.field-label {
  font-size: 11px;
  color: var(--color-text-muted);
}
.field-value {
  font-size: 12px;
  color: var(--color-text-primary);
  word-break: break-all;
}
.mono {
  font-family: Consolas, monospace;
}
</style>
