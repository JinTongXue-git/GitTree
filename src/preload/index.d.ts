/** 窗口状态 */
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

export interface WindowState {
  maximized: boolean
}

/** 自绘标题栏用到的窗口控制 API */
export interface WindowApi {
  minimize(): void
  toggleMaximize(): void
  close(): void
  isMaximized(): Promise<boolean>
  onStateChange(callback: (state: WindowState) => void): () => void
}

export interface AgentApi {
  getManifest(): Promise<unknown>
  getState(): Promise<unknown>
  onBridgeRequest(callback: (request: unknown) => void): () => void
  sendBridgeResponse(response: unknown): void
}

export interface RepositoryApi {
  act(path: string, action: RepositoryAction): Promise<RepositoryOperationResult>
  files(hash: string): Promise<DetailResult<ChangedFile[]>>
  patch(hash: string, path: string): Promise<DetailResult<string>>
  workspacePatch(group: WorkspaceGroup, path: string): Promise<DetailResult<WorkspacePatch>>
  cancel(): Promise<void>
  recent(legacy?: string | null): Promise<RecentRepository[]>
  forget(path: string): Promise<RecentRepository[]>
  close(): Promise<boolean>
  choose(): Promise<RepositoryOperationResult>
  open(inputPath: string): Promise<RepositoryOperationResult>
  loadMore(path: string, loaded: number): Promise<DetailResult<CommitDto[]>>
  refresh(): Promise<RepositoryOperationResult>
}

declare global {
  interface Window {
    /** preload 暴露的窗口控制 API */
    windowApi: WindowApi
    /** preload 暴露的应用内 Agent API */
    agentApi: AgentApi
    /** preload 暴露的本地 Git 仓库 API */
    repositoryApi: RepositoryApi
  }
}
