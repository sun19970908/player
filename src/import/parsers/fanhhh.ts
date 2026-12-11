// Parsers for:
// - `rig_manifest.json` (`canvasW` / `canvasH` / `anchors` / `layers[]`) and its transform-placed variant (`canvasSize`)
// - `rig_config.json` (`width` / `height` / string[] `layers`, part PNGs in `parts/`)
// - `model.js` descriptors (`DEFAULT_MODEL`, or the same as JSON, with crop + affine s/r/a/p)
// - `project.json` layer lists (`width` / `height` / `layers[]` with `image`)
import { resolveAsset } from '../detect'
import { classifySemanticRole, isSwingingRole } from '../semantics'
import type { AffinePlacement, PointPx, RectPx, RigIR, RigIRLandmarks, RigIRLayer, SourceCrop } from '../types'

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function arrPt(v: unknown, w: number, h: number): PointPx | undefined {
  if (Array.isArray(v) && v.length >= 2 && num(v[0]) !== undefined && num(v[1]) !== undefined) {
    const x = v[0] as number, y = v[1] as number
    return Math.abs(x) <= 2 && Math.abs(y) <= 2 ? { x: x * w, y: y * h } : { x, y }
  }
  return undefined
}

function bboxNormToPx(v: unknown, w: number, h: number): RectPx | undefined {
  if (!Array.isArray(v) || v.length < 4) return undefined
  const [x0, y0, x1, y1] = v.map(num)
  if (x0 === undefined || y0 === undefined || x1 === undefined || y1 === undefined || x1 <= x0 || y1 <= y0) return undefined
  const norm = x1 <= 1.05 && y1 <= 1.05
  return norm
    ? { x: x0 * w, y: y0 * h, w: (x1 - x0) * w, h: (y1 - y0) * h }
    : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Parse a `rig_manifest.json` (and its transform-placed variant). */
export async function parseFanhhh(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  // Variant B: transform-placed (`canvasSize` + `parts[]` with `scale`, `rotation`, `naturalSize`)
  if (raw.canvasSize && typeof raw.canvasSize === 'object' && Array.isArray(raw.parts)) {
    const cs = raw.canvasSize as Record<string, unknown>
    const w = Math.round(num(cs.width) ?? 1024)
    const h = Math.round(num(cs.height) ?? 1024)
    const warnings: string[] = []
    const layers: RigIRLayer[] = []
    for (let i = 0; i < raw.parts.length; i++) {
      const p = raw.parts[i] as Record<string, unknown>
      if (!p || typeof p !== 'object') continue
      const id = typeof p.id === 'string' ? p.id : `part_${i}`
      const label = (typeof p.labelEn === 'string' && p.labelEn) || (typeof p.label === 'string' && p.label) || id
      const ref = typeof p.file === 'string' ? p.file : `parts/${id}.png`
      const found = resolveAsset(files, ref, baseDir)
      if (!found) { warnings.push(`Missing part "${id}" (${ref})`); continue }
      const role = classifySemanticRole(id, label, typeof p.role === 'string' ? p.role : '', '', 'image')
      const ns = (p.naturalSize && typeof p.naturalSize === 'object' ? p.naturalSize : {}) as Record<string, unknown>
      const nw = num(ns.width) ?? 0, nh = num(ns.height) ?? 0
      const piv = (p.pivot && typeof p.pivot === 'object' ? p.pivot : {}) as Record<string, unknown>
      const px = num(piv.x) ?? 0.5, py = num(piv.y) ?? 0.5
      const scale = num(p.scale) ?? 1
      const rotDeg = num(p.rotation) ?? 0
      const x = num(p.x), y = num(p.y)
      let affine: AffinePlacement | undefined
      if (x !== undefined && y !== undefined && nw > 0 && nh > 0) {
        affine = {
          scale,
          rotation: (rotDeg * Math.PI) / 180,
          anchor: { x: px * nw, y: py * nh },
          position: { x, y },
        }
      }
      layers.push({
        id, name: label, role, sourcePath: found.path, blob: found.blob,
        zIndex: num(p.zIndex) ?? i,
        affine,
        depthHint: num(p.parallax),
        visible: p.defaultVisible === false ? false : true,
        swingHint: isSwingingRole(role) ? { strength: 1 } : undefined,
      })
    }
    return {
      format: 'fanhhh',
      sourceLabel: 'Transform-placed part manifest (rig_manifest.json)',
      name: (typeof raw.name === 'string' && raw.name.trim()) || nameHint,
      canvas: [w, h],
      lrConvention: 'image',
      meta: { generator: { name: 'livliv-transform-manifest-import' } },
      landmarks: {},
      layers,
      warnings,
    }
  }

  // Variant A: `canvasW`, `canvasH`, `anchors`, `layers[]`
  const w = Math.round(num(raw.canvasW) ?? 1024)
  const h = Math.round(num(raw.canvasH) ?? 1024)
  const A = (raw.anchors && typeof raw.anchors === 'object' ? raw.anchors : {}) as Record<string, unknown>
  const landmarks: RigIRLandmarks = {}
  landmarks.neckPivot = arrPt(A.neck, w, h)
  landmarks.headCenter = arrPt(A.headCenter, w, h)
  const fr = arrPt(A.faceRadius, w, h)
  if (fr) landmarks.faceRadius = { rx: fr.x, ry: fr.y }
  const eL = arrPt(A.eyeL, w, h), eR = arrPt(A.eyeR, w, h)
  if (eL && eR) {
    const ew = (fr?.x ?? w * 0.08) * 0.65, eh = (fr?.y ?? h * 0.06) * 0.36
    const l = eL.x <= eR.x ? eL : eR, r = eL.x <= eR.x ? eR : eL
    landmarks.eyeL = { x: l.x - ew / 2, y: l.y - eh / 2, w: ew, h: eh }
    landmarks.eyeR = { x: r.x - ew / 2, y: r.y - eh / 2, w: ew, h: eh }
  }
  const bL = arrPt(A.browL, w, h), bR = arrPt(A.browR, w, h)
  if (bL && bR) {
    const bw = (fr?.x ?? w * 0.08) * 0.65, bh = (fr?.y ?? h * 0.06) * 0.2
    const l = bL.x <= bR.x ? bL : bR, r = bL.x <= bR.x ? bR : bL
    landmarks.browL = { x: l.x - bw / 2, y: l.y - bh / 2, w: bw, h: bh }
    landmarks.browR = { x: r.x - bw / 2, y: r.y - bh / 2, w: bw, h: bh }
  }
  const mp = arrPt(A.mouth, w, h)
  if (mp) {
    const mw = (fr?.x ?? w * 0.08) * 0.55, mh = (fr?.y ?? h * 0.06) * 0.25
    landmarks.mouth = { x: mp.x - mw / 2, y: mp.y - mh / 2, w: mw, h: mh }
  }
  landmarks.earL = arrPt(A.earL, w, h)
  landmarks.earR = arrPt(A.earR, w, h)
  const waist = arrPt(A.waist, w, h)
  if (waist) landmarks.hipY = waist.y

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : []
  for (let i = 0; i < rawLayers.length; i++) {
    const l = rawLayers[i] as Record<string, unknown>
    if (!l || typeof l !== 'object') continue
    const id = typeof l.id === 'string' ? l.id : `layer_${i}`
    const label = typeof l.label === 'string' ? l.label : id
    const ref = typeof l.file === 'string' ? l.file : `${id}.png`
    const found = resolveAsset(files, ref, baseDir)
    if (!found) { warnings.push(`Missing layer "${id}" (${ref})`); continue }
    const role = classifySemanticRole(id, label, '', '', 'image')
    const rect = bboxNormToPx(l.bbox, w, h)
    const rootPt = role === 'tail' ? arrPt(A.tailRoot, w, h)
      : role === 'ahoge' ? arrPt(A.ahoge, w, h)
      : role === 'ear_l' ? landmarks.earL
      : role === 'ear_r' ? landmarks.earR
      : undefined
    layers.push({
      id, name: label, role, sourcePath: found.path, blob: found.blob,
      zIndex: i,
      rect,
      // These PNGs are full-canvas with a bbox hint; geometry.ts checks actual size and tight-crops
      pivot: rootPt,
      swingHint: isSwingingRole(role) ? { root: rootPt, strength: 1 } : undefined,
    })
  }

  return {
    format: 'fanhhh',
    sourceLabel: 'Part manifest with anchors (rig_manifest.json)',
    name: (typeof raw.name === 'string' && raw.name.trim()) || nameHint,
    canvas: [w, h],
    lrConvention: 'image',
    meta: { generator: { name: 'livliv-rig-manifest-import' } },
    landmarks,
    layers,
    warnings,
  }
}

/** Parse a `rig_config.json` (layer ids with part PNGs in `parts/`). */
export async function parseVitasid(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  const w = Math.round(num(raw.width) ?? 832)
  const h = Math.round(num(raw.height) ?? 1248)
  const landmarks: RigIRLandmarks = {}
  landmarks.headPivot = arrPt(raw.headPivot, w, h)
  landmarks.neckPivot = arrPt(raw.neckBase, w, h)

  const eyeFrom = (v: unknown): RectPx | undefined => {
    if (!v || typeof v !== 'object') return undefined
    const o = v as Record<string, unknown>
    const cx = num(o.cx), cy = num(o.cy), rx = num(o.rx) ?? 30, ry = num(o.ry) ?? 15
    return cx !== undefined && cy !== undefined ? { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 } : undefined
  }
  landmarks.eyeL = eyeFrom(raw.eyeLeft)
  landmarks.eyeR = eyeFrom(raw.eyeRight)
  landmarks.mouth = eyeFrom(raw.mouth)
  const bL = raw.browLeft && typeof raw.browLeft === 'object' ? (raw.browLeft as Record<string, unknown>) : undefined
  const bR = raw.browRight && typeof raw.browRight === 'object' ? (raw.browRight as Record<string, unknown>) : undefined
  if (bL && num(bL.cx) !== undefined && num(bL.cy) !== undefined) {
    landmarks.browL = { x: (bL.cx as number) - 32, y: (bL.cy as number) - 10, w: 64, h: 20 }
  }
  if (bR && num(bR.cx) !== undefined && num(bR.cy) !== undefined) {
    landmarks.browR = { x: (bR.cx as number) - 32, y: (bR.cy as number) - 10, w: 64, h: 20 }
  }
  const bustL = raw.bustLeft && typeof raw.bustLeft === 'object' ? (raw.bustLeft as Record<string, unknown>) : undefined
  const bustR = raw.bustRight && typeof raw.bustRight === 'object' ? (raw.bustRight as Record<string, unknown>) : undefined
  if (bustL && bustR && num(bustL.cx) !== undefined && num(bustR.cx) !== undefined && num(bustL.cy) !== undefined) {
    const cx = ((bustL.cx as number) + (bustR.cx as number)) / 2
    const cy = bustL.cy as number
    const rx = Math.abs((bustR.cx as number) - (bustL.cx as number)) * 0.75
    landmarks.chest = { cx, cy, rx, ry: rx * 0.5 }
  }

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : []
  const seenIds = new Set<string>()
  for (let i = 0; i < rawLayers.length; i++) {
    const entry = rawLayers[i]
    const id = typeof entry === 'string' ? entry : (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).id === 'string' ? (entry as Record<string, unknown>).id as string : `layer_${i}`)
    seenIds.add(id)
    const found = resolveAsset(files, `parts/${id}.png`, baseDir)
      ?? resolveAsset(files, `${id}.png`, baseDir)
      ?? resolveAsset(files, `parts/${id}.webp`, baseDir)
    if (!found) { warnings.push(`Missing layer "${id}"`); continue }
    const role = classifySemanticRole(id, id, '', '', 'image')
    const pivot = role === 'twintail_l' ? arrPt(raw.braidLeftPivot, w, h)
      : role === 'twintail_r' ? arrPt(raw.braidRightPivot, w, h)
      : undefined
    layers.push({
      id, name: id, role, sourcePath: found.path, blob: found.blob,
      zIndex: i,
      fullCanvas: true,
      pivot,
      swingHint: isSwingingRole(role) ? { root: pivot, strength: 1 } : undefined,
    })
  }
  // Closed-eye / alternate mouth sidecar PNGs may sit in `parts/` without being listed in `rig_config.json.layers`
  const eyeZ = layers.find((l) => l.role === 'eye_l_lashes' || l.role === 'eye_l_sclera')?.zIndex ?? layers.length
  for (const sidecar of ['eye_closed_left', 'eye_closed_right', 'mouth_open'] as const) {
    if (seenIds.has(sidecar)) continue
    const found = resolveAsset(files, `parts/${sidecar}.png`, baseDir) ?? resolveAsset(files, `${sidecar}.png`, baseDir)
    if (!found) continue
    layers.push({
      id: sidecar,
      name: sidecar,
      role: classifySemanticRole(sidecar, sidecar, '', '', 'image'),
      sourcePath: found.path,
      blob: found.blob,
      zIndex: sidecar.startsWith('eye_') ? eyeZ + 0.5 : layers.length,
      fullCanvas: true,
    })
  }

  return {
    format: 'vitasid',
    sourceLabel: 'Part list (rig_config.json)',
    name: nameHint,
    canvas: [w, h],
    lrConvention: 'image',
    meta: { generator: { name: 'livliv-rig-config-import' } },
    landmarks,
    layers,
    warnings,
  }
}

/** Safely parse `window.DEFAULT_MODEL = { ... };` from a `model.js` descriptor without eval(). */
export function extractJsObjectLiteral(src: string, marker = 'DEFAULT_MODEL'): Record<string, unknown> | null {
  const idx = src.indexOf(marker)
  if (idx < 0) return null
  const eq = src.indexOf('=', idx)
  if (eq < 0) return null
  const start = src.indexOf('{', eq)
  if (start < 0) return null

  // Walk balanced braces respecting single/double quoted strings and // or /* */ comments
  let depth = 0, i = start, inStr = '', esc = false
  let end = -1
  while (i < src.length) {
    const ch = src[i], nxt = src[i + 1]
    if (inStr) {
      if (esc) { esc = false; i++; continue }
      if (ch === '\\') { esc = true; i++; continue }
      if (ch === inStr) inStr = ''
      i++; continue
    }
    if (ch === '/' && nxt === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (ch === '/' && nxt === '*') { i += 2; while (i < src.length - 1 && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue }
    if (ch === '"' || ch === "'") { inStr = ch; i++; continue }
    if (ch === '{') depth++
    else if (ch === '}') { depth--; if (depth === 0) { end = i; break } }
    i++
  }
  if (end < 0) return null

  // Convert JS object literal snippet into strict JSON
  let out = ''
  inStr = ''; esc = false
  for (let p = start; p <= end; p++) {
    const ch = src[p], nxt = src[p + 1]
    if (inStr) {
      if (esc) { out += '\\' + ch; esc = false; continue }
      if (ch === '\\') { esc = true; continue }
      if (ch === inStr) { out += '"'; inStr = ''; continue }
      if (ch === '"' && inStr === "'") { out += '\\"'; continue }
      out += ch
      continue
    }
    if (ch === '/' && nxt === '/') { while (p <= end && src[p] !== '\n') p++; out += '\n'; continue }
    if (ch === '/' && nxt === '*') { p += 2; while (p <= end - 1 && !(src[p] === '*' && src[p + 1] === '/')) p++; p++; continue }
    if (ch === "'" || ch === '"') { inStr = ch; out += '"'; continue }
    out += ch
  }
  // Quote unquoted identifier keys and strip trailing commas
  const jsonText = out
    .replace(/([{,]\s*)([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g, '$1"$2":')
    .replace(/,\s*([}\]])/g, '$1')
  try {
    const parsed = JSON.parse(jsonText)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Parse a `model.js` descriptor (or its JSON representation) with crop & affine placement. */
export async function parseKumi(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  const ref = (raw.reference && typeof raw.reference === 'object' ? raw.reference : {}) as Record<string, unknown>
  const w = Math.round(num(ref.w) ?? 1086)
  const h = Math.round(num(ref.h) ?? 1448)
  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : []

  // Map from layer id -> transform helper so rig landmarks in layer-pixel coords map to canvas pixels!
  const layerXform = new Map<string, AffinePlacement>()

  for (let i = 0; i < rawLayers.length; i++) {
    const l = rawLayers[i] as Record<string, unknown>
    if (!l || typeof l !== 'object') continue
    const id = typeof l.id === 'string' ? l.id : `layer_${i}`
    const label = typeof l.name === 'string' ? l.name : id
    const srcRef = typeof l.src === 'string' ? l.src : `${id}.png`
    const found = resolveAsset(files, srcRef, baseDir)
    if (!found) { warnings.push(`Missing layer "${id}" (${srcRef})`); continue }
    const bone = typeof l.bone === 'string' ? l.bone : ''
    const role = classifySemanticRole(id, label, '', bone === 'head' ? 'head' : 'body', 'image')
    let crop: SourceCrop | undefined
    if (Array.isArray(l.crop) && l.crop.length === 4) {
      const [x0, y0, x1, y1] = l.crop.map((v) => num(v) ?? 0)
      if (x1 > x0 && y1 > y0) crop = { unit: 'px', x0, y0, x1, y1 }
    }
    let affine: AffinePlacement | undefined
    const s = num(l.s) ?? 1
    const r = num(l.r) ?? 0
    const a = Array.isArray(l.a) && l.a.length >= 2 ? { x: num(l.a[0]) ?? 0, y: num(l.a[1]) ?? 0 } : undefined
    const p = Array.isArray(l.p) && l.p.length >= 2 ? { x: num(l.p[0]) ?? 0, y: num(l.p[1]) ?? 0 } : undefined
    if (a && p) {
      // If cropped, anchor is in original uncropped image coords -> adjust by crop origin after crop!
      affine = {
        scale: s,
        rotation: r,
        anchor: crop ? { x: a.x - crop.x0, y: a.y - crop.y0 } : a,
        position: p,
      }
      layerXform.set(id, { scale: s, rotation: r, anchor: a, position: p })
    }
    layers.push({
      id, name: label, role, sourceGroup: bone || undefined, sourcePath: found.path, blob: found.blob,
      zIndex: i,
      crop,
      affine,
      swingHint: isSwingingRole(role) ? { strength: 1 } : undefined,
    })
  }

  const mapPt = (layerId: string, ptArr: unknown): PointPx | undefined => {
    if (!Array.isArray(ptArr) || ptArr.length < 2) return undefined
    const lx = num(ptArr[0]), ly = num(ptArr[1])
    if (lx === undefined || ly === undefined) return undefined
    const xf = layerXform.get(layerId)
    if (!xf) return { x: lx, y: ly }
    const dx = (lx - xf.anchor.x) * xf.scale, dy = (ly - xf.anchor.y) * xf.scale
    const c = Math.cos(xf.rotation), s = Math.sin(xf.rotation)
    return { x: xf.position.x + dx * c - dy * s, y: xf.position.y + dx * s + dy * c }
  }

  const landmarks: RigIRLandmarks = {}
  const rig = (raw.rig && typeof raw.rig === 'object' ? raw.rig : {}) as Record<string, unknown>
  if (rig.neck && typeof rig.neck === 'object') {
    const nk = rig.neck as Record<string, unknown>
    landmarks.neckPivot = mapPt(typeof nk.layer === 'string' ? nk.layer : 'head', nk.pt)
  }
  if (rig.waist && typeof rig.waist === 'object') {
    const ws = rig.waist as Record<string, unknown>
    const wp = mapPt(typeof ws.layer === 'string' ? ws.layer : 'legs', ws.pt)
    if (wp) landmarks.hipY = wp.y
  }
  if (rig.head && typeof rig.head === 'object') {
    const hd = rig.head as Record<string, unknown>
    const xf = layerXform.get('head')
    const sc = xf?.scale ?? 1
    if (hd.sphere && typeof hd.sphere === 'object') {
      const sp = hd.sphere as Record<string, unknown>
      landmarks.headCenter = mapPt('head', sp.c)
      if (Array.isArray(sp.r) && sp.r.length >= 2) {
        landmarks.faceRadius = { rx: (num(sp.r[0]) ?? 120) * sc, ry: (num(sp.r[1]) ?? 140) * sc }
      }
    }
    const mapEye = (v: unknown): RectPx | undefined => {
      if (!v || typeof v !== 'object') return undefined
      const eo = v as Record<string, unknown>
      const c = mapPt('head', eo.c)
      const r = Array.isArray(eo.r) && eo.r.length >= 2 ? [num(eo.r[0]) ?? 40, num(eo.r[1]) ?? 24] : [40, 24]
      return c ? { x: c.x - r[0] * sc, y: c.y - r[1] * sc, w: r[0] * 2 * sc, h: r[1] * 2 * sc } : undefined
    }
    landmarks.eyeL = mapEye(hd.eyeL)
    landmarks.eyeR = mapEye(hd.eyeR)
    landmarks.mouth = mapEye(hd.mouth)
  }

  return {
    format: 'kumi',
    sourceLabel: 'Model descriptor (model.js)',
    name: nameHint,
    canvas: [w, h],
    lrConvention: 'image',
    meta: { generator: { name: 'livliv-model-js-import' } },
    landmarks,
    layers,
    warnings,
  }
}

/** Parse a `project.json` layer list (`layers[]` with `image`, `bbox`, `pin`). */
export async function parseJeff(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  const w = Math.round(num(raw.width) ?? 1344)
  const h = Math.round(num(raw.height) ?? 756)
  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : []
  for (let i = 0; i < rawLayers.length; i++) {
    const l = rawLayers[i] as Record<string, unknown>
    if (!l || typeof l !== 'object') continue
    const id = typeof l.id === 'string' ? l.id : `layer_${i}`
    const label = typeof l.label === 'string' ? l.label : id
    const ref = typeof l.image === 'string' ? l.image : `layers/${id}.png`
    const found = resolveAsset(files, ref, baseDir)
    if (!found) { warnings.push(`Missing layer "${id}" (${ref})`); continue }
    const role = classifySemanticRole(id, label, typeof l.role === 'string' ? l.role : '', '', 'image')
    const rect = bboxNormToPx(l.bbox, w, h)
    const pin = l.pin && typeof l.pin === 'object' ? (l.pin as Record<string, unknown>) : undefined
    const root = pin && num(pin.x0) !== undefined && num(pin.y0) !== undefined
      ? { x: (pin.x0 as number) * w, y: (pin.y0 as number) * h } : undefined
    layers.push({
      id, name: label, role, sourcePath: found.path, blob: found.blob,
      zIndex: i,
      rect,
      pivot: root,
      depthHint: num(l.zDepth),
      visible: l.visible === false ? false : true,
      opacity: num(l.opacity) ?? 1,
      blendMode: typeof l.blendMode === 'string' ? l.blendMode : undefined,
      swingHint: isSwingingRole(role) ? { root, strength: 1 } : undefined,
    })
  }
  return {
    format: 'jeff',
    sourceLabel: 'Layer list (project.json)',
    name: (typeof raw.name === 'string' && raw.name.trim()) || nameHint,
    canvas: [w, h],
    lrConvention: 'image',
    meta: { generator: { name: 'livliv-project-json-import' } },
    landmarks: {},
    layers,
    warnings,
  }
}
