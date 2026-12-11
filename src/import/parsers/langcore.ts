// Parser for `rig.json` part lists: with `canvasWidth` / `canvasHeight`, or with `width` / `height` and `landmarks`.
import { resolveAsset } from '../detect'
import { classifySemanticRole, isSwingingRole } from '../semantics'
import type { PointPx, RectPx, RigIR, RigIRLandmarks, RigIRLayer } from '../types'

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function ptFrom(v: unknown, w: number, h: number): PointPx | undefined {
  if (Array.isArray(v) && v.length >= 2 && num(v[0]) !== undefined && num(v[1]) !== undefined) {
    const x = v[0] as number, y = v[1] as number
    return Math.abs(x) <= 2 && Math.abs(y) <= 2 ? { x: x * w, y: y * h } : { x, y }
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    const x = num(o.x), y = num(o.y)
    if (x !== undefined && y !== undefined) {
      return Math.abs(x) <= 2 && Math.abs(y) <= 2 ? { x: x * w, y: y * h } : { x, y }
    }
  }
  return undefined
}

function rectFrom(v: unknown, w: number, h: number): RectPx | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const x = num(o.x), y = num(o.y), rw = num(o.w), rh = num(o.h)
  if (x === undefined || y === undefined || rw === undefined || rh === undefined) return undefined
  // Normalized rect (all values <= 2) vs pixel rect
  if (Math.abs(x) <= 2 && Math.abs(y) <= 2 && Math.abs(rw) <= 2 && Math.abs(rh) <= 2) {
    // Some schemas use (x,y) as center, others as top-left; if x-w/2 >= 0 and w < 0.4 treat as center for landmarks
    return { x: (x - rw / 2) * w, y: (y - rh / 2) * h, w: rw * w, h: rh * h }
  }
  return { x, y, w: rw, h: rh }
}

function boundsPxFrom(v: unknown, w: number, h: number): RectPx | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const x = num(o.x), y = num(o.y), rw = num(o.w), rh = num(o.h)
  if (x === undefined || y === undefined || rw === undefined || rh === undefined || rw <= 0 || rh <= 0) return undefined
  // Layer bounds in these files are top-left pixel coordinates; only scale if strictly normalized
  if (rw <= 1.05 && rh <= 1.05 && x <= 1.05 && y <= 1.05) {
    return { x: x * w, y: y * h, w: rw * w, h: rh * h }
  }
  return { x, y, w: rw, h: rh }
}

/** Parse a `rig.json` part list (`canvasWidth` / `canvasHeight`, or `width` / `height` with `landmarks`) into RigIR. */
export async function parseLangCoreOrReturn7(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
  kind: 'langcore' | 'return7',
): Promise<RigIR> {
  const w = num(raw.canvasWidth) ?? num(raw.width) ?? 1024
  const h = num(raw.canvasHeight) ?? num(raw.height) ?? 1024
  const name = (typeof raw.modelName === 'string' && raw.modelName.trim())
    || (typeof raw.name === 'string' && raw.name.trim())
    || nameHint

  const landmarks: RigIRLandmarks = {}
  const lm = (raw.landmarks && typeof raw.landmarks === 'object' ? raw.landmarks : {}) as Record<string, unknown>

  landmarks.headPivot = ptFrom(raw.headPivot ?? lm.headPivot, w, h)
  landmarks.neckPivot = ptFrom(raw.neckPivot ?? lm.neckPivot, w, h)
  landmarks.headCenter = ptFrom(lm.headCenter, w, h)

  if (lm.faceRadius && typeof lm.faceRadius === 'object') {
    const fr = lm.faceRadius as Record<string, unknown>
    const rx = num(fr.rx), ry = num(fr.ry)
    if (rx !== undefined && ry !== undefined) {
      landmarks.faceRadius = {
        rx: rx <= 1 ? rx * w : rx,
        ry: ry <= 1 ? ry * h : ry,
      }
    }
  }

  // Note: these files use character-left (eyeL on viewer's right, eyeR on viewer's left).
  // Normalize into image-left (smaller x) / image-right (larger x) right here!
  const eyeA = rectFrom(lm.eyeR ?? lm.leftEye, w, h) ?? (() => {
    const p = ptFrom(raw.eyeRCenter, w, h)
    return p ? { x: p.x - w * 0.03, y: p.y - h * 0.015, w: w * 0.06, h: h * 0.03 } : undefined
  })()
  const eyeB = rectFrom(lm.eyeL ?? lm.rightEye, w, h) ?? (() => {
    const p = ptFrom(raw.eyeLCenter, w, h)
    return p ? { x: p.x - w * 0.03, y: p.y - h * 0.015, w: w * 0.06, h: h * 0.03 } : undefined
  })()
  if (eyeA && eyeB) {
    const ca = eyeA.x + eyeA.w / 2, cb = eyeB.x + eyeB.w / 2
    landmarks.eyeL = ca <= cb ? eyeA : eyeB
    landmarks.eyeR = ca <= cb ? eyeB : eyeA
  } else if (eyeA) landmarks.eyeL = eyeA
  else if (eyeB) landmarks.eyeR = eyeB

  const mouthRect = rectFrom(lm.mouth, w, h) ?? (() => {
    const p = ptFrom(raw.mouthCenter, w, h)
    return p ? { x: p.x - w * 0.03, y: p.y - h * 0.01, w: w * 0.06, h: h * 0.02 } : undefined
  })()
  if (mouthRect) landmarks.mouth = mouthRect

  const browA = ptFrom(lm.browR ?? lm.leftBrow, w, h)
  const browB = ptFrom(lm.browL ?? lm.rightBrow, w, h)
  if (browA && browB) {
    const bw = w * 0.06, bh = h * 0.016
    const l = browA.x <= browB.x ? browA : browB
    const r = browA.x <= browB.x ? browB : browA
    landmarks.browL = { x: l.x - bw / 2, y: l.y - bh / 2, w: bw, h: bh }
    landmarks.browR = { x: r.x - bw / 2, y: r.y - bh / 2, w: bw, h: bh }
  }

  const cheekA = ptFrom(lm.cheekR ?? lm.leftCheek, w, h)
  const cheekB = ptFrom(lm.cheekL ?? lm.rightCheek, w, h)
  if (cheekA && cheekB) {
    landmarks.cheekL = cheekA.x <= cheekB.x ? cheekA : cheekB
    landmarks.cheekR = cheekA.x <= cheekB.x ? cheekB : cheekA
  }

  const earA = ptFrom(lm.earR, w, h)
  const earB = ptFrom(lm.earL, w, h)
  if (earA && earB) {
    landmarks.earL = earA.x <= earB.x ? earA : earB
    landmarks.earR = earA.x <= earB.x ? earB : earA
  }

  const bangsRoot = ptFrom(lm.bangsRoot, w, h)
  if (bangsRoot) landmarks.hairRootY = bangsRoot.y

  if (lm.bustCenter && typeof lm.bustCenter === 'object') {
    const b = rectFrom(lm.bustCenter, w, h)
    if (b) landmarks.chest = { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2 }
  }

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawParts = Array.isArray(raw.parts) ? raw.parts : []

  for (let i = 0; i < rawParts.length; i++) {
    const p = rawParts[i] as Record<string, unknown>
    if (!p || typeof p !== 'object') continue
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `part_${i}`
    const label = (typeof p.name === 'string' && p.name) || (typeof p.nameZh === 'string' && p.nameZh) || id
    const ref = (typeof p.src === 'string' && p.src) || (typeof p.imageUrl === 'string' && p.imageUrl) || (typeof p.file === 'string' && p.file) || `parts/${id}.png`
    const found = resolveAsset(files, ref, baseDir)
    if (!found) {
      warnings.push(`Missing part image for "${id}" (${ref})`)
      continue
    }
    const sourceGroup = typeof p.group === 'string' ? p.group : undefined
    const explicitRole = typeof p.role === 'string' ? p.role : ''
    // These files use the character-left naming convention
    const role = classifySemanticRole(id, label, explicitRole, sourceGroup, 'character')
    const bounds = boundsPxFrom(p.bounds, w, h)
    const pivot = ptFrom(p.pivot, w, h)
    const zIndex = num(p.zIndex) ?? i
    const depthHint = num(p.depth)
    const clipBy = typeof p.clipBy === 'string' && p.clipBy.trim() ? p.clipBy.trim() : undefined
    const visible = p.visible === false ? false : true
    const opacity = num(p.opacity) ?? 1
    const fullCanvas = p.fullCanvas === true
    const physicsWeight = num(p.physicsWeight)

    layers.push({
      id,
      name: label,
      role,
      sourceGroup,
      sourcePath: found.path,
      blob: found.blob,
      zIndex,
      rect: fullCanvas ? undefined : bounds,
      fullCanvas,
      pivot,
      depthHint,
      clipBy,
      visible,
      opacity,
      swingHint: (isSwingingRole(role) || (physicsWeight !== undefined && physicsWeight >= 0.45 && role !== 'front_hair' && role !== 'back_hair'))
        ? { root: pivot, strength: physicsWeight ?? 1 }
        : undefined,
    })
  }

  return {
    format: kind,
    sourceLabel: kind === 'langcore' ? 'Part list (rig.json)' : 'Part list with landmarks (rig.json)',
    name,
    canvas: [Math.round(w), Math.round(h)],
    lrConvention: 'character',
    meta: {
      generator: { name: kind === 'langcore' ? 'livliv-rig-json-import' : 'livliv-rig-landmarks-import' },
    },
    landmarks,
    layers,
    warnings,
  }
}
