// Parser for `.k2d` binary bundles (`K2D1` header + JSON + raw WebP/PNG layer slices).
import { LivLivError } from '../../errors'
import { LIMITS } from '../../runtime/format'
import { readBytes, type PixelBudget } from '../budget'
import { classifySemanticRole, isSwingingRole } from '../semantics'
import type { DecodedImage, RectPx, RigIR, RigIRLandmarks, RigIRLayer, SemanticRole } from '../types'

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function decodeB64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function evalCurve1D(keys: number[], vals: number[], x: number): number {
  if (!keys.length || !vals.length) return 1
  if (x <= keys[0]) return vals[0]
  const last = Math.min(keys.length, vals.length) - 1
  if (x >= keys[last]) return vals[last]
  for (let i = 0; i < last; i++) {
    if (x <= keys[i + 1]) {
      const span = keys[i + 1] - keys[i]
      const t = span > 1e-9 ? (x - keys[i]) / span : 0
      return vals[i] + (vals[i + 1] - vals[i]) * t
    }
  }
  return vals[last]
}

function evalColorCurve1D(keys: number[], vals: number[][], x: number): [number, number, number] {
  if (!keys.length || !vals.length) return [1, 1, 1]
  const clamp = (v: number[]) => [v[0] ?? 1, v[1] ?? 1, v[2] ?? 1] as [number, number, number]
  if (x <= keys[0]) return clamp(vals[0])
  const last = Math.min(keys.length, vals.length) - 1
  if (x >= keys[last]) return clamp(vals[last])
  for (let i = 0; i < last; i++) {
    if (x <= keys[i + 1]) {
      const span = keys[i + 1] - keys[i]
      const t = span > 1e-9 ? (x - keys[i]) / span : 0
      const a = clamp(vals[i]), b = clamp(vals[i + 1])
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
    }
  }
  return clamp(vals[last])
}

interface P2LMouthMesh {
  id: string
  tex: string
  nv: number
  rest: Float32Array
  uv: Float32Array
  idx: Uint16Array
  opacity: number
  opCh?: { p?: string; k: number[]; v: number[] }
  mulCh?: { p?: string; k: number[]; v: number[][] }
  mul?: number[]
  axes: { p: string; k: number[] }[]
  cells: Map<string, Int16Array>
}

function parseP2LMouth(rawMouth: unknown): { qScale: number; meshes: P2LMouthMesh[] } | null {
  if (!rawMouth || typeof rawMouth !== 'object') return null
  const o = rawMouth as Record<string, unknown>
  if (!Array.isArray(o.meshes) || !o.meshes.length) return null
  const qScale = num(o.qScale) ?? 0.05
  const meshes: P2LMouthMesh[] = []

  for (const item of o.meshes) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    if (typeof m.tex !== 'string' || typeof m.rest !== 'string' || typeof m.uv !== 'string' || typeof m.idx !== 'string') continue
    const restB = decodeB64(m.rest), uvB = decodeB64(m.uv), idxB = decodeB64(m.idx)
    const rest = new Float32Array(restB.buffer, restB.byteOffset, Math.floor(restB.byteLength / 4))
    const uv = new Float32Array(uvB.buffer, uvB.byteOffset, Math.floor(uvB.byteLength / 4))
    const idx = new Uint16Array(idxB.buffer, idxB.byteOffset, Math.floor(idxB.byteLength / 2))
    const nv = Math.min(num(m.nv) ?? rest.length / 2, rest.length / 2, uv.length / 2)
    if (nv < 3 || idx.length < 3) continue

    const grid = (m.grid && typeof m.grid === 'object' ? m.grid : null) as Record<string, unknown> | null
    const axes: { p: string; k: number[] }[] = []
    if (grid && Array.isArray(grid.axes)) {
      for (const a of grid.axes) {
        if (a && typeof a === 'object' && typeof (a as Record<string, unknown>).p === 'string' && Array.isArray((a as Record<string, unknown>).k)) {
          axes.push({ p: (a as Record<string, unknown>).p as string, k: ((a as Record<string, unknown>).k as unknown[]).map(Number) })
        }
      }
    }
    const cells = new Map<string, Int16Array>()
    if (grid && Array.isArray(grid.cells)) {
      for (const c of grid.cells) {
        if (!c || typeof c !== 'object') continue
        const co = c as Record<string, unknown>
        if (!Array.isArray(co.c) || typeof co.d !== 'string') continue
        const db = decodeB64(co.d)
        cells.set(co.c.join(','), new Int16Array(db.buffer, db.byteOffset, Math.floor(db.byteLength / 2)))
      }
    }

    const opChRaw = m.opCh && typeof m.opCh === 'object' ? (m.opCh as Record<string, unknown>) : null
    const opCh = opChRaw && Array.isArray(opChRaw.k) && Array.isArray(opChRaw.v)
      ? { p: typeof opChRaw.p === 'string' ? opChRaw.p : undefined, k: opChRaw.k.map(Number), v: opChRaw.v.map(Number) }
      : undefined

    const mulChRaw = m.mulCh && typeof m.mulCh === 'object' ? (m.mulCh as Record<string, unknown>) : null
    const mulCh = mulChRaw && Array.isArray(mulChRaw.k) && Array.isArray(mulChRaw.v)
      ? { p: typeof mulChRaw.p === 'string' ? mulChRaw.p : undefined, k: mulChRaw.k.map(Number), v: mulChRaw.v as number[][] }
      : undefined

    meshes.push({
      id: typeof m.id === 'string' ? m.id : m.tex,
      tex: m.tex,
      nv,
      rest,
      uv,
      idx,
      opacity: num(m.opacity) ?? 1,
      opCh,
      mulCh,
      mul: Array.isArray(m.mul) ? m.mul.map(Number) : undefined,
      axes,
      cells,
    })
  }
  return meshes.length ? { qScale, meshes } : null
}

function evalDeformedVerts(mesh: P2LMouthMesh, qScale: number, openY: number, form: number): Float32Array {
  const out = new Float32Array(mesh.rest.length)
  out.set(mesh.rest)
  if (!mesh.axes.length || !mesh.cells.size) return out

  const findBracket = (keys: number[], v: number): [number, number, number] => {
    if (v <= keys[0]) return [0, 0, 0]
    const last = keys.length - 1
    if (v >= keys[last]) return [last, last, 0]
    for (let i = 0; i < last; i++) {
      if (v <= keys[i + 1]) {
        const span = keys[i + 1] - keys[i]
        return [i, i + 1, span > 1e-9 ? (v - keys[i]) / span : 0]
      }
    }
    return [last, last, 0]
  }

  const valFor = (p: string) => (p === 'ParamMouthOpenY' ? openY : p === 'ParamMouthForm' ? form : 0)

  if (mesh.axes.length === 1) {
    const [i0, i1, t] = findBracket(mesh.axes[0].k, valFor(mesh.axes[0].p))
    const d0 = mesh.cells.get(`${i0}`)
    const d1 = mesh.cells.get(`${i1}`)
    for (let k = 0; k < out.length; k++) {
      const a = d0 && k < d0.length ? d0[k] : 0
      const b = d1 && k < d1.length ? d1[k] : a
      out[k] += (a * (1 - t) + b * t) * qScale
    }
  } else {
    const [i0, i1, tx] = findBracket(mesh.axes[0].k, valFor(mesh.axes[0].p))
    const [j0, j1, ty] = findBracket(mesh.axes[1].k, valFor(mesh.axes[1].p))
    const c00 = mesh.cells.get(`${i0},${j0}`)
    const c10 = mesh.cells.get(`${i1},${j0}`)
    const c01 = mesh.cells.get(`${i0},${j1}`)
    const c11 = mesh.cells.get(`${i1},${j1}`)
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty
    for (let k = 0; k < out.length; k++) {
      const v00 = c00 && k < c00.length ? c00[k] : 0
      const v10 = c10 && k < c10.length ? c10[k] : 0
      const v01 = c01 && k < c01.length ? c01[k] : 0
      const v11 = c11 && k < c11.length ? c11[k] : 0
      out[k] += (v00 * w00 + v10 * w10 + v01 * w01 + v11 * w11) * qScale
    }
  }
  return out
}

function rasterizeMeshInto(
  dst: Uint8ClampedArray,
  dstW: number,
  dstH: number,
  offX: number,
  offY: number,
  verts: Float32Array,
  uv: Float32Array,
  idx: Uint16Array,
  tex: DecodedImage,
  alphaScale: number,
  tint: [number, number, number],
  px: PixelBudget,
): void {
  if (alphaScale <= 1e-3) return
  const tw = tex.width, th = tex.height, td = tex.data

  for (let t = 0; t + 2 < idx.length; t += 3) {
    const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2]
    const x0 = verts[i0 * 2] - offX, y0 = verts[i0 * 2 + 1] - offY
    const x1 = verts[i1 * 2] - offX, y1 = verts[i1 * 2 + 1] - offY
    const x2 = verts[i2 * 2] - offX, y2 = verts[i2 * 2 + 1] - offY

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
    if (Math.abs(area) < 1e-5) continue
    const invA = 1 / area

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)))
    const maxX = Math.min(dstW - 1, Math.ceil(Math.max(x0, x1, x2)))
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)))
    const maxY = Math.min(dstH - 1, Math.ceil(Math.max(y0, y1, y2)))
    if (maxX >= minX && maxY >= minY) px.charge('draw', (maxX - minX + 1) * (maxY - minY + 1))

    const u0 = uv[i0 * 2], v0 = uv[i0 * 2 + 1]
    const u1 = uv[i1 * 2], v1 = uv[i1 * 2 + 1]
    const u2 = uv[i2 * 2], v2 = uv[i2 * 2 + 1]

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5
        const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invA
        const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invA
        const w2 = 1 - w0 - w1
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue

        const u = u0 * w0 + u1 * w1 + u2 * w2
        const v = v0 * w0 + v1 * w1 + v2 * w2
        const fx = u * (tw - 1), fy = v * (th - 1)
        const sx0 = Math.max(0, Math.min(tw - 1, Math.floor(fx)))
        const sy0 = Math.max(0, Math.min(th - 1, Math.floor(fy)))
        const sx1 = Math.min(tw - 1, sx0 + 1)
        const sy1 = Math.min(th - 1, sy0 + 1)
        const tx = Math.max(0, Math.min(1, fx - sx0))
        const ty = Math.max(0, Math.min(1, fy - sy0))

        const o00 = (sy0 * tw + sx0) * 4, o10 = (sy0 * tw + sx1) * 4
        const o01 = (sy1 * tw + sx0) * 4, o11 = (sy1 * tw + sx1) * 4
        const a00 = td[o00 + 3], a10 = td[o10 + 3], a01 = td[o01 + 3], a11 = td[o11 + 3]
        const a = ((a00 * (1 - tx) + a10 * tx) * (1 - ty) + (a01 * (1 - tx) + a11 * tx) * ty) / 255
        const sa = a * alphaScale
        if (sa <= 1e-3) continue

        // Premultiplied bilinear sample prevents dark fringing at transparent edges
        const samp = (ch: number) => {
          const p00 = td[o00 + ch] * (a00 / 255), p10 = td[o10 + ch] * (a10 / 255)
          const p01 = td[o01 + ch] * (a01 / 255), p11 = td[o11 + ch] * (a11 / 255)
          const pm = (p00 * (1 - tx) + p10 * tx) * (1 - ty) + (p01 * (1 - tx) + p11 * tx) * ty
          return a > 1e-4 ? pm / a : 0
        }
        const sr = Math.min(255, samp(0) * tint[0])
        const sg = Math.min(255, samp(1) * tint[1])
        const sb = Math.min(255, samp(2) * tint[2])

        const k = (py * dstW + px) * 4
        const da = dst[k + 3] / 255
        const oa = sa + da * (1 - sa)
        if (oa > 1e-5) {
          dst[k] = Math.round((sr * sa + dst[k] * da * (1 - sa)) / oa)
          dst[k + 1] = Math.round((sg * sa + dst[k + 1] * da * (1 - sa)) / oa)
          dst[k + 2] = Math.round((sb * sa + dst[k + 2] * da * (1 - sa)) / oa)
          dst[k + 3] = Math.round(oa * 255)
        }
      }
    }
  }
}

function curveEyeRect(c: unknown): RectPx | undefined {
  if (!c || typeof c !== 'object') return undefined
  const o = c as Record<string, unknown>
  const xa = num(o.xa), xb = num(o.xb)
  const U = Array.isArray(o.U) ? o.U.map(Number) : []
  const L = Array.isArray(o.L) ? o.L.map(Number) : []
  if (xa === undefined || xb === undefined || !U.length || !L.length) return undefined
  const y0 = Math.min(...U), y1 = Math.max(...L)
  return { x: Math.min(xa, xb), y: y0, w: Math.max(4, Math.abs(xb - xa)), h: Math.max(4, y1 - y0) }
}

/** Parse a `.k2d` (`K2D1`) bundle blob into RigIR. */
export async function parseK2d(blob: Blob, nameHint: string, px: PixelBudget): Promise<RigIR> {
  const bytes = await readBytes(blob, undefined, '.k2d file')
  if (bytes.length < 12 || bytes[0] !== 0x4b || bytes[1] !== 0x32 || bytes[2] !== 0x44 || bytes[3] !== 0x31) {
    throw new LivLivError('not-a-model', 'LivLiv: not a valid K2D1 bundle')
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const jsonLen = dv.getUint32(4, true)
  if (jsonLen === 0 || jsonLen > LIMITS.modelJson || 8 + jsonLen > bytes.length) {
    throw new LivLivError('invalid', 'LivLiv: K2D1 manifest length is out of range')
  }
  const raw = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + jsonLen))) as Record<string, unknown>
  const payloadBase = 8 + jsonLen

  const size = Array.isArray(raw.size) ? raw.size : [2048, 2048]
  const w = Math.max(16, Math.round(num(size[0]) ?? 2048))
  const h = Math.max(16, Math.round(num(size[1]) ?? 2048))
  const name = (typeof raw.name === 'string' && raw.name.trim()) || nameHint

  const landmarks: RigIRLandmarks = {}
  const face = (raw.face && typeof raw.face === 'object' ? raw.face : {}) as Record<string, unknown>
  const cx = num(face.cx), cy = num(face.cy), rx = num(face.rx), ry = num(face.ry)
  if (cx !== undefined && cy !== undefined) {
    landmarks.headCenter = { x: cx, y: cy }
    if (rx !== undefined && ry !== undefined) landmarks.faceRadius = { rx, ry }
  }
  const neckY = num(face.neckY) ?? num(raw.neckY)
  if (neckY !== undefined) landmarks.neckPivot = { x: cx ?? w / 2, y: neckY }
  const waistY = num(raw.waistY)
  if (waistY !== undefined) landmarks.hipY = waistY

  // Extract eye & mouth landmarks from `curves` when present
  const curves = (raw.curves && typeof raw.curves === 'object' ? raw.curves : null) as Record<string, unknown> | null
  if (curves) {
    // Note: k2d curves use character-left naming (eyeR = viewer left, eyeL = viewer right)
    const er = curveEyeRect(curves.eyeR)
    const el = curveEyeRect(curves.eyeL)
    if (er && el) {
      const cr = er.x + er.w / 2, cl = el.x + el.w / 2
      landmarks.eyeL = cr <= cl ? er : el
      landmarks.eyeR = cr <= cl ? el : er
    } else if (er) landmarks.eyeL = er
    else if (el) landmarks.eyeR = el

    if (curves.mouth && typeof curves.mouth === 'object') {
      const cm = curves.mouth as Record<string, unknown>
      const mxa = num(cm.xa), mxb = num(cm.xb)
      const my = Array.isArray(cm.Y) ? cm.Y.map(Number) : []
      if (mxa !== undefined && mxb !== undefined && my.length) {
        const y0 = Math.min(...my), y1 = Math.max(...my)
        const mw = Math.max(8, Math.abs(mxb - mxa))
        const mh = Math.max(12, y1 - y0 + mw * 0.25)
        landmarks.mouth = { x: Math.min(mxa, mxb), y: (y0 + y1) / 2 - mh / 2, w: mw, h: mh }
      }
    }
  }

  const p2lMouth = parseP2LMouth(raw.p2lMouth)
  const p2lTexNames = new Set(p2lMouth ? p2lMouth.meshes.map((m) => m.tex) : [])
  const p2lTexBlobs = new Map<string, Blob>()
  let mouthZIndex = 40

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : []
  if (rawLayers.length > LIMITS.layers) throw new LivLivError('too-large', `LivLiv: K2D has ${rawLayers.length} layers, more than ${LIMITS.layers}`)

  for (let i = 0; i < rawLayers.length; i++) {
    const l = rawLayers[i] as Record<string, unknown>
    if (!l || typeof l !== 'object') continue
    const lname = typeof l.name === 'string' && l.name.trim() ? l.name.trim() : `k2d_layer_${i}`
    const pathGroup = typeof l.path === 'string' ? l.path : ''
    const off = num(l.off), len = num(l.len)
    if (off === undefined || len === undefined || off < 0 || len <= 0 || payloadBase + off + len > bytes.length) {
      warnings.push(`K2D layer "${lname}" has invalid byte slice`)
      continue
    }
    const mime = typeof l.mime === 'string' && l.mime ? l.mime : 'image/webp'
    const layerBlob = blob.slice(payloadBase + off, payloadBase + off + len, mime)

    // P2L dual-flap mouth atlas textures are UV-mapped onto `p2lMouth.meshes`, NOT placed directly at (0, 0)
    if (p2lTexNames.has(lname) || /口P2L/i.test(lname) || /口P2L/i.test(pathGroup)) {
      p2lTexBlobs.set(lname, layerBlob)
      mouthZIndex = i
      continue
    }

    // Derive sourceGroup accurately from the Japanese folder hierarchy
    let sourceGroup: string | undefined
    if (/後ろ髪|back.?hair/i.test(pathGroup)) sourceGroup = 'hair_back'
    else if (/前髪|front.?hair|bang/i.test(pathGroup)) sourceGroup = 'hair_front'
    else if (/髪|hair/i.test(pathGroup)) sourceGroup = 'hair'
    else if (/頭|顔|目|瞳|口|眉|耳|ピン留め|face|head/i.test(pathGroup)) sourceGroup = 'head'
    else if (/体|上半身|下半身|下装|腕|body/i.test(pathGroup)) sourceGroup = 'body'

    // Classify from `lname` cleanly so folder name `瞳R` doesn't override `白目R`/`上まつ毛R`
    let role = classifySemanticRole(lname, lname, '', sourceGroup, 'character')
    // Refine generic names (`accessory_1`, `wings_back`, `dragonfly_body`) using folder context
    if ((role === 'unknown' || role === 'body' || role === 'accessory') && /ピン留め|頭飾|髪飾/i.test(pathGroup)) {
      role = 'headwear'
    } else if (role === 'unknown' && /下装|スカート/i.test(pathGroup)) {
      role = 'skirt'
    } else if (role === 'unknown' && /上半身|体/i.test(pathGroup)) {
      role = 'body'
    }

    const x = num(l.x) ?? 0
    const y = num(l.y) ?? 0
    const lw = num(l.w) ?? 0
    const lh = num(l.h) ?? 0
    const visible = l.hidden === true || l.visible === false ? false : true
    const opacity = num(l.opacity) ?? 1

    layers.push({
      id: `k2d_${i}`,
      name: lname,
      role,
      sourceGroup,
      sourcePath: `${lname}.${mime.includes('png') ? 'png' : 'webp'}`,
      blob: layerBlob,
      zIndex: i,
      rect: lw > 0 && lh > 0 ? { x, y, w: lw, h: lh } : undefined,
      visible,
      opacity,
      blendMode: typeof l.blend === 'string' ? l.blend : undefined,
      swingHint: isSwingingRole(role) ? { strength: 1 } : undefined,
    })
  }

  // Rasterize P2L dual-flap mouth meshes into 5 crisp LivLiv mouth viseme frames
  if (p2lMouth && p2lTexBlobs.size > 0) {
    try {
      // only the textures the meshes name are decoded, each charged to the import's budget
      const decodedTex = new Map<string, DecodedImage>()
      for (const [texName, tBlob] of p2lTexBlobs) {
        if (p2lTexNames.has(texName)) decodedTex.set(texName, await px.decode(tBlob, texName))
      }

      const poses: { role: SemanticRole; id: string; open: number; form: number }[] = [
        { role: 'mouth_closed', id: 'k2d_mouth_closed', open: 0, form: 0 },
        { role: 'mouth_half', id: 'k2d_mouth_half', open: 0.42, form: 0 },
        { role: 'mouth_open', id: 'k2d_mouth_open', open: 1.0, form: 0 },
        { role: 'mouth_round', id: 'k2d_mouth_round', open: 0.62, form: -1 },
        { role: 'mouth_wide', id: 'k2d_mouth_wide', open: 0.62, form: 1 },
      ]

      // Compute shared bounding box across all 5 poses with a small margin
      let bx0 = w, by0 = h, bx1 = 0, by1 = 0
      const deformedByPose: Float32Array[][] = []
      for (const pose of poses) {
        const list: Float32Array[] = []
        for (const m of p2lMouth.meshes) {
          const verts = evalDeformedVerts(m, p2lMouth.qScale, pose.open, pose.form)
          list.push(verts)
          for (let k = 0; k < verts.length; k += 2) {
            if (verts[k] < bx0) bx0 = verts[k]
            if (verts[k] > bx1) bx1 = verts[k]
            if (verts[k + 1] < by0) by0 = verts[k + 1]
            if (verts[k + 1] > by1) by1 = verts[k + 1]
          }
        }
        deformedByPose.push(list)
      }

      const pad = 4
      const rx0 = Math.max(0, Math.floor(bx0) - pad)
      const ry0 = Math.max(0, Math.floor(by0) - pad)
      const rx1 = Math.min(w, Math.ceil(bx1) + pad)
      const ry1 = Math.min(h, Math.ceil(by1) + pad)
      const rw = rx1 - rx0, rh = ry1 - ry0

      if (rw >= 4 && rh >= 4 && rw <= 512 && rh <= 512) {
        // drawing spends the import's pixel tests (2^26 in all, about a second); past them, no mouth frames, one warning
        const frames: RigIRLayer[] = []
        for (let pi = 0; pi < poses.length; pi++) {
          const pose = poses[pi]
          const buf = px.rgba('make', rw, rh)
          for (let mi = 0; mi < p2lMouth.meshes.length; mi++) {
            const m = p2lMouth.meshes[mi]
            const tex = decodedTex.get(m.tex)
            if (!tex) continue
            let alpha = m.opacity
            if (m.opCh) alpha *= evalCurve1D(m.opCh.k, m.opCh.v, pose.open)
            let tint: [number, number, number] = m.mul
              ? [m.mul[0] ?? 1, m.mul[1] ?? 1, m.mul[2] ?? 1]
              : [1, 1, 1]
            if (m.mulCh) {
              const tc = evalColorCurve1D(m.mulCh.k, m.mulCh.v, pose.open)
              tint = [tint[0] * tc[0], tint[1] * tc[1], tint[2] * tc[2]]
            }
            rasterizeMeshInto(buf, rw, rh, rx0, ry0, deformedByPose[pi][mi], m.uv, m.idx, tex, alpha, tint, px)
          }
          frames.push({
            id: pose.id,
            name: pose.id,
            role: pose.role,
            sourceGroup: 'head',
            rgba: { width: rw, height: rh, data: buf },
            zIndex: mouthZIndex + pi * 0.01,
            rect: { x: rx0, y: ry0, w: rw, h: rh },
            visible: true,
            opacity: 1,
          })
        }
        layers.push(...frames)
      }
    } catch (e) {
      warnings.push(`Could not rasterize K2D P2L mouth meshes: ${String(e)}`)
    }
  }

  return {
    format: 'k2d',
    sourceLabel: 'Layer bundle (.k2d K2D1)',
    name,
    canvas: [w, h],
    lrConvention: 'character',
    meta: { generator: { name: 'livliv-k2d-import' } },
    landmarks,
    layers,
    warnings,
  }
}
