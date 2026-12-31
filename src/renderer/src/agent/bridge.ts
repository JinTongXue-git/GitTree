/**
 * 渲染层侧的 Agent API 极简桥接器。
 * - 不复制任何业务逻辑：所有动作直接复用页面注册的语义回调或真实按钮点击
 * - 主进程未启用 Agent API 时不会收到任何请求，零运行时开销
 */
import { nextTick } from 'vue'

export interface RendererAgentHooks {
  toggleTool?: (tool: string) => void
  selectCommit?: (hash: string) => void
  setZoom?: (mode: 'set' | 'in' | 'out' | 'reset' | 'fit', zoom?: number) => void
  getZoom?: () => number
  setTheme?: (theme: 'dark' | 'light' | 'toggle') => void
  loadMore?: () => void
  setRepository?: (repository: unknown, warning?: string | null) => void
  getState?: () => {
    page: 'repo-picker' | 'repo-workspace'
    activeTool: string | null
    selectedCommitHash: string | null
    zoom: number | null
    error: string | null
    notice: string | null
  }
}

const activeHooks: RendererAgentHooks = {}

export function registerAgentHooks(partial: RendererAgentHooks): () => void {
  const keys = Object.keys(partial) as Array<keyof RendererAgentHooks>
  for (const key of keys) {
    Object.assign(activeHooks, { [key]: partial[key] })
  }
  return () => {
    for (const key of keys) {
      if (activeHooks[key] === partial[key]) delete activeHooks[key]
    }
  }
}

interface BridgeRequest {
  id: string
  op: 'state' | 'invoke' | 'wait_stable' | 'element_rect' | 'encode_webp' | 'repository_sync'
  payload?: Record<string, unknown>
}

interface ControlNode {
  id?: string
  role: string
  tag: string
  label: string
  disabled?: boolean
  active?: boolean
  rect: { x: number; y: number; width: number; height: number }
}

function collectControlTree(onlyVisible: boolean, maxNodes = 250): ControlNode[] {
  const selectors = 'button, input, textarea, select, summary, [role="button"], [data-agent-id]'
  const elements = document.querySelectorAll<HTMLElement>(selectors)
  const nodes: ControlNode[] = []
  for (const el of elements) {
    if (nodes.length >= maxNodes) break
    const rect = el.getBoundingClientRect()
    const visible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden'
    if (onlyVisible && !visible) continue
    const label = (
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.textContent ||
      el.getAttribute('placeholder') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120)
    const isButton = el.tagName === 'BUTTON'
    nodes.push({
      ...(el.dataset.agentId ? { id: el.dataset.agentId } : {}),
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      tag: el.tagName.toLowerCase(),
      label,
      ...(isButton && (el as HTMLButtonElement).disabled ? { disabled: true } : {}),
      ...(el.classList.contains('active') || el.getAttribute('aria-pressed') === 'true' ? { active: true } : {}),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    })
  }
  return nodes
}

async function waitStable(): Promise<void> {
  await nextTick()
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}

function findElement(selector: string): HTMLElement | null {
  try {
    const direct = document.querySelector<HTMLElement>(selector)
    if (direct) return direct
  } catch {
    // 非 CSS 选择器时按 data-agent-id 回退
  }
  return document.querySelector<HTMLElement>(`[data-agent-id="${CSS.escape(selector)}"]`)
}

async function encodeWebp(dataUri: string, quality: number): Promise<string> {
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('Image decode failed'))
    image.src = dataUri
  })
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D unavailable')
  ctx.drawImage(image, 0, 0)
  const out = canvas.toDataURL('image/webp', Math.max(0.05, Math.min(1, quality)))
  if (!out.startsWith('data:image/webp')) throw new Error('WebP encoding unsupported')
  return out
}

async function handleInvoke(action: string, params: Record<string, unknown>): Promise<unknown> {
  if (action === 'toggle_tool') {
    const tool = String(params.tool)
    if (activeHooks.toggleTool) {
      activeHooks.toggleTool(tool)
      return { tool }
    }
    const titleMap: Record<string, string> = {
      workspace: '工作区',
      stash: 'Stash',
      commits: '提交历史',
      branches: '分支',
      tags: '标签',
      remote: '远程',
      settings: '设置'
    }
    const btn = document.querySelector<HTMLButtonElement>(`button[title="${titleMap[tool] ?? tool}"]`)
    if (!btn) throw new Error(`当前页面没有工具栏按钮：${tool}`)
    btn.click()
    return { tool }
  }
  if (action === 'select_commit') {
    const hash = String(params.hash)
    if (!activeHooks.selectCommit) throw new Error('当前页面不在仓库工作区。')
    activeHooks.selectCommit(hash)
    return { hash }
  }
  if (action === 'set_zoom') {
    const mode = (typeof params.mode === 'string' ? params.mode : 'set') as 'set' | 'in' | 'out' | 'reset' | 'fit'
    const zoom = typeof params.zoom === 'number' ? params.zoom : undefined
    if (!activeHooks.setZoom) throw new Error('当前页面没有提交图画布。')
    activeHooks.setZoom(mode, zoom)
    return { mode, zoom: zoom ?? null }
  }
  if (action === 'set_theme') {
    const theme = String(params.theme) as 'dark' | 'light' | 'toggle'
    if (activeHooks.setTheme) {
      activeHooks.setTheme(theme)
    } else {
      const next = theme === 'toggle' ? (document.documentElement.dataset.theme === 'light' ? 'dark' : 'light') : theme
      document.documentElement.dataset.theme = next
      localStorage.setItem('gittree-theme', next)
    }
    return { theme: document.documentElement.dataset.theme }
  }
  if (action === 'search_commits') {
    const query = String(params.query)
    if (activeHooks.toggleTool && activeHooks.getState?.().activeTool !== 'commits') {
      activeHooks.toggleTool('commits')
      await nextTick()
    }
    const input = document.querySelector<HTMLInputElement>('input[aria-label="搜索提交历史"]')
    if (!input) throw new Error('未找到提交历史搜索框。')
    input.value = query
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return { query }
  }
  if (action === 'load_more_commits') {
    if (activeHooks.loadMore) {
      activeHooks.loadMore()
      return { triggered: true }
    }
    const btn = document.querySelector<HTMLButtonElement>('button.load-more')
    if (!btn || btn.disabled) throw new Error('没有更多可加载的提交或按钮已禁用。')
    btn.click()
    return { triggered: true }
  }
  if (action === 'click_control') {
    const selector = String(params.selector)
    const el = findElement(selector)
    if (!el) throw new Error(`找不到控件：${selector}`)
    el.click()
    return { clicked: selector }
  }
  if (action === 'set_input') {
    const selector = String(params.selector)
    const value = String(params.value)
    const el = findElement(selector) as HTMLInputElement | HTMLTextAreaElement | null
    if (!el || !('value' in el)) throw new Error(`找不到输入框：${selector}`)
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return { selector, length: value.length }
  }
  if (action === 'scroll_panel') {
    const selector = String(params.selector)
    const el = findElement(selector)
    if (!el) throw new Error(`找不到滚动容器：${selector}`)
    if (typeof params.top === 'number') el.scrollTop = params.top
    if (typeof params.left === 'number') el.scrollLeft = params.left
    return { selector, top: el.scrollTop, left: el.scrollLeft }
  }
  throw new Error(`渲染层不支持动作：${action}`)
}

export function installRendererAgentBridge(): void {
  if (!window.agentApi?.onBridgeRequest) return
  window.agentApi.onBridgeRequest(async (rawReq: unknown) => {
    const req = rawReq as BridgeRequest
    if (!req || typeof req.id !== 'string') return
    try {
      let result: unknown
      if (req.op === 'state') {
        const onlyVisible = req.payload?.onlyVisible !== false
        const base = activeHooks.getState?.()
        const search = document.querySelector<HTMLInputElement>('input[aria-label="搜索提交历史"]')
        result = {
          page: base?.page ?? (document.querySelector('.workspace') ? 'repo-workspace' : 'repo-picker'),
          activeTool: base?.activeTool ?? null,
          theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
          selectedCommitHash: base?.selectedCommitHash ?? null,
          zoom: activeHooks.getZoom?.() ?? base?.zoom ?? null,
          searchQuery: search?.value ?? '',
          error: base?.error ?? null,
          notice: base?.notice ?? null,
          windowSize: { width: window.innerWidth, height: window.innerHeight },
          tree: collectControlTree(onlyVisible)
        }
      } else if (req.op === 'invoke') {
        result = await handleInvoke(
          String(req.payload?.action ?? ''),
          (req.payload?.params as Record<string, unknown>) ?? {}
        )
      } else if (req.op === 'wait_stable') {
        await waitStable()
        result = { stable: true }
      } else if (req.op === 'element_rect') {
        const selector = String(req.payload?.selector ?? '')
        const el = findElement(selector)
        if (!el) throw new Error(`找不到元素：${selector}`)
        const r = el.getBoundingClientRect()
        result = { x: r.x, y: r.y, width: r.width, height: r.height }
      } else if (req.op === 'encode_webp') {
        result = await encodeWebp(String(req.payload?.dataUri ?? ''), Number(req.payload?.quality ?? 0.82))
      } else if (req.op === 'repository_sync') {
        if (activeHooks.setRepository) {
          activeHooks.setRepository(
            req.payload?.repository ?? null,
            typeof req.payload?.warning === 'string' ? req.payload.warning : null
          )
        }
        result = { synced: true }
      } else {
        throw new Error(`未知 bridge op: ${String(req.op)}`)
      }
      window.agentApi.sendBridgeResponse({ id: req.id, ok: true, result })
    } catch (error) {
      window.agentApi.sendBridgeResponse({
        id: req.id,
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : '渲染层执行失败。' }
      })
    }
  })
}
