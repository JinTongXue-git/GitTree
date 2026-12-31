/**
 * Renderer/main 之间共享的仓库 DTO。
 * 这些类型只描述可序列化数据，不把 CommitEntity 这类主进程对象暴露给 renderer。
 */

export interface RecentRepository {
  path: string
  name: string
  openedAt: number | null
}

export interface CommitDto {
  hash: string
  shortHash: string
  parentHashes: string[]
  parentCount: number
  isMerge: boolean
  isRoot: boolean
  firstParentHash: string | null
  secondParentHash: string | null
  authorName: string
  authorEmail: string
  authorDateIso: string
  ownerBranchName: string | null
  branchNames: string[]
  tagNames: string[]
  headBranchName: string | null
  isDetachedHead: boolean
  isHead: boolean
  subject: string
  body: string
}

export interface BranchDto {
  name: string
  current: boolean
  remote: boolean
  targetHash: string | null
}

export interface TagDto {
  name: string
  targetHash: string | null
  annotated: boolean
}

export interface RemoteDto {
  name: string
}

export interface StashDto {
  ref: string
  hash: string
  message: string
  dateIso: string
}

export interface StashPushAction {
  kind: 'stashPush'
  message: string
  includeUntracked: boolean
}

export type StashEntryAction = { kind: 'stashPop' | 'stashDrop'; ref: string; hash: string }

export interface ChangedFile {
  path: string
  oldPath?: string
  status: string
}

export type WorkspaceGroup = 'staged' | 'modified' | 'untracked'
export type WorkspaceChanges = Record<WorkspaceGroup, ChangedFile[]>

export interface WorkspacePatch {
  kind: 'text' | 'binary' | 'empty'
  text: string
}

export type DetailResult<T> = { ok: true; value: T } | { ok: false; error: RepositoryError }

export type IndexAction =
  | { kind: 'stage'; group: 'modified' | 'untracked'; path: string }
  | { kind: 'unstage'; path: string }
  | { kind: 'stageAll' }

export type WorkspaceAction = IndexAction | { kind: 'commit'; message: string }

export type RepositoryAction =
  | WorkspaceAction
  | StashPushAction
  | StashEntryAction
  | { kind: 'cherryPick'; hash: string; mainline?: number }
  | { kind: 'revert'; hash: string }
  | { kind: 'checkout'; hash: string }
  | { kind: 'createBranch' | 'tag'; hash: string; name: string }
  | { kind: 'switch' | 'deleteBranch'; branch: string }
  | { kind: 'renameBranch'; branch: string; name: string }
  | { kind: 'fetch' | 'pull' | 'push'; remote: string }

export interface RepositorySnapshot {
  path: string
  name: string
  headHash: string | null
  currentBranch: string | null
  detachedHead: boolean
  sequenceProblem: string | null
  isDirty: boolean
  workspace: WorkspaceChanges
  modifiedSubmodules: number
  stashPathOccupied: boolean
  stashes: StashDto[]
  stagedVersion: string
  ahead: number
  behind: number
  commitCount: number
  mergeCount: number
  loadedCommitCount: number
  commits: CommitDto[]
  branches: BranchDto[]
  tags: TagDto[]
  remotes: RemoteDto[]
}

export interface RepositoryError {
  code:
    | 'NOT_REPOSITORY'
    | 'GIT_UNAVAILABLE'
    | 'READ_FAILED'
    | 'INVALID_PATH'
    | 'CANCELLED'
    | 'TIMEOUT'
    | 'OUTPUT_LIMIT'
    | 'BUSY'
    | 'INVALID_TARGET'
    | 'DIRTY'
    | 'WRITE_FAILED'
    | 'REMOTE_FAILED'
    | 'STALE'
  message: string
}

export type RepositoryOperationResult =
  | { ok: true; repository: RepositorySnapshot; warning?: string }
  | { ok: false; error: RepositoryError; repository?: RepositorySnapshot }
  | { cancelled: true }
