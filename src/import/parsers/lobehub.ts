// Parsers for `<tool>/parts@1` manifests, `.mbtk` packages (`format: "mabataki"`), and `format: "kirie-model"` manifests.
import { resolveAsset } from '../detect'
import { classifySemanticRole, isSwingingRole } from '../semantics'
import type { PointPx, RectPx, RigIR, RigIRLandmarks, RigIRLayer } from '../types'

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function rectObj(v: unknown): RectPx | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const x = num(o.x), y = num(o.y), w = num(o.w), h = num(o.h)
  return x !== undefined && y !== undefined && w !== undefined && h !== undefined && w > 0 && h > 0 ? { x, y, w, h } : undefined
}

function rectArr(v: unknown): RectPx | undefined {
  if (!Array.isArray(v) || v.length < 4) return undefined
  const [x, y, w, h] = v.map(num)
  return x !== undefined && y !== undefined && w !== undefined && h !== undefined && w > 0 && h > 0 ? { x, y, w, h } : undefined
}

function pt(v: unknown): PointPx | undefined {
  if (Array.isArray(v) && v.length >= 2 && num(v[0]) !== undefined && num(v[1]) !== undefined) {
    return { x: v[0] as number, y: v[1] as number }
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    const x = num(o.x), y = num(o.y)
    if (x !== undefined && y !== undefined) return { x, y }
  }
  return undefined
}

/** Parse a `<tool>/parts@1` manifest (cropped part PNGs placed at x, y). */
export async function parseLobeHub(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  const cv = (raw.canvas && typeof raw.canvas === 'object' ? raw.canvas : {}) as Record<string, unknown>
  const w = num(cv.width) ?? 1024
  const h = num(cv.height) ?? 1024
  const layout = (raw.layout && typeof raw.layout === 'object' ? raw.layout : {}) as Record<string, unknown>
  const landmarks: RigIRLandmarks = {}
  landmarks.faceBox = rectObj(layout.face)
  const eL = rectObj(layout.eyeL)
  const eR = rectObj(layout.eyeR)
  if (eL && eR) {
    landmarks.eyeL = eL.x <= eR.x ? eL : eR
    landmarks.eyeR = eL.x <= eR.x ? eR : eL
  } else if (eL) landmarks.eyeL = eL
  else if (eR) landmarks.eyeR = eR
  landmarks.mouth = rectObj(layout.mouth)
  const neckY = num(layout.neckY)
  const axisX = num(layout.axisX)
  if (neckY !== undefined) landmarks.neckPivot = { x: axisX ?? w / 2, y: neckY }

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawParts = Array.isArray(raw.parts) ? raw.parts : []

  for (let i = 0; i < rawParts.length; i++) {
    const p = rawParts[i] as Record<string, unknown>
    if (!p || typeof p !== 'object') continue
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `part_${i}`
    const label = (typeof p.name === 'string' && p.name) || (typeof p.nameZh === 'string' && p.nameZh) || id
    const ref = typeof p.file === 'string' ? p.file : `${id}.png`
    const found = resolveAsset(files, ref, baseDir)
    if (!found) {
      warnings.push(`Missing part image for "${id}" (${ref})`)
      continue
    }
    const sourceGroup = typeof p.group === 'string' ? p.group : undefined
    const role = classifySemanticRole(id, label, '', sourceGroup, 'image')
    const x = num(p.x) ?? 0
    const y = num(p.y) ?? 0
    const pw = num(p.w)
    const ph = num(p.h)
    const pivot = pt(p.pivot)
    const zIndex = num(p.z) ?? i

    layers.push({
      id,
      name: label,
      role,
      sourceGroup,
      sourcePath: found.path,
      blob: found.blob,
      zIndex,
      // Cropped PNGs positioned at (x, y); w/h filled from actual decoded image dimensions in geometry.ts
      rect: { x, y, w: pw ?? 0, h: ph ?? 0 },
      pivot,
      swingHint: isSwingingRole(role) ? { root: pivot, strength: 1 } : undefined,
    })
  }

  return {
    format: 'lobehub',
    sourceLabel: 'Part manifest (parts@1)',
    name: (typeof raw.name === 'string' && raw.name.trim()) || nameHint,
    canvas: [Math.round(w), Math.round(h)],
    lrConvention: 'image',
    meta: { generator: { name: 'livliv-parts-manifest-import' } },
    landmarks,
    layers,
    warnings,
  }
}

/** Parse an `.mbtk` package (`format: "mabataki"`). */
export async function parseMabataki(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  const w = num(raw.width) ?? 1024
  const h = num(raw.height) ?? 1024
  const name = (typeof raw.name === 'string' && raw.name.trim()) || nameHint
  const images = (raw.images && typeof raw.images === 'object' ? raw.images : {}) as Record<string, string>
  const rig = (raw.rig && typeof raw.rig === 'object' ? raw.rig : {}) as Record<string, unknown>

  const landmarks: RigIRLandmarks = {}
  landmarks.neckPivot = pt(rig.neck)
  landmarks.headCenter = pt(rig.faceCenter)
  const fr = pt(rig.faceRadius)
  if (fr) landmarks.faceRadius = { rx: fr.x, ry: fr.y }
  const hip = pt(rig.hip)
  if (hip) landmarks.hipY = hip.y

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : []

  for (let i = 0; i < rawLayers.length; i++) {
    const l = rawLayers[i] as Record<string, unknown>
    if (!l || typeof l !== 'object') continue
    const id = typeof l.id === 'string' ? l.id : `layer_${i}`
    const label = typeof l.name === 'string' ? l.name : id
    const imgKey = typeof l.image === 'string' ? l.image : id
    const ref = images[imgKey] || `images/${imgKey}.png`
    const found = resolveAsset(files, ref, baseDir)
    if (!found) {
      warnings.push(`Missing part image for "${id}" (${ref})`)
      continue
    }
    const mbRole = typeof l.role === 'string' ? l.role : ''
    const side = l.side === 'L' || l.side === 'R' ? l.side : ''
    let mapped = ''
    if (mbRole === 'eye') mapped = side ? `eye_${side.toLowerCase()}` : 'eye_both'
    else if (mbRole === 'eyeClosed') mapped = side ? `eye_${side.toLowerCase()}_closed` : 'eye_closed_both'
    else if (mbRole === 'eyeMask') mapped = side ? `eye_${side.toLowerCase()}_sclera` : 'eye_l_sclera'
    else if (mbRole === 'iris') mapped = side ? `eye_${side.toLowerCase()}_iris` : 'eye_l_iris'
    else if (mbRole === 'mouth') mapped = 'mouth_closed'
    else if (mbRole === 'mouthHalf') mapped = 'mouth_half'
    else if (mbRole === 'mouthOpen') mapped = 'mouth_open'
    else if (mbRole === 'hairBack') mapped = 'back_hair'
    else if (mbRole === 'hairFront') mapped = 'front_hair'
    else if (mbRole === 'hairAcc') mapped = 'headwear'
    else if (mbRole === 'expression') mapped = 'expression'
    else mapped = side ? `${mbRole}_${side.toLowerCase()}` : mbRole

    const role = classifySemanticRole(id, label, mapped, typeof l.group === 'string' ? l.group : '', 'image')
    const rect = rectObj(l.rect)
    const clump = l.clump && typeof l.clump === 'object' ? (l.clump as Record<string, unknown>) : undefined
    const swing = l.swing && typeof l.swing === 'object' ? (l.swing as Record<string, unknown>) : undefined

    layers.push({
      id,
      name: label,
      role,
      sourceGroup: typeof l.group === 'string' ? l.group : undefined,
      sourcePath: found.path,
      blob: found.blob,
      zIndex: i,
      rect,
      depthHint: num(l.depth),
      visible: l.visible === false ? false : true,
      opacity: num(l.opacity) ?? 1,
      expression: typeof l.expression === 'string' ? l.expression : undefined,
      swingHint: clump
        ? { root: pt(clump.root), tip: pt(clump.tip), strength: 1 }
        : swing
          ? { root: pt(swing.root), strength: 1 }
          : undefined,
    })
  }

  return {
    format: 'mabataki',
    sourceLabel: 'Part package (.mbtk)',
    name,
    canvas: [Math.round(w), Math.round(h)],
    lrConvention: 'image',
    meta: { generator: { name: 'livliv-mbtk-import' } },
    landmarks,
    layers,
    warnings,
  }
}

/** Parse a `format: "kirie-model"` manifest. */
export async function parseKirie(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
): Promise<RigIR> {
  const cv = (raw.canvas && typeof raw.canvas === 'object' ? raw.canvas : {}) as Record<string, unknown>
  const w = num(cv.width) ?? 1024
  const h = num(cv.height) ?? 1024
  const kp = (raw.keypoints && typeof raw.keypoints === 'object' ? raw.keypoints : {}) as Record<string, unknown>

  const landmarks: RigIRLandmarks = {}
  landmarks.headPivot = pt(kp.head_pivot)
  landmarks.neckPivot = pt(kp.neck_base)
  if (Array.isArray(raw.headBox) && raw.headBox.length === 4) {
    const [x0, y0, x1, y1] = raw.headBox.map((v) => num(v) ?? 0)
    if (x1 > x0 && y1 > y0) landmarks.faceBox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }
  const eA = pt(kp.eye_left_center), eB = pt(kp.eye_right_center)
  if (eA && eB) {
    const ew = w * 0.08, eh = h * 0.04
    const l = eA.x <= eB.x ? eA : eB
    const r = eA.x <= eB.x ? eB : eA
    landmarks.eyeL = { x: l.x - ew / 2, y: l.y - eh / 2, w: ew, h: eh }
    landmarks.eyeR = { x: r.x - ew / 2, y: r.y - eh / 2, w: ew, h: eh }
  }
  const mp = pt(kp.mouth_center)
  if (mp) landmarks.mouth = { x: mp.x - w * 0.04, y: mp.y - h * 0.015, w: w * 0.08, h: h * 0.03 }
  const cp = pt(kp.chest_center)
  if (cp) landmarks.chest = { cx: cp.x, cy: cp.y, rx: w * 0.14, ry: h * 0.07 }

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawParts = Array.isArray(raw.parts) ? raw.parts : []

  for (let i = 0; i < rawParts.length; i++) {
    const p = rawParts[i] as Record<string, unknown>
    if (!p || typeof p !== 'object') continue
    const id = typeof p.id === 'string' ? p.id : `part_${i}`
    const ref = typeof p.file === 'string' ? p.file : `parts/${id}.png`
    const found = resolveAsset(files, ref, baseDir)
    if (!found) {
      warnings.push(`Missing part "${id}" (${ref})`)
      continue
    }
    const role = classifySemanticRole(id, id, '', typeof p.group === 'string' ? p.group : '', 'character')
    const rect = rectArr(p.rect)
    const rootKey = `${id}_root`
    layers.push({
      id,
      name: id,
      role,
      sourceGroup: typeof p.group === 'string' ? p.group : undefined,
      sourcePath: found.path,
      blob: found.blob,
      zIndex: num(p.order) ?? i,
      rect,
      depthHint: num(p.depth),
      swingHint: isSwingingRole(role) ? { root: pt(kp[rootKey]), strength: 1 } : undefined,
    })
  }

  return {
    format: 'kirie',
    sourceLabel: 'Part manifest (kirie-model)',
    name: (typeof raw.name === 'string' && raw.name.trim()) || nameHint,
    canvas: [Math.round(w), Math.round(h)],
    lrConvention: 'character',
    meta: { generator: { name: 'livliv-kirie-model-import' } },
    landmarks,
    layers,
    warnings,
  }
}
