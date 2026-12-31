<script setup lang="ts">
import { onMounted, ref } from 'vue'

const props = defineProps<{ label: string; busy: boolean; initial?: string }>()
const emit = defineEmits<{ submit: [name: string]; cancel: [] }>()
const input = ref<HTMLInputElement>()
const name = ref(props.initial ?? '')
onMounted(() => input.value?.select())
</script>

<template>
  <form class="git-actions name-form" @submit.prevent="emit('submit', name)" @keydown.esc="emit('cancel')">
    <label
      >{{ label
      }}<input ref="input" v-model="name" :disabled="busy" required spellcheck="false" autocomplete="off"
    /></label>
    <button :disabled="busy || !name.trim() || name === initial" type="submit">确认</button>
    <button type="button" :disabled="busy" @click="emit('cancel')">取消</button>
  </form>
</template>

<style scoped>
label {
  width: 100%;
  font-size: 12px;
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}
input {
  display: block;
  margin: 6px 0;
  width: 100%;
  padding: 7px;
  border-radius: 6px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-canvas);
  color: var(--color-text-primary);
}
</style>
