import { app, shell, BrowserWindow, ipcMain, dialog, type OpenDialogOptions } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { loadMoreCommits, loadRepository } from './repository-service'
import { safeError } from './git-client'
import { CommitDiff } from './commit-diff'
import { WorkspaceDiff } from './workspace-diff'
import { executeAction, indexWarning } from './repository-actions'
import { RecentRepositories } from './recent-repositories'
import { attachAgentApi, isAgentApiEnabled, type AttachedAgentApi } from './agent'
import type {
  CommitDto,
  DetailResult,
  RepositoryAction,
  RepositoryError,
  RepositoryOperationResult,
  RepositorySnapshot
} from '../shared/repository-types'

// ---------- 单实例锁 ----------
// 病根：两个实例同时跑会抢同一份磁盘缓存（%APPDATA%\GitTree\Cache），
// 后启动的那个挪不动被锁住的缓存目录 → "Unable to move the cache: 拒绝访问(0x5)"。
// 典型场景：Trae 终端"任务重用"只杀了 shell，旧的 electron.exe 还活着，
// 你马上又 npm run dev → 双实例打架。
// 加锁后：第二个实例拿不到锁就自己退出，绝不动缓存；同时把旧实例的窗口拉到前台。
const gotTheLock = app.requestSingleInstanceLock()

let active: RepositorySnapshot | null = null
let operation: AbortController | null = null
let mainWindowRef: BrowserWindow | null = null
let agentApiHandle: AttachedAgentApi | null = null
const agentEnabled = isAgentApiEnabled()
const history = new RecentRepositories(app.getPath('userData'))
const detail = new CommitDiff()
const workspaceDiff = new WorkspaceDiff()

if (!gotTheLock) {
  // 已经有一个本应用在跑了 → 这个新实例直接退，旧实例继续服务
  app.quit()
  process.exit(0)
} else {
  app.on('second-instance', () => {
    // 有人试图双开：把已有窗口拉到最前面（最小化就还原）
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
}

function createWindow(): void {
  /*
   * show：false 初始化时不显示窗口
   * frame: false 窗口无边框
   * transparent: true 窗口透明
   * autoHideMenuBar: true  自动隐藏菜单栏
   * contextIsolation: true preload上下文隔离（默认开启true）
   * nodeIntegration: true 开启node集成（默认关闭false）
   * sandbox: false 窗口沙箱，preload 脚本 能不能用完整 Node 能力（默认开启true）
   * minWidth / minHeight：窗口能缩到的最小尺寸（默认都是 0，不设会被拖到布局崩坏）
   */
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    // 最小缩放：横向要容下侧边栏 + 提交图，纵向要容下顶栏 + 画布 + 详情面板
    minWidth: 1100,
    minHeight: 800,
    show: false,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // 启用 Agent API 时禁用后台节流，确保窗口被遮挡/后台时仍可稳定渲染并抓帧
      backgroundThrottling: !agentEnabled
    }
  })
  //菜单栏
  mainWindow.setMenu(null)

  // ---------- 窗口状态同步 ----------
  // 无边框窗口的"最大化/还原"按钮图标要跟着真实状态变，
  // 所以主进程监听到状态变化就推一条消息给渲染层（渲染层收到后换图标）
  const sendWindowState = (): void => {
    mainWindow.webContents.send('window:state', { maximized: mainWindow.isMaximized() })
  }
  mainWindow.on('maximize', sendWindowState)
  mainWindow.on('unmaximize', sendWindowState)
  // 页面首次加载完也推一次，保证渲染进程拿到初始状态
  mainWindow.webContents.once('did-finish-load', sendWindowState)

  // 窗口加载完成后，显示窗口
  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })
  // 点击链接在外部打开
  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      const protocol = new URL(details.url).protocol
      if (protocol === 'https:' || protocol === 'http:') {
        void shell.openExternal(details.url)
      }
    } catch {
      // 非法 URL 直接拒绝，不把异常带进渲染进程。
    }
    return { action: 'deny' }
  })

  // 外部页面不能接管带有 Git 能力的窗口。
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  mainWindowRef = mainWindow
  mainWindow.on('closed', () => {
    if (mainWindowRef === mainWindow) mainWindowRef = null
    detail.close()
    workspaceDiff.close()
    operation?.abort()
  })

  // 加载渲染进程的html文件
  // 开发环境下，从环境变量中获取渲染进程的url
  // 生产环境下，从当前目录加载index.html文件
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Electron 初始化完成、可以创建窗口时触发
// 部分 API 必须等这个事件之后才能使用
app.whenReady().then(() => {
  // 设置 Windows 的应用用户模型 ID
  electronApp.setAppUserModelId('com.gittree.app')

  // 开发环境下 F12 开关调试工具，生产环境下忽略 CommandOrControl + R
  // 详见 https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // 注册窗口控制 IPC（渲染进程标题栏的三个按钮 → 这里执行真正的窗口操作）
  registerWindowIpc()
  registerAgentApi()
  registerRepositoryApi()

  createWindow()

  if (agentEnabled) {
    agentApiHandle = attachAgentApi({
      getActiveRepository: () => active,
      isBusy: () => operation !== null,
      getMainWindow: () => mainWindowRef,
      openRepository: (path) => openRepository(path),
      refreshRepository: () => (active === null ? Promise.resolve({ ok: false, error: { code: 'INVALID_PATH', message: '当前还没有打开 Git 仓库。' } }) : openRepository(active.path, false)),
      closeRepository: () => {
        if (operation) return false
        detail.close()
        workspaceDiff.close()
        active = null
        agentApiHandle?.bumpStateVersion()
        return true
      },
      listRecent: () => history.list()
    })
    void agentApiHandle.server.start().then((info) => {
      console.log(`GitTree Agent API listening on ${info.baseUrl} (discovery: ${agentApiHandle?.server.discoveryFile})`)
    })
  }

  app.on('activate', function () {
    // macOS 常见行为：点击程序坞图标且没有窗口时，重新创建窗口
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  if (agentApiHandle) {
    const handle = agentApiHandle
    agentApiHandle = null
    void handle.stop()
  }
})

// 所有窗口关闭后退出应用（macOS 除外，那里即使没有窗口菜单栏也会保持活跃）
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// 可以在这里编写主进程的其余代码，也可以拆分到其他文件后用 require 引入

/**
 * 窗口控制 IPC：渲染进程标题栏的三个按钮发消息过来，主进程执行真正的窗口操作。
 *
 * 为什么用 getFocusedWindow() 而不是全局变量：
 * 多窗口场景下每个窗口的 id 不同，取"当前聚焦的那个"最稳，不用到处传引用。
 *
 * 为什么用 ipcMain.on（单向）而不是 handle（双向）：
 * 这三个动作都不需要返回值，发一条就够了；只有"问状态"才需要 handle 拿返回值。
 */
function registerWindowIpc(): void {
  // 最小化
  ipcMain.on('window:minimize', () => {
    const win: BrowserWindow | null = BrowserWindow.getFocusedWindow()
    if (win !== null) {
      win.minimize()
    }
  })

  // 最大化 ⇄ 还原：先看当前状态再决定往哪边切
  ipcMain.on('window:toggle-maximize', () => {
    const win: BrowserWindow | null = BrowserWindow.getFocusedWindow()
    if (win === null) {
      return
    }
    if (win.isMaximized()) {
      win.unmaximize()
    } else {
      win.maximize()
    }
  })

  // 关闭
  ipcMain.on('window:close', () => {
    const win: BrowserWindow | null = BrowserWindow.getFocusedWindow()
    if (win !== null) {
      win.close()
    }
  })

  // 渲染进程启动时问一次当前状态（刷新页面后按钮图标要恢复正确）
  ipcMain.handle('window:is-maximized', () => {
    const win: BrowserWindow | null = BrowserWindow.getFocusedWindow()
    return win !== null ? win.isMaximized() : false
  })
}

/**
 * GitTree 应用内 Agent API 的第一阶段：只读 manifest/state。
 * 后续 Git 动作、截图、事件和录制都会复用同一份语义动作注册表，
 * 不直接把通用 ipcRenderer 暴露给 renderer 或外部调用方。
 */
function registerAgentApi(): void {
  ipcMain.handle('agent:manifest', () => ({
    protocol_version: '1.0',
    app: 'GitTree',
    version: app.getVersion(),
    capabilities: ['manifest', 'state', 'workspace_summary'],
    actions: []
  }))

  ipcMain.handle('agent:state', () => ({
    protocol_version: '1.0',
    page: active === null ? 'repo-picker' : 'repo-workspace',
    modal: null,
    busy: operation !== null,
    repository_path: active?.path ?? null,
    workspace: active
      ? {
          staged: active.workspace.staged.length,
          modified: active.workspace.modified.length,
          untracked: active.workspace.untracked.length
        }
      : null,
    state_version: 1
  }))
}

/** 仓库操作 API：所有 Git、文件系统操作与远端二次确认只发生在主进程。 */
function registerRepositoryApi(): void {
  ipcMain.handle('repository:recent', (_event, legacy: unknown) => history.list(legacy))
  ipcMain.handle('repository:forget', (_event, path: unknown) =>
    typeof path === 'string' ? history.remove(path) : history.list()
  )
  ipcMain.handle('repository:close', () => {
    if (operation) return false
    detail.close()
    workspaceDiff.close()
    active = null
    return true
  })
  ipcMain.handle('repository:cancel', () => operation?.abort())
  ipcMain.handle('repository:act', (event, path: unknown, action: RepositoryAction) =>
    exclusive<RepositoryOperationResult>(async (signal) => {
      const owner = BrowserWindow.fromWebContents(event.sender)
      const repo = active
      if (!owner || event.senderFrame !== event.sender.mainFrame || !repo || path !== repo.path) {
        return { ok: false, error: { code: 'STALE', message: '仓库已切换，请重新选择。' } }
      }
      const isPickOrRevert = action?.kind === 'cherryPick' || action?.kind === 'revert'
      const applied = await executeAction(repo, action, signal, async (title, description) => {
        const result = await dialog.showMessageBox(owner, {
          type: 'warning',
          title: 'GitTree',
          message: title,
          detail: `${repo.name}\n${description}`,
          buttons: ['取消', '确认' + title],
          defaultId: 0,
          cancelId: 0,
          noLink: true
        })
        return result.response === 1
      }).catch((error: unknown) => {
        // 冲突时可能已修改索引和工作树。只刷新读取，不重试或自动解决。
        if (action?.kind !== 'stashPop' && action?.kind !== 'stashDrop' && !isPickOrRevert) throw error
        const failure = safeError(error)
        if (isPickOrRevert && failure.code === 'DIRTY') return failure
        if (failure.code !== 'WRITE_FAILED' && failure.code !== 'STALE') throw error
        return failure
      })
      if (!applied) return { cancelled: true }
      try {
        active = await loadRepository(repo.path, signal)
        if (applied !== true) return { ok: false, error: applied, repository: active }
        if (action.kind === 'stashPop' || action.kind === 'stashDrop') {
          const expected = repo.stashes.filter((item) => item.ref !== action.ref)
          const { stashes } = active
          if (stashes.length !== expected.length || expected.some((item, i) => item.hash !== stashes[i].hash)) {
            return {
              ok: true,
              repository: active,
              warning: '未确认指定的 Stash 已移除，请核对列表和工作区，勿重复操作。'
            }
          }
        }
        const { headHash, commits } = active
        if (isPickOrRevert) {
          const head = commits.find((item) => item.hash === headHash)
          if (!head || headHash === repo.headHash || active.currentBranch !== repo.currentBranch ||
            head.firstParentHash !== repo.headHash) {
            const label = action.kind === 'revert' ? 'Revert' : 'Cherry-pick'
            return {
              ok: true,
              repository: active,
              warning: `${label} 已执行，但未确认当前分支的新提交。请刷新核对，勿重复操作。`
            }
          }
        }
        // 没有可保存的改动时 Git 也可能以 0 退出；不要误报成功或丢弃说明草稿。
        if (action.kind === 'stashPush' && active.stashes.length !== repo.stashes.length + 1) {
          return {
            ok: true,
            repository: active,
            warning: '未确认新增 Stash，请核对列表和工作区，勿重复操作。'
          }
        }
        if (
          action.kind === 'commit' &&
          (!headHash || headHash === repo.headHash || !commits.some((commit) => commit.hash === headHash))
        ) {
          return {
            ok: true,
            repository: active,
            warning: '提交命令已执行，但未确认新提交。请刷新核对，勿重复提交。'
          }
        }
        return { ok: true, repository: active, warning: indexWarning(action, active.workspace) }
      } catch {
        if (applied !== true) {
          return { ok: false, error: { ...applied, message: `${applied.message} 自动刷新失败，请手动刷新。` } }
        }
        return {
          ok: false,
          error: { code: 'STALE', message: '操作已执行，但刷新失败。请刷新核对结果，勿重复操作。' }
        }
      }
    })
  )
  ipcMain.handle('repository:workspace-patch', (event, group: unknown, path: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || operation) {
      return { ok: false, error: { code: 'BUSY', message: '请等待仓库刷新后重新选择文件。' } }
    }
    return workspaceDiff.read(active, group, path)
  })
  ipcMain.handle('repository:files', (_event, hash: unknown) => {
    workspaceDiff.close()
    return detail.read(active, hash)
  })
  ipcMain.handle('repository:patch', (_event, hash: unknown, path: unknown) =>
    detail.read(active, hash, typeof path === 'string' ? path : null)
  )
  ipcMain.handle('repository:choose', async (): Promise<RepositoryOperationResult> => {
    const owner = BrowserWindow.getFocusedWindow() ?? undefined
    const options: OpenDialogOptions = {
      title: '选择 Git 仓库',
      properties: ['openDirectory', 'createDirectory']
    }
    const result =
      owner === undefined ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(owner, options)
    if (result.canceled || result.filePaths.length === 0) {
      return { cancelled: true }
    }
    return openRepository(result.filePaths[0])
  })

  ipcMain.handle(
    'repository:open',
    async (_event, inputPath: unknown): Promise<RepositoryOperationResult> => {
      if (typeof inputPath !== 'string') {
        return {
          ok: false,
          error: { code: 'INVALID_PATH', message: '仓库路径必须是文本。' }
        }
      }
      return openRepository(inputPath)
    }
  )

  ipcMain.handle('repository:load-more', (event, path: unknown, loaded: unknown) =>
    exclusive<DetailResult<CommitDto[]>>(async (signal) => {
      const repo = active
      if (event.senderFrame !== event.sender.mainFrame || !repo || path !== repo.path || loaded !== repo.loadedCommitCount) {
        return { ok: false, error: { code: 'STALE', message: '仓库或已加载的历史已变化，请刷新。' } }
      }
      return { ok: true, value: await loadMoreCommits(repo, signal) }
    })
  )
  ipcMain.handle('repository:refresh', async (): Promise<RepositoryOperationResult> => {
    if (active === null) {
      return {
        ok: false,
        error: { code: 'INVALID_PATH', message: '当前还没有打开 Git 仓库。' }
      }
    }
    return openRepository(active.path, false)
  })
}

async function exclusive<T>(
  run: (signal: AbortSignal) => Promise<T>
): Promise<T | { ok: false; error: RepositoryError }> {
  if (operation) return { ok: false, error: { code: 'BUSY', message: '请等待当前操作结束。' } }
  workspaceDiff.close()
  operation = new AbortController()
  try {
    return await run(operation.signal)
  } catch (error) {
    return { ok: false, error: safeError(error) }
  } finally {
    operation.abort()
    operation = null
  }
}

function openRepository(inputPath: string, remember = true): Promise<RepositoryOperationResult> {
  return exclusive<RepositoryOperationResult>(async (signal) => {
    active = await loadRepository(inputPath, signal)
    let warning: string | undefined
    if (remember) {
      try {
        await history.remember(active.path)
      } catch {
        warning = '已打开仓库，但无法保存最近记录。'
      }
    }
    agentApiHandle?.bumpStateVersion()
    return { ok: true, repository: active, warning }
  })
}
