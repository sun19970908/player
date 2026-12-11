// Universal RigIR -> LivLiv ModelDef v4.3 compiler.
// Produces a strict, readModel()-validated LivLiv v4.3 package (model.json + textures/*.png) with:
// - Geometry-first L/R disambiguation (never trusts inconsistent character-side vs screen-side eye names)
// - Separate sclera + iris + shine + upper/lower lashes (reusing Puppet's native multi-eye_L/R squash)
// - Unified multi-frame viseme mouth (5-vowel, 2-frame, composite cavity/tongue/teeth/lip, or 1-frame)
// - Merged through-bangs brows with brow_lines + brow_style
// - Standard expressions (smile, laugh, shy, starry_eyes, puffed)
// - Format 4.3 toggles (glasses, headwear, wardrobe), swinging rig.chains, and SoftParts cheeks/ears
import { FORMAT, FORMAT_VERSION, readModel } from '../runtime/format'
import type { ChainDef, CheekDef, EarDef, Labels, ModelMeta, PartDef, ToggleDef } from '../runtime/model'
import { PixelBudget } from './budget'
import { browserImageOps } from './browser-ops'
import {
  compositeIntoRect,
  lidFromLashes,
  normalizeLayers,
  openFromLine,
  pairSplitX,
  resizeImage,
  splitImageAtX,
  squashTowardTop,
  upperLipLine,
  withClearRing,
  type NormalizedLayer,
} from './geometry'
import { flipRoleSide, groupAndDepthFor, isSwingingRole } from './semantics'
import type {
  DecodedImage,
  ImportDiagnostic,
  ImportedModel,
  ImportOptions,
  RectPx,
  RigIR,
  SemanticRole,
} from './types'

const STD_LABELS: Record<string, Labels> = {
  smile: { en: 'Smile', zh: '笑', 'zh-Hant': '笑', ja: '笑顔' },
  laugh: { en: 'Laughing', zh: '大笑', 'zh-Hant': '大笑', ja: '大笑い' },
  shy: { en: 'Shy', zh: '害羞', 'zh-Hant': '害羞', ja: '照れ' },
  starry_eyes: { en: 'Starry eyes', zh: '星星眼', 'zh-Hant': '星星眼', ja: 'きらきら目' },
  puffed: { en: 'Puffed cheeks', zh: '鼓脸', 'zh-Hant': '鼓臉', ja: 'ふくれっ面' },
}

const TOGGLE_LABELS: Record<string, Labels> = {
  glasses: { en: 'Glasses', zh: '眼镜', 'zh-Hant': '眼鏡', ja: 'メガネ' },
  headwear: { en: 'Headwear', zh: '头饰', 'zh-Hant': '頭飾', ja: '頭飾り' },
}

function unionRect(rects: RectPx[]): RectPx {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const r of rects) {
    if (r.x < x0) x0 = r.x
    if (r.y < y0) y0 = r.y
    if (r.x + r.w > x1) x1 = r.x + r.w
    if (r.y + r.h > y1) y1 = r.y + r.h
  }
  return { x: Math.floor(x0), y: Math.floor(y0), w: Math.max(1, Math.ceil(x1) - Math.floor(x0)), h: Math.max(1, Math.ceil(y1) - Math.floor(y0)) }
}

function sanitizeId(raw: string, used: Set<string>, fallback = 'layer'): string {
  let id = raw.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+/, '').slice(0, 56)
  if (!/^[A-Za-z]/.test(id)) id = `${fallback}_${id || '0'}`
  let out = id, n = 2
  while (used.has(out)) { out = `${id.slice(0, 52)}_${n++}` }
  used.add(out)
  return out
}

function clampBox(r: RectPx, cw: number, ch: number): RectPx {
  const x = Math.max(0, Math.min(cw - 1, Math.round(r.x)))
  const y = Math.max(0, Math.min(ch - 1, Math.round(r.y)))
  const x1 = Math.max(x + 1, Math.min(cw, Math.round(r.x + r.w)))
  const y1 = Math.max(y + 1, Math.min(ch, Math.round(r.y + r.h)))
  return { x, y, w: x1 - x, h: y1 - y }
}

function compressVertically(img: DecodedImage, factor: number, px: PixelBudget): DecodedImage {
  const nh = Math.max(2, Math.round(img.height * factor))
  const scaled = resizeImage(img, img.width, nh, px)
  const out = px.rgba('make', img.width, img.height)
  const yOff = Math.floor((img.height - nh) / 2)
  out.set(scaled.data, yOff * img.width * 4)
  return { width: img.width, height: img.height, data: out }
}

/** Compile a parsed RigIR into a full, validated LivLiv Format 4.3 package (`ImportedModel`). */
export async function compileRigIR(ir: RigIR, options: ImportOptions = {}): Promise<ImportedModel> {
  return compileWithBudget(ir, options, new PixelBudget(options.imageOps ?? browserImageOps()))
}

/** `compileRigIR` spending the pixels of the import that parsed `ir`. */
export async function compileWithBudget(ir: RigIR, options: ImportOptions, px: PixelBudget): Promise<ImportedModel> {
  const includeBg = options.includeBackground === true
  const enableEffects = options.enableEffects !== false
  const enableSoftParts = options.enableSoftParts !== false
  const enableToggles = options.enableToggles !== false
  const enableChains = options.enableChains !== false

  const diagnostics: ImportDiagnostic[] = ir.warnings.map((w) => ({ level: 'warn', code: 'parser-warning', message: w }))
  const { canvas: [cw, ch], layers: normLayers, fixes } = await normalizeLayers(ir, px, options.signal)

  if (normLayers.length === 0) {
    throw new Error(`LivLiv import: no visible non-empty image layers found in ${ir.sourceLabel}`)
  }

  // Filter out background / explicitly hidden non-expression/non-variant layers
  const keepRolesWhenHidden = new Set<SemanticRole>([
    'eye_l_closed', 'eye_r_closed', 'eye_closed_both', 'eye_l_smile', 'eye_r_smile',
    'eye_l_starry', 'eye_r_starry', 'mouth_open', 'mouth_half', 'mouth_round',
    'mouth_wide', 'mouth_smile', 'mouth_pout', 'mouth_cavity', 'mouth_tongue',
    'mouth_teeth', 'mouth_lip', 'blush', 'expression_overlay',
  ])

  let work: NormalizedLayer[] = normLayers.filter((n) => {
    if (n.layer.role === 'background' && !includeBg) return false
    if (n.layer.visible === false && !keepRolesWhenHidden.has(n.layer.role) && !n.layer.toggle) return false
    return true
  })
  if (work.length === 0) work = normLayers

  // Estimate head horizontal center for geometry-first L/R disambiguation
  const faceLayer = work.find((n) => n.layer.role === 'face')
  const lm = ir.landmarks
  const initialHeadCx = lm.eyeSplitX
    ?? lm.headCenter?.x
    ?? (lm.eyeL && lm.eyeR ? (lm.eyeL.x + lm.eyeL.w / 2 + lm.eyeR.x + lm.eyeR.w / 2) / 2 : undefined)
    ?? (lm.faceBox ? lm.faceBox.x + lm.faceBox.w / 2 : undefined)
    ?? faceLayer?.cx
    ?? cw / 2

  // Step A0: a layer that holds a pair (both eyes' whites, irises or lashes, both brows, both ears) and has no layer for
  // the other side is split where its halves part: the widest band of empty columns near the face's middle, else the
  // face's midline. Each half goes whole to its side; no piece is cut
  {
    const PAIR: Partial<Record<SemanticRole, [SemanticRole, SemanticRole]>> = { brows: ['brow_l', 'brow_r'] }
    for (const [l, r] of [
      ['eye_l', 'eye_r'], ['eye_l_sclera', 'eye_r_sclera'], ['eye_l_iris', 'eye_r_iris'], ['eye_l_shine', 'eye_r_shine'],
      ['eye_l_lashes', 'eye_r_lashes'], ['eye_l_crease', 'eye_r_crease'], ['eye_l_smile', 'eye_r_smile'],
      ['eye_l_starry', 'eye_r_starry'], ['brow_l', 'brow_r'], ['ear_l', 'ear_r'],
    ] as [SemanticRole, SemanticRole][]) { PAIR[l] = [l, r]; PAIR[r] = [l, r] }
    const has = (role: SemanticRole) => work.some((n) => n.layer.role === role)
    const fw = faceLayer ? faceLayer.rect : undefined
    const lo = fw ? fw.x + fw.w * 0.25 : initialHeadCx - cw * 0.12
    const hi = fw ? fw.x + fw.w * 0.75 : initialHeadCx + cw * 0.12
    const out: NormalizedLayer[] = []
    for (const n of work) {
      const pair = PAIR[n.layer.role]
      const other = pair && (n.layer.role === 'brows' ? has('brow_l') || has('brow_r') : has(n.layer.role === pair[0] ? pair[1] : pair[0]))
      // the midline only for a layer wide enough to hold two (a lone eye near the middle stays whole)
      const wide = n.rect.w >= (fw ? fw.w * 0.4 : cw * 0.08)
      const at = pair && !other ? pairSplitX(n.image, n.rect, lo, hi, wide ? initialHeadCx : -1) : null
      if (!pair || at === null) { out.push(n); continue }
      const { left, right } = splitImageAtX(n.image, n.rect, at, px)
      for (const [half, role, s] of [[left, pair[0], 'L'], [right, pair[1], 'R']] as const) {
        if (half) out.push({ ...n, layer: { ...n.layer, id: `${n.layer.id}_${s}`, role }, image: half.image, rect: half.rect, cx: half.rect.x + half.rect.w / 2, cy: half.rect.y + half.rect.h / 2 })
      }
      fixes.push(`Split "${n.layer.name}" into its image-left and image-right halves at x ${Math.round(at)}`)
    }
    work = out
  }

  // Step A: Geometry-first L/R disambiguation (image-left MUST have cx < headCx!)
  let flippedCount = 0
  const pairedBases: [SemanticRole, SemanticRole][] = [
    ['eye_l', 'eye_r'], ['eye_l_sclera', 'eye_r_sclera'], ['eye_l_iris', 'eye_r_iris'],
    ['eye_l_shine', 'eye_r_shine'], ['eye_l_lashes', 'eye_r_lashes'], ['eye_l_crease', 'eye_r_crease'],
    ['eye_l_closed', 'eye_r_closed'], ['eye_l_smile', 'eye_r_smile'], ['eye_l_starry', 'eye_r_starry'],
    ['brow_l', 'brow_r'], ['twintail_l', 'twintail_r'], ['side_hair_l', 'side_hair_r'],
    ['ear_l', 'ear_r'], ['arm_l', 'arm_r'], ['wing_l', 'wing_r'],
  ]
  for (const [roleL, roleR] of pairedBases) {
    const ls = work.filter((n) => n.layer.role === roleL)
    const rs = work.filter((n) => n.layer.role === roleR)
    if (ls.length > 0 && rs.length > 0) {
      const avgL = ls.reduce((s, n) => s + n.cx, 0) / ls.length
      const avgR = rs.reduce((s, n) => s + n.cx, 0) / rs.length
      if (avgL > avgR + 4) {
        for (const n of ls) n.layer.role = roleR
        for (const n of rs) n.layer.role = roleL
        flippedCount += ls.length + rs.length
      }
    } else if (ls.length === 1 && rs.length === 0 && ls[0].cx > initialHeadCx + cw * 0.04) {
      ls[0].layer.role = roleR; flippedCount++
    } else if (rs.length === 1 && ls.length === 0 && rs[0].cx < initialHeadCx - cw * 0.04) {
      rs[0].layer.role = roleL; flippedCount++
    }
  }
  if (flippedCount > 0) {
    fixes.push(`Aligned ${flippedCount} L/R layers to LivLiv image-space coordinates by pixel centroid`)
  }

  // Step B: Split combined dual-eye / dual-closed-eye layers along headCx
  const splitOut: NormalizedLayer[] = []
  const hasSeparateLid = work.some((n) => n.layer.role === 'eye_l_closed' || n.layer.role === 'eye_r_closed')
  const hasSeparateEye = work.some((n) => n.layer.role === 'eye_l' || n.layer.role === 'eye_r' || n.layer.role === 'eye_l_sclera' || n.layer.role === 'eye_r_sclera')
  for (const n of work) {
    if (n.layer.role === 'eye_closed_both' && !hasSeparateLid && n.rect.w > cw * 0.06) {
      const { left, right } = splitImageAtX(n.image, n.rect, initialHeadCx, px)
      if (left) splitOut.push({ ...n, layer: { ...n.layer, id: `${n.layer.id}_L`, role: 'eye_l_closed' }, image: left.image, rect: left.rect, cx: left.rect.x + left.rect.w / 2, cy: left.rect.y + left.rect.h / 2 })
      if (right) splitOut.push({ ...n, layer: { ...n.layer, id: `${n.layer.id}_R`, role: 'eye_r_closed' }, image: right.image, rect: right.rect, cx: right.rect.x + right.rect.w / 2, cy: right.rect.y + right.rect.h / 2 })
      fixes.push(`Split combined closed-eye layer "${n.layer.id}" into lid_L and lid_R`)
    } else if (n.layer.role === 'eye_both' && !hasSeparateEye && n.rect.w > cw * 0.06) {
      const { left, right } = splitImageAtX(n.image, n.rect, initialHeadCx, px)
      if (left) splitOut.push({ ...n, layer: { ...n.layer, id: `${n.layer.id}_L`, role: 'eye_l' }, image: left.image, rect: left.rect, cx: left.rect.x + left.rect.w / 2, cy: left.rect.y + left.rect.h / 2 })
      if (right) splitOut.push({ ...n, layer: { ...n.layer, id: `${n.layer.id}_R`, role: 'eye_r' }, image: right.image, rect: right.rect, cx: right.rect.x + right.rect.w / 2, cy: right.rect.y + right.rect.h / 2 })
      fixes.push(`Split combined eyes layer "${n.layer.id}" into eye_L and eye_R`)
    } else {
      splitOut.push(n)
    }
  }
  work = splitOut

  // Step B2: each eye's parts in the order the player draws them, in the places they hold: whites, iris, highlights,
  // lashes. A package may stack them by depth, an iris under its whites; the iris is clipped by the whites drawn before it
  for (const side of ['l', 'r'] as const) {
    const RANK: Partial<Record<SemanticRole, number>> = {
      [`eye_${side}`]: 0, [`eye_${side}_sclera`]: 0, [`eye_${side}_iris`]: 1, [`eye_${side}_shine`]: 2,
      [`eye_${side}_lashes`]: 3, [`eye_${side}_crease`]: 3,
    }
    const at = work.flatMap((n, i) => (RANK[n.layer.role] !== undefined ? [i] : []))
    const parts = at.map((i) => work[i])
    const sorted = [...parts].sort((a, b) => RANK[a.layer.role]! - RANK[b.layer.role]!)
    if (sorted.some((n, k) => n !== parts[k])) {
      at.forEach((i, k) => { work[i] = sorted[k] })
      fixes.push(`Drew the ${side === 'l' ? 'image-left' : 'image-right'} eye's whites, iris and lashes in that order`)
    }
  }

  // Step C: Measure comprehensive LivLiv anchors from landmarks + actual layer bounding boxes
  const allUnion = unionRect(work.map((n) => n.rect))
  const topY = allUnion.y
  const bottomY = allUnion.y + allUnion.h

  const eyeLParts = work.filter((n) => n.layer.role === 'eye_l' || n.layer.role === 'eye_l_sclera' || n.layer.role === 'eye_l_lashes')
  const eyeRParts = work.filter((n) => n.layer.role === 'eye_r' || n.layer.role === 'eye_r_sclera' || n.layer.role === 'eye_r_lashes')
  const eyeLBox = eyeLParts.length ? unionRect(eyeLParts.map((n) => n.rect)) : lm.eyeL
  const eyeRBox = eyeRParts.length ? unionRect(eyeRParts.map((n) => n.rect)) : lm.eyeR

  // A package that draws no closed eyes: each side closes on its upper lash line, laid along the line the open eye
  // closes onto (its pivot, below), so a blink ends on a lash line and not on bare skin
  const madeLids = new Set<NormalizedLayer>()
  for (const [side, lash, lid, box] of [['L', 'eye_l_lashes', 'eye_l_closed', eyeLBox], ['R', 'eye_r_lashes', 'eye_r_closed', eyeRBox]] as const) {
    const lashes = work.filter((n) => n.layer.role === lash)
    if (!box || !lashes.length || work.some((n) => n.layer.role === lid)) continue
    const n = lashes.reduce((a, b) => (b.opaquePixels > a.opaquePixels ? b : a))
    const made = lidFromLashes(n.image, n.rect, box.y + box.h * 0.58, px)
    if (!made) continue
    const m: NormalizedLayer = {
      ...n, layer: { ...n.layer, id: `${n.layer.id}_lid`, role: lid }, image: made.image, rect: made.rect,
      cx: made.rect.x + made.rect.w / 2, cy: made.rect.y + made.rect.h / 2,
    }
    madeLids.add(m)
    work.splice(work.indexOf(n), 0, m)
    fixes.push(`Made the ${side === 'L' ? 'image-left' : 'image-right'} closed eye from its upper lash line (no closed-eye layer)`)
  }

  const mouthParts = work.filter((n) => n.layer.role.startsWith('mouth_'))
  let mouthBox = mouthParts.length ? clampBox(unionRect(mouthParts.map((n) => n.rect)), cw, ch) : lm.mouth

  const faceRect: RectPx = (() => {
    if (faceLayer) return faceLayer.rect
    if (lm.faceBox) return lm.faceBox
    if (lm.headCenter && lm.faceRadius) {
      return {
        x: lm.headCenter.x - lm.faceRadius.rx,
        y: lm.headCenter.y - lm.faceRadius.ry,
        w: lm.faceRadius.rx * 2,
        h: lm.faceRadius.ry * 2,
      }
    }
    if (eyeLBox && eyeRBox) {
      const ex0 = Math.min(eyeLBox.x, eyeRBox.x), ex1 = Math.max(eyeLBox.x + eyeLBox.w, eyeRBox.x + eyeRBox.w)
      const ey = (eyeLBox.y + eyeLBox.h / 2 + eyeRBox.y + eyeRBox.h / 2) / 2
      const fw = (ex1 - ex0) * 1.45, fh = fw * 1.1
      return { x: (ex0 + ex1) / 2 - fw / 2, y: ey - fh * 0.48, w: fw, h: fh }
    }
    return { x: cw * 0.34, y: ch * 0.14, w: cw * 0.32, h: ch * 0.24 }
  })()

  const headCx = lm.headCenter?.x ?? (eyeLBox && eyeRBox ? (eyeLBox.x + eyeLBox.w / 2 + eyeRBox.x + eyeRBox.w / 2) / 2 : faceRect.x + faceRect.w / 2)
  const headCy = lm.headCenter?.y ?? (faceRect.y + faceRect.h * 0.48)
  const headRx = Math.max(16, lm.faceRadius?.rx ?? faceRect.w * 0.56)
  const headRy = Math.max(16, lm.faceRadius?.ry ?? faceRect.h * 0.56)
  const neckY = Math.round(lm.neckPivot?.y ?? lm.headPivot?.y ?? Math.min(ch - 8, faceRect.y + faceRect.h * 0.96))

  const frontHairParts = work.filter((n) => n.layer.role === 'front_hair')
  const hairRootY = Math.round(
    lm.hairRootY
      ?? (frontHairParts.length ? unionRect(frontHairParts.map((n) => n.rect)).y : Math.max(0, headCy - headRy * 1.05)),
  )

  const eyeBoxes: [number, number, number, number][] = []
  if (eyeLBox) eyeBoxes.push([Math.round(eyeLBox.x), Math.round(eyeLBox.y), Math.round(eyeLBox.x + eyeLBox.w), Math.round(eyeLBox.y + eyeLBox.h)])
  if (eyeRBox) eyeBoxes.push([Math.round(eyeRBox.x), Math.round(eyeRBox.y), Math.round(eyeRBox.x + eyeRBox.w), Math.round(eyeRBox.y + eyeRBox.h)])

  // Brows: merge brow_l + brow_r (or use single brows layer) into one `id: 'brows'` layer over bangs
  const browLayers = work.filter((n) => n.layer.role === 'brows' || n.layer.role === 'brow_l' || n.layer.role === 'brow_r')
  const browLLayer = work.find((n) => n.layer.role === 'brow_l')
  const browRLayer = work.find((n) => n.layer.role === 'brow_r')
  const browBoxes: ([number, number, number, number] | null)[] | undefined = (() => {
    const bL = browLLayer?.rect ?? lm.browL
    const bR = browRLayer?.rect ?? lm.browR
    if (bL || bR) {
      return [
        bL ? [Math.round(bL.x), Math.round(bL.y), Math.round(bL.x + bL.w), Math.round(bL.y + bL.h)] : null,
        bR ? [Math.round(bR.x), Math.round(bR.y), Math.round(bR.x + bR.w), Math.round(bR.y + bR.h)] : null,
      ]
    }
    return undefined
  })()

  // Construct valid brow_lines when both brow boxes and eye boxes exist so brows lift cleanly
  const browLines = browBoxes && eyeBoxes.length >= 2
    ? browBoxes.map((bb, i) => {
        const eb = eyeBoxes[i]
        if (!bb || !eb) return null
        const x0 = bb[0], x1 = bb[2], xm = Math.round((x0 + x1) / 2)
        const bot = bb[3]
        const lid = Math.max(bot + 4, eb[1])
        return { x: [x0, xm, x1], bottom: [bot, bot, bot], lid: [lid, lid, lid] }
      })
    : undefined

  // Track expressions & toggles
  const exprIds = new Set<string>()
  const addExpr = (id: string) => exprIds.add(id)
  const hasSmileEye = work.some((n) => n.layer.role === 'eye_l_smile' || n.layer.role === 'eye_r_smile')
  const hasStarryEye = work.some((n) => n.layer.role === 'eye_l_starry' || n.layer.role === 'eye_r_starry')
  const hasBlush = work.some((n) => n.layer.role === 'blush')
  const hasMouthSmile = work.some((n) => n.layer.role === 'mouth_smile')
  const hasMouthPout = work.some((n) => n.layer.role === 'mouth_pout')
  if (hasMouthSmile || hasBlush) addExpr('smile')
  if (hasSmileEye) addExpr('laugh')
  if (hasBlush) addExpr('shy')
  if (hasStarryEye) addExpr('starry_eyes')
  if (hasMouthPout) addExpr('puffed')
  for (const n of work) {
    if (n.layer.role === 'expression_overlay' && n.layer.expression) {
      const clean = n.layer.expression.toLowerCase().replace(/[^a-z0-9_]/g, '_')
      addExpr(STD_LABELS[clean] ? clean : `x_${clean}`)
    }
  }

  // Texture store & unique id generator
  const files = new Map<string, Blob>()
  const usedIds = new Set<string>()
  const usedTex = new Set<string>()
  const putTex = async (stem: string, img: DecodedImage): Promise<string> => {
    let base = stem.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+/, '').slice(0, 48) || 'tex'
    if (!/^[A-Za-z0-9_]/.test(base)) base = `t_${base}`
    let name = base, k = 2
    while (usedTex.has(name)) name = `${base}_${k++}`
    usedTex.add(name)
    const rel = `textures/${name}.png`
    files.set(rel, await px.encode(img))
    return rel
  }

  // Pre-build unified mouth frames (handles 5-vowel, 2-frame, composite cavity+tongue+teeth+lip, and 1-frame)
  let mouthCompiled: {
    rect: RectPx
    tex: string
    frames: string[]
    visemes: string[]
    pivot: [number, number]
    zIndex: number
    smileTex?: string
    poutTex?: string
  } | null = null

  let mouthPivotY: number | undefined
  if (mouthParts.length > 0 && mouthBox) {
    const findM = (r: SemanticRole) => mouthParts.find((n) => n.layer.role === r)
    const mClosed = findM('mouth_closed')
    const mHalf = findM('mouth_half')
    const mOpen = findM('mouth_open')
    const mRound = findM('mouth_round')
    const mWide = findM('mouth_wide')
    const mSmile = findM('mouth_smile')
    const mPout = findM('mouth_pout')

    // Composite mouth parts (e.g., a 6-layer mouth: cavity + tongue + teeth + lip)
    const compParts = ['mouth_cavity', 'mouth_tongue', 'mouth_teeth', 'mouth_lip']
      .map((r) => mouthParts.find((n) => n.layer.role === r))
      .filter((x): x is NormalizedLayer => !!x)

    const fit = (n: NormalizedLayer) => compositeIntoRect([{ image: n.image, rect: n.rect }], mouthBox!, px)
    const compositeOpenImg = compParts.length > 0
      ? compositeIntoRect(compParts.map((n) => ({ image: n.image, rect: n.rect })), mouthBox, px)
      : undefined

    let closedImg = mClosed
      ? fit(mClosed)
      : mSmile
        ? fit(mSmile)
        : compositeOpenImg
          ? compressVertically(compositeOpenImg, 0.25, px)
          : fit(mouthParts[0])
    let openImg = mOpen
      ? fit(mOpen)
      : compositeOpenImg
        ? compositeOpenImg
        : mRound
          ? fit(mRound)
          : mWide
            ? fit(mWide)
            : closedImg
    let halfImg = mHalf
      ? fit(mHalf)
      : mOpen || compositeOpenImg
        ? compressVertically(openImg, 0.58, px)
        : closedImg
    // one drawn mouth and nothing else: an open one (as tall as half its width, half filled) closes onto its upper edge;
    // a shut one opens below its line, into a box grown to hold the opening
    if (mouthParts.length === 1 && mClosed) {
      const r = mClosed.rect
      if (r.h >= 0.4 * r.w && mClosed.opaquePixels >= 0.4 * r.w * r.h) {
        halfImg = squashTowardTop(openImg = closedImg, 0.55, px)
        closedImg = upperLipLine(openImg, Math.max(2, Math.round(r.h * 0.12)), px)
        fixes.push('Made the closed and half-open mouth from the one open mouth drawn')
      } else {
        const depth = Math.max(4, Math.round(r.w * 0.34))
        mouthBox = clampBox({ ...mouthBox, h: mouthBox.h + depth + 2 }, cw, ch)
        mouthPivotY = Math.round(r.y + r.h / 2)
        closedImg = fit(mClosed)
        openImg = openFromLine(closedImg, mouthBox.h, depth, px)
        halfImg = openFromLine(closedImg, mouthBox.h, Math.max(3, Math.round(depth * 0.5)), px)
        fixes.push('Made the open and half-open mouth below the one shut mouth drawn')
      }
    }

    const extra = [mRound, mWide, mSmile, mPout].map((m) => m && fit(m))
    const all = [closedImg, halfImg, openImg, ...extra].filter((m) => m !== undefined)
    const rung = withClearRing(all, mouthBox, cw, ch, px)  // the frames share one box
    const ringed = new Map(all.map((m, i) => [m, rung.images[i]]))
    const [round, wide, smile, pout] = extra.map((m) => m && ringed.get(m)!)
    const closedPath = await putTex('mouth_closed', ringed.get(closedImg)!)
    const halfPath = halfImg === closedImg ? closedPath : await putTex('mouth_half', ringed.get(halfImg)!)
    const openPath = openImg === closedImg ? closedPath : await putTex('mouth_open', ringed.get(openImg)!)
    const frames = [closedPath, halfPath, openPath]
    const visemes = ['closed', 'half', 'open']
    if (round) { frames.push(await putTex('mouth_round', round)); visemes.push('round') }
    if (wide) { frames.push(await putTex('mouth_wide', wide)); visemes.push('wide') }
    const smileTex = smile ? await putTex('mouth_smile', smile) : undefined
    const poutTex = pout ? await putTex('mouth_pout', pout) : undefined

    mouthCompiled = {
      rect: rung.rect,
      tex: closedPath,
      frames,
      visemes,
      pivot: [Math.round(mouthBox.x + mouthBox.w / 2), mouthPivotY ?? Math.round(mouthBox.y + mouthBox.h * 0.25)],
      zIndex: Math.max(...mouthParts.map((n) => n.layer.zIndex)),
      smileTex,
      poutTex,
    }
    if (compositeOpenImg && !mOpen) {
      fixes.push(`Composited ${compParts.length} sub-mouth layers into viseme frames`)
    }
  }

  // Pre-build merged brows layer (drawn over bangs)
  let browsCompiled: { rect: RectPx; tex: string; zIndex: number } | null = null
  if (browLayers.length > 0) {
    const bRect = clampBox(unionRect(browLayers.map((n) => n.rect)), cw, ch)
    const rung = withClearRing([compositeIntoRect(browLayers.map((n) => ({ image: n.image, rect: n.rect })), bRect, px)], bRect, cw, ch, px)
    browsCompiled = {
      rect: rung.rect,
      tex: await putTex('brows', rung.images[0]),
      zIndex: Math.max(...browLayers.map((n) => n.layer.zIndex)),
    }
  }

  // Identify sclera/eye anchor layer IDs for iris/shine clipping
  const eyeClipId: { L?: string; R?: string } = {}
  const scleraFirst = (side: 'L' | 'R') => {
    const sclRole: SemanticRole = side === 'L' ? 'eye_l_sclera' : 'eye_r_sclera'
    const eyeRole: SemanticRole = side === 'L' ? 'eye_l' : 'eye_r'
    return work.find((n) => n.layer.role === sclRole) ?? work.find((n) => n.layer.role === eyeRole)
  }
  const primaryEyeL = scleraFirst('L')
  const primaryEyeR = scleraFirst('R')
  const hasIrisL = work.some((n) => n.layer.role === 'eye_l_iris')
  const hasIrisR = work.some((n) => n.layer.role === 'eye_r_iris')

  // Toggles collector
  const toggleMap = new Map<string, ToggleDef>()
  const ensureToggle = (id: string, group?: string, defOn = true): string => {
    const tid = id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) || 'slot'
    if (!toggleMap.has(tid)) {
      toggleMap.set(tid, {
        id: tid,
        ...(group ? { group: group.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60) } : {}),
        default: defOn,
        label: TOGGLE_LABELS[tid] ?? { en: tid },
      })
    }
    return tid
  }

  // Chains collector
  const chains: ChainDef[] = []
  const makeChain = (id: string, rect: RectPx, rootPt?: { x: number; y: number }, strength = 1): string => {
    const rx = Math.round(rootPt?.x ?? rect.x + rect.w / 2)
    const ry = Math.round(rootPt?.y ?? rect.y + rect.h * 0.1)
    const ty = Math.round(rect.y + rect.h * 0.94)
    const tx = Math.round(rect.x + rect.w / 2)
    const pts: [number, number][] = [
      [rx, ry],
      [Math.round(rx + (tx - rx) * 0.35), Math.round(ry + (ty - ry) * 0.35)],
      [Math.round(rx + (tx - rx) * 0.7), Math.round(ry + (ty - ry) * 0.7)],
      [tx, Math.max(ry + 8, ty)],
    ]
    const span = Math.max(24, Math.hypot(tx - rx, ty - ry))
    const cid = `ch_${id}`.slice(0, 48)
    chains.push({
      id: cid,
      points: pts,
      k: [36, 16],
      damp: 0.28,
      drive: Math.min(1.5, 0.75 * strength),
      hang: 0.35,
      wind: 0.85 * strength,
      freq: 1.4 + (chains.length % 5) * 0.22,
      limit: Math.min(rect.w * 0.8 + 40, span * 0.38),
      sigma: Math.max(24, Math.max(rect.w, rect.h) * 0.55),
      reach: 1.25,
    })
    return cid
  }

  // Emit layers in strict back-to-front drawing order
  const outLayers: Record<string, unknown>[] = []
  const mappedRoles: Record<string, string> = {}
  const unmappedLayers: string[] = []
  let faceEmitted = false
  let mouthEmitted = false

  // Helper to build eye pivot and gaze range
  const eyePivotFor = (side: 'L' | 'R', rect: RectPx): [number, number] => {
    const eb = side === 'L' ? eyeLBox : eyeRBox
    const box = eb ?? rect
    return [Math.round(box.x + box.w / 2), Math.round(box.y + box.h * 0.58)]
  }
  const gazeRangeFor = (side: 'L' | 'R'): [number, number] => {
    const eb = side === 'L' ? eyeLBox : eyeRBox
    const w = eb?.w ?? headRx * 0.42
    const h = eb?.h ?? headRy * 0.26
    return [Math.max(3, Math.round(w * 0.16)), Math.max(2, Math.round(h * 0.15))]
  }

  // Pre-assign primary sclera IDs so iris/shine can always reference them
  if (primaryEyeL) eyeClipId.L = 'eye_L'
  if (primaryEyeR) eyeClipId.R = 'eye_R'

  // Ensure closed lids (`lid_L`, `lid_R`) are drawn right before their open eyes
  const lidLayers = work.filter((n) => n.layer.role === 'eye_l_closed' || n.layer.role === 'eye_r_closed')
  const emittedLids = new Set<NormalizedLayer>()

  const emitLid = async (n: NormalizedLayer) => {
    if (emittedLids.has(n)) return
    emittedLids.add(n)
    const side = n.layer.role === 'eye_l_closed' ? 'L' : 'R'
    const id = sanitizeId(`lid_${side}`, usedIds)
    const { images: [img], rect } = withClearRing([n.image], n.rect, cw, ch, px)
    const tex = await putTex(id, img)
    const hide: Record<string, number> = {}
    if (hasSmileEye) hide.laugh = 1
    outLayers.push({
      id,
      texture: tex,
      x: rect.x, y: rect.y, w: rect.w, h: rect.h,
      group: 'head',
      depth: 0.12,
      role: `lid_${side}`,
      ...(Object.keys(hide).length ? { hide } : {}),
    })
    if (!madeLids.has(n)) mappedRoles[n.layer.id] = `lid_${side}`
  }

  for (const n of work) {
    const r = n.layer.role
    // Skip layers already merged into brows or mouth
    if (r === 'brows' || r === 'brow_l' || r === 'brow_r') continue
    if (r.startsWith('mouth_')) {
      if (!mouthEmitted && mouthCompiled) {
        mouthEmitted = true
        const id = sanitizeId('mouth', usedIds)
        const hide: Record<string, number> = {}
        if (mouthCompiled.smileTex) hide.smile = 1
        if (mouthCompiled.poutTex) hide.puffed = 1
        outLayers.push({
          id,
          texture: mouthCompiled.tex,
          frames: mouthCompiled.frames,
          visemes: mouthCompiled.visemes,
          x: mouthCompiled.rect.x, y: mouthCompiled.rect.y, w: mouthCompiled.rect.w, h: mouthCompiled.rect.h,
          group: 'head',
          depth: 0.14,
          role: 'mouth',
          pivot: mouthCompiled.pivot,
          ...(Object.keys(hide).length ? { hide } : {}),
        })
        if (mouthCompiled.smileTex) {
          const sid = sanitizeId('expr_smile_mouth', usedIds)
          outLayers.push({
            id: sid, texture: mouthCompiled.smileTex,
            x: mouthCompiled.rect.x, y: mouthCompiled.rect.y, w: mouthCompiled.rect.w, h: mouthCompiled.rect.h,
            group: 'head', depth: 0.14, show: { smile: 1 },
          })
        }
        if (mouthCompiled.poutTex) {
          const pid = sanitizeId('expr_puffed_mouth', usedIds)
          outLayers.push({
            id: pid, texture: mouthCompiled.poutTex,
            x: mouthCompiled.rect.x, y: mouthCompiled.rect.y, w: mouthCompiled.rect.w, h: mouthCompiled.rect.h,
            group: 'head', depth: 0.14, show: { puffed: 1 },
          })
        }
      }
      mappedRoles[n.layer.id] = 'mouth'
      continue
    }
    if (r === 'eye_l_closed' || r === 'eye_r_closed') {
      await emitLid(n)
      continue
    }

    // Before first open eye of a side, emit its closed lid if not yet emitted
    if (n === primaryEyeL) {
      for (const l of lidLayers.filter((x) => x.layer.role === 'eye_l_closed')) await emitLid(l)
    } else if (n === primaryEyeR) {
      for (const l of lidLayers.filter((x) => x.layer.role === 'eye_r_closed')) await emitLid(l)
    }

    const { group, depth: defDepth } = groupAndDepthFor(r, n.layer.sourceGroup)
    const depth = n.layer.depthHint !== undefined ? Math.max(-0.8, Math.min(0.8, n.layer.depthHint)) : defDepth

    let id: string
    if (r === 'face' && !faceEmitted) {
      faceEmitted = true
      id = sanitizeId('face', usedIds)
    } else if (n === primaryEyeL) {
      id = sanitizeId('eye_L', usedIds)
      eyeClipId.L = id
    } else if (n === primaryEyeR) {
      id = sanitizeId('eye_R', usedIds)
      eyeClipId.R = id
    } else {
      id = sanitizeId(n.layer.id, usedIds)
    }

    const { images: [img], rect } = withClearRing([n.image], n.rect, cw, ch, px)
    const tex = await putTex(id, img)
    const entry: Record<string, unknown> = {
      id,
      texture: tex,
      x: rect.x, y: rect.y, w: rect.w, h: rect.h,
      group,
      depth,
    }

    // Assign LivLiv role, clipping, masks, expressions, toggles, and chains
    if (r === 'eye_l' || r === 'eye_l_sclera' || r === 'eye_l_lashes' || r === 'eye_l_crease') {
      entry.role = 'eye_L'
      entry.pivot = eyePivotFor('L', n.rect)
      if (n === primaryEyeL && hasIrisL) entry.mask = tex
      if (hasSmileEye) entry.hide = { laugh: 1 }
      mappedRoles[n.layer.id] = n === primaryEyeL ? 'eye_L (sclera/mask)' : 'eye_L (lashes)'
    } else if (r === 'eye_r' || r === 'eye_r_sclera' || r === 'eye_r_lashes' || r === 'eye_r_crease') {
      entry.role = 'eye_R'
      entry.pivot = eyePivotFor('R', n.rect)
      if (n === primaryEyeR && hasIrisR) entry.mask = tex
      if (hasSmileEye) entry.hide = { laugh: 1 }
      mappedRoles[n.layer.id] = n === primaryEyeR ? 'eye_R (sclera/mask)' : 'eye_R (lashes)'
    } else if (r === 'eye_l_iris' || r === 'eye_r_iris') {
      const side = r === 'eye_l_iris' ? 'L' : 'R'
      entry.role = `iris_${side}`
      if (eyeClipId[side]) entry.clip = eyeClipId[side]
      entry.range = gazeRangeFor(side)
      entry.pivot = eyePivotFor(side, n.rect)
      const hide: Record<string, number> = {}
      if (hasSmileEye) hide.laugh = 1
      if (hasStarryEye) hide.starry_eyes = 1
      if (Object.keys(hide).length) entry.hide = hide
      mappedRoles[n.layer.id] = `iris_${side}`
    } else if (r === 'eye_l_shine' || r === 'eye_r_shine') {
      const side = r === 'eye_l_shine' ? 'L' : 'R'
      entry.role = `shine_${side}`
      if (eyeClipId[side]) entry.clip = eyeClipId[side]
      const rg = gazeRangeFor(side)
      entry.range = [Math.round(rg[0] * 1.12), Math.round(rg[1] * 1.12)]
      entry.pivot = eyePivotFor(side, n.rect)
      const hide: Record<string, number> = {}
      if (hasSmileEye) hide.laugh = 1
      if (hasStarryEye) hide.starry_eyes = 1
      if (Object.keys(hide).length) entry.hide = hide
      mappedRoles[n.layer.id] = `shine_${side}`
    } else if (r === 'eye_l_smile' || r === 'eye_r_smile') {
      entry.show = { laugh: 1 }
      mappedRoles[n.layer.id] = 'expr:laugh'
    } else if (r === 'eye_l_starry' || r === 'eye_r_starry') {
      entry.show = { starry_eyes: 1 }
      mappedRoles[n.layer.id] = 'expr:starry_eyes'
    } else if (r === 'blush') {
      entry.role = 'blush'
      entry.blush = { shy: 1, ...(exprIds.has('smile') ? { smile: 0.35 } : {}), ...(exprIds.has('laugh') ? { laugh: 0.45 } : {}) }
      mappedRoles[n.layer.id] = 'blush'
    } else if (r === 'neck_shadow') {
      entry.role = 'neck_shadow'
      mappedRoles[n.layer.id] = 'neck_shadow'
    } else if (r === 'glasses') {
      entry.role = 'glasses'
      if (enableToggles) {
        const tid = ensureToggle(n.layer.toggle ?? 'glasses', n.layer.toggleGroup, n.layer.toggleDefault ?? true)
        entry.toggle = tid
        entry.show = { x_toggle: 1 }
      }
      mappedRoles[n.layer.id] = 'glasses'
    } else if (r === 'headwear') {
      if (enableToggles) {
        const tid = ensureToggle(n.layer.toggle ?? 'headwear', n.layer.toggleGroup, n.layer.toggleDefault ?? true)
        entry.toggle = tid
        entry.show = { x_toggle: 1 }
      }
      mappedRoles[n.layer.id] = 'headwear'
    } else if (r === 'skirt') {
      entry.role = 'skirt'
      mappedRoles[n.layer.id] = 'skirt'
    } else if (r === 'expression_overlay' && n.layer.expression) {
      const clean = n.layer.expression.toLowerCase().replace(/[^a-z0-9_]/g, '_')
      const eid = STD_LABELS[clean] ? clean : `x_${clean}`
      entry.role = 'expr'
      entry.expression = eid
      mappedRoles[n.layer.id] = `expr:${eid}`
    } else {
      if (n.layer.toggle && enableToggles) {
        const tid = ensureToggle(n.layer.toggle, n.layer.toggleGroup, n.layer.toggleDefault ?? true)
        entry.toggle = tid
        entry.show = { x_toggle: 1 }
      }
      if (r === 'unknown') unmappedLayers.push(n.layer.id)
      else mappedRoles[n.layer.id] = `${group}:${r}`
    }

    // Swinging physics chains for twintails, ribbons, straps, tails, ahoge, wings
    if (enableChains && (n.layer.swingHint || isSwingingRole(r)) && n.rect.h >= 16 && chains.length < 24) {
      const cid = makeChain(id, n.rect, n.layer.swingHint?.root ?? n.layer.pivot, n.layer.swingHint?.strength ?? 1)
      entry.bones = [cid]
    }

    outLayers.push(entry)
  }

  // Emit any remaining closed lids
  for (const l of lidLayers) await emitLid(l)

  // Emit merged brows near top (over bangs so Puppet's through-bangs brow alpha works cleanly!)
  if (browsCompiled) {
    const id = sanitizeId('brows', usedIds)
    outLayers.push({
      id,
      texture: browsCompiled.tex,
      x: browsCompiled.rect.x, y: browsCompiled.rect.y, w: browsCompiled.rect.w, h: browsCompiled.rect.h,
      group: 'head',
      depth: 0.16,
    })
    for (const bl of browLayers) mappedRoles[bl.layer.id] = 'brows'
  }

  // Auto-generate Format 4.3 SoftParts (pinchable cheeks + upright animal ears if present)
  const softParts: PartDef[] = []
  if (enableSoftParts && faceRect.w >= 40 && faceRect.h >= 40) {
    const eyeBottomY = eyeBoxes.length ? Math.max(...eyeBoxes.map((b) => b[3])) : headCy + headRy * 0.05
    const cheekY = Math.round(Math.max(eyeBottomY + headRy * 0.18, headCy + headRy * 0.28))
    const cheekRx = Math.max(12, Math.round(headRx * 0.28))
    const cheekRy = Math.max(10, Math.round(headRy * 0.22))
    const cL = lm.cheekL ?? { x: Math.round(headCx - headRx * 0.56), y: cheekY }
    const cR = lm.cheekR ?? { x: Math.round(headCx + headRx * 0.56), y: cheekY }
    const cutTop = Math.round(eyeBottomY + 2)
    const cutBot = Math.round(eyeBottomY + Math.max(8, cheekRy * 0.6))
    const makeCheek = (cid: string, cx: number, cy: number): CheekDef => ({
      kind: 'cheek',
      id: cid,
      center: [Math.round(cx), Math.round(cy)],
      radius: [cheekRx, cheekRy],
      cuts: [{ axis: 'y', from: cutTop, to: cutBot }],
    })
    softParts.push(makeCheek('cheek_L', cL.x, cL.y), makeCheek('cheek_R', cR.x, cR.y))

    // Add upright animal ears if ear layers sit high near the top of the head
    for (const [erole, eid] of [['ear_l', 'ear_L'], ['ear_r', 'ear_R']] as const) {
      const el = work.find((n) => n.layer.role === erole)
      if (el && el.rect.y < headCy - headRy * 0.35 && el.rect.h >= 16) {
        const rootX = Math.round(el.rect.x + el.rect.w * (erole === 'ear_l' ? 0.75 : 0.25))
        const rootY = Math.round(el.rect.y + el.rect.h * 0.85)
        const tipX = Math.round(el.rect.x + el.rect.w * (erole === 'ear_l' ? 0.25 : 0.75))
        const tipY = Math.round(el.rect.y + el.rect.h * 0.12)
        if (Math.hypot(tipX - rootX, tipY - rootY) >= 8) {
          const ear: EarDef = {
            kind: 'ear',
            id: eid,
            spine: [[rootX, rootY], [tipX, tipY]],
            width: [Math.max(8, Math.round(el.rect.w * 0.45)), Math.max(6, Math.round(el.rect.w * 0.3))],
          }
          softParts.push(ear)
        }
      }
    }
  }

  // Expressions array
  const expressions = [...exprIds].map((id, i) => ({
    id,
    label: STD_LABELS[id] ?? { en: id.replace(/^x_/, '') },
    ...(i < 9 ? { hotkey: String(i + 1) } : {}),
  }))

  const toggles = [...toggleMap.values()]
  const hasGlasses = work.some((n) => n.layer.role === 'glasses')
  const meta: ModelMeta = {
    generator: ir.meta?.generator ?? { name: `livliv-import-${ir.format}` },
    created: new Date().toISOString(),
    ...(ir.meta?.author ? { author: ir.meta.author } : {}),
    ...(ir.meta?.license ? { license: ir.meta.license } : {}),
    watermark: { kind: 'none' }, // never stamp LivLiv watermark on third-party imported characters (FORMAT.md §3)
  }

  const anchors: Record<string, unknown> = {
    head: { cx: Math.round(headCx), cy: Math.round(headCy), rx: Math.round(headRx), ry: Math.round(headRy) },
    face: [
      Math.round(faceRect.x),
      Math.round(faceRect.y),
      Math.round(faceRect.x + faceRect.w),
      Math.round(faceRect.y + faceRect.h),
    ],
    neck_y: neckY,
    top_y: Math.round(topY),
    bottom_y: Math.round(bottomY),
    hair_root_y: hairRootY,
    ...(eyeBoxes.length ? { eyes: eyeBoxes } : {}),
    ...(browBoxes ? { brows: browBoxes } : {}),
    ...(browLines && browLines.some(Boolean) ? { brow_lines: browLines } : {}),
    ...(mouthBox ? {
      jaw: {
        top: Math.round(mouthBox.y),
        chin: Math.round(Math.min(neckY, faceRect.y + faceRect.h)),
        half: Math.max(2, Math.round(faceRect.h * 0.012)),
        open: Math.max(4, Math.round(faceRect.h * 0.025)),
        round: Math.max(3, Math.round(faceRect.h * 0.018)),
        wide: Math.max(2, Math.round(faceRect.h * 0.01)),
      },
    } : {}),
    ...(lm.chest ? {
      chest: {
        cx: Math.round(lm.chest.cx), cy: Math.round(lm.chest.cy),
        rx: Math.round(lm.chest.rx), ry: Math.round(lm.chest.ry),
      },
    } : {}),
  }

  const rig: Record<string, unknown> = {}
  if (chains.length) rig.chains = chains
  if (softParts.length) rig.parts = softParts

  const tuning: Record<string, number> = enableEffects
    ? {
        shading: 0.7,
        bangs_shadow: 0.65,
        relief: 0.7,
        lash_bounce: 0.7,
        eye_jelly: 0.7,
        eye_shine: 1,
        hair_wave: 0.75,
        talk_coupling: 0.7,
        ...(softParts.length ? { parts: 1 } : {}),
      }
    : {}

  const safeName = (options.name ?? ir.name ?? 'Imported Character').trim().slice(0, 64) || 'Imported Character'

  const modelJson: Record<string, unknown> = {
    format: FORMAT,
    version: FORMAT_VERSION,
    name: safeName,
    meta,
    ...(toggles.length ? { requires: ['toggles'] } : {}),
    canvas: [cw, ch],
    profile: { id: 'anime_half', facing: 'front', glasses: hasGlasses },
    ...(Object.keys(rig).length ? { rig } : {}),
    ...(Object.keys(tuning).length ? { tuning } : {}),
    ...(browsCompiled ? { brow_style: { over_bangs_alpha: 0.72 } } : {}),
    ...(toggles.length ? { toggles } : {}),
    anchors,
    expressions,
    layers: outLayers,
    'x-source': { format: ir.format, label: ir.sourceLabel },
  }

  // Strictly validate through LivLiv's own readModel() before returning!
  const model = readModel(modelJson)
  files.set('model.json', new Blob([JSON.stringify(modelJson, null, 2)], { type: 'application/json' }))

  // Compute QA compatibility score (0..100)
  let score = 40
  if (faceEmitted) score += 15
  if (eyeClipId.L && eyeClipId.R) score += 15
  if (hasIrisL && hasIrisR) score += 8
  if (lidLayers.length >= 2) score += madeLids.size ? 4 : 8  // lids made from the lashes count half
  if (mouthCompiled) score += 8
  if (browsCompiled) score += 3
  if (frontHairParts.length > 0) score += 3
  if (unmappedLayers.length > 0) score = Math.max(20, score - Math.min(15, unmappedLayers.length * 2))

  if (!faceEmitted) diagnostics.push({ level: 'warn', code: 'no-face', message: 'No dedicated face/head_base layer detected; head turns use inferred face box' })
  if (madeLids.size) diagnostics.push({ level: 'info', code: 'made-lids', message: 'No closed-eye layers: the eyes close on their upper lash lines' })
  if (!eyeClipId.L && !eyeClipId.R) diagnostics.push({ level: 'info', code: 'no-split-eyes', message: 'Eyes are baked into face/head layer; blink will be subtle' })

  return {
    format: ir.format,
    modelJson,
    model,
    files,
    report: {
      format: ir.format,
      sourceLabel: ir.sourceLabel,
      name: safeName,
      canvas: [cw, ch],
      inputLayers: ir.layers.length,
      outputLayers: outLayers.length,
      mappedRoles,
      unmappedLayers,
      fixesApplied: fixes,
      diagnostics,
      score: Math.min(100, Math.max(0, Math.round(score))),
    },
  }
}

/** Convenience: flip a side role cleanly (re-exported for test verification). */
export { flipRoleSide }
