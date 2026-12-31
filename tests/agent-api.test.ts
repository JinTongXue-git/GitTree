import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  computeDHash,
  computeSha256,
  convertFromBgra,
  cropBgra,
  diffBgraFrames,
  encodeRgbaPng,
  extractPalette,
  isEmptyBgraFrame,
  resizeBgra,
  type RawBitmap
} from '../src/main/agent/image-codec'
import { AGENT_PROTOCOL_VERSION, type AgentActionSpec } from '../src/main/agent/protocol'
import { AgentApiServer } from '../src/main/agent/server'

function solidBgra(width: number, height: number, b: number, g: number, r: number, a = 255): RawBitmap {
  const data = Buffer.allocUnsafe(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = b
    data[i * 4 + 1] = g
    data[i * 4 + 2] = r
    data[i * 4 + 3] = a
  }
  return { data, width, height, stride: width * 4, pixelFormat: 'bgra' }
}

test('agent image codec: raw BGRA converts accurately to RGBA, RGB and grayscale', () => {
  const bgra = solidBgra(2, 2, 0x33, 0x66, 0x99, 0xff)
  const rgba = convertFromBgra(bgra.data, 2, 2, 'rgba')
  assert.equal(rgba.stride, 8)
  assert.deepEqual([...rgba.data.subarray(0, 4)], [0x99, 0x66, 0x33, 0xff])

  const rgb = convertFromBgra(bgra.data, 2, 2, 'rgb')
  assert.equal(rgb.stride, 6)
  assert.deepEqual([...rgb.data.subarray(0, 3)], [0x99, 0x66, 0x33])

  const gray = convertFromBgra(bgra.data, 2, 2, 'gray')
  assert.equal(gray.stride, 2)
  assert.equal(gray.data[0], Math.round(0x99 * 0.299 + 0x66 * 0.587 + 0x33 * 0.114))
})

test('agent image codec: empty frame detection, crop, resize, palette and dhash', () => {
  assert.equal(isEmptyBgraFrame(solidBgra(4, 4, 0, 0, 0, 0).data, 4, 4), true)
  assert.equal(isEmptyBgraFrame(solidBgra(4, 4, 16, 16, 16, 255).data, 4, 4), false)

  const frame = solidBgra(10, 10, 10, 20, 30, 255)
  frame.data[(4 * 10 + 5) * 4 + 2] = 250 // (5,4) 亮红点
  const cropped = cropBgra(frame.data, 10, 10, { x: 5, y: 4, width: 2, height: 2 })
  assert.equal(cropped.width, 2)
  assert.equal(cropped.height, 2)
  assert.equal(cropped.data[2], 250)

  const resized = resizeBgra(frame.data, 10, 10, 5)
  assert.equal(resized.width, 5)
  assert.equal(resized.height, 5)

  const palette = extractPalette(frame.data, 10, 10, 4)
  assert.ok(palette.colors.length >= 1)
  assert.match(palette.averageColor, /^#[0-9a-f]{6}$/)

  const gradient = solidBgra(18, 8, 0, 0, 0, 255)
  for (let x = 0; x < 18; x++) {
    for (let y = 0; y < 8; y++) {
      const i = (y * 18 + x) * 4
      gradient.data[i] = gradient.data[i + 1] = gradient.data[i + 2] = Math.round((x / 17) * 255)
    }
  }
  const h1 = computeDHash(gradient.data, 18, 8)
  assert.equal(h1.length, 16)
  assert.equal(h1, computeDHash(gradient.data, 18, 8))
})

test('agent image codec: frame diff locates changed bounds and emits valid PNG overlay', () => {
  const a = solidBgra(8, 8, 20, 20, 20, 255)
  const b = solidBgra(8, 8, 20, 20, 20, 255)
  const same = diffBgraFrames(a, b, 10, false)
  assert.equal(same.changed, false)
  assert.equal(same.bounds, null)

  for (const [x, y] of [[2, 3], [4, 5]]) {
    const i = (y * 8 + x) * 4
    b.data[i + 2] = 240
  }
  const diff = diffBgraFrames(a, b, 10, true)
  assert.equal(diff.changed, true)
  assert.equal(diff.changed_pixels, 2)
  assert.deepEqual(diff.bounds, { x: 2, y: 3, width: 3, height: 3 })
  assert.ok(diff.diff_image_png)
  assert.deepEqual([...diff.diff_image_png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47])
})

test('agent http server: auth, manifest, state, invoke, wait, audit and all screenshot forms', async (t) => {
  const parent = await realpath(resolve('out/tests'))
  const dataDir = await mkdtemp(join(parent, 'agent-api-'))
  t.after(async () => {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 3 })
  })

  let stateVersion = 1
  let currentTool: string | null = null
  const actions: AgentActionSpec[] = [
    {
      id: 'toggle_tool',
      title: 'Toggle tool',
      category: 'ui',
      danger: 'safe',
      description: 'Switch tool panel',
      params: [{ name: 'tool', type: 'string', required: true }]
    },
    {
      id: 'danger_op',
      title: 'Danger',
      category: 'lifecycle',
      danger: 'danger',
      description: 'Needs confirm',
      params: []
    }
  ]

  let frameCounter = 0
  let prev: RawBitmap | null = null
  const server = new AgentApiServer({
    appName: 'GitTree',
    appVersion: '1.0.0',
    dataDir,
    capabilities: ['manifest', 'state', 'invoke', 'screenshot', 'screenshot_raw_pixels'],
    getActions: () => actions,
    getStateVersion: () => stateVersion,
    getState: async () => ({
      protocol_version: AGENT_PROTOCOL_VERSION,
      page: 'repo-workspace',
      modal: null,
      busy: false,
      repository_path: null,
      repository_name: 'demo',
      current_branch: 'main',
      head_hash: null,
      commit_count: 2,
      loaded_commit_count: 2,
      workspace: { staged: 0, modified: 1, untracked: 0 },
      ui: {
        page: 'repo-workspace',
        activeTool: currentTool,
        theme: 'dark',
        selectedCommitHash: null,
        zoom: 1,
        searchQuery: '',
        error: null,
        notice: null,
        windowSize: { width: 1200, height: 800 },
        tree: [{ id: 'tool-branches', role: 'button', tag: 'button', label: '分支', rect: { x: 8, y: 100, width: 36, height: 36 } }]
      },
      state_version: stateVersion
    }),
    invoke: async (req) => {
      if (req.action === 'danger_op' && !req.confirm && !req.dry_run) {
        return { ok: false, error: { code: 'DRY_RUN', message: 'requires confirm' }, stateVersion }
      }
      if (req.dry_run) return { ok: true, dryRun: true, result: { valid: true }, stateVersion }
      if (req.action === 'toggle_tool') {
        currentTool = String(req.params?.tool ?? '')
        stateVersion++
        return { ok: true, result: { tool: currentTool }, stateVersion }
      }
      return { ok: false, error: { code: 'ACTION_NOT_FOUND', message: 'missing' }, stateVersion }
    },
    capture: async (opts) => {
      const bm = solidBgra(6, 4, currentTool ? 200 : 20, 40, 80, 255)
      const diff = prev ? diffBgraFrames(prev, bm, 12, opts.includeDiffImage) : undefined
      prev = bm
      const rgba = convertFromBgra(bm.data, bm.width, bm.height, opts.pixelFormat)
      const encoded = opts.format === 'raw' ? rgba.data : encodeRgbaPng(convertFromBgra(bm.data, bm.width, bm.height, 'rgba').data, bm.width, bm.height)
      const mime = opts.format === 'raw' ? 'application/octet-stream' : 'image/png'
      const frameId = `f-${++frameCounter}`
      const palette = extractPalette(bm.data, bm.width, bm.height, 4)
      return {
        frameId,
        bgra: bm.data,
        width: bm.width,
        height: bm.height,
        scaleFactor: 1,
        encoded,
        mime,
        diff,
        palette,
        metadata: {
          frame_id: frameId,
          width: bm.width,
          height: bm.height,
          scale_factor: 1,
          stride: opts.format === 'raw' ? rgba.stride : bm.width * 4,
          pixel_format: opts.format === 'raw' ? rgba.pixelFormat : 'bgra',
          mime,
          byte_length: encoded.length,
          sha256: computeSha256(encoded),
          dhash: computeDHash(bm.data, bm.width, bm.height),
          average_color: palette.averageColor,
          timestamp: new Date().toISOString(),
          source: 'own_surface',
          scope: opts.scope,
          occluded: false,
          minimized: false
        }
      }
    },
    waitFor: async (until) => ({ ok: until === 'idle', elapsedMs: 1, stateVersion })
  })

  const discovery = await server.start()
  assert.equal(existsSync(server.discoveryFile), true)
  assert.equal(discovery.host, '127.0.0.1')
  const auth = { Authorization: `Bearer ${discovery.token}` }

  // 1. manifest 无需 token；state 需要 token
  const manifestRes = await fetch(`${discovery.baseUrl}/agent/manifest`)
  assert.equal(manifestRes.status, 200)
  const manifest = (await manifestRes.json()) as { app: string; actions: AgentActionSpec[] }
  assert.equal(manifest.app, 'GitTree')
  assert.equal(manifest.actions.length, 2)

  const unauthRes = await fetch(`${discovery.baseUrl}/agent/state`)
  assert.equal(unauthRes.status, 401)

  // 2. invoke + state_version 递增 + dry_run + danger 拦截
  const dangerRes = await fetch(`${discovery.baseUrl}/agent/invoke`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'danger_op' })
  })
  assert.equal(dangerRes.status, 400)

  const invokeRes = await fetch(`${discovery.baseUrl}/agent/invoke`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'toggle_tool', params: { tool: 'branches' } })
  })
  assert.equal(invokeRes.status, 200)
  assert.equal(((await invokeRes.json()) as { state_version: number }).state_version, 2)

  // 3. 多种截图返回形态（含直接解码后的 raw RGBA 像素）
  const rawRes = await fetch(`${discovery.baseUrl}/agent/screenshot?as=raw&pixel_format=rgba`, { headers: auth })
  assert.equal(rawRes.status, 200)
  assert.equal(rawRes.headers.get('x-pixel-format'), 'rgba')
  assert.equal(rawRes.headers.get('x-width'), '6')
  assert.equal(rawRes.headers.get('x-height'), '4')
  const rawBuf = Buffer.from(await rawRes.arrayBuffer())
  assert.equal(rawBuf.length, 6 * 4 * 4)
  assert.deepEqual([...rawBuf.subarray(0, 4)], [80, 40, 200, 255])

  const pathRes = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=path`, { headers: auth })).json()) as { path: string }
  assert.equal(existsSync(pathRes.path), true)
  const diskPng = await readFile(pathRes.path)
  assert.deepEqual([...diskPng.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47])

  const urlRes = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=url`, { headers: auth })).json()) as { url: string }
  const served = await fetch(urlRes.url)
  assert.equal(served.status, 200)
  assert.equal(served.headers.get('content-type'), 'image/png')

  const binRes = await fetch(`${discovery.baseUrl}/agent/screenshot?as=binary`, { headers: auth })
  assert.equal(binRes.headers.get('content-type'), 'image/png')
  assert.equal((await binRes.arrayBuffer()).byteLength > 0, true)

  const b64Res = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=base64`, { headers: auth })).json()) as { data: string }
  assert.equal(Buffer.from(b64Res.data, 'base64').subarray(0, 4).toString('hex'), '89504e47')

  const uriRes = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=data_uri`, { headers: auth })).json()) as { data_uri: string }
  assert.equal(uriRes.data_uri.startsWith('data:image/png;base64,'), true)

  const hashRes = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=hash`, { headers: auth })).json()) as { dhash: string; sha256: string }
  assert.equal(hashRes.dhash.length, 16)
  assert.equal(hashRes.sha256.length, 64)

  const diffRes = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=diff`, { headers: auth })).json()) as { diff: { changed: boolean } }
  assert.equal(diffRes.diff.changed, false)

  const palRes = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=palette`, { headers: auth })).json()) as { colors: Array<{ hex: string }> }
  assert.equal(palRes.colors.length >= 1, true)

  const treeRes = (await (await fetch(`${discovery.baseUrl}/agent/screenshot?as=tree`, { headers: auth })).json()) as { tree: Array<{ id?: string }> }
  assert.equal(treeRes.tree[0]?.id, 'tool-branches')

  const waitRes = await fetch(`${discovery.baseUrl}/agent/wait`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ until: 'idle', timeout_ms: 500 })
  })
  assert.equal(waitRes.status, 200)

  const auditRes = (await (await fetch(`${discovery.baseUrl}/agent/audit`, { headers: auth })).json()) as { entries: unknown[] }
  assert.ok(auditRes.entries.length >= 10)

  await server.stop()
  assert.equal(existsSync(server.discoveryFile), false)
})
