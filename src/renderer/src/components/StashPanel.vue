<script setup lang="ts">
import { computed } from 'vue'
import type { RepositorySnapshot, StashEntryAction, StashPushAction } from '@src/shared/repository-types'
import { STASH_MESSAGE_LIMIT, stashProblem } from '@src/shared/stash-validation'

const props = defineProps<{ repository: RepositorySnapshot; busy: boolean }>()
const emit = defineEmits<{ act: [action: StashPushAction]; entry: [action: StashEntryAction] }>()
const message = defineModel<string>('message', { required: true })
const includeUntracked = defineModel<boolean>('includeUntracked', { required: true })
const action = computed<StashPushAction>(() => ({
  kind: 'stashPush',
  message: message.value,
  includeUntracked: includeUntracked.value
}))
const problem = computed(() => stashProblem(props.repository, action.value))
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

function save(): void {
  if (!props.busy && !problem.value) emit('act', action.value)
}
</script>

<template>
  <aside class="stash-panel" aria-label="Stash">
    <h3>Stash <small>{{ repository.stashes.length }}</small></h3>
    <form @submit.prevent="save">
      <label for="stash-message">说明（可选）</label>
      <input
        id="stash-message"
        v-model="message"
        :maxlength="STASH_MESSAGE_LIMIT"
        :disabled="busy"
        autocomplete="off"
        placeholder="留空由 Git 自动生成"
      />
      <label class="include-untracked">
        <input id="stash-untracked" v-model="includeUntracked" type="checkbox" :disabled="busy" />
        包含未跟踪文件（{{ repository.workspace.untracked.length }}）
      </label>
      <p id="stash-hint" role="status">{{ problem ?? '保存后将从工作区和暂存区移除这些改动。' }}</p>
      <div class="git-actions">
        <button type="submit" :disabled="busy || !!problem" aria-describedby="stash-hint">
          Stash 当前改动
        </button>
      </div>
    </form>
    <ol v-if="repository.stashes.length" aria-label="Stash 列表">
      <li v-for="entry in repository.stashes" :key="entry.ref">
        <code>{{ entry.ref }}</code>
        <div>{{ entry.message || '（无说明）' }}</div>
        <time :datetime="entry.dateIso" :title="entry.dateIso">{{ date.format(new Date(entry.dateIso)) }}</time>
        <div class="git-actions">
          <button
            type="button"
            :disabled="busy"
            :aria-label="`Pop ${entry.ref}`"
            title="应用到工作区，成功后移除此记录"
            @click="emit('entry', { kind: 'stashPop', ref: entry.ref, hash: entry.hash })"
          >
            Pop
          </button>
          <button
            type="button"
            class="drop"
            :disabled="busy"
            :aria-label="`Drop ${entry.ref}`"
            title="删除此记录，不应用改动"
            @click="emit('entry', { kind: 'stashDrop', ref: entry.ref, hash: entry.hash })"
          >
            Drop
          </button>
        </div>
      </li>
    </ol>
    <p v-else class="empty">暂无 Stash 记录。</p>
  </aside>
</template>

<style scoped>
.stash-panel {
  width: 264px;
  padding: 12px;
  overflow-y: auto;
  background: var(--color-panel);
  border-right: 1px solid var(--color-border);
  font-size: 12px;
  line-height: 1.5;
}
h3 {
  margin: 4px 0 12px;
  font-size: 13px;
  font-weight: 500;
}
small, p, time {
  color: var(--color-text-muted);
}
form {
  display: grid;
  gap: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--color-border);
}
#stash-message {
  min-width: 0;
  padding: 7px 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font: inherit;
}
#stash-message:focus {
  outline: 1px solid var(--color-accent-ui);
}
.include-untracked {
  display: flex;
  align-items: center;
  gap: 6px;
  accent-color: var(--color-accent-ui);
}
form button:enabled {
  background: var(--color-accent-soft);
  border-color: var(--color-accent-ui);
  color: var(--color-accent-ui);
}
.git-actions .drop:enabled {
  color: var(--color-danger);
}
ol {
  padding: 0;
  list-style: none;
}
li, .empty {
  padding: 12px 0;
}
li {
  display: grid;
  gap: 4px;
  overflow-wrap: anywhere;
  user-select: text;
  border-bottom: 1px solid var(--color-border);
}
code {
  color: var(--color-accent-ui);
}
</style>
