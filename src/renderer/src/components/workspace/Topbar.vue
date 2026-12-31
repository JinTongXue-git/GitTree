<script setup lang="ts">
// Toolbar —— 顶部导航栏（常显）
// 职责：logo + 仓库路径展示 + 暗/亮主题切换
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { registerAgentHooks } from '@renderer/agent/bridge'

interface Props {
  repoPath: string
  busy: boolean
}
// 接收父组件传进来的参数；前面加 const props = 是为了在脚本里能用 props.repoPath 取值
const props = defineProps<Props>()
const emit = defineEmits<{ pick: []; refresh: []; cancel: [] }>()

// ---------- Logo 纸板倾斜 以下----------
// 鼠标在 logo 上移动时，把鼠标位置换算成倾斜角度：
// 哪个点被"压住"，哪边就往屏幕里沉（经典 3D 卡片倾斜）
const TILT_MAX_DEGREE = 12

const logoEl = ref<HTMLElement | null>(null)

// 进入时缓存的盒子尺寸（不能边倾斜边量，量到变形后的矩形会抖）
let logoRect: DOMRect | null = null

function onLogoPointerEnter(): void {
  const el = logoEl.value
  if (el === null) {
    return
  }
  logoRect = el.getBoundingClientRect()
  // 倾斜进行中关掉过渡，否则 transform 会"追着鼠标跑"（橡皮筋感）
  el.classList.add('is-tilting')
}

function onLogoPointerMove(event: PointerEvent): void {
  const el = logoEl.value
  if (el === null || logoRect === null) {
    return
  }
  // 鼠标相对 logo 中心的位置：-0.5（靠左/上）~ +0.5（靠右/下）
  const relativeX = (event.clientX - logoRect.left) / logoRect.width - 0.5
  const relativeY = (event.clientY - logoRect.top) / logoRect.height - 0.5
  // X 方向压重 → 绕纵轴转（rotateY）；Y 方向压重 → 绕横轴转（rotateX，符号取反）
  const tiltY = relativeX * TILT_MAX_DEGREE * 2
  const tiltX = -relativeY * TILT_MAX_DEGREE * 2
  // 透视距离 150px：约等于边长的 5 倍，小元素上立体感才明显
  el.style.transform = `perspective(150px) rotateX(${tiltX}deg) rotateY(${tiltY}deg)`
  // "加重点"写进 CSS 变量（带 px 单位），让压住的位置显出阴影
  const pressX = (relativeX + 0.5) * logoRect.width
  const pressY = (relativeY + 0.5) * logoRect.height
  el.style.setProperty('--press-x', `${pressX}px`)
  el.style.setProperty('--press-y', `${pressY}px`)
}

function onLogoPointerLeave(): void {
  const el = logoEl.value
  if (el === null) {
    return
  }
  logoRect = null
  el.classList.remove('is-tilting')
  // 松手后靠 transition 弹回正面
  el.style.transform = 'perspective(150px) rotateX(0deg) rotateY(0deg)'
}
// ---------- Logo 纸板倾斜 以上----------
// ---------- 点击复制仓库路径 以下----------
// 平时复制一行文字 = 鼠标划选 + Ctrl+C；这里简化成"点一下路径，整条路径进剪贴板"
const copied = ref(false)

// 上一次点击的计时器：连续点击时先把上一次的"已复制"复原计时清掉
let copiedTimer: number | undefined = undefined

function copyRepoPath(): void {
  navigator.clipboard
    .writeText(props.repoPath)
    .then(function () {
      // 把文字临时换成"已复制"，1.5 秒后换回路径本身
      copied.value = true
      if (copiedTimer !== undefined) {
        // 清除上一次的"已复制"计时
        window.clearTimeout(copiedTimer)
      }
      copiedTimer = window.setTimeout(function () {
        copied.value = false
        copiedTimer = undefined
      }, 1500)
    })
    .catch(function () {
      copied.value = false
    })
}
// ---------- 点击复制仓库路径 以上----------
// ---------- 主题切换 以下----------
// 原理：html 根元素挂 data-theme，theme.css 里两套变量表跟着切换，全 app 自动变色
// 暗色是默认主题；选择存进 localStorage，下次启动恢复
const THEME_STORAGE_KEY : string = 'gittree-theme'

// 启动时同步读一次偏好（在首次渲染前执行，不会看到颜色闪一下）
let savedTheme : string | null = localStorage.getItem(THEME_STORAGE_KEY)
if (savedTheme === null) {
  // 第一次启动，储物柜里还没存过任何偏好 → 默认暗色
  savedTheme = 'dark'
}
// 只要不是明确说 light，一律算暗色（防止存了脏数据时误判成亮色）
const isDark = ref(savedTheme !== 'light')
document.documentElement.dataset.theme = isDark.value ? 'dark' : 'light'

function toggleTheme(): void {
  isDark.value = !isDark.value
  const themeName = isDark.value ? 'dark' : 'light'
  document.documentElement.dataset.theme = themeName
  localStorage.setItem(THEME_STORAGE_KEY, themeName)
}
const unregisterAgentTheme = registerAgentHooks({
  setTheme: (theme) => {
    const next = theme === 'toggle' ? (isDark.value ? 'light' : 'dark') : theme
    isDark.value = next === 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem(THEME_STORAGE_KEY, next)
  }
})
onBeforeUnmount(unregisterAgentTheme)
// ---------- 主题切换 以上----------
// ---------- 窗口控制（无边框窗口自绘标题栏） 以下----------
// 窗口 frame: false（无边框）→ 系统标题栏不存在，最小化/最大化/关闭
// 这三个按钮必须自己画：点按钮 → preload 暴露的 windowApi 发 IPC → 主进程操作窗口。
//
// 窗口控制图标使用 CSS 绘制，避免把 HTML 字符串注入到标题栏。

/** 当前是否最大化：决定中间按钮显示"最大化"还是"还原"图标 */
const isMaximized = ref(false)

/** 取消订阅函数：组件卸载时必须调用，否则监听会越积越多（内存泄漏） */
let unsubscribeWindowState: (() => void) | null = null

onMounted(() => {
  // ① 先问一次当前状态（刚启动或刷新过，图标必须和真实状态一致）
  window.windowApi
    .isMaximized()
    .then(function (value: boolean) {
      isMaximized.value = value
    })
    .catch(function () {
      isMaximized.value = false
    })

  // ② 再订阅后续变化（点按钮、双击标题栏、Win+↑ 快捷键都会改状态）
  unsubscribeWindowState = window.windowApi.onStateChange(function (state) {
    isMaximized.value = state.maximized
  })
})

onBeforeUnmount(() => {
  if (unsubscribeWindowState !== null) {
    unsubscribeWindowState()
    unsubscribeWindowState = null
  }
})

/** 最小化窗口 */
function minimizeWindow(): void {
  window.windowApi.minimize()
}

/** 最大化 ⇄ 还原（主进程判断当前状态往哪边切） */
function toggleMaximizeWindow(): void {
  window.windowApi.toggleMaximize()
}

/** 关闭窗口 */
function closeWindow(): void {
  window.windowApi.close()
}
// ---------- 窗口控制（无边框窗口自绘标题栏） 以上----------
</script>

<template>
  <div class="toolbar">
    <div class="left-group">
      <!-- 应用 logo：扁平纸板质感；鼠标压在哪，哪边就往下沉（3D 倾斜） -->
      <span
      ref="logoEl" class="app-logo"
      @pointerenter="onLogoPointerEnter"
      @pointermove="onLogoPointerMove"
      @pointerleave="onLogoPointerLeave"
      >G</span>
      <div class="repository-path">
        <!-- 点一下 = 整条路径复制进剪贴板；copied 为 true 时文字临时换成"已复制" -->
        <span
          class="repo-path"
          :title="copied ? '已复制到剪贴板' : '点击复制路径'"
          @click="copyRepoPath"
        >
          {{ copied ? '已复制' : repoPath }}
        </span>
        <button class="repo-action" :disabled="busy" title="返回仓库选择页" @click="emit('pick')">最近仓库</button>
        <button v-if="busy" class="repo-action" @click="emit('cancel')">取消</button>
        <button class="repo-action" :disabled="busy" title="重新读取当前仓库" @click="emit('refresh')">刷新</button>
      </div>
    </div>

    <div class="right-group">
      <!-- 窗口控制按钮组：无边框窗口没有系统标题栏，这三个按钮自己画 -->
      <div class="window-controls">
        <button class="wc-btn" title="最小化" @click="minimizeWindow"><span class="window-icon minimize-icon" /></button>
        <button
          class="wc-btn"
          :title="isMaximized ? '还原' : '最大化'"
          @click="toggleMaximizeWindow"
        ><span class="window-icon" :class="isMaximized ? 'restore-icon' : 'maximize-icon'" /></button>
        <button class="wc-btn wc-close" title="关闭" @click="closeWindow"><span class="window-icon close-icon" /></button>
      </div>

      <!-- 主题切换：圆形按钮，图标容器旋转 180°；太阳 = 亮色，月亮 = 暗色 -->
      <button class="theme-toggle" :title="isDark ? '切换到亮色主题' : '切换到暗色主题'" @click="toggleTheme">
        <span class="theme-icon" :class="{ 'is-dark': isDark }">
          <svg class="icon-sun" viewBox="0 0 24 24">
            <!-- 甲骨文「日」：一个圆，中间一横 -->
            <circle cx="12" cy="12" r="7.5" />
            <path d="M10.2 12h3.6" />
          </svg>
          <svg class="icon-moon" viewBox="0 0 24 24">
            <!-- 甲骨文「月」：一弯弦月，体内一竖 -->
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
            <path d="M6.5 12.2v3.5" />
          </svg>
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  height: 100%;
  display: flex;
  /* 无边框窗口：整条顶栏当拖拽区（按住空白处可拖动窗口）。
     里面的按钮/路径/图标要在下方显式标 no-drag 才能响应点击 */
  -webkit-app-region: drag;
  /* 这里要上下居中对齐，否则图标会偏下 */
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  background-color: var(--color-panel);
  border-bottom: 1px solid var(--color-border);
  /* 主题切换时，底色和边框色用 0.25 秒平滑过渡，不闪变 */
  transition:
    background-color 0.25s ease,
    border-color 0.25s ease;
}

.left-group {
  display: flex;
  /* 这里要上下居中对齐，否则图标会偏下 */
  align-items: center;
  gap: 10px;
  min-width: 0;
}

/* ---------- logo：字母 G，扁平纸板 + 鼠标压重倾斜 以下---------- */
/* 纸板质感 = 实色面板 + 顶棱受光/底棱背光 + 厚度侧边 + 环境影 */
.app-logo {
  position: relative;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  font-weight: 800;
  color: var(--color-text-primary);
  text-shadow: 0 1px 0 rgba(0, 0, 0, 0.2);
  user-select: none;
  background-color: var(--color-panel-raised);
  border: 1px solid var(--color-border-strong);
  box-shadow:
    /* 顶棱受光：纸的上边缘被光照亮 */
    inset 0 1px 0 rgba(255, 255, 255, 0.1),
    /* 底棱背光：下边缘陷在阴影里 */
    inset 0 -1px 0 rgba(0, 0, 0, 0.25),
    /* 厚度侧边：像纸板侧面的那一层 */
    0 2px 0 var(--color-border),
    /* 环境影：整体浮在工作台上的落影 */
    0 8px 16px rgba(0, 0, 0, 0.28);
  /* 松手后纸板弹回正面（回弹缓动，有"被松开"的手感） */
  transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}

/* 倾斜进行中：关掉过渡，让倾斜精确跟手（类由 JS 在进入/离开时增删） */
.app-logo.is-tilting {
  transition: none;
}

/* 加重点：一团阴影跟着鼠标走（位置由 JS 写入 --press-x / --press-y） */
.app-logo::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: radial-gradient(circle at var(--press-x, 50%) var(--press-y, 50%),
      rgba(0, 0, 0, 0.22),
      transparent 60%);
  opacity: 0;
  pointer-events: none;
  /* 注意：只过渡透明度；若和 transform 过渡写在一起，倾斜时会被 transition:none 连带杀掉 */
  transition: opacity 0.15s ease;
}

.app-logo:hover::after {
  opacity: 1;
}
/* ---------- logo：字母 G，扁平纸板 + 鼠标压重倾斜 以上---------- */
.repository-path {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}
.repo-path {
  font-size: 12px;
  color: var(--color-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.15s ease;
  -webkit-app-region: no-drag;
}
.repo-path:hover {
  color: var(--color-text-primary);
}
.repo-action {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: 6px;
  background: var(--color-panel-raised);
  color: var(--color-text-secondary);
  cursor: pointer;
  font-size: 11px;
  -webkit-app-region: no-drag;
}
.repo-action:hover:not(:disabled) {
  color: var(--color-text-primary);
  filter: brightness(1.1);
}
.repo-action:disabled {
  cursor: wait;
  opacity: 0.55;
}

.right-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.actions {
  display: flex;
  gap: 8px;
}

.tb-btn {
  height: 26px;
  padding: 0 14px;
  font-size: 12px;
  border: 1px solid var(--color-border-strong);
  border-radius: 8px;
  background-color: var(--color-panel-raised);
  color: var(--color-text-primary);
  cursor: pointer;
  transition: filter 0.15s ease;
}

.tb-btn:hover {
  filter: brightness(1.12);
}

.tb-btn.primary {
  background-color: var(--color-accent);
  border-color: transparent;
  color: #ffffff;
}

/* ---------- 主题切换按钮 ---------- */
.theme-toggle {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1px solid var(--color-border-strong);
  background-color: var(--color-panel-raised);
  color: var(--color-text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: filter 0.15s ease;
}

.theme-toggle:hover {
  filter: brightness(1.12);
}

/* 图标容器负责旋转动画（180° 翻转）；两个图标叠在一起，靠透明度切换 */
.theme-icon {
  position: relative;
  width: 16px;
  height: 16px;
  transition: transform 0.45s ease;
}

.theme-icon.is-dark {
  transform: rotate(180deg);
}

.theme-icon svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: opacity 0.3s ease;
}

.icon-sun {
  opacity: 1;
}

.icon-moon {
  opacity: 0;
}

.is-dark .icon-sun {
  opacity: 0;
}

.is-dark .icon-moon {
  opacity: 1;
}

/* ---------- 无边框窗口：拖拽区 + 窗口控制按钮 ---------- */
/* 顶栏整体已是拖拽区；可交互元素必须显式 no-drag，否则点不动 */
.toolbar button,
.repo-path,
.app-logo {
  -webkit-app-region: no-drag;
}

.window-controls {
  display: flex;
  align-items: center;
  gap: 2px;
  /* 抵消顶栏右边的内边距，让按钮组贴到窗口右边缘 */
  margin-right: -20px;
}

/* Win11 风格：命中区域大（44×28）、图标小（12px） */
.wc-btn {
  width: 44px;
  height: 28px;
  border: none;
  border-radius: 4px;
  background-color: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.wc-btn:hover {
  background-color: var(--color-panel-raised);
  color: var(--color-text-primary);
}

/* 关闭按钮 hover 变红（Win11 习惯） */
.wc-btn.wc-close:hover {
  background-color: #e81123;
  color: #ffffff;
}

.window-icon {
  position: relative;
  width: 12px;
  height: 12px;
  display: block;
}
.minimize-icon::before {
  content: '';
  position: absolute;
  left: 1px;
  right: 1px;
  bottom: 2px;
  border-top: 1.5px solid currentColor;
}
.maximize-icon::before {
  content: '';
  position: absolute;
  inset: 1px;
  border: 1.5px solid currentColor;
}
.restore-icon::before,
.restore-icon::after {
  content: '';
  position: absolute;
  width: 8px;
  height: 8px;
  border: 1.5px solid currentColor;
}
.restore-icon::before { top: 1px; left: 1px; background: var(--color-panel); }
.restore-icon::after { right: 1px; bottom: 1px; }
.close-icon::before,
.close-icon::after {
  content: '';
  position: absolute;
  top: 5px;
  left: 0;
  width: 12px;
  border-top: 1.5px solid currentColor;
}
.close-icon::before { transform: rotate(45deg); }
.close-icon::after { transform: rotate(-45deg); }
</style>
