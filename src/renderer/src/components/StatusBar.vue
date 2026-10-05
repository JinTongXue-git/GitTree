<script setup lang="ts">
// StatusBar —— 底部状态栏（常显）
// 展示一行摘要信息：当前分支 / 远程同步状态 / 提交数
// 全静态，后续从 status --porcelain=v1 -b 的解析结果填充

// 静态阶段不需要 props，直接写死演示文案
</script>

<template>
  <div class="status-bar">
    <div class="left">
      <span class="item branch">分支：develop</span>
      <span class="item ok">与 origin 同步</span>
      <span class="item">75 个提交（11 个合并）</span>
    </div>
    <div class="right">
      <span class="item dim">Vue Flow 演示数据</span>
    </div>
  </div>
</template>

<style scoped>
.status-bar {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 12px;
  background-color: var(--color-panel);
  border-top: 1px solid var(--color-border);
  font-size: 11px;
  color: var(--color-text-secondary);
  transition:
    background-color 0.25s ease,
    border-color 0.25s ease;
}
.left,
.right {
  display: flex;
  gap: 16px;
}
.branch {
  color: var(--color-accent);
}
.ok {
  color: var(--color-green);
}
.dim {
  color: var(--color-text-muted);
}
</style>
