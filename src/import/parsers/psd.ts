// Zero-dependency parsers for:
// - Layered Adobe PSD v1 (Raw + PackBits RLE, UTF-16BE `luni` layer names, folder groups `lsct`/`lsdk`)
// - Project ZIPs (`project.json` + `parts/*.png`)
// - Generic loose RGBA PNG/WebP folder/ZIP fallback
import { LivLivError } from '../../errors'
import { LIMITS } from '../../runtime/format'
import { readBytes, type PixelBudget } from '../budget'
import { baseOf, isImageFile, resolveAsset } from '../detect'
import { classifySemanticRole, DEFAULT_Z_ORDER, isSwingingRole } from '../semantics'
import type { DecodedImage, RigIR, RigIRLayer } from '../types'

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function decodeUtf16BE(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = (bytes[i] << 8) | bytes[i + 1]
    if (code === 0) break
    out += String.fromCharCode(code)
  }
  return out
}

function decodePackBits(src: Uint8Array, srcOff: number, srcEnd: number, dst: Uint8Array, dstOff: number, dstLen: number): number {
  let sp = srcOff, dp = dstOff
  const dpEnd = dstOff + dstLen
  while (sp < srcEnd && dp < dpEnd) {
    const n = src[sp++]
    if (n < 128) {
      const count = Math.min(n + 1, dpEnd - dp, srcEnd - sp)
      for (let i = 0; i < count; i++) dst[dp++] = src[sp++]
    } else if (n > 128) {
      const count = Math.min(257 - n, dpEnd - dp)
      const val = sp < srcEnd ? src[sp++] : 0
      dst.fill(val, dp, dp + count)
      dp += count
    }
    // n === 128 is a PackBits no-op
  }
  return sp
}

interface PsdChannelMeta { id: number; dataLen: number }
interface PsdLayerMeta {
  top: number; left: number; bottom: number; right: number
  channels: PsdChannelMeta[]
  blend: string
  opacity: number
  visible: boolean
  name: string
  sectionType?: number // 1=open folder, 2=closed folder, 3=bounding section divider
}

/** Maximum local `.psd` file size streamed layer-by-layer (remote URL fetches stay capped at ZIP_LIMITS.bytes). */
const PSD_MAX_BYTES = 1024 * 2 ** 20
/** Maximum bytes read for a single PSD layer's channel slice. */
const PSD_LAYER_MAX_BYTES = 128 * 2 ** 20
/** Maximum source PSD canvas side accepted before automatic downscaling to WebGL2 working resolution. */
const PSD_MAX_CANVAS = 16384
/** A layer's side at most what a PSD v1 document may have (30,000 px); a rect past it is not from a real file */
const PSD_MAX_LAYER_SIDE = 30000
/** Working max canvas side when automatically downscaling oversized (4K/8K) PSDs. */
const PSD_WORK_MAX_SIDE = 2048
/** Hard cap on total raw layer pixels before downscaling (blocks RLE-bomb PSDs with hundreds of 8K layers). */
const PSD_MAX_RAW_TEXELS = 16 * LIMITS.texels
const PSD_HEADER_CHUNK = 512 * 1024

/** Sliding-window Blob reader backed strictly by `readBytes` so large PSD headers never load the whole file. */
class PsdBlobCursor {
  pos = 0
  private readonly blob: Blob
  private winStart = 0
  private win: Uint8Array = new Uint8Array(0)
  private dv = new DataView(this.win.buffer)
  readonly size: number

  constructor(blob: Blob) {
    this.blob = blob
    this.size = blob.size
  }

  seek(next: number): void {
    this.pos = next
  }

  async ensure(n: number): Promise<void> {
    if (this.pos < 0 || this.pos + n > this.size) {
      throw new LivLivError('invalid', 'LivLiv: PSD is truncated')
    }
    if (this.pos >= this.winStart && this.pos + n <= this.winStart + this.win.length) return
    const cap = Math.max(PSD_HEADER_CHUNK, n)
    const len = Math.min(this.size - this.pos, cap)
    this.win = await readBytes(this.blob.slice(this.pos, this.pos + len), cap, '.psd file')
    this.dv = new DataView(this.win.buffer, this.win.byteOffset, this.win.byteLength)
    this.winStart = this.pos
  }

  async u8(): Promise<number> { await this.ensure(1); const v = this.win[this.pos - this.winStart]; this.pos += 1; return v }
  async u16(): Promise<number> { await this.ensure(2); const v = this.dv.getUint16(this.pos - this.winStart); this.pos += 2; return v }
  async i16(): Promise<number> { await this.ensure(2); const v = this.dv.getInt16(this.pos - this.winStart); this.pos += 2; return v }
  async u32(): Promise<number> { await this.ensure(4); const v = this.dv.getUint32(this.pos - this.winStart); this.pos += 4; return v }
  async i32(): Promise<number> { await this.ensure(4); const v = this.dv.getInt32(this.pos - this.winStart); this.pos += 4; return v }
  async tag(): Promise<string> {
    await this.ensure(4)
    const o = this.pos - this.winStart
    this.pos += 4
    return String.fromCharCode(this.win[o], this.win[o + 1], this.win[o + 2], this.win[o + 3])
  }
  async bytes(n: number): Promise<Uint8Array> {
    if (n <= 0) return new Uint8Array(0)
    await this.ensure(n)
    const o = this.pos - this.winStart
    this.pos += n
    return this.win.subarray(o, o + n)
  }
}

/** Decode one PSD channel (Raw or PackBits RLE, 8 or 16 bit) at native `lw × lh` resolution. */
function decodeChannelNative(
  bytes: Uint8Array,
  dv: DataView,
  chOff: number,
  chEnd: number,
  lw: number,
  lh: number,
  bpc: number,
): Uint8Array | null {
  const comp = dv.getUint16(chOff)
  if (comp !== 0 && comp !== 1) return null
  const plane = new Uint8Array(lw * lh)
  if (comp === 0) {
    const dataOff = chOff + 2
    if (bpc === 1) {
      plane.set(bytes.subarray(dataOff, Math.min(chEnd, dataOff + lw * lh)))
    } else {
      for (let p = 0; p < lw * lh && dataOff + p * 2 < chEnd; p++) plane[p] = bytes[dataOff + p * 2]
    }
    return plane
  }
  const countsOff = chOff + 2
  let rowOff = countsOff + lh * 2
  const rawRowBytes = lw * bpc
  const tmpRow = bpc === 2 ? new Uint8Array(rawRowBytes) : null
  for (let y = 0; y < lh && rowOff < chEnd; y++) {
    const rLen = dv.getUint16(countsOff + y * 2)
    const rowEnd = Math.min(chEnd, rowOff + rLen)
    if (bpc === 1) {
      decodePackBits(bytes, rowOff, rowEnd, plane, y * lw, lw)
    } else {
      decodePackBits(bytes, rowOff, rowEnd, tmpRow!, 0, rawRowBytes)
      for (let x = 0; x < lw; x++) plane[y * lw + x] = tmpRow![x * 2]
    }
    rowOff = rowEnd
  }
  return plane
}

/** Row-synchronized premultiplied-alpha box downsampler for oversized PSD layers (4K/8K): decodes one row of R/G/B/A
 *  at a time (4 × lw bytes scratch) and writes anti-aliased fringe-free RGBA straight into `dstRgba` (`dw × dh`). */
function decodeLayerDownsampled(
  bytes: Uint8Array,
  dv: DataView,
  chOffsets: Map<number, { off: number; end: number; comp: number }>,
  lw: number,
  lh: number,
  dw: number,
  dh: number,
  bpc: number,
  dstRgba: Uint8ClampedArray,
): void {
  const rInfo = chOffsets.get(0)!, gInfo = chOffsets.get(1)!, bInfo = chOffsets.get(2)!, aInfo = chOffsets.get(-1)
  const rawRowBytes = lw * bpc
  const mkRowState = (info: { off: number; end: number; comp: number }) => ({
    info,
    countsOff: info.off + 2,
    rowOff: info.comp === 1 ? info.off + 2 + lh * 2 : info.off + 2,
    rawBuf: new Uint8Array(rawRowBytes),
    buf: new Uint8Array(lw),
  })
  const readRow = (st: ReturnType<typeof mkRowState>, y: number) => {
    const { info } = st
    st.rawBuf.fill(0)
    if (info.comp === 0) {
      if (st.rowOff < info.end) {
        st.rawBuf.set(bytes.subarray(st.rowOff, Math.min(info.end, st.rowOff + rawRowBytes)))
      }
      st.rowOff += rawRowBytes
    } else if (st.rowOff < info.end && st.countsOff + y * 2 + 2 <= info.end) {
      const rLen = dv.getUint16(st.countsOff + y * 2)
      const rowEnd = Math.min(info.end, st.rowOff + rLen)
      decodePackBits(bytes, st.rowOff, rowEnd, st.rawBuf, 0, rawRowBytes)
      st.rowOff = rowEnd
    }
    if (bpc === 1) {
      st.buf.set(st.rawBuf)
    } else {
      for (let x = 0; x < lw; x++) st.buf[x] = st.rawBuf[x * 2]
    }
  }

  const rs = mkRowState(rInfo), gs = mkRowState(gInfo), bs = mkRowState(bInfo)
  const as = aInfo ? mkRowState(aInfo) : null
  // one output row of sums at a time (source rows map to output rows in order), so the scratch is a few times dw,
  // never dw × dh: a layer the size of the budget would otherwise want 32 bytes per output pixel more than charged
  const sumR = new Float64Array(dw), sumG = new Float64Array(dw), sumB = new Float64Array(dw)
  const sumA = new Uint32Array(dw), cnts = new Uint32Array(dw)
  const colMap = new Uint32Array(lw)
  for (let x = 0; x < lw; x++) colMap[x] = Math.min(dw - 1, Math.floor((x * dw) / lw))
  const flush = (dy: number) => {
    for (let i = 0, k = dy * dw * 4; i < dw; i++, k += 4) {
      const c = cnts[i], sa = sumA[i]
      if (c > 0 && sa > 0) {
        dstRgba[k] = Math.round(sumR[i] / sa)
        dstRgba[k + 1] = Math.round(sumG[i] / sa)
        dstRgba[k + 2] = Math.round(sumB[i] / sa)
        dstRgba[k + 3] = Math.round(sa / c)
      }
    }
    sumR.fill(0); sumG.fill(0); sumB.fill(0); sumA.fill(0); cnts.fill(0)
  }

  let rowDy = -1
  for (let y = 0; y < lh; y++) {
    readRow(rs, y); readRow(gs, y); readRow(bs, y)
    if (as) readRow(as, y)
    const dy = Math.min(dh - 1, Math.floor((y * dh) / lh))
    if (dy !== rowDy) { if (rowDy >= 0) flush(rowDy); rowDy = dy }
    for (let x = 0; x < lw; x++) {
      const idx = colMap[x]
      const a = as ? as.buf[x] : 255
      sumR[idx] += rs.buf[x] * a
      sumG[idx] += gs.buf[x] * a
      sumB[idx] += bs.buf[x] * a
      sumA[idx] += a
      cnts[idx] += 1
    }
  }
  if (rowDy >= 0) flush(rowDy)
}

/** Parse an Adobe PSD v1 Blob into RigIR with zero external dependencies (Raw + PackBits RLE, 8/16-bit RGB).
 *  Streams layer records and channel slices from the Blob and automatically downscales oversized 4K/8K PSDs
 *  row-by-row so they fit comfortably in WebGL2 browser memory. */
export async function parsePsd(blob: Blob, nameHint: string, px: PixelBudget, signal?: AbortSignal): Promise<RigIR> {
  if (blob.size > PSD_MAX_BYTES) {
    throw new LivLivError('too-large', `LivLiv import: .psd file is larger than ${PSD_MAX_BYTES} bytes`)
  }
  if (blob.size < 26) {
    throw new LivLivError('not-a-model', 'LivLiv: not a valid Adobe PSD file (missing 8BPS header)')
  }
  const cur = new PsdBlobCursor(blob)
  if ((await cur.u32()) !== 0x38425053) {
    throw new LivLivError('not-a-model', 'LivLiv: not a valid Adobe PSD file (missing 8BPS header)')
  }
  const version = await cur.u16()
  if (version !== 1) {
    throw new LivLivError('invalid', `LivLiv: PSD version ${version} is not supported (only PSD v1)`)
  }
  cur.seek(14)
  const height = await cur.u32()
  const width = await cur.u32()
  const depth = await cur.u16()
  const colorMode = await cur.u16()
  if (width < 1 || height < 1 || width > PSD_MAX_CANVAS || height > PSD_MAX_CANVAS) {
    throw new LivLivError('too-large', `LivLiv: PSD canvas ${width}x${height} is out of range`)
  }
  if (depth !== 8 && depth !== 16) {
    throw new LivLivError('invalid', `LivLiv: PSD bit depth ${depth} is not supported (8 or 16 bit RGB expected)`)
  }
  if (colorMode !== 3) {
    throw new LivLivError('invalid', `LivLiv: PSD color mode ${colorMode} is not supported (RGB mode 3 expected)`)
  }

  // Skip Color Mode Data + Image Resources without loading their payload into memory
  const colorDataLen = await cur.u32()
  cur.seek(cur.pos + colorDataLen)
  if (cur.pos + 4 > blob.size) throw new LivLivError('invalid', 'LivLiv: PSD is truncated (image resources)')
  const imgResLen = await cur.u32()
  cur.seek(cur.pos + imgResLen)
  if (cur.pos + 4 > blob.size) throw new LivLivError('invalid', 'LivLiv: PSD is truncated (layer info)')

  // Layer & Mask Information section
  const layerMaskLen = await cur.u32()
  const layerMaskEnd = cur.pos + layerMaskLen
  if (layerMaskLen === 0 || layerMaskEnd > blob.size) {
    throw new LivLivError('invalid', 'LivLiv: PSD has no layer records')
  }
  const layerInfoLen = await cur.u32()
  if (layerInfoLen === 0 || cur.pos + layerInfoLen > layerMaskEnd) {
    throw new LivLivError('invalid', 'LivLiv: PSD layer info section is empty or truncated')
  }
  const rawCount = await cur.i16()
  const layerCount = Math.abs(rawCount)
  if (layerCount === 0) throw new LivLivError('invalid', 'LivLiv: PSD contains 0 layers')
  if (layerCount > LIMITS.layers) throw new LivLivError('too-large', `LivLiv: PSD has ${layerCount} layers, more than ${LIMITS.layers}`)

  const metas: PsdLayerMeta[] = []
  const ascii = new TextDecoder('latin1')

  for (let i = 0; i < layerCount; i++) {
    if (cur.pos + 18 > layerMaskEnd) throw new LivLivError('invalid', 'LivLiv: PSD layer header is truncated')
    const top = await cur.i32(), left = await cur.i32(), bottom = await cur.i32(), right = await cur.i32()
    const numCh = await cur.u16()
    const channels: PsdChannelMeta[] = []
    for (let c = 0; c < numCh; c++) {
      const id = await cur.i16()
      const dataLen = await cur.u32()
      channels.push({ id, dataLen })
    }
    const sig = await cur.tag()
    if (sig !== '8BIM') throw new LivLivError('invalid', `LivLiv: PSD layer ${i} missing 8BIM signature`)
    const blend = await cur.tag()
    const opacity = (await cur.u8()) / 255
    await cur.u8() // clipping
    const flags = await cur.u8()
    const visible = (flags & 2) === 0
    await cur.u8() // filler

    const extraLen = await cur.u32()
    const extraEnd = cur.pos + extraLen
    if (extraEnd > layerMaskEnd) throw new LivLivError('invalid', `LivLiv: PSD layer ${i} extra data truncated`)

    // Layer mask data + blending ranges
    const maskDataLen = await cur.u32(); cur.seek(cur.pos + maskDataLen)
    const blendRangesLen = await cur.u32(); cur.seek(cur.pos + blendRangesLen)

    // Pascal layer name (padded to multiple of 4 bytes including length byte)
    const nameLen = await cur.u8()
    let name = ascii.decode(await cur.bytes(nameLen))
    const pad = (4 - ((nameLen + 1) % 4)) % 4
    cur.seek(cur.pos + pad)

    let sectionType: number | undefined
    // Additional Layer Information blocks (`luni`, `lsct`, `lsdk`, ...)
    while (cur.pos + 12 <= extraEnd) {
      const bSig = await cur.tag()
      if (bSig !== '8BIM' && bSig !== '8B64') break
      const key = await cur.tag()
      const len = await cur.u32()
      const blockStart = cur.pos
      const blockEnd = Math.min(extraEnd, cur.pos + len)
      if (key === 'luni' && len >= 4) {
        // at most 255 characters, as in Photoshop: a long name is copied into every path of the layers under it
        const chars = Math.min(255, await cur.u32())
        if (blockStart + 4 + chars * 2 <= blockEnd) {
          name = decodeUtf16BE(await cur.bytes(chars * 2))
        }
      } else if ((key === 'lsct' || key === 'lsdk') && len >= 4) {
        sectionType = await cur.u32()
      }
      cur.seek(blockStart + len + (len % 2))
    }
    cur.seek(extraEnd)
    metas.push({ top, left, bottom, right, channels, blend, opacity, visible, name: name.trim() || `layer_${i}`, sectionType })
  }

  // Track group stack (PSD stores bottom-to-top: divider type 3 opens group, type 1/2 closes & names group)
  const groupNames: string[] = new Array(layerCount).fill('')
  {
    // Walk top-to-bottom to collect folder names naturally
    const stack: string[] = []
    for (let i = layerCount - 1; i >= 0; i--) {
      const m = metas[i]
      if (m.sectionType === 1 || m.sectionType === 2) {
        stack.push(m.name)
      } else if (m.sectionType === 3) {
        stack.pop()
      } else {
        groupNames[i] = stack.join('/')
      }
    }
  }

  // Compute total raw layer texels and pick uniform downscale factor when the PSD exceeds 2K or LIMITS.texels
  let rawLayerTexels = 0
  for (let i = 0; i < layerCount; i++) {
    const m = metas[i]
    if (m.sectionType !== undefined) continue
    const lw = Math.max(0, m.right - m.left)
    const lh = Math.max(0, m.bottom - m.top)
    if (lw > PSD_MAX_LAYER_SIDE || lh > PSD_MAX_LAYER_SIDE) {
      throw new LivLivError('too-large', `LivLiv: PSD layer "${m.name}" is ${lw} × ${lh}, past what a PSD can hold`)
    }
    rawLayerTexels += lw * lh
  }
  if (rawLayerTexels > PSD_MAX_RAW_TEXELS) {
    throw new LivLivError('too-large', 'LivLiv: PSD layers exceed maximum pixel budget')
  }
  let ds = 1
  if (Math.max(width, height) > PSD_WORK_MAX_SIDE || rawLayerTexels > LIMITS.texels) {
    ds = Math.min(
      1,
      PSD_WORK_MAX_SIDE / Math.max(width, height),
      Math.sqrt((LIMITS.texels * 0.75) / Math.max(1, rawLayerTexels)),
    )
  }
  const outWidth = Math.max(1, Math.round(width * ds))
  const outHeight = Math.max(1, Math.round(height * ds))
  const fixes: string[] = []
  if (ds < 1) {
    fixes.push(`Downscaled ${width} × ${height} PSD to ${outWidth} × ${outHeight} for browser playback`)
  }

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  let totalTexels = 0
  let off = cur.pos
  const bpc = depth / 8

  for (let i = 0; i < layerCount; i++) {
    // a big layer decodes in one go: let the page breathe between layers, and stop when the import is cancelled
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 0))
    signal?.throwIfAborted()
    const m = metas[i]
    const lw = Math.max(0, m.right - m.left)
    const lh = Math.max(0, m.bottom - m.top)
    const totalChBytes = m.channels.reduce((s, c) => s + c.dataLen, 0)
    const chStartAll = off
    const chEndAll = off + totalChBytes
    if (chEndAll > blob.size) {
      warnings.push(`PSD layer "${m.name}" channel data truncated`)
      break
    }

    // Skip folder markers and zero-size layers without reading their channel payload
    if (m.sectionType !== undefined || lw === 0 || lh === 0) {
      off = chEndAll
      continue
    }

    const dLeft = ds < 1 ? Math.round(m.left * ds) : m.left
    const dTop = ds < 1 ? Math.round(m.top * ds) : m.top
    const dw = ds < 1 ? Math.max(1, Math.round(m.right * ds) - dLeft) : lw
    const dh = ds < 1 ? Math.max(1, Math.round(m.bottom * ds) - dTop) : lh

    if ((totalTexels += dw * dh) > LIMITS.texels) {
      throw new LivLivError('too-large', 'LivLiv: PSD layers exceed maximum pixel budget')
    }
    // the layer's pixels are charged to the import's decode budget before its RGBA and its channel planes exist
    const rgba = px.rgba('decode', dw, dh)
    const layerBytes = await readBytes(blob.slice(chStartAll, chEndAll), PSD_LAYER_MAX_BYTES, `PSD layer "${m.name}"`)
    const layerDv = new DataView(layerBytes.buffer, layerBytes.byteOffset, layerBytes.byteLength)

    const chOffsets = new Map<number, { off: number; end: number; comp: number }>()
    let curOff = 0
    for (const ch of m.channels) {
      const chEnd = curOff + ch.dataLen
      // a channel id listed again is read once: each read is a full plane
      if (ch.dataLen >= 2 && (ch.id === -1 || ch.id === 0 || ch.id === 1 || ch.id === 2) && !chOffsets.has(ch.id)) {
        const comp = layerDv.getUint16(curOff)
        if (comp === 0 || comp === 1) {
          chOffsets.set(ch.id, { off: curOff, end: chEnd, comp })
        } else {
          warnings.push(`PSD layer "${m.name}" uses unsupported compression ${comp}; skipped`)
        }
      }
      curOff = chEnd
    }
    off = chEndAll

    if (!chOffsets.has(0) || !chOffsets.has(1) || !chOffsets.has(2)) continue

    if (dw === lw && dh === lh) {
      const r = decodeChannelNative(layerBytes, layerDv, chOffsets.get(0)!.off, chOffsets.get(0)!.end, lw, lh, bpc)
      const g = decodeChannelNative(layerBytes, layerDv, chOffsets.get(1)!.off, chOffsets.get(1)!.end, lw, lh, bpc)
      const b = decodeChannelNative(layerBytes, layerDv, chOffsets.get(2)!.off, chOffsets.get(2)!.end, lw, lh, bpc)
      const a = chOffsets.has(-1)
        ? decodeChannelNative(layerBytes, layerDv, chOffsets.get(-1)!.off, chOffsets.get(-1)!.end, lw, lh, bpc)
        : null
      if (!r || !g || !b) continue
      for (let p = 0; p < dw * dh; p++) {
        const k = p * 4
        rgba[k] = r[p]
        rgba[k + 1] = g[p]
        rgba[k + 2] = b[p]
        rgba[k + 3] = a ? a[p] : 255
      }
    } else {
      decodeLayerDownsampled(layerBytes, layerDv, chOffsets, lw, lh, dw, dh, bpc, rgba)
    }
    const decoded: DecodedImage = { width: dw, height: dh, data: rgba }
    const folder = groupNames[i]
    // outside a folder, what the ears wear (earrings) moves with the head
    const sourceGroup = /hair|髪|发/i.test(folder) ? 'hair' : /face|head|顔|脸|目|口|眉/i.test(folder) ? 'head' : /body|cloth|体|衣/i.test(folder) ? 'body'
      : !folder && /^ear|[\s_-]ear|耳/i.test(m.name) ? 'head' : undefined
    // Detect JP/ZH character-left vs EN image-left convention
    const isCjkLr = /[左右]/.test(m.name)
    const role = classifySemanticRole(m.name, `${folder} ${m.name}`, '', sourceGroup, isCjkLr ? 'character' : 'image')
    const blendMap: Record<string, string> = { norm: 'normal', mul: 'multiply', scrn: 'screen', 'lddg': 'add' }

    layers.push({
      id: `psd_${i}`,
      name: m.name,
      role,
      sourceGroup,
      rgba: decoded,
      zIndex: i,
      rect: { x: dLeft, y: dTop, w: dw, h: dh },
      visible: m.visible,
      opacity: m.opacity,
      blendMode: blendMap[m.blend.trim()] ?? 'normal',
      swingHint: isSwingingRole(role) ? { strength: 1 } : undefined,
    })
  }

  return {
    format: 'psd',
    sourceLabel: 'Layered Adobe PSD',
    name: nameHint,
    canvas: [outWidth, outHeight],
    lrConvention: 'unknown',
    meta: { generator: { name: 'livliv-psd-import' } },
    landmarks: {},
    layers,
    fixes,
    warnings,
  }
}

/** Parse a project ZIP (`project.json` + `parts/*.png`). */
export async function parseSayakaProject(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  const w = Math.round(num(raw.width) ?? 1024)
  const h = Math.round(num(raw.height) ?? 1024)
  const name = (typeof raw.project_name === 'string' && raw.project_name.trim()) || nameHint
  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : []
  // `project.json` lists the top-most layer first -> reverse into back-to-front drawing order
  const ordered = [...rawLayers].reverse()

  for (let i = 0; i < ordered.length; i++) {
    const l = ordered[i] as Record<string, unknown>
    if (!l || typeof l !== 'object') continue
    if (l.visible === false || l.hidden === true) continue
    const id = typeof l.id === 'string' ? l.id : `sayaka_${i}`
    const label = (typeof l.name_jp === 'string' && l.name_jp) || id
    const found = resolveAsset(files, `parts/${id}.png`, baseDir)
      ?? resolveAsset(files, `raw/${id}.png`, baseDir)
      ?? resolveAsset(files, `${id}.png`, baseDir)
    if (!found) continue // ungenerated layers are normal in partial projects
    const role = classifySemanticRole(id, label, '', '', /[左右]/.test(label) ? 'character' : 'image')
    const ox = num(l.offset_x) ?? 0
    const oy = num(l.offset_y) ?? 0
    const scale = num(l.scale) ?? 1
    layers.push({
      id,
      name: label,
      role,
      sourcePath: found.path,
      blob: found.blob,
      zIndex: i,
      fullCanvas: true,
      affine: (ox !== 0 || oy !== 0 || Math.abs(scale - 1) > 1e-4)
        ? { scale, rotation: 0, anchor: { x: w / 2, y: h / 2 }, position: { x: w / 2 + ox, y: h / 2 + oy } }
        : undefined,
      opacity: num(l.opacity) ?? 1,
      blendMode: typeof l.blend_mode === 'string' ? l.blend_mode : 'normal',
      swingHint: isSwingingRole(role) ? { strength: 1 } : undefined,
    })
  }

  return {
    format: 'sayaka',
    sourceLabel: 'Project ZIP (project.json + parts/)',
    name,
    canvas: [w, h],
    lrConvention: 'unknown',
    meta: { generator: { name: 'livliv-project-zip-import' } },
    landmarks: {},
    layers,
    warnings,
  }
}

/** Fallback parser for loose RGBA PNG/WebP part directories. */
export async function parseLooseFolder(
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
  optionalJson?: Record<string, unknown>,
): Promise<RigIR> {
  const warnings: string[] = []
  const layers: RigIRLayer[] = []

  // If there is a generic layers.json / parts.json, honor its list order
  const listed = optionalJson && (Array.isArray(optionalJson.layers) ? optionalJson.layers : Array.isArray(optionalJson.parts) ? optionalJson.parts : null)
  if (listed && listed.length > 0) {
    const w = Math.round(num(optionalJson.width) ?? num(optionalJson.canvasWidth) ?? 0)
    const h = Math.round(num(optionalJson.height) ?? num(optionalJson.canvasHeight) ?? 0)
    for (let i = 0; i < listed.length; i++) {
      const item = listed[i]
      if (!item || typeof item !== 'object') continue
      const o = item as Record<string, unknown>
      const id = typeof o.id === 'string' ? o.id : `layer_${i}`
      const label = (typeof o.name === 'string' && o.name) || (typeof o.label === 'string' && o.label) || id
      const ref = (typeof o.file === 'string' && o.file) || (typeof o.src === 'string' && o.src) || (typeof o.image === 'string' && o.image) || `${id}.png`
      const found = resolveAsset(files, ref, baseDir)
      if (!found) continue
      const role = classifySemanticRole(id, label, typeof o.role === 'string' ? o.role : '', typeof o.group === 'string' ? o.group : '', 'image')
      layers.push({
        id, name: label, role, sourceGroup: typeof o.group === 'string' ? o.group : undefined,
        sourcePath: found.path, blob: found.blob,
        zIndex: num(o.zIndex) ?? num(o.z) ?? DEFAULT_Z_ORDER[role] ?? i,
        visible: o.visible === false ? false : true,
        opacity: num(o.opacity) ?? 1,
        swingHint: isSwingingRole(role) ? { strength: 1 } : undefined,
      })
    }
    if (layers.length > 0) {
      return {
        format: 'loose',
        sourceLabel: 'Generic Layered Rig Folder',
        name: nameHint,
        canvas: [w, h],
        lrConvention: 'unknown',
        meta: { generator: { name: 'livliv-generic-import' } },
        landmarks: {},
        layers,
        warnings,
      }
    }
  }

  // Otherwise scan all RGBA PNG/WebP files, skipping reference/composite/thumb files
  const skipRe = /^(?:full|source|original|master|master_front|composite|preview|thumb|thumbnail|cover|avatar|all|input|reference|ref|sheet)/i
  const imgs = [...files.entries()]
    .filter(([p]) => isImageFile(p) && !/(?:^|\/)(?:thumbs|raw|reference|docs)\//i.test(p))
    .filter(([p]) => !skipRe.test(baseOf(p).replace(/\.[^.]+$/, '')))
    .sort(([a], [b]) => a.localeCompare(b))

  for (let i = 0; i < imgs.length; i++) {
    const [path, blob] = imgs[i]
    const stem = baseOf(path).replace(/\.[^.]+$/, '')
    const role = classifySemanticRole(stem, stem, '', '', 'image')
    // Respect explicit numeric prefix (e.g. "01_back_hair.png") when present; else use anatomical Z-order
    const numPrefix = /^(\d+)[a-z]?[_\-\s.]/.exec(stem)
    const zIndex = numPrefix ? Number(numPrefix[1]) * 10 + i * 0.01 : DEFAULT_Z_ORDER[role] * 10 + i * 0.01
    layers.push({
      id: stem,
      name: stem,
      role,
      sourcePath: path,
      blob,
      zIndex,
      fullCanvas: true,
      swingHint: isSwingingRole(role) ? { strength: 1 } : undefined,
    })
  }

  return {
    format: 'loose',
    sourceLabel: 'Loose RGBA Parts Folder',
    name: nameHint,
    canvas: [0, 0], // inferred from first decoded image in geometry.ts
    lrConvention: 'unknown',
    meta: { generator: { name: 'livliv-loose-import' } },
    landmarks: {},
    layers,
    warnings,
  }
}
