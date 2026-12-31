<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ text: string }>()
const lines = computed(() => {
  // 保留原换行符；大补丁只渲染一个文本节点，避免创建数千个元素。
  const parts = props.text.split(/(?<=\n)/, 5001)
  return parts.length > 5000 ? [props.text] : parts
})

function tone(line: string): string {
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}
</script>

<template>
  <pre class="patch"><span v-for="(line, i) in lines" :key="i" :class="tone(line)">{{ line }}</span></pre>
</template>

<style scoped>
.patch {
  background: var(--color-canvas);
  padding: 8px;
  overflow: auto;
  user-select: text;
  font: 12px/1.6 Consolas, monospace;
  tab-size: 4;
  border-radius: 6px;
}
.add {
  color: var(--color-green);
}
.del {
  color: var(--color-danger);
}
.hunk {
  color: var(--color-accent);
}
</style>
