<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { commitProblem } from '@src/shared/commit-validation'
import type {
  ChangedFile,
  WorkspaceAction,
  WorkspaceChanges,
  WorkspaceGroup,
  WorkspacePatch
} from '@src/shared/repository-types'
import DiffPatch from './DiffPatch.vue'

const props = defineProps<{ changes: WorkspaceChanges; busy: boolean }>()
const emit = defineEmits<{ act: [action: WorkspaceAction] }>()
const message = defineModel<string>('message', { required: true })
const problem = computed(() => commitProblem(message.value, props.changes))
const labels = { staged: '已暂存', modified: '未暂存', untracked: '未跟踪' }
const groups: WorkspaceGroup[] = ['staged', 'modified', 'untracked']
const statuses: Record<string, string> = {
  A: '新增',
  M: '修改',
  D: '删除',
  R: '重命名',
  C: '复制',
  T: '类型变化',
  U: '冲突',
  '?': '未跟踪'
}
const clean = computed(() => groups.every((group) => !props.changes[group].length))
const stageAllBlock = computed(() => {
  const { modified, untracked } = props.changes
  if (modified.some((file) => file.status === 'U')) return '请先在外部解决冲突并刷新，再使用全部暂存。'
  if (untracked.some((file) => file.path.endsWith('/'))) return '包含嵌套仓库，请先在外部处理并刷新。'
  return ''
})
const selected = shallowRef<{ group: WorkspaceGroup; file: ChangedFile } | null>(null)
const patch = shallowRef<WorkspacePatch | null>(null)
const error = ref('')
const loading = ref(false)

function displayPath(file: ChangedFile): string {
  return file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
}

function changeIndex(group: WorkspaceGroup, path: string): void {
  if (group === 'staged') emit('act', { kind: 'unstage', path })
  else emit('act', { kind: 'stage', group, path })
}

function commit(): void {
  if (props.busy || problem.value) return
  emit('act', { kind: 'commit', message: message.value })
}

// 部分暂存时优先保留原分组；整份文件移组后继续显示它在新分组中的差异。
watch(
  () => props.changes,
  (changes) => {
    const current = selected.value
    if (!current) return
    for (const group of [current.group, ...groups.filter((item) => item !== current.group)]) {
      const file = changes[group].find((item) => item.path === current.file.path)
      if (file) {
        selected.value = { group, file }
        return
      }
    }
    selected.value = null
  }
)

watch(selected, async (selection, _, onCleanup) => {
  let stale = false
  onCleanup(() => {
    stale = true
  })
  patch.value = null
  error.value = ''
  loading.value = !!selection
  if (!selection) return
  try {
    const result = await window.repositoryApi.workspacePatch(selection.group, selection.file.path)
    if (stale) return
    if (result.ok) patch.value = result.value
    else error.value = result.error.message
  } catch {
    if (!stale) error.value = '无法读取文件差异，请刷新后重试。'
  } finally {
    if (!stale) loading.value = false
  }
})
</script>

<template>
  <section class="workspace-panel">
    <aside class="file-list" aria-label="工作区文件">
      <div class="list-heading git-actions">
        <h3>工作区</h3>
        <button
          :disabled="busy || !!stageAllBlock || (!changes.modified.length && !changes.untracked.length)"
          @click="emit('act', { kind: 'stageAll' })"
        >
          全部暂存
        </button>
      </div>
      <form class="commit-form" @submit.prevent="commit">
        <label for="commit-message">提交信息</label>
        <textarea
          id="commit-message"
          v-model="message"
          :disabled="busy"
          rows="3"
          aria-describedby="commit-hint"
          placeholder="简要描述这次改动…"
        />
        <div class="git-actions">
          <p id="commit-hint" role="status">{{ problem ?? `仅提交已暂存的 ${changes.staged.length} 项改动` }}</p>
          <button type="submit" :disabled="busy || !!problem">提交</button>
        </div>
      </form>
      <p v-if="stageAllBlock" class="stage-note">{{ stageAllBlock }}</p>
      <details v-for="group in groups" :key="group" :data-group="group" open>
        <summary>{{ labels[group] }} <span class="count">{{ changes[group].length }}</span></summary>
        <div v-for="file in changes[group]" :key="file.path" class="file-row">
          <button
            class="file-select"
            :title="displayPath(file)"
            :aria-label="`${labels[group]} · ${statuses[file.status]} · ${displayPath(file)}`"
            :aria-pressed="selected?.group === group && selected.file.path === file.path"
            :disabled="busy"
            @click="selected = { group, file }"
          >
            <span class="status" :class="file.status" :title="statuses[file.status]">{{ file.status }}</span>
            <span class="path"><small v-if="file.oldPath">{{ file.oldPath }} → </small>{{ file.path }}</span>
          </button>
          <button
            class="index-action"
            :aria-label="`${group === 'staged' ? '取消暂存' : '暂存'} ${file.path}`"
            :disabled="busy || file.status === 'U' || file.path.endsWith('/')"
            @click="changeIndex(group, file.path)"
          >
            {{ group === 'staged' ? '取消暂存' : '暂存' }}
          </button>
        </div>
      </details>
    </aside>
    <section class="preview" aria-label="工作区差异" :aria-busy="loading">
      <p v-if="clean" class="empty">工作区干净，没有未提交的改动。</p>
      <p v-else-if="!selected" class="empty">选择左侧文件查看差异。</p>
      <template v-else>
        <header>
          <span>{{ labels[selected.group] }} · {{ statuses[selected.file.status] }}</span>
          <h3>{{ displayPath(selected.file) }}</h3>
        </header>
        <p v-if="loading">正在读取差异…</p>
        <p v-else-if="error" role="alert">{{ error }}</p>
        <template v-else-if="patch">
          <p v-if="patch.kind === 'binary'">二进制文件，无法显示文本差异。</p>
          <p v-else-if="patch.kind === 'empty'">此文件没有可显示的文本差异。</p>
          <DiffPatch v-if="patch.text" :text="patch.text" />
        </template>
      </template>
    </section>
  </section>
</template>

<style scoped>
.workspace-panel {
  display: grid;
  grid-template-columns: clamp(270px, 26vw, 440px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  background: var(--color-panel);
  font-size: 12px;
}
.file-list {
  overflow: auto;
  padding: 12px;
  border-right: 1px solid var(--color-border);
}
h3 {
  margin: 4px 0 12px;
  font-size: 13px;
  font-weight: 500;
}
.list-heading {
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.list-heading h3 {
  margin: 0;
}
.commit-form {
  display: grid;
  gap: 8px;
  margin-bottom: 14px;
}
.commit-form textarea {
  width: 100%;
  min-height: 66px;
  max-height: 28vh;
  resize: vertical;
  padding: 8px;
  border-radius: 6px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font: inherit;
  line-height: 1.5;
}
.commit-form textarea:focus {
  outline: 1px solid var(--color-accent-ui);
}
.commit-form .git-actions {
  align-items: center;
}
#commit-hint {
  flex: 1;
  font-size: 11px;
  line-height: 1.5;
}
.commit-form button {
  padding-inline: 16px;
}
.commit-form button:enabled {
  background: var(--color-accent-soft);
  color: var(--color-accent-ui);
  border-color: var(--color-accent-ui);
}
.stage-note {
  margin-bottom: 10px;
  line-height: 1.5;
}
details {
  border-top: 1px solid var(--color-border);
  padding-bottom: 6px;
}
summary {
  padding: 10px 6px;
  cursor: pointer;
}
.count {
  float: right;
  padding: 0 6px;
  border-radius: 8px;
  background: var(--color-panel-raised);
  font-variant-numeric: tabular-nums;
}
.file-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.file-row button {
  padding: 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
}
.file-select {
  display: flex;
  gap: 8px;
  flex: 1;
  min-width: 0;
}
.file-row .index-action {
  flex: none;
  color: var(--color-accent-ui);
}
.file-row button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.file-row button:enabled:hover {
  background: var(--color-panel-hover);
}
.file-row button[aria-pressed='true'] {
  background: var(--color-accent-soft);
  color: var(--color-text-primary);
}
.status {
  flex: none;
  font-family: Consolas, monospace;
  color: var(--color-yellow);
}
.A, [data-group='untracked'] .status {
  color: var(--color-green);
}
.D, .U, [role='alert'] {
  color: var(--color-danger);
}
.R, .C {
  color: var(--color-accent);
}
.path, header h3 {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
small, header span, p {
  color: var(--color-text-muted);
}
.preview {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  padding: 18px;
  gap: 12px;
}
header h3 {
  margin-bottom: 0;
  user-select: text;
}
.empty {
  margin: auto;
  font-size: 14px;
}
.patch {
  flex: 1;
  padding: 14px;
}
</style>
