/**
 * Electron 主进程侧的 Agent API 适配模块（与原生业务彻底解耦）。
 * 仅在显式启用 `--agent-api` 或 `GITTREE_AGENT_API=1` 时启动本机回环 HTTP 服务。
 */
import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, ipcMain, screen } from 'electron'
import type { RecentRepository, RepositoryOperationResult, RepositorySnapshot } from '../../shared/repository-types'
import {
  computeDHash,
  computeSha256,
  convertFromBgra,
  diffBgraFrames,
  extractPalette,
  isEmptyBgraFrame,
  type RawBitmap
} from './image-codec'
import {
  AGENT_PROTOCOL_VERSION,
  type AgentActionSpec,
  type AgentError,
  type AgentInvokeRequest,
  type AgentStateSnapshot,
  type AgentUiSnapshot,
  type BridgeRequest,
  type BridgeResponse,
  type PixelRegion,
  type ScreenshotMetadata
} from './protocol'
import { AgentApiServer, type CapturedFrame, type CaptureOptions } from './server'

export function isAgentApiEnabled(): boolean {
  return process.env['GITTREE_AGENT_API'] === '1' || process.argv.includes('--agent-api')
}

export interface AgentMainHooks {
  getActiveRepository: () => RepositorySnapshot | null
  isBusy: () => boolean
  getMainWindow: () => BrowserWindow | null
  openRepository: (path: string) => Promise<RepositoryOperationResult>
  refreshRepository: () => Promise<RepositoryOperationResult>
  closeRepository: () => boolean
  listRecent: () => Promise<RecentRepository[]>
}

export const AGENT_ACTIONS: AgentActionSpec[] = [
  {
    id: 'list_recent',
    title: '读取最近仓库列表',
    category: 'repository',
    danger: 'safe',
    description: '读取主进程 userData 中保存的最近仓库记录。',
    params: []
  },
  {
    id: 'open_repo',
    title: '打开本地仓库',
    category: 'repository',
    danger: 'normal',
    description: '调用与 UI 相同的 openRepository 逻辑打开指定路径的 Git 仓库。',
    params: [{ name: 'path', type: 'string', required: true, description: '仓库绝对路径' }]
  },
  {
    id: 'refresh_repo',
    title: '刷新当前仓库',
    category: 'repository',
    danger: 'normal',
    description: '重新读取当前已打开仓库的状态、引用与提交图。',
    params: []
  },
  {
    id: 'close_repo',
    title: '返回仓库选择页',
    category: 'repository',
    danger: 'normal',
    description: '关闭当前仓库并返回双栏仓库选择页。',
    params: []
  },
  {
    id: 'resize_window',
    title: '调整窗口尺寸',
    category: 'window',
    danger: 'normal',
    description: '调整主窗口宽高，便于在不同尺寸下截帧验证布局。',
    params: [
      { name: 'width', type: 'number', required: true },
      { name: 'height', type: 'number', required: true }
    ]
  },
  {
    id: 'toggle_tool',
    title: '切换左侧功能栏',
    category: 'ui',
    danger: 'safe',
    description: '点击与人操作相同的侧栏按钮（workspace/stash/commits/branches/tags/remote/settings）。',
    params: [{ name: 'tool', type: 'string', required: true, enum: ['workspace', 'stash', 'commits', 'branches', 'tags', 'remote', 'settings'] }]
  },
  {
    id: 'select_commit',
    title: '选中指定提交',
    category: 'ui',
    danger: 'safe',
    description: '在提交图中选中指定哈希的提交节点并打开右侧详情。',
    params: [{ name: 'hash', type: 'string', required: true }]
  },
  {
    id: 'set_zoom',
    title: '设置提交图缩放',
    category: 'graph',
    danger: 'safe',
    description: '缩放提交图或恢复 100% / 适应视图。',
    params: [
      { name: 'mode', type: 'string', required: false, enum: ['set', 'in', 'out', 'reset', 'fit'], default: 'set' },
      { name: 'zoom', type: 'number', required: false }
    ]
  },
  {
    id: 'set_theme',
    title: '切换明暗主题',
    category: 'ui',
    danger: 'safe',
    description: '切换 dark / light / toggle 主题，与顶栏按钮共用同一份状态。',
    params: [{ name: 'theme', type: 'string', required: true, enum: ['dark', 'light', 'toggle'] }]
  },
  {
    id: 'search_commits',
    title: '搜索提交历史',
    category: 'ui',
    danger: 'safe',
    description: '打开提交历史面板并填入搜索关键词。',
    params: [{ name: 'query', type: 'string', required: true }]
  },
  {
    id: 'load_more_commits',
    title: '加载更多提交',
    category: 'graph',
    danger: 'normal',
    description: '触发状态栏「加载更多」按钮，追加下一页历史提交。',
    params: []
  },
  {
    id: 'click_control',
    title: '点击指定控件',
    category: 'ui',
    danger: 'normal',
    description: '按 CSS selector 或 data-agent-id 点击控件，避免依赖屏幕坐标。',
    params: [{ name: 'selector', type: 'string', required: true }]
  },
  {
    id: 'set_input',
    title: '填写输入框',
    category: 'ui',
    danger: 'normal',
    description: '按 selector 为 input/textarea 设置文本并派发 input/change 事件。',
    params: [
      { name: 'selector', type: 'string', required: true },
      { name: 'value', type: 'string', required: true }
    ]
  },
  {
    id: 'scroll_panel',
    title: '滚动面板',
    category: 'ui',
    danger: 'safe',
    description: '按 selector 设置容器的 scrollTop / scrollLeft。',
    params: [
      { name: 'selector', type: 'string', required: true },
      { name: 'top', type: 'number', required: false },
      { name: 'left', type: 'number', required: false }
    ]
  },
  {
    id: 'quit_app',
    title: '退出应用',
    category: 'lifecycle',
    danger: 'danger',
    description: '关闭 GitTree 进程（需 confirm: true）。',
    params: []
  }
]

const RENDERER_ACTIONS = new Set([
  'toggle_tool',
  'select_commit',
  'set_zoom',
  'set_theme',
  'search_commits',
  'load_more_commits',
  'click_control',
  'set_input',
  'scroll_panel'
])

export interface AttachedAgentApi {
  stop: () => Promise<void>
  bumpStateVersion: () => number
  server: AgentApiServer
}

export function attachAgentApi(hooks: AgentMainHooks): AttachedAgentApi {
  let stateVersion = 1
  let frameSeq = 0
  let lastFrame: { id: string; bitmap: RawBitmap } | null = null
  const frameHistory = new Map<string, RawBitmap>()
  const pendingBridge = new Map<string, { resolve: (res: BridgeResponse) => void; timer: NodeJS.Timeout }>()

  const onBridgeResponse = (_event: Electron.IpcMainEvent, response: BridgeResponse): void => {
    if (!response || typeof response.id !== 'string') return
    const waiter = pendingBridge.get(response.id)
    if (!waiter) return
    clearTimeout(waiter.timer)
    pendingBridge.delete(response.id)
    waiter.resolve(response)
  }
  ipcMain.on('agent:bridge-response', onBridgeResponse)

  const callRenderer = async (
    op: BridgeRequest['op'],
    payload: Record<string, unknown> = {},
    timeoutMs = 8000
  ): Promise<BridgeResponse> => {
    const win = hooks.getMainWindow()
    if (!win || win.isDestroyed()) {
      return { id: '', ok: false, error: { code: 'CAPTURE_FAILED', message: '主窗口不可用或已关闭。' } }
    }
    const id = randomUUID()
    return new Promise<BridgeResponse>((resolve) => {
      const timer = setTimeout(() => {
        pendingBridge.delete(id)
        resolve({ id, ok: false, error: { code: 'TIMEOUT', message: `等待渲染进程响应超时（${op}）。` } })
      }, timeoutMs)
      pendingBridge.set(id, { resolve, timer })
      win.webContents.send('agent:bridge-request', { id, op, payload } satisfies BridgeRequest)
    })
  }

  const getState = async (options: { depth: number; onlyVisible: boolean }): Promise<AgentStateSnapshot> => {
    const repo = hooks.getActiveRepository()
    const uiRes = await callRenderer('state', { depth: options.depth, onlyVisible: options.onlyVisible }, 4000)
    const ui = uiRes.ok ? (uiRes.result as AgentUiSnapshot) : null
    return {
      protocol_version: AGENT_PROTOCOL_VERSION,
      page: repo === null ? 'repo-picker' : 'repo-workspace',
      modal: null,
      busy: hooks.isBusy(),
      repository_path: repo?.path ?? null,
      repository_name: repo?.name ?? null,
      current_branch: repo?.currentBranch ?? null,
      head_hash: repo?.headHash ?? null,
      commit_count: repo?.commitCount ?? 0,
      loaded_commit_count: repo?.loadedCommitCount ?? 0,
      workspace: repo
        ? {
            staged: repo.workspace.staged.length,
            modified: repo.workspace.modified.length,
            untracked: repo.workspace.untracked.length
          }
        : null,
      ui,
      state_version: stateVersion
    }
  }

  const validateParams = (spec: AgentActionSpec, params: Record<string, unknown>): AgentError | null => {
    for (const p of spec.params) {
      const val = params[p.name]
      if (val === undefined) {
        if (p.required) {
          return { code: 'BAD_REQUEST', message: `动作 ${spec.id} 缺少必填参数 ${p.name}。` }
        }
        continue
      }
      if (typeof val !== p.type) {
        return { code: 'BAD_REQUEST', message: `参数 ${p.name} 期望类型为 ${p.type}。` }
      }
      if (p.enum && typeof val === 'string' && !p.enum.includes(val)) {
        return { code: 'BAD_REQUEST', message: `参数 ${p.name} 必须是 ${p.enum.join(' / ')} 之一。` }
      }
    }
    return null
  }

  const invoke = async (req: AgentInvokeRequest): Promise<{
    ok: boolean
    dryRun?: boolean
    result?: unknown
    error?: AgentError
    stateVersion: number
  }> => {
    const spec = AGENT_ACTIONS.find((item) => item.id === req.action)
    if (!spec) {
      return {
        ok: false,
        error: { code: 'ACTION_NOT_FOUND', message: `未知动作：${req.action}`, hint: '请先调用 GET /agent/manifest 查看动作清单。' },
        stateVersion
      }
    }
    const params = req.params ?? {}
    const paramError = validateParams(spec, params)
    if (paramError) return { ok: false, error: paramError, stateVersion }
    if (req.dry_run) {
      return { ok: true, dryRun: true, result: { action: spec.id, valid: true, danger: spec.danger }, stateVersion }
    }
    if (spec.danger === 'danger' && !req.confirm) {
      return {
        ok: false,
        error: { code: 'DRY_RUN', message: `危险动作 ${spec.id} 需要显式传入 confirm: true。` },
        stateVersion
      }
    }

    let result: unknown
    if (RENDERER_ACTIONS.has(spec.id)) {
      const res = await callRenderer('invoke', { action: spec.id, params }, req.timeout_ms ?? 10_000)
      if (!res.ok) {
        return { ok: false, error: res.error ?? { code: 'INTERNAL_ERROR', message: '渲染层动作执行失败。' }, stateVersion }
      }
      result = res.result
      stateVersion++
    } else if (spec.id === 'list_recent') {
      result = await hooks.listRecent()
    } else if (spec.id === 'open_repo') {
      const op = await hooks.openRepository(String(params.path))
      if ('cancelled' in op) return { ok: false, error: { code: 'INTERNAL_ERROR', message: '打开仓库已取消。' }, stateVersion }
      if (!op.ok) return { ok: false, error: { code: 'INTERNAL_ERROR', message: op.error.message }, stateVersion }
      stateVersion++
      await callRenderer('repository_sync', { repository: op.repository, warning: op.warning ?? null }, 5000)
      result = { path: op.repository.path, name: op.repository.name, commitCount: op.repository.commitCount, warning: op.warning ?? null }
    } else if (spec.id === 'refresh_repo') {
      const op = await hooks.refreshRepository()
      if ('cancelled' in op) return { ok: false, error: { code: 'INTERNAL_ERROR', message: '刷新已取消。' }, stateVersion }
      if (!op.ok) return { ok: false, error: { code: 'INTERNAL_ERROR', message: op.error.message }, stateVersion }
      stateVersion++
      await callRenderer('repository_sync', { repository: op.repository, warning: op.warning ?? null }, 5000)
      result = { path: op.repository.path, commitCount: op.repository.commitCount }
    } else if (spec.id === 'close_repo') {
      const closed = hooks.closeRepository()
      if (!closed) return { ok: false, error: { code: 'BUSY', message: '当前有 Git 操作正在执行，无法关闭仓库。' }, stateVersion }
      stateVersion++
      await callRenderer('repository_sync', { repository: null, warning: null }, 5000)
      result = { closed: true }
    } else if (spec.id === 'resize_window') {
      const win = hooks.getMainWindow()
      if (!win || win.isDestroyed()) return { ok: false, error: { code: 'CAPTURE_FAILED', message: '主窗口不可用。' }, stateVersion }
      win.setSize(Math.max(400, Math.round(Number(params.width))), Math.max(300, Math.round(Number(params.height))))
      stateVersion++
      const [width, height] = win.getSize()
      result = { width, height }
    } else if (spec.id === 'quit_app') {
      setTimeout(() => app.quit(), 50)
      result = { quitting: true }
    }

    if (req.wait_stable) {
      await callRenderer('wait_stable', {}, 5000)
    }
    return { ok: true, result, stateVersion }
  }

  const capture = async (options: CaptureOptions): Promise<CapturedFrame> => {
    const win = hooks.getMainWindow()
    if (!win || win.isDestroyed()) {
      throw Object.assign(new Error('主窗口不可用或已关闭。'), { code: 'CAPTURE_FAILED' })
    }
    if (options.waitStable) {
      await callRenderer('wait_stable', {}, 5000)
    }
    const display = screen.getDisplayMatching(win.getBounds())
    const scaleFactor = display.scaleFactor || 1
    let captureRect: PixelRegion | undefined
    if (options.scope === 'region' && options.region) {
      captureRect = options.region
    } else if (options.scope === 'element' && options.selector) {
      const rectRes = await callRenderer('element_rect', { selector: options.selector }, 4000)
      if (!rectRes.ok || !rectRes.result) {
        throw Object.assign(new Error(rectRes.error?.message ?? `找不到元素：${options.selector}`), { code: 'CAPTURE_FAILED' })
      }
      const r = rectRes.result as PixelRegion
      captureRect = {
        x: Math.max(0, Math.floor(r.x)),
        y: Math.max(0, Math.floor(r.y)),
        width: Math.max(1, Math.ceil(r.width)),
        height: Math.max(1, Math.ceil(r.height))
      }
    }

    let img = captureRect ? await win.webContents.capturePage(captureRect) : await win.webContents.capturePage()
    if (img.isEmpty()) {
      throw Object.assign(new Error('抓取到的窗口帧为空（窗口可能被最小化或尚未完成首次绘制）。'), {
        code: 'CAPTURE_FAILED'
      })
    }

    const origSize = img.getSize()
    if ((options.maxWidth && origSize.width > options.maxWidth) || (options.maxHeight && origSize.height > options.maxHeight)) {
      let scale = 1
      if (options.maxWidth && options.maxWidth > 0) scale = Math.min(scale, options.maxWidth / origSize.width)
      if (options.maxHeight && options.maxHeight > 0) scale = Math.min(scale, options.maxHeight / origSize.height)
      img = img.resize({
        width: Math.max(1, Math.round(origSize.width * scale)),
        height: Math.max(1, Math.round(origSize.height * scale)),
        quality: 'good'
      })
    }

    const size = img.getSize()
    const rawBgra = img.toBitmap({ scaleFactor: 1 })
    if (isEmptyBgraFrame(rawBgra, size.width, size.height)) {
      throw Object.assign(new Error('窗口画面全透明或像素为空，拒绝返回空白图。'), { code: 'CAPTURE_FAILED' })
    }

    const frameId = `f-${++frameSeq}-${Date.now().toString(36)}`
    const currBitmap: RawBitmap = {
      data: Buffer.from(rawBgra.subarray(0, size.width * size.height * 4)),
      width: size.width,
      height: size.height,
      stride: size.width * 4,
      pixelFormat: 'bgra'
    }
    const baseline = options.baselineFrameId ? frameHistory.get(options.baselineFrameId) : lastFrame?.bitmap
    const diff = baseline ? diffBgraFrames(baseline, currBitmap, 12, options.includeDiffImage) : undefined
    const palette = extractPalette(currBitmap.data, currBitmap.width, currBitmap.height, 6)
    const dhash = computeDHash(currBitmap.data, currBitmap.width, currBitmap.height)

    lastFrame = { id: frameId, bitmap: currBitmap }
    frameHistory.set(frameId, currBitmap)
    if (frameHistory.size > 12) {
      const oldest = frameHistory.keys().next().value
      if (oldest) frameHistory.delete(oldest)
    }

    let encoded: Buffer
    let mime: string
    let outPixelFormat = options.pixelFormat
    let outStride = size.width * 4
    if (options.format === 'raw') {
      const converted = convertFromBgra(currBitmap.data, currBitmap.width, currBitmap.height, options.pixelFormat)
      encoded = converted.data
      outStride = converted.stride
      outPixelFormat = converted.pixelFormat
      mime = 'application/octet-stream'
    } else if (options.format === 'jpeg') {
      encoded = img.toJPEG(options.quality)
      mime = 'image/jpeg'
    } else if (options.format === 'webp') {
      const pngUri = `data:image/png;base64,${img.toPNG().toString('base64')}`
      const webpRes = await callRenderer('encode_webp', { dataUri: pngUri, quality: options.quality / 100 }, 8000)
      if (!webpRes.ok || typeof webpRes.result !== 'string') {
        throw Object.assign(new Error('当前环境无法编码 WebP，请改用 png / jpeg / raw。'), {
          code: 'CAPABILITY_NOT_SUPPORTED'
        })
      }
      const comma = webpRes.result.indexOf(',')
      encoded = Buffer.from(webpRes.result.slice(comma + 1), 'base64')
      mime = 'image/webp'
    } else {
      encoded = img.toPNG()
      mime = 'image/png'
    }

    const metadata: ScreenshotMetadata = {
      frame_id: frameId,
      width: size.width,
      height: size.height,
      scale_factor: scaleFactor,
      stride: outStride,
      pixel_format: outPixelFormat,
      mime,
      byte_length: encoded.length,
      sha256: computeSha256(encoded),
      dhash,
      average_color: palette.averageColor,
      timestamp: new Date().toISOString(),
      source: 'own_surface',
      scope: options.scope,
      occluded: !win.isFocused(),
      minimized: win.isMinimized()
    }

    return { frameId, bgra: currBitmap.data, width: size.width, height: size.height, scaleFactor, encoded, mime, metadata, diff, palette }
  }

  const waitFor = async (
    until: string,
    timeoutMs: number
  ): Promise<{ ok: boolean; elapsedMs: number; stateVersion: number; error?: AgentError }> => {
    const start = Date.now()
    while (Date.now() - start <= timeoutMs) {
      if (until === 'idle' && !hooks.isBusy()) {
        return { ok: true, elapsedMs: Date.now() - start, stateVersion }
      }
      if (until === 'stable') {
        const res = await callRenderer('wait_stable', {}, Math.min(4000, timeoutMs))
        return { ok: res.ok, elapsedMs: Date.now() - start, stateVersion, ...(res.error ? { error: res.error } : {}) }
      }
      if (until.startsWith('state_version:')) {
        const target = Number(until.slice('state_version:'.length))
        if (Number.isFinite(target) && stateVersion >= target) {
          return { ok: true, elapsedMs: Date.now() - start, stateVersion }
        }
      } else if (until.startsWith('text:')) {
        const needle = until.slice('text:'.length)
        const state = await getState({ depth: 6, onlyVisible: true })
        if (state.ui?.tree.some((node) => node.label.includes(needle))) {
          return { ok: true, elapsedMs: Date.now() - start, stateVersion }
        }
      } else if (until !== 'idle') {
        return { ok: false, elapsedMs: Date.now() - start, stateVersion, error: { code: 'BAD_REQUEST', message: `不支持的 wait 条件：${until}` } }
      }
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    return { ok: false, elapsedMs: Date.now() - start, stateVersion, error: { code: 'TIMEOUT', message: `等待条件超时：${until}` } }
  }

  const server = new AgentApiServer({
    appName: 'GitTree',
    appVersion: app.getVersion(),
    dataDir: app.getPath('userData'),
    capabilities: [
      'manifest',
      'state',
      'workspace_summary',
      'invoke',
      'wait',
      'audit',
      'screenshot',
      'screenshot_raw_pixels',
      'screenshot_diff',
      'screenshot_hash',
      'screenshot_palette',
      'screenshot_tree',
      'screenshot_webp'
    ],
    getActions: () => AGENT_ACTIONS,
    getState,
    invoke,
    capture,
    waitFor,
    getStateVersion: () => stateVersion
  })

  return {
    server,
    bumpStateVersion: () => ++stateVersion,
    stop: async () => {
      ipcMain.removeListener('agent:bridge-response', onBridgeResponse)
      for (const waiter of pendingBridge.values()) clearTimeout(waiter.timer)
      pendingBridge.clear()
      await server.stop()
    }
  }
}
