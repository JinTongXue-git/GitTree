<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CommitDto, RepositoryAction } from '@src/shared/repository-types'
import CommitChanges from './CommitChanges.vue'
import RefNameForm from './RefNameForm.vue'

const props = defineProps<{
  commit: CommitDto | null
  currentBranch: string | null
  headHash: string | null
  sequenceProblem: string | null
  busy: boolean
  dirty: boolean
}>()
const emit = defineEmits<{ act: [action: RepositoryAction] }>()
const form = ref<'createBranch' | 'tag' | null>(null)
const copied = ref('')
const mainline = ref<number>()
const pickProblem = computed(() => {
  if (props.sequenceProblem) return props.sequenceProblem
  if (props.dirty) return '有未提交改动，已禁用 Cherry-pick。请先提交或 Stash 并刷新。'
  if (!props.currentBranch) return '游离 HEAD 下无法 Cherry-pick，请先切换到本地分支。'
  if (props.commit?.hash === props.headHash) return '此提交已是当前分支的 HEAD。'
  if (props.commit?.isMerge && !mainline.value) return '请先选择父提交，仅应用合并相对该父提交的改动。'
  return ''
})
const revertProblem = computed(() => {
  if (props.sequenceProblem) return props.sequenceProblem
  if (props.dirty) return '有未提交改动，已禁用 Revert、检出、切换与 Pull。处理后请刷新。'
  if (!props.currentBranch) return '游离 HEAD 下无法 Revert，请先切换到本地分支。'
  if (!props.headHash) return '当前分支还没有提交，无法 Revert。'
  if (props.commit?.isMerge) return '合并提交不支持 Revert。'
  if (props.commit?.isRoot) return '根提交没有父提交，不支持 Revert。'
  return ''
})
watch(
  () => props.commit,
  () => {
    mainline.value = undefined
    form.value = null
    copied.value = ''
  }
)

function create(name: string): void {
  if (form.value && props.commit) emit('act', { kind: form.value, hash: props.commit.hash, name })
}

async function copy(hash: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(hash)
    if (hash === props.commit?.hash) copied.value = '已复制'
  } catch {
    copied.value = '复制失败'
  }
}

const formattedDate = computed(() => {
  if (!props.commit) return ''
  const date = new Date(props.commit.authorDateIso)
  return Number.isNaN(date.getTime()) ? props.commit.authorDateIso : date.toLocaleString()
})
</script>

<template>
  <aside class="detail-panel">
    <h3 class="panel-title">提交详情</h3>

    <div v-if="commit === null" class="placeholder">
      <svg viewBox="0 0 24 24" class="ph-icon">
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v5M12 16v0.5" />
      </svg>
      <p>点击画布或左侧引用<br />查看提交详情</p>
    </div>

    <div v-else class="detail-body">
      <div class="headline">
        <span v-if="commit.isHead" class="head-badge">HEAD</span>
        <span v-if="commit.isMerge" class="merge-badge">MERGE</span>
        <h4>{{ commit.subject || '（无标题）' }}</h4>
      </div>
      <details>
        <summary>{{ commit.shortHash }} · {{ commit.authorName }} · {{ formattedDate }}</summary>
        <div class="field">
          <span class="field-label">提交哈希</span><span class="field-value mono">{{ commit.hash }}</span>
        </div>
        <div class="field">
          <span class="field-label">作者</span
          ><span class="field-value">{{ commit.authorName }} &lt;{{ commit.authorEmail }}&gt;</span>
        </div>
        <div class="field">
          <span class="field-label">作者日期</span><span class="field-value">{{ formattedDate }}</span>
        </div>
        <div v-if="commit.branchNames.length || commit.tagNames.length" class="field">
          <span class="field-label">引用</span>
          <span class="ref-list">
            <span
              v-for="branch in commit.branchNames"
              :key="`branch-${branch}`"
              class="ref-chip branch-chip"
              >{{ branch }}</span
            >
            <span v-for="tag in commit.tagNames" :key="`tag-${tag}`" class="ref-chip tag-chip">{{
              tag
            }}</span>
          </span>
        </div>
        <div v-if="commit.parentHashes.length" class="field">
          <span class="field-label">父提交</span>
          <span class="field-value mono parent-list">{{ commit.parentHashes.join('\n') }}</span>
        </div>
        <div v-if="commit.body.trim()" class="field">
          <span class="field-label">正文</span>
          <pre class="body-text">{{ commit.body.trim() }}</pre>
        </div>
      </details>
      <div class="git-actions">
        <button
          :disabled="busy || dirty"
          title="检出后进入游离 HEAD"
          @click="emit('act', { kind: 'checkout', hash: commit.hash })"
        >
          检出此提交
        </button>
        <button :disabled="busy" @click="form = 'createBranch'">新建分支</button>
        <button :disabled="busy" @click="form = 'tag'">打标签</button>
        <button @click="copy(commit.hash)">{{ copied || '复制 hash' }}</button>
        <select
          v-if="commit.isMerge"
          v-model="mainline"
          class="mainline"
          aria-label="Cherry-pick 主线父提交"
          :disabled="busy || !!sequenceProblem || dirty || !currentBranch || commit.hash === headHash"
        >
          <option :value="undefined" disabled>选择主线父提交</option>
          <option v-for="(parent, index) in commit.parentHashes" :key="parent" :value="index + 1">
            父提交 {{ index + 1 }} · {{ parent.slice(0, 12) }}
          </option>
        </select>
        <button
          :disabled="busy || !!pickProblem"
          :title="pickProblem || `将此提交的改动应用到 ${currentBranch}`"
          :aria-describedby="pickProblem ? 'cherry-pick-hint' : undefined"
          @click="emit('act', { kind: 'cherryPick', hash: commit.hash, mainline })"
        >
          Cherry-pick 到当前分支
        </button>
        <button
          :disabled="busy || !!revertProblem"
          :title="revertProblem || `在 ${currentBranch} 上创建新提交，撤销此提交的改动`"
          :aria-describedby="sequenceProblem ? 'cherry-pick-hint' : revertProblem ? 'revert-hint' : undefined"
          @click="emit('act', { kind: 'revert', hash: commit.hash })"
        >
          Revert 此提交
        </button>
      </div>
      <span v-if="pickProblem" id="cherry-pick-hint" class="field-label">{{ pickProblem }}</span>
      <span v-if="revertProblem && !sequenceProblem" id="revert-hint" class="field-label">{{ revertProblem }}</span>
      <RefNameForm
        v-if="form"
        :key="form"
        :label="
          form === 'tag' ? `轻量标签 · ${commit.shortHash}` : `从 ${commit.shortHash} 新建分支（不切换）`
        "
        :busy="busy"
        @submit="create"
        @cancel="form = null"
      />
      <CommitChanges :commit="commit" />
    </div>
  </aside>
</template>

<style scoped>
.detail-panel {
  width: var(--detail-width);
  padding: 16px;
  background: var(--color-panel);
  border-left: 1px solid var(--color-border);
  overflow-y: auto;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  color: var(--color-text-secondary);
  font-size: 12px;
}
details .field {
  margin-top: 8px;
}
.panel-title {
  margin: 4px 0 12px;
  color: var(--color-text-primary);
  font-size: 13px;
  font-weight: 500;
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
  gap: 12px;
}
.mainline {
  min-width: 0;
  padding: 5px 6px;
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  background: var(--color-panel-raised);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
}
.headline {
  padding-bottom: 4px;
  border-bottom: 1px solid var(--color-border);
}
.headline h4 {
  margin: 8px 0 0;
  color: var(--color-text-primary);
  font-size: 14px;
  line-height: 1.45;
}
.head-badge,
.merge-badge,
.ref-chip {
  display: inline-block;
  margin-right: 5px;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 10px;
}
.head-badge {
  background: var(--color-accent-ui);
  color: #fff;
}
.merge-badge {
  background: color-mix(in srgb, var(--color-purple) 20%, transparent);
  color: var(--color-purple);
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field-label {
  color: var(--color-text-muted);
  font-size: 11px;
}
.field-value {
  color: var(--color-text-primary);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.mono {
  font-family: Consolas, monospace;
}
.parent-list {
  white-space: pre-line;
  line-height: 1.5;
}
.ref-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.ref-chip {
  margin: 0;
}
.branch-chip {
  background: color-mix(in srgb, var(--color-accent) 16%, transparent);
  color: var(--color-accent);
}
.tag-chip {
  background: color-mix(in srgb, var(--color-yellow) 16%, transparent);
  color: var(--color-yellow);
}
.body-text {
  margin: 0;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
