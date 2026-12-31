<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { filterCommits } from '@src/shared/commit-search'
import type { RepositoryAction, RepositorySnapshot } from '@src/shared/repository-types'
import RefNameForm from './RefNameForm.vue'

const props = defineProps<{
  activeTool: string | null
  busy: boolean
  repository: RepositorySnapshot
  selectedHash: string | null
}>()

const emit = defineEmits<{ selectCommit: [hash: string]; act: [action: RepositoryAction] }>()
const query = ref('')
const searchBox = ref<HTMLInputElement | null>(null)
const matches = computed(() => filterCommits(props.repository.commits, query.value))

function clearSearch(): void {
  query.value = ''
  searchBox.value?.focus()
}

const form = ref<{ branch?: string } | null>(null)
watch([() => props.repository, () => props.activeTool], () => {
  form.value = null
})

function submit(name: string): void {
  if (form.value?.branch) emit('act', { kind: 'renameBranch', branch: form.value.branch, name })
  else if (props.repository.headHash)
    emit('act', { kind: 'createBranch', hash: props.repository.headHash, name })
}

function selectTarget(hash: string | null): void {
  if (hash) emit('selectCommit', hash)
}
</script>

<template>
  <aside class="left-sidebar" :class="{ open: activeTool !== null, history: activeTool === 'commits' }">
    <template v-if="activeTool === 'commits'">
      <h3 class="panel-title">
        提交历史
        <small aria-live="polite">{{ query.trim() ? `${matches.length} / ${repository.loadedCommitCount}` : repository.commitCount }}</small>
      </h3>
      <div class="history-search">
        <input
          ref="searchBox"
          v-model="query"
          type="search"
          aria-label="搜索提交历史"
          placeholder="提交信息、作者或哈希"
          @keydown.esc="clearSearch"
        />
        <button v-if="query" aria-label="清空搜索" @click="clearSearch">×</button>
      </div>
      <ul v-if="matches.length" class="plain-list history-results">
        <li v-for="commit in matches" :key="commit.hash">
          <button
            class="commit-row"
            :class="{ selected: selectedHash === commit.hash }"
            :aria-pressed="selectedHash === commit.hash"
            :title="`${commit.subject}\n${commit.authorName} <${commit.authorEmail}>\n${commit.hash}`"
            @click="selectTarget(commit.hash)"
          >
            <span class="commit-hash">{{ commit.shortHash }} · {{ commit.authorName }}</span>
            <span class="commit-msg">{{ commit.subject || '（无标题）' }}</span>
          </button>
        </li>
      </ul>
      <p v-else class="muted-note" role="status">
        {{ repository.loadedCommitCount ? '已加载的提交中没有匹配结果。' : '该仓库还没有提交。' }}
      </p>
      <p v-if="repository.loadedCommitCount < repository.commitCount" class="muted-note">
        仅搜索已加载的 {{ repository.loadedCommitCount }} 条，共 {{ repository.commitCount }} 条
      </p>
    </template>

    <template v-else-if="activeTool === 'branches'">
      <h3 class="panel-title">
        分支 <small>{{ repository.branches.length }}</small>
      </h3>
      <div class="git-actions">
        <button :disabled="busy || !repository.headHash" @click="form = {}">从 HEAD 新建分支</button>
      </div>
      <RefNameForm
        v-if="form"
        :key="form.branch ?? ''"
        :initial="form.branch"
        :busy="busy"
        :label="form.branch ? `重命名 ${form.branch}` : '新分支名（不切换）'"
        @submit="submit"
        @cancel="form = null"
      />
      <p v-if="repository.isDirty" class="muted-note">工作区有改动，不能切换分支。</p>
      <ul class="plain-list">
        <li
          v-for="branch in repository.branches"
          :key="`${branch.remote}:${branch.name}`"
          class="branch-item"
        >
          <button
            class="branch-row"
            :class="{ current: branch.current }"
            :title="branch.targetHash ?? ''"
            @click="selectTarget(branch.targetHash)"
          >
            <span class="branch-dot" />
            <span class="branch-name">{{ branch.name }}</span>
            <span v-if="branch.remote" class="ref-kind">远程</span>
            <span v-if="branch.current" class="branch-mark">HEAD</span>
          </button>
          <div v-if="!branch.remote" class="git-actions">
            <button
              :disabled="busy || branch.current || repository.isDirty"
              @click="emit('act', { kind: 'switch', branch: branch.name })"
            >
              切换
            </button>
            <button :disabled="busy" @click="form = { branch: branch.name }">重命名</button>
            <button
              :disabled="busy || branch.current"
              @click="emit('act', { kind: 'deleteBranch', branch: branch.name })"
            >
              删除
            </button>
          </div>
        </li>
      </ul>
    </template>

    <template v-else-if="activeTool === 'tags'">
      <h3 class="panel-title">
        标签 <small>{{ repository.tags.length }}</small>
      </h3>
      <ul class="plain-list">
        <li
          v-for="tag in repository.tags"
          :key="tag.name"
          class="tag-row"
          :title="tag.targetHash ?? '没有可用的提交目标'"
          @click="selectTarget(tag.targetHash)"
        >
          <span class="tag-badge">{{ tag.name }}</span>
          <span v-if="tag.annotated" class="ref-kind">annotated</span>
        </li>
      </ul>
    </template>

    <template v-else-if="activeTool === 'remote'">
      <h3 class="panel-title">
        远程 <small>{{ repository.remotes.length }}</small>
      </h3>
      <ul v-if="repository.remotes.length" class="plain-list">
        <li v-for="remote in repository.remotes" :key="remote.name" class="remote-row">
          <span class="remote-name">{{ remote.name }}</span>
          <div class="git-actions">
            <button :disabled="busy" @click="emit('act', { kind: 'fetch', remote: remote.name })">
              Fetch
            </button>
            <button
              :disabled="busy || repository.isDirty || !repository.currentBranch || !repository.headHash"
              @click="emit('act', { kind: 'pull', remote: remote.name })"
            >
              Pull
            </button>
            <button
              :disabled="busy || !repository.currentBranch || !repository.headHash"
              @click="emit('act', { kind: 'push', remote: remote.name })"
            >
              Push
            </button>
          </div>
        </li>
      </ul>
      <p v-else class="muted-note">当前仓库没有配置远程。</p>
      <p v-if="repository.isDirty" class="muted-note">工作区有改动，已禁用 Pull。</p>
      <p v-if="repository.remotes.length" class="muted-note">
        Pull 仅快进。Pull / Push 使用当前分支的远端同名分支，需再次确认。认证由系统 Git 处理。
      </p>
    </template>

    <template v-else-if="activeTool === 'settings'">
      <h3 class="panel-title">设置</h3>
      <ul class="plain-list">
        <li class="setting-row">品牌名称：GitTree</li>
        <li class="setting-row">主题：使用顶栏切换</li>
        <li class="setting-row">分支删除：仅安全删除，不强制覆盖</li>
      </ul>
    </template>
  </aside>
</template>

<style scoped>
.left-sidebar {
  width: 240px;
  height: 100%;
  padding: 12px;
  background-color: var(--color-panel);
  border-right: 1px solid var(--color-border);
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
.history {
  display: flex;
  flex-direction: column;
}
.history-search {
  display: flex;
  align-items: center;
  margin-bottom: 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  background: var(--color-canvas);
}
.history-search:focus-within {
  border-color: var(--color-accent-ui);
}
.history-search input,
.history-search button {
  padding: 7px 8px;
  border: 0;
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: 12px;
}
.history-search input {
  flex: 1;
  min-width: 0;
  outline: none;
}
.history-search input::-webkit-search-cancel-button {
  display: none;
}
.history-search button {
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}
.history-results {
  overflow-y: auto;
}
.branch-item {
  padding: 6px 0 9px;
  border-bottom: 1px solid var(--color-border);
}
.branch-row {
  width: 100%;
  border: 0;
  background: transparent;
  text-align: left;
}
.branch-name,
.remote-name {
  overflow-wrap: anywhere;
}
.git-actions {
  margin: 5px 0;
}
.panel-title {
  margin: 4px 0 12px;
  color: var(--color-text-primary);
  font-size: 13px;
  font-weight: 500;
}
.panel-title small {
  color: var(--color-text-muted);
  font-size: 11px;
  font-weight: 400;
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
  width: 100%;
  background: none;
  border: none;
  text-align: left;
  font: inherit;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.commit-row:hover,
.commit-row.selected,
.branch-row:hover,
.tag-row:hover {
  background: var(--color-panel-raised);
}
.commit-hash {
  color: var(--color-text-muted);
  font-family: Consolas, monospace;
  font-size: 11px;
}
.commit-msg {
  color: var(--color-text-primary);
  font-size: 12px;
}
.commit-hash,
.commit-msg {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.branch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  color: var(--color-text-primary);
  cursor: pointer;
  font-size: 13px;
}
.branch-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-text-muted);
  flex: 0 0 auto;
}
.branch-row.current .branch-dot {
  background: var(--color-accent-ui);
}
.branch-row.current .branch-name {
  color: var(--color-accent-ui);
  font-weight: 500;
}
.branch-mark {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--color-accent-ui);
  color: #fff;
  font-size: 10px;
}
.ref-kind {
  margin-left: auto;
  color: var(--color-text-faint);
  font-size: 10px;
}
.tag-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.tag-badge {
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--color-yellow) 45%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-yellow) 14%, transparent);
  color: var(--color-yellow);
  font-family: Consolas, monospace;
  font-size: 12px;
}
.remote-row {
  display: flex;
  flex-direction: column;
  padding: 6px 8px;
}
.remote-name {
  color: var(--color-text-primary);
  font-size: 13px;
  font-weight: 500;
}
.setting-row,
.muted-note {
  padding: 6px 8px;
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.5;
}
.muted-note {
  margin: 8px 0 0;
  padding: 0 8px;
}
</style>
