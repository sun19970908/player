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

/** Parse an Adobe PSD v1 Blob into RigIR with zero external dependencies (Raw + PackBits RLE, 8/16-bit RGB). */
export async function parsePsd(blob: Blob, nameHint: string, px: PixelBudget): Promise<RigIR> {
  const bytes = await readBytes(blob, undefined, '.psd file')
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 26 || dv.getUint32(0) !== 0x38425053) {
    throw new LivLivError('not-a-model', 'LivLiv: not a valid Adobe PSD file (missing 8BPS header)')
  }
  const version = dv.getUint16(4)
  if (version !== 1) {
    throw new LivLivError('invalid', `LivLiv: PSD version ${version} is not supported (only PSD v1)`)
  }
  const height = dv.getUint32(14)
  const width = dv.getUint32(18)
  const depth = dv.getUint16(22)
  const colorMode = dv.getUint16(24)
  if (width < 1 || height < 1 || width > LIMITS.canvas || height > LIMITS.canvas) {
    throw new LivLivError('too-large', `LivLiv: PSD canvas ${width}x${height} is out of range`)
  }
  if (depth !== 8 && depth !== 16) {
    throw new LivLivError('invalid', `LivLiv: PSD bit depth ${depth} is not supported (8 or 16 bit RGB expected)`)
  }
  if (colorMode !== 3) {
    throw new LivLivError('invalid', `LivLiv: PSD color mode ${colorMode} is not supported (RGB mode 3 expected)`)
  }

  let off = 26
  const readU32 = () => { const v = dv.getUint32(off); off += 4; return v }
  const readI32 = () => { const v = dv.getInt32(off); off += 4; return v }
  const readU16 = () => { const v = dv.getUint16(off); off += 2; return v }
  const readI16 = () => { const v = dv.getInt16(off); off += 2; return v }
  const readTag = () => {
    const s = String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3])
    off += 4
    return s
  }

  // Skip Color Mode Data + Image Resources
  const colorDataLen = readU32(); off += colorDataLen
  if (off + 4 > bytes.length) throw new LivLivError('invalid', 'LivLiv: PSD is truncated (image resources)')
  const imgResLen = readU32(); off += imgResLen
  if (off + 4 > bytes.length) throw new LivLivError('invalid', 'LivLiv: PSD is truncated (layer info)')

  // Layer & Mask Information section
  const layerMaskLen = readU32()
  const layerMaskEnd = off + layerMaskLen
  if (layerMaskLen === 0 || layerMaskEnd > bytes.length) {
    throw new LivLivError('invalid', 'LivLiv: PSD has no layer records')
  }
  const layerInfoLen = readU32()
  if (layerInfoLen === 0 || off + layerInfoLen > layerMaskEnd) {
    throw new LivLivError('invalid', 'LivLiv: PSD layer info section is empty or truncated')
  }
  const rawCount = readI16()
  const layerCount = Math.abs(rawCount)
  if (layerCount === 0) throw new LivLivError('invalid', 'LivLiv: PSD contains 0 layers')
  if (layerCount > LIMITS.layers) throw new LivLivError('too-large', `LivLiv: PSD has ${layerCount} layers, more than ${LIMITS.layers}`)

  const metas: PsdLayerMeta[] = []
  const ascii = new TextDecoder('latin1')

  for (let i = 0; i < layerCount; i++) {
    if (off + 18 > layerMaskEnd) throw new LivLivError('invalid', 'LivLiv: PSD layer header is truncated')
    const top = readI32(), left = readI32(), bottom = readI32(), right = readI32()
    const numCh = readU16()
    const channels: PsdChannelMeta[] = []
    for (let c = 0; c < numCh; c++) {
      const id = readI16()
      const dataLen = readU32()
      channels.push({ id, dataLen })
    }
    const sig = readTag()
    if (sig !== '8BIM') throw new LivLivError('invalid', `LivLiv: PSD layer ${i} missing 8BIM signature`)
    const blend = readTag()
    const opacity = bytes[off++] / 255
    off++ // clipping
    const flags = bytes[off++]
    const visible = (flags & 2) === 0
    off++ // filler

    const extraLen = readU32()
    const extraEnd = off + extraLen
    if (extraEnd > layerMaskEnd) throw new LivLivError('invalid', `LivLiv: PSD layer ${i} extra data truncated`)

    // Layer mask data + blending ranges
    const maskDataLen = readU32(); off += maskDataLen
    const blendRangesLen = readU32(); off += blendRangesLen

    // Pascal layer name (padded to multiple of 4 bytes including length byte)
    const nameLen = bytes[off++]
    let name = ascii.decode(bytes.subarray(off, off + nameLen))
    off += nameLen
    const pad = (4 - ((nameLen + 1) % 4)) % 4
    off += pad

    let sectionType: number | undefined
    // Additional Layer Information blocks (`luni`, `lsct`, `lsdk`, ...)
    while (off + 12 <= extraEnd) {
      const bSig = readTag()
      if (bSig !== '8BIM' && bSig !== '8B64') break
      const key = readTag()
      const len = readU32()
      const blockStart = off
      const blockEnd = Math.min(extraEnd, off + len)
      if (key === 'luni' && len >= 4) {
        // at most 255 characters, as in Photoshop: a long name is copied into every path of the layers under it
        const chars = Math.min(255, dv.getUint32(blockStart))
        if (blockStart + 4 + chars * 2 <= blockEnd) {
          name = decodeUtf16BE(bytes.subarray(blockStart + 4, blockStart + 4 + chars * 2))
        }
      } else if ((key === 'lsct' || key === 'lsdk') && len >= 4) {
        sectionType = dv.getUint32(blockStart)
      }
      off = blockStart + len + (len % 2)
    }
    off = extraEnd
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

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  let totalTexels = 0
  const bpc = depth / 8

  for (let i = 0; i < layerCount; i++) {
    const m = metas[i]
    const lw = Math.max(0, m.right - m.left)
    const lh = Math.max(0, m.bottom - m.top)
    const totalChBytes = m.channels.reduce((s, c) => s + c.dataLen, 0)
    const chStartAll = off
    const chEndAll = off + totalChBytes
    if (chEndAll > bytes.length) {
      warnings.push(`PSD layer "${m.name}" channel data truncated`)
      break
    }

    // Skip folder markers and zero-size layers
    if (m.sectionType !== undefined || lw === 0 || lh === 0) {
      off = chEndAll
      continue
    }

    if ((totalTexels += lw * lh) > LIMITS.texels) {
      throw new LivLivError('too-large', 'LivLiv: PSD layers exceed maximum pixel budget')
    }
    // the layer's pixels are charged to the import's decode budget before its RGBA and its channel planes exist
    const rgba = px.rgba('decode', lw, lh)

    const chPlanes = new Map<number, Uint8Array>()
    let cur = chStartAll
    for (const ch of m.channels) {
      const chEnd = cur + ch.dataLen
      // a channel id listed again is read once: each read is a full plane
      if (ch.dataLen >= 2 && (ch.id === -1 || ch.id === 0 || ch.id === 1 || ch.id === 2) && !chPlanes.has(ch.id)) {
        const comp = dv.getUint16(cur)
        const rawRowBytes = lw * bpc
        const plane = new Uint8Array(lw * lh)
        if (comp === 0) {
          const dataOff = cur + 2
          if (bpc === 1) {
            plane.set(bytes.subarray(dataOff, Math.min(chEnd, dataOff + lw * lh)))
          } else {
            for (let p = 0; p < lw * lh && dataOff + p * 2 < chEnd; p++) plane[p] = bytes[dataOff + p * 2]
          }
          chPlanes.set(ch.id, plane)
        } else if (comp === 1) {
          // PackBits RLE: lh uint16 row byte counts followed by compressed rows
          const countsOff = cur + 2
          let rowOff = countsOff + lh * 2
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
          chPlanes.set(ch.id, plane)
        } else {
          warnings.push(`PSD layer "${m.name}" uses unsupported compression ${comp}; skipped`)
        }
      }
      cur = chEnd
    }
    off = chEndAll

    const r = chPlanes.get(0), g = chPlanes.get(1), b = chPlanes.get(2), a = chPlanes.get(-1)
    if (!r || !g || !b) continue

    for (let p = 0; p < lw * lh; p++) {
      const k = p * 4
      rgba[k] = r[p]
      rgba[k + 1] = g[p]
      rgba[k + 2] = b[p]
      rgba[k + 3] = a ? a[p] : 255
    }
    const decoded: DecodedImage = { width: lw, height: lh, data: rgba }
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
      rect: { x: m.left, y: m.top, w: lw, h: lh },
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
    canvas: [width, height],
    lrConvention: 'unknown',
    meta: { generator: { name: 'livliv-psd-import' } },
    landmarks: {},
    layers,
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
