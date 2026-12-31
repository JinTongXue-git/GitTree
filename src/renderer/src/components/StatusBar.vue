<script setup lang="ts">
import type { RepositorySnapshot } from '@src/shared/repository-types'

defineProps<{
  repository: RepositorySnapshot
  busy: boolean
}>()
const emit = defineEmits<{ loadMore: [] }>()
</script>

<template>
  <div class="status-bar">
    <div class="left">
      <span class="item branch">分支：{{ repository.currentBranch ?? '游离 HEAD' }}</span>
      <span v-if="repository.isDirty" class="item dirty">有未提交改动</span>
      <span v-else class="item ok">工作区干净</span>
      <span class="item">{{ repository.commitCount }} 个提交（{{ repository.mergeCount }} 个合并）</span>
    </div>
    <div class="right">
      <span v-if="repository.ahead || repository.behind" class="item dim">↑{{ repository.ahead }} ↓{{ repository.behind }}</span>
      <span v-else class="item dim">{{ repository.remotes.length ? `${repository.remotes.length} 个远端` : '无远程' }}</span>
      <template v-if="repository.loadedCommitCount < repository.commitCount">
        <span class="item dim" aria-live="polite">图中已加载 {{ repository.loadedCommitCount }} / {{ repository.commitCount }}</span>
        <button class="load-more" :disabled="busy" title="加载更早的提交" @click="emit('loadMore')">加载更多</button>
      </template>
      <span v-if="busy" class="item dim">Git 操作中…</span>
    </div>
  </div>
</template>

<style scoped>
.status-bar { height: 100%; display: flex; align-items: center; justify-content: space-between; padding: 0 12px; background: var(--color-panel); border-top: 1px solid var(--color-border); font-size: 11px; color: var(--color-text-secondary); transition: background-color 0.25s ease, border-color 0.25s ease; }
.left, .right { display: flex; align-items: center; gap: 16px; min-width: 0; }
.load-more {
  flex-shrink: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: 5px;
  padding: 2px 9px;
  font: inherit;
  color: var(--color-accent-ui);
  background: var(--color-panel-raised);
  cursor: pointer;
}
.load-more:hover:not(:disabled) { border-color: currentColor; }
.load-more:disabled { opacity: 0.55; cursor: wait; }
.item { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.branch { color: var(--color-accent-ui); }
.ok { color: var(--color-green); }
.dirty { color: var(--color-yellow); }
.dim { color: var(--color-text-muted); }
</style>
