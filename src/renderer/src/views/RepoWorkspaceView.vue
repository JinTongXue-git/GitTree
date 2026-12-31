<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import type { CommitDto, RepositoryAction, RepositorySnapshot, WorkspaceAction } from '@src/shared/repository-types'
import { registerAgentHooks } from '@renderer/agent/bridge'
import GraphCanvas from '@renderer/components/GraphCanvas.vue'
import Topbar from '@renderer/components/workspace/Topbar.vue'
import FunctionalityIcon from '@renderer/components/FunctionalityIcon.vue'
import LeftSidebar from '@renderer/components/LeftSidebar.vue'
import CommitDetailPanel from '@renderer/components/CommitDetailPanel.vue'
import WorkspacePanel from '@renderer/components/WorkspacePanel.vue'
import StashPanel from '@renderer/components/StashPanel.vue'
import StatusBar from '@renderer/components/StatusBar.vue'

const props = defineProps<{
  repository: RepositorySnapshot
  busy: boolean
  error: string | null
  notice: string
}>()

const emit = defineEmits<{
  pick: []
  cancel: []
  refresh: []
  loadMore: []
  act: [action: RepositoryAction, onSuccess?: (repo: RepositorySnapshot) => void]
  dismiss: []
}>()

const activeTool = ref<string | null>(null)
const showWorkspace = computed(() => activeTool.value === 'workspace')
const selectedHash = ref<string | null>(null)
const draft = ref('')
const committedHash = ref<string | null>(null)
const stashMessage = ref('')
const includeUntracked = ref(false)

function clearStashDraft(): void {
  stashMessage.value = ''
  includeUntracked.value = false
}

const commitByHash = computed(() => new Map(props.repository.commits.map((commit) => [commit.hash, commit])))
const selectedCommit = computed<CommitDto | null>(() =>
  selectedHash.value === null ? null : (commitByHash.value.get(selectedHash.value) ?? null)
)

function resetSelection(): void {
  const head = props.repository.commits.find((commit) => commit.hash === props.repository.headHash)
  selectedHash.value = head?.hash ?? props.repository.commits[0]?.hash ?? null
}

function workspaceAction(action: WorkspaceAction): void {
  if (action.kind !== 'commit') return emit('act', action)
  // 只在主进程确认新 HEAD 并刷新成功后丢弃草稿。取消、报错或普通刷新都不清空。
  emit('act', action, (repo) => {
    draft.value = ''
    activeTool.value = null
    committedHash.value = repo.headHash
  })
}

watch([() => props.repository.path, () => props.repository.headHash], resetSelection, { immediate: true })
watch(
  () => props.repository.commits,
  () => {
    if (selectedHash.value !== null && commitByHash.value.has(selectedHash.value)) return
    resetSelection()
  }
)

function toggleTool(id: string): void {
  activeTool.value = activeTool.value === id ? null : id
}

function selectCommit(hash: string): void {
  if (commitByHash.value.has(hash)) selectedHash.value = hash
}

const unregisterAgent = registerAgentHooks({
  toggleTool,
  selectCommit,
  loadMore: () => emit('loadMore'),
  getState: () => ({
    page: 'repo-workspace',
    activeTool: activeTool.value,
    selectedCommitHash: selectedHash.value,
    zoom: null,
    error: props.error,
    notice: props.notice || null
  })
})
onUnmounted(unregisterAgent)
</script>

<template>
  <div class="workspace">
    <button
      v-if="error || notice"
      class="workspace-error"
      :class="{ success: !error }"
      role="alert"
      title="关闭提示"
      @click="emit('dismiss')"
    >
      {{ error || notice }} ×
    </button>
    <GraphCanvas
      class="layer inset0"
      :inert="showWorkspace"
      :commits="repository.commits"
      :selected-hash="selectedHash"
      :focus-hash="committedHash"
      @select-commit="selectCommit"
    />

    <Topbar
      class="layer topbar-layer"
      :repo-path="repository.path"
      :busy="busy"
      @pick="emit('pick')"
      @cancel="emit('cancel')"
      @refresh="emit('refresh')"
    />

    <FunctionalityIcon
      class="layer rail-layer"
      :active-tool="activeTool"
      :dirty="repository.isDirty"
      @toggle="toggleTool"
    />
    <WorkspacePanel
      v-if="showWorkspace"
      v-model:message="draft"
      class="layer workspace-layer"
      :changes="repository.workspace"
      :busy="busy"
      @act="workspaceAction"
    />
    <StashPanel
      v-else-if="activeTool === 'stash'"
      v-model:message="stashMessage"
      v-model:include-untracked="includeUntracked"
      class="layer left-panel-layer"
      :repository="repository"
      :busy="busy"
      @act="emit('act', $event, clearStashDraft)"
      @entry="emit('act', $event)"
    />
    <LeftSidebar
      v-else
      class="layer left-panel-layer"
      :active-tool="activeTool"
      :busy="busy"
      :repository="repository"
      :selected-hash="selectedHash"
      @act="emit('act', $event)"
      @select-commit="selectCommit"
    />

    <CommitDetailPanel
      v-if="!showWorkspace"
      class="layer right-panel-layer"
      :commit="selectedCommit"
      :current-branch="repository.currentBranch"
      :head-hash="repository.headHash"
      :sequence-problem="repository.sequenceProblem"
      :busy="busy"
      :dirty="repository.isDirty"
      @act="emit('act', $event)"
    />
    <StatusBar
      class="layer status-layer"
      :repository="repository"
      :busy="busy"
      @load-more="emit('loadMore')"
    />
  </div>
</template>

<style scoped>
.workspace {
  --detail-width: clamp(380px, 35vw, 620px);
  position: relative;
  width: 100vw;
  height: 100vh;
  overflow: hidden;
  background-color: var(--color-canvas);
}
.workspace-error {
  cursor: pointer;
  position: absolute;
  top: 64px;
  left: 50%;
  z-index: 120;
  max-width: min(620px, calc(100vw - 80px));
  transform: translateX(-50%);
  padding: 9px 14px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 45%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-danger) 14%, var(--color-panel));
  color: var(--color-danger);
  font-size: 12px;
  line-height: 1.5;
}
.workspace-error.success {
  color: var(--color-green);
  border-color: var(--color-green);
  background: var(--color-panel);
}
.layer {
  position: absolute;
}
.inset0 {
  inset: 52px var(--detail-width) 28px 48px;
  width: auto;
  height: auto;
}
.topbar-layer {
  top: 0;
  left: 0;
  right: 0;
  height: 52px;
  z-index: 100;
}
.rail-layer {
  top: 52px;
  height: auto;
  bottom: 28px;
  left: 0;
  z-index: 10;
}
.left-panel-layer {
  top: 52px;
  height: auto;
  bottom: 28px;
  left: 48px;
  z-index: 9;
}
.workspace-layer {
  inset: 52px 0 28px 48px;
  z-index: 9;
}
.right-panel-layer {
  top: 52px;
  bottom: 28px;
  right: 0;
  z-index: 10;
}
.status-layer {
  bottom: 0;
  left: 0;
  right: 0;
  height: 28px;
  z-index: 10;
}
</style>
