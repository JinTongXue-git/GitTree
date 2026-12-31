<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { registerAgentHooks } from '@renderer/agent/bridge'
import type {
  RecentRepository,
  RepositoryAction,
  RepositoryOperationResult,
  RepositorySnapshot
} from '@src/shared/repository-types'
import RepoPickerView from '@renderer/views/RepoPickerView.vue'
import RepoWorkspaceView from '@renderer/views/RepoWorkspaceView.vue'

const LAST_REPOSITORY_KEY = 'gittree-last-repository'

// 选择页也需要主题变量，不能等 Topbar 挂载后才设置。
const savedTheme = localStorage.getItem('gittree-theme')
document.documentElement.dataset.theme = savedTheme === 'light' ? 'light' : 'dark'

const repository = shallowRef<RepositorySnapshot | null>(null)
const busy = ref(false)
const error = ref<string | null>(null)
const notice = ref('')
let timer: number | undefined
const recent = shallowRef<RecentRepository[]>([])
let requestSerial = 0

function consumeResult(result: RepositoryOperationResult, serial: number): void {
  if (serial !== requestSerial || 'cancelled' in result) return
  if (result.ok) {
    repository.value = result.repository
    error.value = result.warning ?? null
  } else {
    if (result.repository) repository.value = result.repository
    error.value = result.error.message
  }
}

async function runRepositoryRequest(
  request: () => Promise<RepositoryOperationResult>,
  success = '',
  onSuccess?: (repo: RepositorySnapshot) => void
): Promise<void> {
  if (busy.value) return
  const serial = ++requestSerial
  notice.value = ''
  error.value = null
  busy.value = true
  try {
    const result = await request()
    consumeResult(result, serial)
    if (success && 'ok' in result && result.ok && !result.warning) {
      onSuccess?.(result.repository)
      notice.value = success
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        notice.value = ''
      }, 3500)
    }
  } catch {
    if (serial === requestSerial) {
      error.value = '仓库请求失败，请刷新后重试。'
    }
  } finally {
    if (serial === requestSerial) busy.value = false
  }
}

function chooseRepository(): Promise<void> {
  return runRepositoryRequest(() => window.repositoryApi.choose())
}

function cancel(): void {
  void window.repositoryApi.cancel()
}

function dismiss(): void {
  error.value = null
  notice.value = ''
}

function openRecentRepository(path: string): Promise<void> {
  return runRepositoryRequest(() => window.repositoryApi.open(path))
}

function refreshRepository(): Promise<void> {
  return runRepositoryRequest(() => window.repositoryApi.refresh())
}

async function loadMore(): Promise<void> {
  const repo = repository.value
  if (!repo || repo.loadedCommitCount >= repo.commitCount) return
  await runRepositoryRequest(async () => {
    const result = await window.repositoryApi.loadMore(repo.path, repo.loadedCommitCount)
    if (!result.ok) return result
    const commits = repo.commits.concat(result.value)
    return { ok: true, repository: { ...repo, commits, loadedCommitCount: commits.length } }
  })
}

function act(action: RepositoryAction, onSuccess?: (repo: RepositorySnapshot) => void): void {
  const repo = repository.value
  if (!repo || busy.value) return
  if (repo.isDirty && ['checkout', 'switch', 'pull'].includes(action.kind)) {
    error.value = '工作区有未提交改动，操作已拦截。请处理改动后刷新。'
    return
  }
  const messages: Partial<Record<RepositoryAction['kind'], string>> = {
    createBranch: '分支已创建，当前检出未改变。',
    tag: '已创建标签。',
    stage: '文件已暂存。',
    unstage: '已取消暂存，工作区文件未改动。',
    stageAll: '已暂存全部改动。',
    stashPop: '已将 Stash 应用到工作区并移除该记录。',
    stashDrop: '已删除该 Stash 记录，工作区未改变。',
    cherryPick: 'Cherry-pick 成功，已在当前分支创建提交。',
    revert: 'Revert 成功，已在当前分支创建撤销提交。',
    commit: '已提交，已定位到新提交。'
  }
  const message = messages[action.kind] ?? '操作成功，仓库已刷新。'
  void runRepositoryRequest(() => window.repositoryApi.act(repo.path, action), message, onSuccess)
}

async function showHistory(remove?: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    if (!remove && !(await window.repositoryApi.close())) throw new Error()
    repository.value = null
    recent.value = remove
      ? await window.repositoryApi.forget(remove)
      : await window.repositoryApi.recent(localStorage.getItem(LAST_REPOSITORY_KEY))
    localStorage.removeItem(LAST_REPOSITORY_KEY)
  } catch {
    error.value = '无法更新最近仓库，请检查应用数据目录权限。'
  } finally {
    busy.value = false
  }
}

const unregisterAgentRepo = registerAgentHooks({
  setRepository: (nextRepo, warning) => {
    repository.value = (nextRepo as RepositorySnapshot | null) ?? null
    error.value = warning ?? null
    notice.value = ''
  }
})
onBeforeUnmount(unregisterAgentRepo)

onMounted(() => void showHistory())
</script>

<template>
  <RepoWorkspaceView
    v-if="repository !== null"
    :key="repository.path"
    :repository="repository"
    :busy="busy"
    :error="error"
    :notice="notice"
    @dismiss="dismiss"
    @act="act"
    @pick="showHistory()"
    @cancel="cancel"
    @refresh="refreshRepository"
    @load-more="loadMore"
  />
  <RepoPickerView
    v-else
    :busy="busy"
    :error="error"
    :recent="recent"
    @forget="showHistory"
    @pick="chooseRepository"
    @cancel="cancel"
    @open-recent="openRecentRepository"
  />
</template>
