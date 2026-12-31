/**
 * 解耦的本机回环 HTTP Agent API 服务。
 * - 仅监听 127.0.0.1 动态端口（port 0）
 * - 除 GET /agent/manifest 外全部强制 Bearer token（或 ?token=）鉴权，使用 timingSafeEqual 防时序攻击
 * - 启动时写入发现文件 agent-api.json，关闭时自动清理
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import {
  AGENT_PROTOCOL_VERSION,
  type AgentActionSpec,
  type AgentAuditEntry,
  type AgentDiscoveryInfo,
  type AgentError,
  type AgentInvokeRequest,
  type AgentManifest,
  type AgentStateSnapshot,
  type FrameDiffResult,
  type PaletteColor,
  type PixelRegion,
  type RawPixelFormat,
  type ScreenshotAs,
  type ScreenshotFormat,
  type ScreenshotMetadata,
  type ScreenshotScope
} from './protocol'

export interface CaptureOptions {
  source: 'own_surface'
  scope: ScreenshotScope
  selector?: string
  region?: PixelRegion
  format: ScreenshotFormat
  pixelFormat: RawPixelFormat
  quality: number
  maxWidth?: number
  maxHeight?: number
  waitStable: boolean
  includeDiffImage: boolean
  baselineFrameId?: string
}

export interface CapturedFrame {
  frameId: string
  bgra: Buffer
  width: number
  height: number
  scaleFactor: number
  encoded: Buffer
  mime: string
  metadata: ScreenshotMetadata
  diff?: FrameDiffResult
  palette?: { averageColor: string; colors: PaletteColor[] }
}

export interface AgentServerDeps {
  appName: string
  appVersion: string
  dataDir: string
  capabilities: string[]
  getActions: () => AgentActionSpec[]
  getState: (options: { depth: number; onlyVisible: boolean }) => Promise<AgentStateSnapshot>
  invoke: (req: AgentInvokeRequest) => Promise<{
    ok: boolean
    dryRun?: boolean
    result?: unknown
    error?: AgentError
    stateVersion: number
  }>
  capture: (options: CaptureOptions) => Promise<CapturedFrame>
  waitFor: (until: string, timeoutMs: number) => Promise<{ ok: boolean; elapsedMs: number; stateVersion: number; error?: AgentError }>
  getStateVersion: () => number
  getToken?: string
}

interface CachedImage {
  data: Buffer
  mime: string
}

const VALID_SCOPES = new Set<ScreenshotScope>(['window', 'client', 'region', 'element'])
const VALID_FORMATS = new Set<ScreenshotFormat>(['png', 'jpeg', 'webp', 'raw'])
const VALID_AS = new Set<ScreenshotAs>([
  'path',
  'url',
  'binary',
  'base64',
  'data_uri',
  'raw',
  'hash',
  'diff',
  'palette',
  'tree'
])
const VALID_PIXEL_FORMATS = new Set<RawPixelFormat>(['bgra', 'rgba', 'rgb', 'gray'])

function sendJson(res: ServerResponse, status: number, body: unknown, headers?: Record<string, string>): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  })
  res.end(payload)
}

function sendError(res: ServerResponse, status: number, error: AgentError, stateVersion: number): void {
  sendJson(res, status, { protocol_version: AGENT_PROTOCOL_VERSION, ok: false, error, state_version: stateVersion })
}

async function readJsonBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > maxBytes) throw new Error('BODY_TOO_LARGE')
    chunks.push(buf)
  }
  if (size === 0) return {}
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_JSON')
  return parsed as Record<string, unknown>
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function parseIntParam(value: string | null, fallback?: number): number | undefined {
  if (value === null || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? Math.floor(n) : fallback
}

function extForMime(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'application/octet-stream') return 'raw'
  return 'png'
}

export class AgentApiServer {
  private server: Server | null = null
  private discoveryPath: string
  private framesDir: string
  private token: string
  private baseUrl = ''
  private port = 0
  private audit: AgentAuditEntry[] = []
  private imageCache = new Map<string, CachedImage>()
  private readonly maxAudit = 200
  private readonly maxCachedImages = 24

  constructor(private readonly deps: AgentServerDeps) {
    this.token = deps.getToken ?? randomBytes(24).toString('base64url')
    this.discoveryPath = join(deps.dataDir, 'agent-api.json')
    this.framesDir = join(deps.dataDir, 'agent-frames')
  }

  get discoveryFile(): string {
    return this.discoveryPath
  }

  get info(): AgentDiscoveryInfo {
    return {
      protocol_version: AGENT_PROTOCOL_VERSION,
      app: this.deps.appName,
      version: this.deps.appVersion,
      pid: process.pid,
      host: '127.0.0.1',
      port: this.port,
      baseUrl: this.baseUrl,
      token: this.token,
      startedAt: new Date().toISOString()
    }
  }

  async start(): Promise<AgentDiscoveryInfo> {
    if (this.server) return this.info
    await mkdir(this.deps.dataDir, { recursive: true })
    await mkdir(this.framesDir, { recursive: true })
    this.server = createServer((req, res) => {
      void this.handleRequest(req, res)
    })
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(0, '127.0.0.1', () => {
        this.server!.removeListener('error', reject)
        resolve()
      })
    })
    const addr = this.server.address()
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind Agent API server')
    this.port = addr.port
    this.baseUrl = `http://127.0.0.1:${this.port}`
    const discovery = this.info
    await writeFile(this.discoveryPath, JSON.stringify(discovery, null, 2), { encoding: 'utf8', mode: 0o600 })
    return discovery
  }

  async stop(): Promise<void> {
    const srv = this.server
    this.server = null
    this.imageCache.clear()
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()))
    }
    await unlink(this.discoveryPath).catch(() => {})
  }

  private recordAudit(entry: Omit<AgentAuditEntry, 'timestamp'>): void {
    this.audit.push({ timestamp: new Date().toISOString(), ...entry })
    if (this.audit.length > this.maxAudit) this.audit.splice(0, this.audit.length - this.maxAudit)
  }

  private isAuthorized(req: IncomingMessage, url: URL): boolean {
    const header = req.headers.authorization
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      return constantTimeEquals(header.slice(7).trim(), this.token)
    }
    const queryToken = url.searchParams.get('token')
    if (queryToken) return constantTimeEquals(queryToken, this.token)
    return false
  }

  private cacheImage(id: string, data: Buffer, mime: string): void {
    this.imageCache.delete(id)
    this.imageCache.set(id, { data, mime })
    while (this.imageCache.size > this.maxCachedImages) {
      const oldest = this.imageCache.keys().next().value
      if (!oldest) break
      this.imageCache.delete(oldest)
    }
  }

  private metadataHeaders(meta: ScreenshotMetadata): Record<string, string> {
    return {
      'X-Frame-Id': meta.frame_id,
      'X-Width': String(meta.width),
      'X-Height': String(meta.height),
      'X-Stride': String(meta.stride),
      'X-Pixel-Format': meta.pixel_format,
      'X-Scale-Factor': String(meta.scale_factor),
      'X-Occluded': String(meta.occluded),
      'X-Minimized': String(meta.minimized),
      'X-Mime': meta.mime,
      'X-Sha256': meta.sha256,
      'X-DHash': meta.dhash,
      'X-Source': meta.source
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawUrl = req.url ?? '/'
    const url = new URL(rawUrl, this.baseUrl || 'http://127.0.0.1')
    const pathname = url.pathname
    const method = req.method ?? 'GET'
    const version = this.deps.getStateVersion()

    try {
      // Manifest 公开只读，不包含任何个人路径或仓库数据
      if (method === 'GET' && pathname === '/agent/manifest') {
        const manifest: AgentManifest = {
          protocol_version: AGENT_PROTOCOL_VERSION,
          app: this.deps.appName,
          version: this.deps.appVersion,
          pid: process.pid,
          capabilities: this.deps.capabilities,
          actions: this.deps.getActions()
        }
        sendJson(res, 200, manifest)
        return
      }

      if (!this.isAuthorized(req, url)) {
        sendError(
          res,
          401,
          { code: 'UNAUTHORIZED', message: '缺少或无效的 Agent API token。', hint: '请读取 agent-api.json 中的 token 并放入 Authorization: Bearer 头。' },
          version
        )
        return
      }

      if (method === 'GET' && pathname === '/agent/state') {
        const depth = Math.max(1, Math.min(8, parseIntParam(url.searchParams.get('depth'), 4) ?? 4))
        const onlyVisible = url.searchParams.get('only_visible') !== 'false'
        const state = await this.deps.getState({ depth, onlyVisible })
        sendJson(res, 200, state)
        return
      }

      if (method === 'GET' && pathname === '/agent/audit') {
        const limit = Math.max(1, Math.min(this.maxAudit, parseIntParam(url.searchParams.get('limit'), 50) ?? 50))
        sendJson(res, 200, { protocol_version: AGENT_PROTOCOL_VERSION, ok: true, entries: this.audit.slice(-limit) })
        return
      }

      if (method === 'GET' && pathname.startsWith('/agent/image/')) {
        const id = decodeURIComponent(pathname.slice('/agent/image/'.length))
        const cached = this.imageCache.get(id)
        if (!cached) {
          sendError(res, 404, { code: 'NOT_FOUND', message: '图片缓存已过期或不存在。' }, version)
          return
        }
        res.writeHead(200, { 'Content-Type': cached.mime, 'Cache-Control': 'no-store' })
        res.end(cached.data)
        return
      }

      if (method === 'POST' && pathname === '/agent/invoke') {
        const start = Date.now()
        const body = await readJsonBody(req)
        const action = typeof body.action === 'string' ? body.action.trim() : ''
        if (!action) {
          sendError(res, 400, { code: 'BAD_REQUEST', message: '缺少 action 字段。' }, version)
          return
        }
        const invokeReq: AgentInvokeRequest = {
          action,
          params:
            body.params && typeof body.params === 'object' && !Array.isArray(body.params)
              ? (body.params as Record<string, unknown>)
              : {},
          dry_run: body.dry_run === true,
          confirm: body.confirm === true,
          wait_stable: body.wait_stable === true,
          timeout_ms: typeof body.timeout_ms === 'number' ? body.timeout_ms : undefined
        }
        const out = await this.deps.invoke(invokeReq)
        this.recordAudit({
          kind: 'invoke',
          target: action,
          ok: out.ok,
          durationMs: Date.now() - start,
          errorCode: out.error?.code,
          summary: invokeReq.dry_run ? 'dry_run' : undefined
        })
        sendJson(res, out.ok ? 200 : out.error?.code === 'ACTION_NOT_FOUND' ? 404 : 400, {
          protocol_version: AGENT_PROTOCOL_VERSION,
          ok: out.ok,
          task_id: null,
          ...(out.dryRun ? { dry_run: true } : {}),
          ...(out.result !== undefined ? { result: out.result } : {}),
          ...(out.error ? { error: out.error } : {}),
          state_version: out.stateVersion
        })
        return
      }

      if (method === 'POST' && pathname === '/agent/wait') {
        const start = Date.now()
        const body = await readJsonBody(req)
        const until = typeof body.until === 'string' ? body.until.trim() : ''
        const timeoutMs = Math.max(100, Math.min(30_000, typeof body.timeout_ms === 'number' ? body.timeout_ms : 5000))
        if (!until) {
          sendError(res, 400, { code: 'BAD_REQUEST', message: '缺少 until 条件。' }, version)
          return
        }
        const result = await this.deps.waitFor(until, timeoutMs)
        this.recordAudit({ kind: 'wait', target: until, ok: result.ok, durationMs: Date.now() - start, errorCode: result.error?.code })
        sendJson(res, result.ok ? 200 : 408, {
          protocol_version: AGENT_PROTOCOL_VERSION,
          ok: result.ok,
          elapsed_ms: result.elapsedMs,
          ...(result.error ? { error: result.error } : {}),
          state_version: result.stateVersion
        })
        return
      }

      if (method === 'GET' && pathname === '/agent/screenshot') {
        await this.handleScreenshot(url, res)
        return
      }

      sendError(res, 404, { code: 'NOT_FOUND', message: `未知接口：${method} ${pathname}` }, version)
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Agent API 内部错误'
      if (msg === 'BODY_TOO_LARGE' || msg === 'INVALID_JSON') {
        sendError(res, 400, { code: 'BAD_REQUEST', message: msg === 'BODY_TOO_LARGE' ? '请求体超过 1 MiB 限制。' : '请求体不是有效 JSON。' }, version)
        return
      }
      sendError(res, 500, { code: 'INTERNAL_ERROR', message: msg }, this.deps.getStateVersion())
    }
  }

  private async handleScreenshot(url: URL, res: ServerResponse): Promise<void> {
    const start = Date.now()
    const version = this.deps.getStateVersion()
    const source = url.searchParams.get('source') ?? 'own_surface'
    if (source !== 'own_surface') {
      sendError(
        res,
        400,
        { code: 'CAPABILITY_NOT_SUPPORTED', message: `当前仅支持 source=own_surface，不支持 ${source}。` },
        version
      )
      return
    }
    const asParam = (url.searchParams.get('as') ?? 'path') as ScreenshotAs
    if (!VALID_AS.has(asParam)) {
      sendError(res, 400, { code: 'BAD_REQUEST', message: `不支持的返回形态 as=${asParam}` }, version)
      return
    }
    // 最便宜模式：只返回控件树，不抓像素
    if (asParam === 'tree') {
      const state = await this.deps.getState({
        depth: Math.max(1, Math.min(8, parseIntParam(url.searchParams.get('depth'), 4) ?? 4)),
        onlyVisible: url.searchParams.get('only_visible') !== 'false'
      })
      this.recordAudit({ kind: 'screenshot', target: 'tree', ok: true, durationMs: Date.now() - start })
      sendJson(res, 200, {
        protocol_version: AGENT_PROTOCOL_VERSION,
        ok: true,
        as: 'tree',
        page: state.page,
        tree: state.ui?.tree ?? [],
        state_version: state.state_version
      })
      return
    }

    const scope = (url.searchParams.get('scope') ?? 'window') as ScreenshotScope
    if (!VALID_SCOPES.has(scope)) {
      sendError(res, 400, { code: 'BAD_REQUEST', message: `不支持的取景范围 scope=${scope}` }, version)
      return
    }
    const formatParam = (url.searchParams.get('format') ?? (asParam === 'raw' ? 'raw' : 'png')) as ScreenshotFormat
    if (!VALID_FORMATS.has(formatParam)) {
      sendError(res, 400, { code: 'BAD_REQUEST', message: `不支持的图片格式 format=${formatParam}` }, version)
      return
    }
    const pixelFormat = (url.searchParams.get('pixel_format') ?? 'rgba') as RawPixelFormat
    if (!VALID_PIXEL_FORMATS.has(pixelFormat)) {
      sendError(res, 400, { code: 'BAD_REQUEST', message: `不支持的像素格式 pixel_format=${pixelFormat}` }, version)
      return
    }
    const quality = Math.max(1, Math.min(100, parseIntParam(url.searchParams.get('quality'), 82) ?? 82))
    const maxWidth = parseIntParam(url.searchParams.get('max_width'))
    const maxHeight = parseIntParam(url.searchParams.get('max_height'))
    const selector = url.searchParams.get('selector') ?? undefined
    const waitStable = url.searchParams.get('wait_stable') === 'true'
    const includeDiffImage = url.searchParams.get('include_diff_image') === 'true'
    const baselineFrameId = url.searchParams.get('baseline') ?? undefined

    let region: PixelRegion | undefined
    if (scope === 'region') {
      const x = parseIntParam(url.searchParams.get('x'))
      const y = parseIntParam(url.searchParams.get('y'))
      const width = parseIntParam(url.searchParams.get('w') ?? url.searchParams.get('width'))
      const height = parseIntParam(url.searchParams.get('h') ?? url.searchParams.get('height'))
      if (x === undefined || y === undefined || !width || !height || width <= 0 || height <= 0) {
        sendError(res, 400, { code: 'BAD_REQUEST', message: 'scope=region 需要有效的 x, y, w, h 参数。' }, version)
        return
      }
      region = { x, y, width, height }
    }
    if (scope === 'element' && !selector) {
      sendError(res, 400, { code: 'BAD_REQUEST', message: 'scope=element 需要 selector 参数。' }, version)
      return
    }

    let frame: CapturedFrame
    try {
      frame = await this.deps.capture({
        source: 'own_surface',
        scope,
        selector,
        region,
        format: asParam === 'raw' ? 'raw' : formatParam,
        pixelFormat,
        quality,
        maxWidth,
        maxHeight,
        waitStable,
        includeDiffImage,
        baselineFrameId
      })
    } catch (error) {
      const code = (error as { code?: AgentError['code'] }).code ?? 'CAPTURE_FAILED'
      const message = error instanceof Error ? error.message : '窗口自截帧失败。'
      this.recordAudit({ kind: 'screenshot', target: `${scope}:${asParam}`, ok: false, durationMs: Date.now() - start, errorCode: code })
      sendError(res, code === 'CAPABILITY_NOT_SUPPORTED' ? 400 : 500, { code, message }, this.deps.getStateVersion())
      return
    }

    const headers = this.metadataHeaders(frame.metadata)
    this.recordAudit({ kind: 'screenshot', target: `${scope}:${asParam}:${frame.metadata.pixel_format}`, ok: true, durationMs: Date.now() - start })

    if (asParam === 'binary' || asParam === 'raw') {
      res.writeHead(200, {
        'Content-Type': frame.metadata.mime,
        'Content-Length': String(frame.encoded.length),
        'Cache-Control': 'no-store',
        ...headers
      })
      res.end(frame.encoded)
      return
    }

    if (asParam === 'base64') {
      sendJson(
        res,
        200,
        { protocol_version: AGENT_PROTOCOL_VERSION, ok: true, as: 'base64', data: frame.encoded.toString('base64'), metadata: frame.metadata },
        headers
      )
      return
    }

    if (asParam === 'data_uri') {
      sendJson(
        res,
        200,
        {
          protocol_version: AGENT_PROTOCOL_VERSION,
          ok: true,
          as: 'data_uri',
          data_uri: `data:${frame.metadata.mime};base64,${frame.encoded.toString('base64')}`,
          metadata: frame.metadata
        },
        headers
      )
      return
    }

    if (asParam === 'url') {
      this.cacheImage(frame.frameId, frame.encoded, frame.metadata.mime)
      sendJson(
        res,
        200,
        {
          protocol_version: AGENT_PROTOCOL_VERSION,
          ok: true,
          as: 'url',
          url: `${this.baseUrl}/agent/image/${encodeURIComponent(frame.frameId)}?token=${encodeURIComponent(this.token)}`,
          metadata: frame.metadata
        },
        headers
      )
      return
    }

    if (asParam === 'hash') {
      sendJson(
        res,
        200,
        {
          protocol_version: AGENT_PROTOCOL_VERSION,
          ok: true,
          as: 'hash',
          sha256: frame.metadata.sha256,
          dhash: frame.metadata.dhash,
          average_color: frame.metadata.average_color,
          width: frame.metadata.width,
          height: frame.metadata.height,
          metadata: frame.metadata
        },
        headers
      )
      return
    }

    if (asParam === 'palette') {
      sendJson(
        res,
        200,
        {
          protocol_version: AGENT_PROTOCOL_VERSION,
          ok: true,
          as: 'palette',
          average_color: frame.palette?.averageColor ?? frame.metadata.average_color,
          colors: frame.palette?.colors ?? [],
          metadata: frame.metadata
        },
        headers
      )
      return
    }

    if (asParam === 'diff') {
      let diffPath: string | undefined
      if (frame.diff?.diff_image_png) {
        diffPath = join(this.framesDir, `${frame.frameId}-diff.png`)
        await writeFile(diffPath, frame.diff.diff_image_png)
      }
      sendJson(
        res,
        200,
        {
          protocol_version: AGENT_PROTOCOL_VERSION,
          ok: true,
          as: 'diff',
          diff: {
            same_dimensions: frame.diff?.same_dimensions ?? false,
            changed: frame.diff?.changed ?? true,
            changed_pixels: frame.diff?.changed_pixels ?? frame.metadata.width * frame.metadata.height,
            total_pixels: frame.diff?.total_pixels ?? frame.metadata.width * frame.metadata.height,
            change_ratio: frame.diff?.change_ratio ?? 1,
            bounds: frame.diff?.bounds ?? null,
            ...(diffPath ? { diff_image_path: diffPath } : {})
          },
          metadata: frame.metadata
        },
        headers
      )
      return
    }

    // 默认 as=path
    const filePath = join(this.framesDir, `${frame.frameId}.${extForMime(frame.metadata.mime)}`)
    await writeFile(filePath, frame.encoded)
    sendJson(
      res,
      200,
      { protocol_version: AGENT_PROTOCOL_VERSION, ok: true, as: 'path', path: filePath, metadata: frame.metadata },
      headers
    )
  }
}
