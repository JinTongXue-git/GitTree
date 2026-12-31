/**
 * 应用内 Agent API 协议定义（传输无关，供主进程与测试共用）。
 */

export const AGENT_PROTOCOL_VERSION = '1.0'

export type AgentDangerLevel = 'safe' | 'normal' | 'danger'

export type AgentErrorCode =
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'ACTION_NOT_FOUND'
  | 'BUSY'
  | 'DRY_RUN'
  | 'TIMEOUT'
  | 'CAPTURE_FAILED'
  | 'CAPABILITY_NOT_SUPPORTED'
  | 'INTERNAL_ERROR'

export interface AgentError {
  code: AgentErrorCode
  message: string
  hint?: string
}

export interface AgentParamSpec {
  name: string
  type: 'string' | 'number' | 'boolean' | 'object'
  required?: boolean
  default?: string | number | boolean
  enum?: string[]
  description?: string
}

export interface AgentActionSpec {
  id: string
  title: string
  category: string
  danger: AgentDangerLevel
  description: string
  params: AgentParamSpec[]
}

export interface AgentManifest {
  protocol_version: string
  app: string
  version: string
  pid: number
  capabilities: string[]
  actions: AgentActionSpec[]
}

export interface AgentControlNode {
  id?: string
  role: string
  tag: string
  label: string
  disabled?: boolean
  active?: boolean
  rect: { x: number; y: number; width: number; height: number }
}

export interface AgentUiSnapshot {
  page: 'repo-picker' | 'repo-workspace'
  activeTool: string | null
  theme: 'dark' | 'light'
  selectedCommitHash: string | null
  zoom: number | null
  searchQuery: string
  error: string | null
  notice: string | null
  windowSize: { width: number; height: number }
  tree: AgentControlNode[]
}

export interface AgentStateSnapshot {
  protocol_version: string
  page: 'repo-picker' | 'repo-workspace'
  modal: string | null
  busy: boolean
  repository_path: string | null
  repository_name: string | null
  current_branch: string | null
  head_hash: string | null
  commit_count: number
  loaded_commit_count: number
  workspace: {
    staged: number
    modified: number
    untracked: number
  } | null
  ui: AgentUiSnapshot | null
  state_version: number
}

export interface AgentInvokeRequest {
  action: string
  params?: Record<string, unknown>
  dry_run?: boolean
  confirm?: boolean
  wait_stable?: boolean
  timeout_ms?: number
}

export interface AgentInvokeResponse {
  protocol_version: string
  ok: boolean
  task_id: null
  dry_run?: boolean
  result?: unknown
  error?: AgentError
  state_version: number
}

export interface AgentAuditEntry {
  timestamp: string
  kind: 'invoke' | 'screenshot' | 'wait'
  target: string
  ok: boolean
  durationMs: number
  errorCode?: AgentErrorCode
  summary?: string
}

export type ScreenshotScope = 'window' | 'client' | 'region' | 'element'
export type ScreenshotFormat = 'png' | 'jpeg' | 'webp' | 'raw'
export type ScreenshotAs =
  | 'path'
  | 'url'
  | 'binary'
  | 'base64'
  | 'data_uri'
  | 'raw'
  | 'hash'
  | 'diff'
  | 'palette'
  | 'tree'
export type RawPixelFormat = 'bgra' | 'rgba' | 'rgb' | 'gray'

export interface PixelRegion {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenshotMetadata {
  frame_id: string
  width: number
  height: number
  scale_factor: number
  stride: number
  pixel_format: RawPixelFormat
  mime: string
  byte_length: number
  sha256: string
  dhash: string
  average_color: string
  timestamp: string
  source: 'own_surface'
  scope: ScreenshotScope
  occluded: boolean
  minimized: boolean
}

export interface FrameDiffResult {
  same_dimensions: boolean
  changed: boolean
  changed_pixels: number
  total_pixels: number
  change_ratio: number
  bounds: PixelRegion | null
  diff_image_png?: Buffer
}

export interface PaletteColor {
  hex: string
  ratio: number
}

export interface AgentDiscoveryInfo {
  protocol_version: string
  app: string
  version: string
  pid: number
  host: string
  port: number
  baseUrl: string
  token: string
  startedAt: string
}

export interface BridgeRequest {
  id: string
  op: 'state' | 'invoke' | 'wait_stable' | 'element_rect' | 'encode_webp' | 'repository_sync'
  payload?: Record<string, unknown>
}

export interface BridgeResponse {
  id: string
  ok: boolean
  result?: unknown
  error?: AgentError
}
