// Parser for part rigs with landmarks: `komarig/v1` / `komarig-history/v1`, dotted `mixel.<kind>.rig.v1` schemas (with
// wardrobe slots), and `zero-sdk-<kind>-rig/v1` schemas (crop regions, masks).
import { LivLivError } from '../../errors'
import { readJson } from '../budget'
import { checkPartLists, dirOf, resolveAsset } from '../detect'
import { classifySemanticRole, isSwingingRole } from '../semantics'
import type { ExternalFormatId, PointPx, RectPx, RigIR, RigIRLandmarks, RigIRLayer, SourceCrop } from '../types'

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

function ptNormOrPx(v: unknown, w: number, h: number): PointPx | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const x = num(o.x), y = num(o.y)
  if (x === undefined || y === undefined) return undefined
  return Math.abs(x) <= 2 && Math.abs(y) <= 2 ? { x: x * w, y: y * h } : { x, y }
}

function centerRect(v: unknown, w: number, h: number): RectPx | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const x = num(o.x), y = num(o.y), rw = num(o.w), rh = num(o.h)
  if (x === undefined || y === undefined || rw === undefined) return undefined
  const hVal = rh ?? rw * 0.35
  const norm = Math.abs(x) <= 2 && Math.abs(y) <= 2 && Math.abs(rw) <= 2 && Math.abs(hVal) <= 2
  const pxW = norm ? rw * w : rw
  const pxH = norm ? hVal * h : hVal
  const pxX = norm ? x * w : x
  const pxY = norm ? y * h : y
  // In these landmarks, leftEye/rightEye/mouth (x, y) is the center
  return { x: pxX - pxW / 2, y: pxY - pxH / 2, w: pxW, h: pxH }
}

function boundsRect(v: unknown, w: number, h: number): RectPx | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const x = num(o.x), y = num(o.y), rw = num(o.w), rh = num(o.h)
  if (x === undefined || y === undefined || rw === undefined || rh === undefined || rw <= 0 || rh <= 0) return undefined
  const norm = Math.abs(x) <= 1.05 && Math.abs(y) <= 1.05 && rw <= 1.05 && rh <= 1.05
  return norm ? { x: x * w, y: y * h, w: rw * w, h: rh * h } : { x, y, w: rw, h: rh }
}

function cropRegionFrom(v: unknown): SourceCrop | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const x0 = num(o.xMin) ?? 0
  const x1 = num(o.xMax) ?? 1
  const y0 = num(o.yMin) ?? 0
  const y1 = num(o.yMax) ?? 1
  if (x0 <= 0 && y0 <= 0 && x1 >= 1 && y1 >= 1) return undefined
  if (x1 <= x0 || y1 <= y0) return undefined
  return { unit: 'norm', x0, y0, x1, y1 }
}

/** Parse a `komarig/v1` / `komarig-history/v1`, `mixel.<kind>.rig.v1` or `zero-sdk-<kind>-rig/v1` part rig. */
export async function parseKomaMixelOrZeroSdk(
  raw: Record<string, unknown>,
  files: Map<string, Blob>,
  baseDir: string,
  nameHint: string,
  format: Extract<ExternalFormatId, 'komarig' | 'mixel' | 'zerosdk'>,
): Promise<RigIR> {
  // Handle a history backup (`komarig-history/v1`): descend into first model folder
  if (raw.schema === 'komarig-history/v1' && Array.isArray(raw.models) && raw.models.length > 0) {
    const first = raw.models[0] as Record<string, unknown>
    const folder = typeof first.folder === 'string' ? first.folder.replace(/\/?$/, '/') : ''
    const subRef = resolveAsset(files, `${folder}rig.model.json`, baseDir)
    if (subRef) {
      const subJson = await readJson(subRef.blob, undefined, subRef.path)
      // one level only: a backup that names another backup (or itself) is refused
      if (subJson.schema === 'komarig-history/v1') throw new LivLivError('invalid', 'LivLiv import: a history backup points at another history backup')
      checkPartLists(subJson)
      return parseKomaMixelOrZeroSdk(subJson, files, dirOf(subRef.path), typeof first.name === 'string' ? first.name : nameHint, 'komarig')
    }
  }

  // Unwrap the v1 envelope `{ schema: 'komarig/v1', model: { width, height, landmarks, parts } }`
  const doc = (raw.model && typeof raw.model === 'object' && !Array.isArray(raw.model)
    ? raw.model
    : raw) as Record<string, unknown>

  const w = num(doc.width) ?? num(raw.width) ?? 1024
  const h = num(doc.height) ?? num(raw.height) ?? 1024
  const name = (typeof doc.name === 'string' && doc.name.trim())
    || (typeof raw.name === 'string' && raw.name.trim())
    || nameHint
  const lm = (doc.landmarks && typeof doc.landmarks === 'object' ? doc.landmarks : {}) as Record<string, unknown>
  const landmarks: RigIRLandmarks = {}

  landmarks.headPivot = ptNormOrPx(lm.headPivot, w, h)
  landmarks.headCenter = ptNormOrPx(lm.headCenter, w, h)
  if (lm.faceRadius && typeof lm.faceRadius === 'object') {
    const fr = lm.faceRadius as Record<string, unknown>
    const rx = num(fr.rx), ry = num(fr.ry)
    if (rx !== undefined && ry !== undefined) {
      landmarks.faceRadius = { rx: rx <= 1 ? rx * w : rx, ry: ry <= 1 ? ry * h : ry }
    }
  }
  const eL = centerRect(lm.leftEye, w, h)
  const eR = centerRect(lm.rightEye, w, h)
  if (eL && eR) {
    const cl = eL.x + eL.w / 2, cr = eR.x + eR.w / 2
    landmarks.eyeL = cl <= cr ? eL : eR
    landmarks.eyeR = cl <= cr ? eR : eL
  } else if (eL) landmarks.eyeL = eL
  else if (eR) landmarks.eyeR = eR

  landmarks.mouth = centerRect(lm.mouth, w, h)
  landmarks.browL = centerRect(lm.leftBrow, w, h)
  landmarks.browR = centerRect(lm.rightBrow, w, h)
  landmarks.cheekL = ptNormOrPx(lm.leftCheek, w, h)
  landmarks.cheekR = ptNormOrPx(lm.rightCheek, w, h)
  const bangs = ptNormOrPx(lm.bangsRoot, w, h)
  if (bangs) landmarks.hairRootY = bangs.y
  const bust = centerRect(lm.bustCenter, w, h)
  if (bust) landmarks.chest = { cx: bust.x + bust.w / 2, cy: bust.y + bust.h / 2, rx: bust.w / 2, ry: bust.h / 2 }
  if (num(doc.eyeSplitX) !== undefined) {
    const sx = num(doc.eyeSplitX)!
    landmarks.eyeSplitX = sx <= 2 ? sx * w : sx
  }

  // Optional wardrobe toggles (`wardrobe.slots`)
  const wardrobeByPart = new Map<string, { toggle: string; group?: string; defaultOn: boolean }>()
  const rawWardrobe = doc.wardrobe ?? raw.wardrobe
  if (rawWardrobe && typeof rawWardrobe === 'object') {
    const wd = rawWardrobe as Record<string, unknown>
    const slots = Array.isArray(wd.slots) ? wd.slots : []
    for (const s of slots) {
      if (!s || typeof s !== 'object') continue
      const so = s as Record<string, unknown>
      const groupId = typeof so.id === 'string' ? so.id : undefined
      const options = Array.isArray(so.options) ? so.options : []
      const defOpt = typeof so.defaultOptionId === 'string' ? so.defaultOptionId : undefined
      for (const opt of options) {
        if (!opt || typeof opt !== 'object') continue
        const oo = opt as Record<string, unknown>
        const optId = typeof oo.id === 'string' ? oo.id : ''
        const partIds = Array.isArray(oo.partIds) ? oo.partIds : []
        for (const pid of partIds) {
          if (typeof pid === 'string' && optId) {
            wardrobeByPart.set(pid, { toggle: `${groupId || 'slot'}_${optId}`, group: groupId, defaultOn: defOpt ? optId === defOpt : true })
          }
        }
      }
    }
  }

  const warnings: string[] = []
  const layers: RigIRLayer[] = []
  const rawParts = Array.isArray(doc.parts) ? doc.parts : Array.isArray(raw.parts) ? raw.parts : []
  const roleToId = new Map<string, string>()

  for (let i = 0; i < rawParts.length; i++) {
    const p = rawParts[i] as Record<string, unknown>
    if (!p || typeof p !== 'object') continue
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `part_${i}`
    const explicitRole = typeof p.role === 'string' ? p.role : ''
    if (explicitRole && !roleToId.has(explicitRole)) roleToId.set(explicitRole, id)
  }

  for (let i = 0; i < rawParts.length; i++) {
    const p = rawParts[i] as Record<string, unknown>
    if (!p || typeof p !== 'object') continue
    const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `part_${i}`
    const label = (typeof p.name === 'string' && p.name) || id
    const explicitRole = typeof p.role === 'string' ? p.role : ''
    const ref = (typeof p.file === 'string' && p.file)
      || (typeof p.imageUrl === 'string' && p.imageUrl)
      || (typeof p.src === 'string' && p.src)
      || `parts/${id}.png`
    const found = resolveAsset(files, ref, baseDir)
    if (!found) {
      warnings.push(`Missing part image for "${id}" (${ref})`)
      continue
    }
    const sourceGroup = typeof p.group === 'string' ? p.group : typeof p.physicsGroup === 'string' ? p.physicsGroup : undefined
    const role = classifySemanticRole(id, label, explicitRole, sourceGroup, 'image')
    const crop = cropRegionFrom(p.cropRegion)
    const bounds = boundsRect(p.bounds, w, h)
    const pivot = ptNormOrPx(p.pivot, w, h)
    const zIndex = num(p.zIndex) ?? i
    const depthHint = num(p.depth)
    const physicsWeight = num(p.physicsWeight)
    const clipBy = typeof p.clipBy === 'string'
      ? p.clipBy
      : typeof p.maskRole === 'string'
        ? roleToId.get(p.maskRole)
        : undefined
    const wInfo = wardrobeByPart.get(id)

    layers.push({
      id,
      name: label,
      role,
      sourceGroup,
      sourcePath: found.path,
      blob: found.blob,
      zIndex,
      // These parts are usually full-canvas PNGs even when `bounds` gives non-empty sub-region;
      // geometry.ts checks decoded dimensions against canvasW/H and auto-crops accurately.
      rect: crop ? undefined : bounds,
      crop,
      pivot,
      depthHint,
      clipBy,
      visible: p.visible === false ? false : true,
      opacity: num(p.opacity) ?? 1,
      toggle: wInfo?.toggle,
      toggleGroup: wInfo?.group,
      toggleDefault: wInfo?.defaultOn,
      swingHint: (isSwingingRole(role) || (physicsWeight !== undefined && physicsWeight >= 0.45 && role !== 'front_hair' && role !== 'back_hair'))
        ? { root: pivot, strength: physicsWeight ?? 1 }
        : undefined,
    })
  }

  return {
    format,
    sourceLabel: format === 'komarig' ? 'Part rig (komarig/v1)' : format === 'mixel' ? 'Part rig with wardrobe (rig.v1)' : 'Part rig with crop regions (rig/v1)',
    name,
    canvas: [Math.round(w), Math.round(h)],
    lrConvention: 'image',
    meta: {
      generator: { name: typeof raw.generator === 'string' ? raw.generator : `${format}-import` },
    },
    landmarks,
    layers,
    warnings,
  }
}
