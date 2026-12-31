<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { ChangedFile, CommitDto } from '@src/shared/repository-types'
import DiffPatch from './DiffPatch.vue'

const props = defineProps<{ commit: CommitDto }>()
const files = shallowRef<ChangedFile[]>([])
const selected = ref('')
const patch = ref('')
const loading = ref(false)
const error = ref('')
const collapsed = ref(new Set<string>())
let serial = 0

interface Row {
  name: string
  path: string
  depth: number
  file?: ChangedFile
}
const rows = computed(() => {
  const result: Row[] = []
  const directories = new Set<string>()
  for (const file of files.value) {
    const parts = file.path.split('/')
    let prefix = ''
    for (const [depth, name] of parts.entries()) {
      prefix += name
      if (depth === parts.length - 1) {
        result.push({ name, path: file.path, depth, file })
        break
      }
      prefix += '/'
      if (!directories.has(prefix)) {
        directories.add(prefix)
        result.push({ name, path: prefix, depth })
      }
      if (collapsed.value.has(prefix)) break
    }
  }
  return result
})

function choose(row: Row): void {
  if (row.file) void load(row.path)
  else if (!collapsed.value.delete(row.path)) collapsed.value.add(row.path)
}

async function load(path?: string): Promise<void> {
  const request = ++serial
  const hash = props.commit.hash
  error.value = patch.value = ''
  loading.value = true
  selected.value = path ?? ''
  try {
    if (!path) {
      files.value = []
      collapsed.value.clear()
      const result = await window.repositoryApi.files(hash)
      if (serial !== request) return
      if (!result.ok) {
        error.value = result.error.message
        return
      }
      files.value = result.value
      if (!files.value.length) return
      selected.value = files.value[0].path
    }
    const result = await window.repositoryApi.patch(hash, selected.value)
    if (serial !== request) return
    if (result.ok) patch.value = result.value
    else error.value = result.error.message
  } catch {
    if (serial === request) error.value = '无法加载改动，请刷新后重试。'
  } finally {
    if (serial === request) loading.value = false
  }
}

watch(
  () => props.commit,
  () => void load(),
  { immediate: true }
)
onBeforeUnmount(() => {
  serial++
})
</script>

<template>
  <section class="changes">
    <h4>改动文件 · {{ files.length }} <small v-if="commit.isMerge">对比第一父提交</small></h4>
    <div v-if="files.length" class="tree">
      <button
        v-for="row in rows"
        :key="row.path"
        :class="{ selected: selected === row.path }"
        :title="row.file?.oldPath ? `${row.file.oldPath} → ${row.path}` : row.path"
        :style="{ paddingLeft: `${6 + row.depth * 14}px` }"
        @click="choose(row)"
      >
        <b :class="row.file?.status">{{ row.file?.status ?? (collapsed.has(row.path) ? '▸' : '▾') }}</b>
        {{ row.name }}<small v-if="row.file?.oldPath"> ← {{ row.file.oldPath }}</small>
      </button>
    </div>
    <p v-if="loading">读取中…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!files.length">此提交没有文件改动。</p>
    <template v-else>
      <h4 class="file-title">Diff · {{ selected }}</h4>
      <DiffPatch :text="patch" />
    </template>
  </section>
</template>

<style scoped>
.changes {
  font-size: 12px;
  min-width: 0;
}
h4 {
  margin: 8px 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
small,
p {
  color: var(--color-text-muted);
}
.tree {
  max-height: 20vh;
  overflow: auto;
  background: var(--color-canvas);
  border: 1px solid var(--color-border);
  border-radius: 6px;
}
button {
  display: block;
  width: 100%;
  border: none;
  background: none;
  text-align: left;
  padding: 5px;
  cursor: pointer;
  font: inherit;
  color: var(--color-text-secondary);
  white-space: pre;
  overflow: hidden;
  text-overflow: ellipsis;
}
button:hover {
  background: var(--color-panel-hover);
}
.selected {
  background: var(--color-accent-soft);
  color: var(--color-text-primary);
}
b {
  display: inline-block;
  width: 16px;
  color: var(--color-yellow);
  font-family: Consolas, monospace;
}
.patch {
  max-height: 42vh;
}
.A {
  color: var(--color-green);
}
.D,
[role='alert'] {
  color: var(--color-danger);
}
.R {
  color: var(--color-accent);
}
</style>
