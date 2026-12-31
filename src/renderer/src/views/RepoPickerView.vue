<script setup lang="ts">
import type { RecentRepository } from '@src/shared/repository-types'

defineProps<{
  busy: boolean
  error: string | null
  recent: RecentRepository[]
}>()

const emit = defineEmits<{
  pick: []
  cancel: []
  openRecent: [path: string]
  forget: [path: string]
}>()
</script>

<template>
  <main class="picker-page" :aria-busy="busy">
    <section class="picker-pane" aria-labelledby="picker-title">
      <div class="brand"><span class="brand-mark" aria-hidden="true">G</span>GitTree</div>
      <div class="picker-content">
        <h1 id="picker-title">打开本地仓库</h1>
        <p class="intro">选择一个 Git 仓库，查看提交历史、分支和工作区。</p>
        <div class="picker-actions">
          <button class="primary-action" :disabled="busy" @click="emit('pick')">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 17V6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v1M3 18l2-7h17l-2 7a2 2 0 0 1-2 1.5H5A2 2 0 0 1 3 18Z" />
            </svg>
            {{ busy ? '正在读取仓库…' : '选择仓库目录' }}
          </button>
          <button v-if="busy" class="cancel" @click="emit('cancel')">取消</button>
        </div>
        <p v-if="error" class="error-message" role="alert">{{ error }}</p>
      </div>

      <svg class="branch-art" viewBox="0 0 520 180" fill="none" aria-hidden="true">
        <g stroke-width="2.5">
          <path class="line-blue" d="M-10 146H40C96 146 96 89 152 89H265C321 89 321 32 377 32H540" />
          <path class="line-green" d="M156 89C212 89 212 146 268 146H354C410 146 410 89 466 89" />
          <path class="line-orange" d="M-10 89H540" />
        </g>
        <g stroke-width="3" fill="var(--color-canvas)">
          <g class="line-blue"><circle cx="48" cy="146" r="6" /><circle cx="392" cy="32" r="6" /><circle cx="482" cy="32" r="6" /></g>
          <g class="line-green"><circle cx="268" cy="146" r="6" /><circle cx="348" cy="146" r="6" /></g>
          <g class="line-orange"><circle cx="56" cy="89" r="6" /><circle cx="156" cy="89" r="7" /><circle cx="265" cy="89" r="7" /><circle cx="375" cy="89" r="6" /></g>
        </g>
        <circle cx="466" cy="89" r="16" fill="var(--color-accent-soft)" />
        <circle cx="466" cy="89" r="8" fill="var(--color-accent-ui)" />
      </svg>
      <p class="safety-note">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 6v5c0 5 4 8 8 10 4-2 8-5 8-10V6Z M9 12l2 2 4-5" /></svg>
        打开仓库不会自动连接远端
      </p>
    </section>

    <section class="recent-pane" aria-labelledby="recent-title">
      <h2 id="recent-title">最近打开 <span class="recent-count">{{ recent.length }}</span></h2>
      <ul v-if="recent.length" class="recent-list">
        <li v-for="row in recent" :key="row.path" class="recent-row">
          <button
            class="recent-action"
            :disabled="busy"
            :title="row.path"
            @click="emit('openRecent', row.path)"
          >
            <span class="repo-symbol">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="6" cy="5" r="2.5" /><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="5" r="2.5" />
                <path d="M6 7.5v9M18 7.5C18 15 6 10 6 16.5" />
              </svg>
            </span>
            <span class="repo-info">
              <span class="recent-label">{{ row.name }}</span>
              <span class="recent-path">{{ row.path }}</span>
              <span class="last-opened">{{
                row.openedAt ? new Date(row.openedAt).toLocaleString() : '上次时间未知'
              }}</span>
            </span>
          </button>
          <button
            class="forget"
            :disabled="busy"
            :aria-label="`移除 ${row.name}`"
            title="仅移除记录，不删除文件"
            @click="emit('forget', row.path)"
          >
            移除
          </button>
        </li>
      </ul>
      <div v-else class="recent-empty" role="status">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 4v6h6M3.5 10A9 9 0 1 1 5 18M12 7v5l3 2" />
        </svg>
        <p>{{ busy ? '正在读取…' : '还没有打开记录' }}</p>
        <span v-if="!busy">从左侧选择仓库，之后就可以在这里快速打开。</span>
      </div>
      <p class="safety-note">历史记录仅保存在本机，移除记录不会删除仓库。</p>
    </section>
  </main>
</template>

<style scoped>
.picker-page {
  --gutter: clamp(32px, 4.6vw, 104px);
  --top: clamp(32px, 6vh, 80px);
  width: 100%;
  height: 100vh;
  display: grid;
  grid-template-columns: minmax(0, 43fr) minmax(0, 57fr);
  grid-template-rows: minmax(0, 1fr);
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font-family: 'Segoe UI', 'Microsoft YaHei UI', system-ui, sans-serif;
}
.picker-pane, .recent-pane {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: var(--top) var(--gutter) clamp(24px, 4.5vh, 60px);
}
.picker-pane {
  grid-template-rows: auto 1fr auto auto;
  position: relative;
  isolation: isolate;
  overflow: auto;
  background: radial-gradient(ellipse at 15% 0%, var(--color-accent-soft), transparent 54%);
}
.picker-pane::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: radial-gradient(var(--color-border-strong) 1px, transparent 1px) 0 0 / 21px 21px;
  mask-image: linear-gradient(transparent 40%, black 83%, transparent);
}
.brand, .picker-actions, .safety-note, h2, .recent-row, .primary-action {
  display: flex;
  align-items: center;
  gap: 12px;
}
.brand {
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -0.04em;
}
.brand-mark {
  width: 37px;
  height: 37px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: var(--color-accent-ui);
  color: #fff;
  font-weight: 750;
}
.picker-content {
  align-self: center;
  padding: 36px 0;
}
h1 {
  font-size: clamp(30px, 3.1vw, 52px);
  font-weight: 650;
  letter-spacing: -0.03em;
}
.intro {
  margin: 14px 0 32px;
  color: var(--color-text-secondary);
  font-size: clamp(14px, 1.18vw, 17px);
  line-height: 1.8;
  text-wrap: pretty;
}
svg:not(.branch-art) {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  fill: none;
}
.branch-art {
  width: calc(100% + var(--gutter) * 2);
  margin: 0 calc(-1 * var(--gutter)) clamp(32px, 7vh, 100px);
  max-height: 28vh;
  pointer-events: none;
}
.line-blue { stroke: var(--color-accent); }
.line-orange { stroke: var(--color-accent-ui); }
.line-green { stroke: var(--color-green); }
button {
  border: 0;
  border-radius: 9px;
  cursor: pointer;
  color: inherit;
  background: transparent;
  font: inherit;
}
button:focus-visible { outline: 2px solid var(--color-accent-ui); outline-offset: -2px; }
button:disabled {
  cursor: wait;
  opacity: 0.6;
}
.primary-action {
  height: 48px;
  padding: 0 24px;
  background: var(--color-accent-ui);
  color: #fff;
  font-size: 15px;
  font-weight: 600;
}
:root[data-theme='dark'] .primary-action { color: #17100a; }
.primary-action:focus-visible { outline-color: var(--color-text-primary); outline-offset: 3px; }
.primary-action:hover:not(:disabled) {
  filter: brightness(1.08);
}
.recent-pane {
  grid-template-rows: auto minmax(0, 1fr) auto;
  border-left: 1px solid var(--color-border-strong);
  background: var(--color-panel);
}
h2 {
  min-height: 37px;
  margin-bottom: 26px;
  font-size: 24px;
  font-weight: 600;
}
.recent-count {
  min-width: 28px;
  padding: 4px 9px;
  border-radius: 20px;
  color: var(--color-text-secondary);
  background: var(--color-panel-raised);
  font-size: 13px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.recent-list {
  min-width: 0;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border-strong) transparent;
}
.recent-row {
  padding-right: 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: 12px;
  background: var(--color-panel-raised);
}
.recent-row + .recent-row { margin-top: 10px; }
.recent-row:has(.recent-action:enabled:hover), .recent-row:focus-within {
  border-color: var(--color-accent-ui);
  background: var(--color-panel-hover);
}
.cancel, .forget {
  flex: none;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--color-text-muted);
}
.cancel:hover { background: var(--color-panel-hover); color: var(--color-text-primary); }
.forget:hover:not(:disabled) {
  color: var(--color-danger);
  background: color-mix(in srgb, var(--color-danger) 10%, transparent);
}
.recent-action {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 16px;
  padding: 18px;
  text-align: left;
}
.repo-symbol {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  background: var(--color-accent-soft);
  color: var(--color-accent-ui);
  border-radius: 9px;
}
.repo-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.recent-label {
  font-size: 16px;
  font-weight: 600;
}
.recent-label, .recent-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.recent-path { color: var(--color-text-secondary); font: 13px/1.5 Consolas, monospace; }
.last-opened { color: var(--color-text-muted); font-size: 12px; }
.recent-empty {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 10px;
  text-align: center;
  color: var(--color-text-muted);
  font-size: 13px;
}
.recent-empty svg:not(.branch-art) { width: 42px; height: 42px; stroke-width: 1.3; margin-bottom: 10px; }
.recent-empty p { font-size: 17px; color: var(--color-text-primary); font-weight: 600; }
.error-message {
  margin: 16px 0 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--color-danger) 45%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-danger) 12%, transparent);
  color: var(--color-danger);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.safety-note {
  gap: 7px;
  padding-top: 18px;
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.6;
}
.safety-note svg:not(.branch-art) { width: 16px; height: 16px; }
@media (max-height: 580px) {
  .branch-art { display: none; }
  .picker-pane { grid-template-rows: auto 1fr auto; }
}
@media (max-width: 840px) {
  .picker-page { --gutter: 22px; }
  .repo-symbol { display: none; }
  .recent-action { grid-template-columns: minmax(0, 1fr); }
  .recent-row { gap: 0; padding-right: 4px; }
  .picker-actions { flex-wrap: wrap; }
}
</style>
