import { contextBridge, ipcRenderer } from 'electron'
import type {
  ChangedFile,
  CommitDto,
  DetailResult,
  RecentRepository,
  RepositoryAction,
  RepositoryOperationResult,
  WorkspaceGroup,
  WorkspacePatch
} from '../shared/repository-types'

// ============================================================================
// 窗口控制 API（无边框窗口 frame: false 的自绘标题栏要用）
// 渲染进程不能直接碰 BrowserWindow（安全隔离），只能发消息给主进程执行。
// ============================================================================

/** 窗口状态：maximized = 当前是否最大化 */
export interface WindowState {
  maximized: boolean
}

const windowApi = {
  /** 最小化 */
  minimize(): void {
    ipcRenderer.send('window:minimize')
  },
  /** 最大化 ⇄ 还原（一个按钮两种行为，由主进程判断当前状态） */
  toggleMaximize(): void {
    ipcRenderer.send('window:toggle-maximize')
  },
  /** 关闭 */
  close(): void {
    ipcRenderer.send('window:close')
  },
  /** 问一次当前状态（渲染进程启动时调用，避免图标和真实状态不一致） */
  isMaximized(): Promise<boolean> {
    return ipcRenderer.invoke('window:is-maximized')
  },
  /**
   * 订阅窗口状态变化（双击标题栏、系统快捷键都会改变状态）。
   * 返回一个"取消订阅"函数：组件卸载时必须调用，否则监听会越积越多。
   */
  onStateChange(callback: (state: WindowState) => void): () => void {
    const listener = (_event: unknown, state: WindowState): void => {
      callback(state)
    }
    ipcRenderer.on('window:state', listener)
    return (): void => {
      ipcRenderer.removeListener('window:state', listener)
    }
  }
}

/** 应用内 Agent API（只读状态查询 + 供主进程 Agent 服务转发的受限语义桥接）。 */
const agentApi = {
  getManifest(): Promise<unknown> {
    return ipcRenderer.invoke('agent:manifest')
  },
  getState(): Promise<unknown> {
    return ipcRenderer.invoke('agent:state')
  },
  onBridgeRequest(callback: (request: unknown) => void): () => void {
    const listener = (_event: unknown, request: unknown): void => {
      callback(request)
    }
    ipcRenderer.on('agent:bridge-request', listener)
    return (): void => {
      ipcRenderer.removeListener('agent:bridge-request', listener)
    }
  },
  sendBridgeResponse(response: unknown): void {
    ipcRenderer.send('agent:bridge-response', response)
  }
}

const repositoryApi = {
  act(path: string, action: RepositoryAction): Promise<RepositoryOperationResult> {
    return ipcRenderer.invoke('repository:act', path, action)
  },
  files(hash: string): Promise<DetailResult<ChangedFile[]>> {
    return ipcRenderer.invoke('repository:files', hash)
  },
  patch(hash: string, path: string): Promise<DetailResult<string>> {
    return ipcRenderer.invoke('repository:patch', hash, path)
  },
  workspacePatch(group: WorkspaceGroup, path: string): Promise<DetailResult<WorkspacePatch>> {
    return ipcRenderer.invoke('repository:workspace-patch', group, path)
  },
  cancel(): Promise<void> {
    return ipcRenderer.invoke('repository:cancel')
  },
  recent(legacy?: string | null): Promise<RecentRepository[]> {
    return ipcRenderer.invoke('repository:recent', legacy)
  },
  forget(path: string): Promise<RecentRepository[]> {
    return ipcRenderer.invoke('repository:forget', path)
  },
  close(): Promise<boolean> {
    return ipcRenderer.invoke('repository:close')
  },
  choose(): Promise<RepositoryOperationResult> {
    return ipcRenderer.invoke('repository:choose')
  },
  open(inputPath: string): Promise<RepositoryOperationResult> {
    return ipcRenderer.invoke('repository:open', inputPath)
  },
  loadMore(path: string, loaded: number): Promise<DetailResult<CommitDto[]>> {
    return ipcRenderer.invoke('repository:load-more', path, loaded)
  },
  refresh(): Promise<RepositoryOperationResult> {
    return ipcRenderer.invoke('repository:refresh')
  }
}

// 仅当启用上下文隔离时，才使用 `contextBridge` API 将 Electron API
// 暴露给渲染进程；否则，直接将其挂载到 DOM 的全局对象上。
if (process.contextIsolated) {
  try {
    // 窗口控制：渲染进程通过 window.windowApi.xxx() 调用
    contextBridge.exposeInMainWorld('windowApi', windowApi)
    contextBridge.exposeInMainWorld('agentApi', agentApi)
    contextBridge.exposeInMainWorld('repositoryApi', repositoryApi)
  } catch {
    console.error('GitTree 预加载接口初始化失败。')
  }
} else {
  // @ts-ignore（在 dts 文件中声明）
  window.windowApi = windowApi
  // @ts-ignore（在 dts 文件中声明）
  window.agentApi = agentApi
  // @ts-ignore（在 dts 文件中声明）
  window.repositoryApi = repositoryApi
}
