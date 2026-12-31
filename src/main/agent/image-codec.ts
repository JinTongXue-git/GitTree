/**
 * 纯 TypeScript 图像解码、像素转换、缩放、裁剪、哈希、调色板与帧间差异模块。
 * 零外部重依赖（仅用 node:crypto 与 node:zlib），可在主进程与 Node 单元测试中直接运行。
 */
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import type { FrameDiffResult, PaletteColor, PixelRegion, RawPixelFormat } from './protocol'

export interface RawBitmap {
  data: Buffer
  width: number
  height: number
  stride: number
  pixelFormat: RawPixelFormat
}

/** 判定抓取帧是否完全空帧（尺寸为 0、字节长度不匹配或全像素 alpha 为 0）。 */
export function isEmptyBgraFrame(bgra: Buffer, width: number, height: number): boolean {
  if (width <= 0 || height <= 0 || bgra.length < width * height * 4) return true
  const step = Math.max(1, Math.floor((width * height) / 4096))
  for (let i = 0; i < width * height; i += step) {
    if (bgra[i * 4 + 3] !== 0) return false
  }
  return true
}

/** 将 Electron NativeImage.toBitmap() 产出的 BGRA 像素缓冲转换为目标原始像素格式。 */
export function convertFromBgra(
  bgra: Buffer,
  width: number,
  height: number,
  target: RawPixelFormat
): RawBitmap {
  const pixelCount = width * height
  if (bgra.length < pixelCount * 4) {
    throw new Error(`BGRA buffer too small: expected ${pixelCount * 4}, got ${bgra.length}`)
  }
  if (target === 'bgra') {
    const slice = bgra.subarray(0, pixelCount * 4)
    return { data: Buffer.from(slice), width, height, stride: width * 4, pixelFormat: 'bgra' }
  }
  if (target === 'rgba') {
    const out = Buffer.allocUnsafe(pixelCount * 4)
    for (let i = 0; i < pixelCount; i++) {
      const o = i * 4
      out[o] = bgra[o + 2]
      out[o + 1] = bgra[o + 1]
      out[o + 2] = bgra[o]
      out[o + 3] = bgra[o + 3]
    }
    return { data: out, width, height, stride: width * 4, pixelFormat: 'rgba' }
  }
  if (target === 'rgb') {
    const out = Buffer.allocUnsafe(pixelCount * 3)
    for (let i = 0; i < pixelCount; i++) {
      const s = i * 4
      const d = i * 3
      out[d] = bgra[s + 2]
      out[d + 1] = bgra[s + 1]
      out[d + 2] = bgra[s]
    }
    return { data: out, width, height, stride: width * 3, pixelFormat: 'rgb' }
  }
  const out = Buffer.allocUnsafe(pixelCount)
  for (let i = 0; i < pixelCount; i++) {
    const s = i * 4
    out[i] = Math.round(bgra[s + 2] * 0.299 + bgra[s + 1] * 0.587 + bgra[s] * 0.114)
  }
  return { data: out, width, height, stride: width, pixelFormat: 'gray' }
}

/** 将 RGBA 转回 BGRA（便于把编码或差异结果交给 NativeImage 或测试校验）。 */
export function clampRegion(width: number, height: number, region: PixelRegion): PixelRegion {
  const x = Math.max(0, Math.min(width - 1, Math.floor(region.x)))
  const y = Math.max(0, Math.min(height - 1, Math.floor(region.y)))
  const maxW = Math.max(0, width - x)
  const maxH = Math.max(0, height - y)
  const w = Math.max(0, Math.min(maxW, Math.round(region.width)))
  const h = Math.max(0, Math.min(maxH, Math.round(region.height)))
  return { x, y, width: w, height: h }
}

export function cropBgra(bgra: Buffer, width: number, height: number, region: PixelRegion): RawBitmap {
  const r = clampRegion(width, height, region)
  if (r.width <= 0 || r.height <= 0) {
    throw new Error('Crop region is outside image bounds')
  }
  const stride = r.width * 4
  const out = Buffer.allocUnsafe(stride * r.height)
  for (let row = 0; row < r.height; row++) {
    const srcStart = ((r.y + row) * width + r.x) * 4
    bgra.copy(out, row * stride, srcStart, srcStart + stride)
  }
  return { data: out, width: r.width, height: r.height, stride, pixelFormat: 'bgra' }
}

export function resizeBgra(
  bgra: Buffer,
  width: number,
  height: number,
  maxWidth?: number,
  maxHeight?: number
): RawBitmap {
  let scale = 1
  if (maxWidth && maxWidth > 0 && width > maxWidth) scale = Math.min(scale, maxWidth / width)
  if (maxHeight && maxHeight > 0 && height > maxHeight) scale = Math.min(scale, maxHeight / height)
  if (scale >= 1) {
    return {
      data: Buffer.from(bgra.subarray(0, width * height * 4)),
      width,
      height,
      stride: width * 4,
      pixelFormat: 'bgra'
    }
  }
  const tw = Math.max(1, Math.round(width * scale))
  const th = Math.max(1, Math.round(height * scale))
  const out = Buffer.allocUnsafe(tw * th * 4)
  for (let ty = 0; ty < th; ty++) {
    const sy = Math.min(height - 1, Math.floor((ty + 0.5) / scale))
    for (let tx = 0; tx < tw; tx++) {
      const sx = Math.min(width - 1, Math.floor((tx + 0.5) / scale))
      const s = (sy * width + sx) * 4
      const d = (ty * tw + tx) * 4
      out[d] = bgra[s]
      out[d + 1] = bgra[s + 1]
      out[d + 2] = bgra[s + 2]
      out[d + 3] = bgra[s + 3]
    }
  }
  return { data: out, width: tw, height: th, stride: tw * 4, pixelFormat: 'bgra' }
}

export function computeSha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

/** 64 位差值感知哈希（9×8 灰度网格水平相邻比较），用于低成本判断视觉变化。 */
export function computeDHash(bgra: Buffer, width: number, height: number): string {
  const cols = 9
  const rows = 8
  const gray = new Float64Array(cols * rows)
  for (let r = 0; r < rows; r++) {
    const sy = Math.min(height - 1, Math.floor(((r + 0.5) / rows) * height))
    for (let c = 0; c < cols; c++) {
      const sx = Math.min(width - 1, Math.floor(((c + 0.5) / cols) * width))
      const idx = (sy * width + sx) * 4
      gray[r * cols + c] = bgra[idx + 2] * 0.299 + bgra[idx + 1] * 0.587 + bgra[idx] * 0.114
    }
  }
  let bits = 0n
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 8; c++) {
      bits = (bits << 1n) | (gray[r * cols + c] > gray[r * cols + c + 1] ? 1n : 0n)
    }
  }
  return bits.toString(16).padStart(16, '0')
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
}

/** 计算平均色与采样量化调色板。 */
export function extractPalette(
  bgra: Buffer,
  width: number,
  height: number,
  maxColors = 6
): { averageColor: string; colors: PaletteColor[] } {
  const total = width * height
  if (total <= 0) return { averageColor: '#000000', colors: [] }
  const step = Math.max(1, Math.floor(total / 10000))
  let sumR = 0
  let sumG = 0
  let sumB = 0
  let count = 0
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>()
  for (let i = 0; i < total; i += step) {
    const o = i * 4
    const b = bgra[o]
    const g = bgra[o + 1]
    const r = bgra[o + 2]
    sumR += r
    sumG += g
    sumB += b
    count++
    // 5-5-5 bit 量化桶
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    const entry = buckets.get(key)
    if (entry) {
      entry.count++
      entry.r += r
      entry.g += g
      entry.b += b
    } else {
      buckets.set(key, { count: 1, r, g, b })
    }
  }
  const averageColor = `#${toHexByte(sumR / count)}${toHexByte(sumG / count)}${toHexByte(sumB / count)}`
  const colors = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, Math.max(1, maxColors))
    .map((entry) => ({
      hex: `#${toHexByte(entry.r / entry.count)}${toHexByte(entry.g / entry.count)}${toHexByte(entry.b / entry.count)}`,
      ratio: Number((entry.count / count).toFixed(4))
    }))
  return { averageColor, colors }
}

/** 比较两帧 BGRA 像素并返回变化占比、包围盒及可选的高亮差异 PNG。 */
export function diffBgraFrames(
  prev: RawBitmap,
  curr: RawBitmap,
  threshold = 12,
  includeDiffImage = false
): FrameDiffResult {
  if (prev.width !== curr.width || prev.height !== curr.height) {
    return {
      same_dimensions: false,
      changed: true,
      changed_pixels: curr.width * curr.height,
      total_pixels: curr.width * curr.height,
      change_ratio: 1,
      bounds: { x: 0, y: 0, width: curr.width, height: curr.height }
    }
  }
  const { width, height } = curr
  const total = width * height
  let changed = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  const overlay = includeDiffImage ? Buffer.allocUnsafe(total * 4) : null // RGBA 输出缓冲区
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const db = Math.abs(curr.data[i] - prev.data[i])
      const dg = Math.abs(curr.data[i + 1] - prev.data[i + 1])
      const dr = Math.abs(curr.data[i + 2] - prev.data[i + 2])
      const da = Math.abs(curr.data[i + 3] - prev.data[i + 3])
      const delta = Math.max(db, dg, dr, da)
      if (delta > threshold) {
        changed++
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
        if (overlay) {
          overlay[i] = 255
          overlay[i + 1] = 64
          overlay[i + 2] = 96
          overlay[i + 3] = 255
        }
      } else if (overlay) {
        const lum = Math.round(curr.data[i + 2] * 0.299 + curr.data[i + 1] * 0.587 + curr.data[i] * 0.114)
        const dim = Math.round(lum * 0.35)
        overlay[i] = dim
        overlay[i + 1] = dim
        overlay[i + 2] = dim
        overlay[i + 3] = 255
      }
    }
  }
  return {
    same_dimensions: true,
    changed: changed > 0,
    changed_pixels: changed,
    total_pixels: total,
    change_ratio: total > 0 ? Number((changed / total).toFixed(6)) : 0,
    bounds: maxX >= minX ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
    ...(overlay ? { diff_image_png: encodeRgbaPng(overlay, width, height) } : {})
  }
}

const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[i] = c >>> 0
}

function crc32(buffer: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.allocUnsafe(4)
  len.writeUInt32BE(data.length, 0)
  const tag = Buffer.from(type, 'ascii')
  const crc = Buffer.allocUnsafe(4)
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0)
  return Buffer.concat([len, tag, data, crc])
}

/** 轻量级纯 Node RGBA PNG 编码器（用于差异图与离线单元测试）。 */
export function encodeRgbaPng(rgba: Buffer, width: number, height: number): Buffer {
  const stride = width * 4
  const raw = Buffer.allocUnsafe((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.allocUnsafe(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}
