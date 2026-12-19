// Pixel-level geometry normalization for imported layers (every buffer comes from the import's PixelBudget):
// - Tight alpha bounding-box cropping (cuts VRAM/vertices 5x-20x on full-canvas part PNGs)
// - Sub-crop extraction (`cropRegion` / pixel crop) & 2D affine baking (`model.js` descriptors / transform manifests)
// - Bilinear straight-alpha resampling & multi-layer compositing (mouth visemes, merged brows)
// - Horizontal splitting of combined dual-eye / dual-lid layers
import { LivLivError } from '../errors'
import { LIMITS } from '../runtime/format'
import type { PixelBudget } from './budget'
import type { AffinePlacement, DecodedImage, PointPx, RectPx, RigIR, RigIRLandmarks, RigIRLayer, SourceCrop } from './types'

export interface AlphaMetrics {
  bbox: RectPx | null
  cx: number
  cy: number
  opaquePixels: number
}

/** Measure tight non-transparent bounding box and alpha-weighted centroid of an RGBA image. */
export function measureAlpha(img: DecodedImage, pad = 2, alphaMin = 8): AlphaMetrics {
  const { width: w, height: h, data } = img
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  let sumW = 0, sumX = 0, sumY = 0, count = 0
  for (let y = 0; y < h; y++) {
    let rowOff = y * w * 4 + 3
    for (let x = 0; x < w; x++, rowOff += 4) {
      const a = data[rowOff]
      if (a >= alphaMin) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
        sumW += a
        sumX += x * a
        sumY += y * a
        count++
      }
    }
  }
  if (x1 < x0 || y1 < y0) return { bbox: null, cx: w / 2, cy: h / 2, opaquePixels: 0 }
  const px0 = Math.max(0, x0 - pad)
  const py0 = Math.max(0, y0 - pad)
  const px1 = Math.min(w, x1 + 1 + pad)
  const py1 = Math.min(h, y1 + 1 + pad)
  return {
    bbox: { x: px0, y: py0, w: px1 - px0, h: py1 - py0 },
    cx: sumW > 0 ? sumX / sumW : (x0 + x1) / 2,
    cy: sumW > 0 ? sumY / sumW : (y0 + y1) / 2,
    opaquePixels: count,
  }
}

/** Crop a sub-rectangle from `img` (filling out-of-bounds pixels with transparent zero). */
export function cropImage(img: DecodedImage, rect: RectPx, px: PixelBudget): DecodedImage {
  const rx = Math.round(rect.x), ry = Math.round(rect.y)
  const rw = Math.max(1, Math.round(rect.w)), rh = Math.max(1, Math.round(rect.h))
  const out = px.rgba('make', rw, rh)
  const sx0 = Math.max(0, rx), sy0 = Math.max(0, ry)
  const sx1 = Math.min(img.width, rx + rw), sy1 = Math.min(img.height, ry + rh)
  if (sx1 <= sx0 || sy1 <= sy0) return { width: rw, height: rh, data: out }
  const copyW = sx1 - sx0
  for (let y = sy0; y < sy1; y++) {
    const srcOff = (y * img.width + sx0) * 4
    const dstOff = ((y - ry) * rw + (sx0 - rx)) * 4
    out.set(img.data.subarray(srcOff, srcOff + copyW * 4), dstOff)
  }
  return { width: rw, height: rh, data: out }
}

/** Premultiplied-alpha bilinear resize into `dstW x dstH` (avoids dark fringes on semi-transparent edges). */
export function resizeImage(img: DecodedImage, dstW: number, dstH: number, px: PixelBudget): DecodedImage {
  const w = Math.max(1, Math.round(dstW)), h = Math.max(1, Math.round(dstH))
  if (img.width === w && img.height === h) return img
  const out = px.rgba('make', w, h)
  const sw = img.width, sh = img.height, src = img.data
  const sxScale = sw / w, syScale = sh / h
  for (let dy = 0; dy < h; dy++) {
    const fy = (dy + 0.5) * syScale - 0.5
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)))
    const y1 = Math.min(sh - 1, y0 + 1)
    const wy = Math.max(0, Math.min(1, fy - y0))
    for (let dx = 0; dx < w; dx++) {
      const fx = (dx + 0.5) * sxScale - 0.5
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)))
      const x1 = Math.min(sw - 1, x0 + 1)
      const wx = Math.max(0, Math.min(1, fx - x0))
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4
      const i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4
      const w00 = (1 - wx) * (1 - wy), w10 = wx * (1 - wy), w01 = (1 - wx) * wy, w11 = wx * wy
      const a00 = src[i00 + 3], a10 = src[i10 + 3], a01 = src[i01 + 3], a11 = src[i11 + 3]
      const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11
      const o = (dy * w + dx) * 4
      if (a > 0.5) {
        const inv = 1 / a
        out[o] = Math.round((src[i00] * a00 * w00 + src[i10] * a10 * w10 + src[i01] * a01 * w01 + src[i11] * a11 * w11) * inv)
        out[o + 1] = Math.round((src[i00 + 1] * a00 * w00 + src[i10 + 1] * a10 * w10 + src[i01 + 1] * a01 * w01 + src[i11 + 1] * a11 * w11) * inv)
        out[o + 2] = Math.round((src[i00 + 2] * a00 * w00 + src[i10 + 2] * a10 * w10 + src[i01 + 2] * a01 * w01 + src[i11 + 2] * a11 * w11) * inv)
        out[o + 3] = Math.round(a)
      }
    }
  }
  return { width: w, height: h, data: out }
}

/** Bake an affine placement (`canvas = pos + rot(r) * s * (src - anchor)`) onto canvas coordinates and tight-crop. */
export function bakeAffinePlacement(img: DecodedImage, af: AffinePlacement, canvasW: number, canvasH: number, px: PixelBudget): { image: DecodedImage; rect: RectPx } | null {
  const cos = Math.cos(af.rotation), sin = Math.sin(af.rotation), sc = af.scale
  if (!(sc > 1e-4)) return null
  // Project 4 corners of img to find target canvas bounding box
  const corners = [[0, 0], [img.width, 0], [img.width, img.height], [0, img.height]]
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [cx, cy] of corners) {
    const dx = (cx - af.anchor.x) * sc, dy = (cy - af.anchor.y) * sc
    const px = af.position.x + dx * cos - dy * sin
    const py = af.position.y + dx * sin + dy * cos
    if (px < x0) x0 = px; if (px > x1) x1 = px
    if (py < y0) y0 = py; if (py > y1) y1 = py
  }
  const ix0 = Math.max(0, Math.floor(x0)), iy0 = Math.max(0, Math.floor(y0))
  const ix1 = Math.min(canvasW, Math.ceil(x1)), iy1 = Math.min(canvasH, Math.ceil(y1))
  const rw = ix1 - ix0, rh = iy1 - iy0
  if (rw <= 0 || rh <= 0) return null

  // the whole placed box is worked through (and charged) even when it comes out empty
  const out = px.rgba('make', rw, rh)
  const invS = 1 / sc, sw = img.width, sh = img.height, src = img.data
  for (let dy = 0; dy < rh; dy++) {
    const py = iy0 + dy + 0.5 - af.position.y
    for (let dx = 0; dx < rw; dx++) {
      const px = ix0 + dx + 0.5 - af.position.x
      // Inverse transform: src = anchor + rot(-r) * (canvas - pos) / scale
      const sx = af.anchor.x + (px * cos + py * sin) * invS - 0.5
      const sy = af.anchor.y + (-px * sin + py * cos) * invS - 0.5
      if (sx < -0.5 || sy < -0.5 || sx >= sw - 0.5 || sy >= sh - 0.5) continue
      const xA = Math.max(0, Math.min(sw - 1, Math.floor(sx)))
      const yA = Math.max(0, Math.min(sh - 1, Math.floor(sy)))
      const xB = Math.min(sw - 1, xA + 1), yB = Math.min(sh - 1, yA + 1)
      const wx = Math.max(0, Math.min(1, sx - xA)), wy = Math.max(0, Math.min(1, sy - yA))
      const i00 = (yA * sw + xA) * 4, i10 = (yA * sw + xB) * 4
      const i01 = (yB * sw + xA) * 4, i11 = (yB * sw + xB) * 4
      const w00 = (1 - wx) * (1 - wy), w10 = wx * (1 - wy), w01 = (1 - wx) * wy, w11 = wx * wy
      const a00 = src[i00 + 3], a10 = src[i10 + 3], a01 = src[i01 + 3], a11 = src[i11 + 3]
      const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11
      if (a > 0.5) {
        const inv = 1 / a, o = (dy * rw + dx) * 4
        out[o] = Math.round((src[i00] * a00 * w00 + src[i10] * a10 * w10 + src[i01] * a01 * w01 + src[i11] * a11 * w11) * inv)
        out[o + 1] = Math.round((src[i00 + 1] * a00 * w00 + src[i10 + 1] * a10 * w10 + src[i01 + 1] * a01 * w01 + src[i11 + 1] * a11 * w11) * inv)
        out[o + 2] = Math.round((src[i00 + 2] * a00 * w00 + src[i10 + 2] * a10 * w10 + src[i01 + 2] * a01 * w01 + src[i11 + 2] * a11 * w11) * inv)
        out[o + 3] = Math.round(a)
      }
    }
  }
  const baked: DecodedImage = { width: rw, height: rh, data: out }
  const m = measureAlpha(baked, 2)
  if (!m.bbox) return null
  return {
    image: cropImage(baked, m.bbox, px),
    rect: { x: ix0 + m.bbox.x, y: iy0 + m.bbox.y, w: m.bbox.w, h: m.bbox.h },
  }
}

/** Alpha-composite multiple positioned RGBA images (back-to-front) onto a single target canvas rectangle. */
export function compositeIntoRect(items: { image: DecodedImage; rect: RectPx; opacity?: number }[], target: RectPx, px: PixelBudget): DecodedImage {
  const tw = Math.max(1, Math.round(target.w)), th = Math.max(1, Math.round(target.h))
  const tx = Math.round(target.x), ty = Math.round(target.y)
  const dst = px.rgba('make', tw, th)

  for (const item of items) {
    const img = item.image, rx = Math.round(item.rect.x), ry = Math.round(item.rect.y)
    const op = item.opacity ?? 1
    if (op <= 0) continue
    const x0 = Math.max(tx, rx), y0 = Math.max(ty, ry)
    const x1 = Math.min(tx + tw, rx + img.width), y1 = Math.min(ty + th, ry + img.height)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const si = ((y - ry) * img.width + (x - rx)) * 4
        const sa = (img.data[si + 3] / 255) * op
        if (sa <= 0) continue
        const di = ((y - ty) * tw + (x - tx)) * 4
        const da = dst[di + 3] / 255
        const oa = sa + da * (1 - sa)
        if (oa > 1e-5) {
          const inv = 1 / oa
          dst[di] = Math.round((img.data[si] * sa + dst[di] * da * (1 - sa)) * inv)
          dst[di + 1] = Math.round((img.data[si + 1] * sa + dst[di + 1] * da * (1 - sa)) * inv)
          dst[di + 2] = Math.round((img.data[si + 2] * sa + dst[di + 2] * da * (1 - sa)) * inv)
          dst[di + 3] = Math.round(oa * 255)
        }
      }
    }
  }
  return { width: tw, height: th, data: dst }
}

/** Split an image horizontally at canvas coordinate `splitX` into left and right tight-cropped halves. */
export function splitImageAtX(img: DecodedImage, rect: RectPx, splitX: number, px: PixelBudget): {
  left: { image: DecodedImage; rect: RectPx } | null
  right: { image: DecodedImage; rect: RectPx } | null
} {
  const localX = Math.max(0, Math.min(img.width, Math.round(splitX - rect.x)))
  const makeHalf = (x0: number, x1: number) => {
    if (x1 <= x0) return null
    const sub = cropImage(img, { x: x0, y: 0, w: x1 - x0, h: img.height }, px)
    const m = measureAlpha(sub, 2)
    if (!m.bbox) return null
    return {
      image: cropImage(sub, m.bbox, px),
      rect: { x: rect.x + x0 + m.bbox.x, y: rect.y + m.bbox.y, w: m.bbox.w, h: m.bbox.h },
    }
  }
  return {
    left: makeHalf(0, localX),
    right: makeHalf(localX, img.width),
  }
}

export interface NormalizedLayer {
  layer: RigIRLayer
  image: DecodedImage
  rect: RectPx
  cx: number
  cy: number
  opaquePixels: number
}

function applySourceCrop(img: DecodedImage, crop: SourceCrop, px: PixelBudget): { image: DecodedImage; offsetX: number; offsetY: number } {
  const x0 = crop.unit === 'norm' ? Math.floor(crop.x0 * img.width) : Math.floor(crop.x0)
  const y0 = crop.unit === 'norm' ? Math.floor(crop.y0 * img.height) : Math.floor(crop.y0)
  const x1 = crop.unit === 'norm' ? Math.ceil(crop.x1 * img.width) : Math.ceil(crop.x1)
  const y1 = crop.unit === 'norm' ? Math.ceil(crop.y1 * img.height) : Math.ceil(crop.y1)
  const cw = Math.max(1, x1 - x0), ch = Math.max(1, y1 - y0)
  return { image: cropImage(img, { x: x0, y: y0, w: cw, h: ch }, px), offsetX: x0, offsetY: y0 }
}

const MAX_RAW_BLOB_TEXELS = 16 * LIMITS.texels

function scalePoint(p: PointPx, s: number): PointPx {
  return { x: p.x * s, y: p.y * s }
}

function scaleRect(r: RectPx, s: number): RectPx {
  return { x: r.x * s, y: r.y * s, w: r.w * s, h: r.h * s }
}

function scaleLandmarks(lm: RigIRLandmarks | undefined, s: number): void {
  if (!lm) return
  if (lm.headPivot) lm.headPivot = scalePoint(lm.headPivot, s)
  if (lm.neckPivot) lm.neckPivot = scalePoint(lm.neckPivot, s)
  if (lm.headCenter) lm.headCenter = scalePoint(lm.headCenter, s)
  if (lm.faceRadius) lm.faceRadius = { rx: lm.faceRadius.rx * s, ry: lm.faceRadius.ry * s }
  if (lm.faceBox) lm.faceBox = scaleRect(lm.faceBox, s)
  if (lm.eyeL) lm.eyeL = scaleRect(lm.eyeL, s)
  if (lm.eyeR) lm.eyeR = scaleRect(lm.eyeR, s)
  if (lm.browL) lm.browL = scaleRect(lm.browL, s)
  if (lm.browR) lm.browR = scaleRect(lm.browR, s)
  if (lm.mouth) lm.mouth = scaleRect(lm.mouth, s)
  if (lm.cheekL) lm.cheekL = scalePoint(lm.cheekL, s)
  if (lm.cheekR) lm.cheekR = scalePoint(lm.cheekR, s)
  if (lm.earL) lm.earL = scalePoint(lm.earL, s)
  if (lm.earR) lm.earR = scalePoint(lm.earR, s)
  if (lm.chest) lm.chest = { cx: lm.chest.cx * s, cy: lm.chest.cy * s, rx: lm.chest.rx * s, ry: lm.chest.ry * s }
  if (lm.hairRootY !== undefined) lm.hairRootY *= s
  if (lm.hairBottomY !== undefined) lm.hairBottomY *= s
  if (lm.hipY !== undefined) lm.hipY *= s
  if (lm.groundY !== undefined) lm.groundY *= s
  if (lm.eyeSplitX !== undefined) lm.eyeSplitX *= s
}

function scaleLayerCoords(l: RigIRLayer, s: number): RigIRLayer {
  return {
    ...l,
    rect: l.rect ? scaleRect(l.rect, s) : undefined,
    pivot: l.pivot ? scalePoint(l.pivot, s) : undefined,
    crop: l.crop && l.crop.unit === 'px'
      ? { unit: 'px', x0: l.crop.x0 * s, y0: l.crop.y0 * s, x1: l.crop.x1 * s, y1: l.crop.y1 * s }
      : l.crop,
    affine: l.affine
      ? {
          scale: l.affine.scale,
          rotation: l.affine.rotation,
          anchor: scalePoint(l.affine.anchor, s),
          position: scalePoint(l.affine.position, s),
        }
      : undefined,
    swingHint: l.swingHint
      ? {
          ...l.swingHint,
          root: l.swingHint.root ? scalePoint(l.swingHint.root, s) : undefined,
          tip: l.swingHint.tip ? scalePoint(l.swingHint.tip, s) : undefined,
        }
      : undefined,
  }
}

/** Decode, crop, align, and measure every layer of a RigIR into canvas-clamped tight RGBA buffers. Pixels are spent
 *  from `px` (readModel only sees the result); the canvas is held to LIMITS.canvas. When `px` supports resized decode
 *  and a high-res multi-layer package would exceed the decode budget at native resolution, layers are uniformly scaled
 *  on decode so they fit comfortably in memory. */
export async function normalizeLayers(
  ir: RigIR,
  px: PixelBudget,
  signal?: AbortSignal,
): Promise<{ canvas: [number, number]; layers: NormalizedLayer[]; fixes: string[] }> {
  const fixes: string[] = [...(ir.fixes ?? [])]
  let [cw, ch] = ir.canvas
  let croppedFullCanvas = 0
  const checkCanvas = () => {
    if (cw > LIMITS.canvas || ch > LIMITS.canvas) throw new LivLivError('too-large', `LivLiv import: the canvas is ${cw} × ${ch}, larger than ${LIMITS.canvas}`)
  }
  checkCanvas()

  // Sort strictly by zIndex (preserving original index on ties)
  const ordered = ir.layers
    .map((l, idx) => ({ l, idx }))
    .sort((a, b) => (a.l.zIndex !== b.l.zIndex ? a.l.zIndex - b.l.zIndex : a.idx - b.idx))

  // Pre-peek blob image headers when resized decode is available so large multi-layer exports (e.g. 80× full-canvas
  // 2K/4K PNGs from a studio project's ZIP) scale down cleanly instead of exhausting the decode pixel budget.
  let workScale = 1
  const peeked = new Map<RigIRLayer, { width: number; height: number }>()
  if (px.canDecodeSized) {
    let rawBlobPixels = 0
    for (const { l } of ordered) {
      signal?.throwIfAborted()
      if (!l.rgba && l.blob) {
        const s = await px.peekSize(l.blob, l.sourcePath ?? l.name)
        peeked.set(l, s)
        rawBlobPixels += s.width * s.height
        if (cw <= 0 || ch <= 0) {
          cw = s.width
          ch = s.height
          checkCanvas()
        }
      }
    }
    const avail = px.remaining('decode')
    if (rawBlobPixels > avail && rawBlobPixels <= MAX_RAW_BLOB_TEXELS) {
      workScale = Math.min(1, Math.sqrt((avail * 0.78) / rawBlobPixels))
      const origCw = cw, origCh = ch
      if (cw > 0 && ch > 0) {
        cw = Math.max(1, Math.round(cw * workScale))
        ch = Math.max(1, Math.round(ch * workScale))
      }
      scaleLandmarks(ir.landmarks, workScale)
      fixes.push(`Scaled high-res layers (${origCw} × ${origCh} → ${cw} × ${ch}) to fit browser pixel budget`)
    }
  }

  // Decode and tight-crop one layer at a time so full-canvas RGBA buffers are freed immediately after cropping
  const out: NormalizedLayer[] = []
  for (const { l: origLayer } of ordered) {
    signal?.throwIfAborted()
    let rawImg: DecodedImage
    if (origLayer.rgba) {
      rawImg = workScale < 1
        ? resizeImage(origLayer.rgba, Math.max(1, Math.round(origLayer.rgba.width * workScale)), Math.max(1, Math.round(origLayer.rgba.height * workScale)), px)
        : origLayer.rgba
    } else if (origLayer.blob) {
      const sz = peeked.get(origLayer)
      const target = workScale < 1 && sz
        ? { width: Math.max(1, Math.round(sz.width * workScale)), height: Math.max(1, Math.round(sz.height * workScale)) }
        : undefined
      rawImg = await px.decode(origLayer.blob, origLayer.sourcePath ?? origLayer.name, target)
    } else {
      continue
    }
    if (cw <= 0 || ch <= 0) {
      cw = rawImg.width
      ch = rawImg.height
      checkCanvas()
    }

    const layer = workScale < 1 ? scaleLayerCoords(origLayer, workScale) : origLayer
    let img = rawImg
    let cropOffX = 0, cropOffY = 0
    if (layer.crop) {
      const c = applySourceCrop(img, layer.crop, px)
      img = c.image
      cropOffX = c.offsetX
      cropOffY = c.offsetY
    }

    let finalImg: DecodedImage
    let finalRect: RectPx

    if (layer.affine) {
      const baked = bakeAffinePlacement(img, layer.affine, cw, ch, px)
      if (!baked) continue
      finalImg = baked.image
      finalRect = baked.rect
    } else {
      // Determine whether this image is full-canvas (at canvas size or same aspect ratio) or pre-cropped
      const isExactCanvas = Math.abs(img.width - cw) <= 4 && Math.abs(img.height - ch) <= 4
      const aspectRatio = img.width / Math.max(1, img.height)
      const canvasRatio = cw / Math.max(1, ch)
      const isScaledCanvas = !layer.crop && Math.abs(aspectRatio - canvasRatio) < 0.03 && (!layer.rect || (layer.rect.w > 0 && Math.abs(img.width - layer.rect.w) > Math.max(8, layer.rect.w * 0.15)))

      if (layer.crop) {
        // Cropped from a full-canvas (or scaled full-canvas) sheet
        const sx = cw / Math.max(1, rawImg.width), sy = ch / Math.max(1, rawImg.height)
        const scaled = (Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01)
          ? resizeImage(img, Math.round(img.width * sx), Math.round(img.height * sy), px)
          : img
        const m = measureAlpha(scaled, 2)
        if (!m.bbox) continue
        finalImg = cropImage(scaled, m.bbox, px)
        finalRect = {
          x: Math.round(cropOffX * sx) + m.bbox.x,
          y: Math.round(cropOffY * sy) + m.bbox.y,
          w: m.bbox.w,
          h: m.bbox.h,
        }
      } else if (layer.fullCanvas || isExactCanvas || !layer.rect || (isScaledCanvas && layer.rect.w > 0 && img.width > layer.rect.w * 1.15)) {
        const work = (img.width !== cw || img.height !== ch) ? resizeImage(img, cw, ch, px) : img
        const m = measureAlpha(work, 2)
        if (!m.bbox) continue
        finalImg = cropImage(work, m.bbox, px)
        finalRect = m.bbox
        croppedFullCanvas++
      } else if (layer.rect.w <= 0 || layer.rect.h <= 0) {
        // Position-only cropped PNG (e.g., a `parts@1` part at x, y with natural w, h)
        const m = measureAlpha(img, 2)
        if (!m.bbox) continue
        finalImg = cropImage(img, m.bbox, px)
        finalRect = {
          x: Math.round(layer.rect.x) + m.bbox.x,
          y: Math.round(layer.rect.y) + m.bbox.y,
          w: m.bbox.w,
          h: m.bbox.h,
        }
      } else {
        // Manifest gives explicit cropped rect; resample only if texture dims differ meaningfully
        const rw = Math.max(1, Math.round(layer.rect.w))
        const rh = Math.max(1, Math.round(layer.rect.h))
        const work = (Math.abs(img.width - rw) > 3 || Math.abs(img.height - rh) > 3)
          ? resizeImage(img, rw, rh, px)
          : img
        const m = measureAlpha(work, 2)
        if (!m.bbox) continue
        finalImg = cropImage(work, m.bbox, px)
        finalRect = {
          x: Math.round(layer.rect.x) + m.bbox.x,
          y: Math.round(layer.rect.y) + m.bbox.y,
          w: m.bbox.w,
          h: m.bbox.h,
        }
      }
    }

    // Clamp layer box strictly inside [0, 0, cw, ch] (FORMAT.md §8 rule 6)
    const cx0 = Math.max(0, Math.round(finalRect.x))
    const cy0 = Math.max(0, Math.round(finalRect.y))
    const cx1 = Math.min(cw, Math.round(finalRect.x + finalRect.w))
    const cy1 = Math.min(ch, Math.round(finalRect.y + finalRect.h))
    if (cx1 <= cx0 || cy1 <= cy0) continue

    if (cx0 !== finalRect.x || cy0 !== finalRect.y || cx1 - cx0 !== finalImg.width || cy1 - cy0 !== finalImg.height) {
      finalImg = cropImage(finalImg, {
        x: cx0 - Math.round(finalRect.x),
        y: cy0 - Math.round(finalRect.y),
        w: cx1 - cx0,
        h: cy1 - cy0,
      }, px)
      finalRect = { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0 }
    }

    // Bake non-1 layer opacity into alpha if specified
    if (layer.opacity !== undefined && layer.opacity < 0.995 && layer.opacity > 0) {
      const d = px.rgba('make', finalImg.width, finalImg.height)
      d.set(finalImg.data)
      for (let i = 3; i < d.length; i += 4) d[i] = Math.round(d[i] * layer.opacity)
      finalImg = { width: finalImg.width, height: finalImg.height, data: d }
    }

    const metrics = measureAlpha(finalImg, 0)
    if (metrics.opaquePixels === 0) continue

    out.push({
      layer,
      image: finalImg,
      rect: finalRect,
      cx: finalRect.x + metrics.cx,
      cy: finalRect.y + metrics.cy,
      opaquePixels: metrics.opaquePixels,
    })
  }

  if (cw <= 0 || ch <= 0) { cw = 1024; ch = 1024 }
  if (croppedFullCanvas > 0) {
    fixes.push(`Tight-cropped ${croppedFullCanvas} full-canvas layers to opaque bounding boxes`)
  }
  return { canvas: [cw, ch], layers: out, fixes }
}

// ------------------------------------------------------------------------------------------- pairs, lids and mouths

/** Where a layer that holds a pair (both eyes' whites, irises or lashes, both brows, both ears) divides, as canvas x:
 *  the middle of the widest band of empty columns (alpha under 24) that has at least a sixth of the layer's alpha on
 *  each side and its middle between `lo` and `hi` (the face's middle). Else `midX` (the face's midline) when each side
 *  of it holds a fifth. null: the layer holds one thing */
export function pairSplitX(img: DecodedImage, rect: RectPx, lo: number, hi: number, midX: number): number | null {
  const { width: w, height: h, data } = img
  const mass: number[] = new Array(w).fill(0)
  for (let y = 0; y < h; y++) {
    for (let x = 0, o = y * w * 4 + 3; x < w; x++, o += 4) if (data[o] >= 24) mass[x] += data[o]
  }
  let total = 0
  for (const m of mass) total += m
  if (total <= 0) return null
  let best: { at: number; width: number } | null = null
  let left = 0
  for (let x = 0; x < w;) {
    if (mass[x] > 0) { left += mass[x++]; continue }
    let e = x
    while (e < w && mass[e] === 0) e++
    const at = rect.x + (x + e) / 2, share = left / total
    if (x > 0 && e < w && share >= 1 / 6 && share <= 5 / 6 && at >= lo && at <= hi && (!best || e - x > best.width)) best = { at, width: e - x }
    x = e
  }
  if (best) return best.at
  const mx = Math.round(midX - rect.x)
  if (mx <= 0 || mx >= w) return null
  let share = 0
  for (let x = 0; x < mx; x++) share += mass[x]
  share /= total
  return share >= 0.2 && share <= 0.8 ? midX : null
}

/** a smooth arc through points (x, y): a parabola fitted by least squares, then again without the points far off it
 *  (lash tips, a stray strand) */
function fitArc(pts: [number, number][]): (x: number) => number {
  const fit = (p: [number, number][]) => {
    if (p.length < 3) {
      const m = p.reduce((s, q) => s + q[1], 0) / Math.max(1, p.length)
      return () => m
    }
    const x0 = p.reduce((s, q) => s + q[0], 0) / p.length  // centred, for a well-conditioned solve
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0
    for (const [px, y] of p) {
      const x = px - x0, x2 = x * x
      s0++; s1 += x; s2 += x2; s3 += x2 * x; s4 += x2 * x2; t0 += y; t1 += x * y; t2 += x2 * y
    }
    // [s4 s3 s2; s3 s2 s1; s2 s1 s0] [a b c] = [t2 t1 t0], by Cramer's rule
    const det3 = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) =>
      a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    const D = det3(s4, s3, s2, s3, s2, s1, s2, s1, s0)
    if (Math.abs(D) < 1e-9) {
      const m = t0 / s0
      return () => m
    }
    const a = det3(t2, s3, s2, t1, s2, s1, t0, s1, s0) / D
    const b = det3(s4, t2, s2, s3, t1, s1, s2, t0, s0) / D
    const c = det3(s4, s3, t2, s3, s2, t1, s2, s1, t0) / D
    return (x: number) => { const u = x - x0; return a * u * u + b * u + c }
  }
  const first = fit(pts)
  const off = pts.map(([x, y]) => Math.abs(y - first(x))).sort((a, b) => a - b)
  const cut = Math.max(2, 2 * off[Math.floor(off.length / 2)])
  const kept = pts.filter(([x, y]) => Math.abs(y - first(x)) <= cut)
  return kept.length >= 3 ? fit(kept) : first
}

/** A closed eye made from an open eye's lashes, for a package that draws none: the upper lash (the rows above
 *  `lineY`, the line the open eye closes onto) laid down so that its lower edge follows a shallow downward arc along
 *  that line, every column shifted as a whole so the lash keeps its thickness and its tips. null when under a fifth
 *  of the columns have lash */
export function lidFromLashes(img: DecodedImage, rect: RectPx, lineY: number, px: PixelBudget): { image: DecodedImage; rect: RectPx } | null {
  const { width: w, data } = img
  const line = lineY - rect.y, rows = Math.max(0, Math.min(img.height, Math.round(line)))
  if (rows < 3) return null
  const pts: [number, number][] = []
  for (let x = 0; x < w; x++) {
    for (let y = rows - 1; y >= 0; y--) if (data[(y * w + x) * 4 + 3] >= 96) { pts.push([x, y]); break }
  }
  if (pts.length < Math.max(3, w / 5)) return null
  const edge = fitArc(pts)
  const xa = pts[0][0], xb = pts[pts.length - 1][0], half = Math.max(1, (xb - xa) / 2), xm = (xa + xb) / 2
  const sag = 0.04 * (xb - xa)  // a closed lid bows down a little
  const shift: number[] = []
  for (let x = 0; x < w; x++) {
    const cx = Math.min(xb, Math.max(xa, x)), u = (cx - xm) / half
    shift.push(Math.round(line - 1 + sag * (1 - u * u) - edge(cx)))
  }
  const lo = Math.min(...shift), hi = rows + Math.max(...shift)
  const out = px.rgba('make', w, hi - lo)
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < rows; y++) {
      const s = (y * w + x) * 4
      if (data[s + 3] === 0) continue
      const d = ((y + shift[x] - lo) * w + x) * 4
      out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3]
    }
  }
  const made: DecodedImage = { width: w, height: hi - lo, data: out }
  const m = measureAlpha(made, 2)
  if (!m.bbox) return null
  return { image: cropImage(made, m.bbox, px), rect: { x: rect.x + m.bbox.x, y: rect.y + lo + m.bbox.y, w: m.bbox.w, h: m.bbox.h } }
}

/** An open mouth pressed toward its top edge: `k` of its height, the lips' upper line where it was (a half-open frame) */
export function squashTowardTop(img: DecodedImage, k: number, px: PixelBudget): DecodedImage {
  const nh = Math.max(2, Math.round(img.height * k))
  const small = resizeImage(img, img.width, nh, px)
  const out = px.rgba('make', img.width, img.height)
  out.set(small.data.subarray(0, img.width * nh * 4))
  return { width: img.width, height: img.height, data: out }
}

/** An open mouth closed: in each column only its upper edge, `t` px of it from the first opaque row down (where the
 *  lips meet when it shuts), and the soft edge above */
export function upperLipLine(img: DecodedImage, t: number, px: PixelBudget): DecodedImage {
  const { width: w, height: h, data } = img
  const out = px.rgba('make', w, h)
  for (let x = 0; x < w; x++) {
    let first = -1
    for (let y = 0; y < h && first < 0; y++) if (data[(y * w + x) * 4 + 3] >= 96) first = y
    if (first < 0) continue
    for (let y = 0; y < Math.min(h, first + t); y++) {
      const i = (y * w + x) * 4
      out[i] = data[i]; out[i + 1] = data[i + 1]; out[i + 2] = data[i + 2]; out[i + 3] = data[i + 3]
    }
  }
  return { width: w, height: h, data: out }
}

/** A closed mouth opened, for a package that draws it shut only: under the drawn line (`img`, its rows at the top of
 *  the frame), across the middle three quarters of it, a rounded opening `depth` px deep at its middle, dark inside
 *  with the tongue's lighter pink low in it; the drawn line stays on top as the upper lip. The frame is `img`'s width
 *  and `h` tall */
export function openFromLine(img: DecodedImage, h: number, depth: number, px: PixelBudget): DecodedImage {
  const { width: w, height: lh, data } = img
  const pts: [number, number][] = []
  for (let x = 0; x < w; x++) {
    for (let y = lh - 1; y >= 0; y--) if (data[(y * w + x) * 4 + 3] >= 96) { pts.push([x, y]); break }
  }
  const out = px.rgba('make', w, h)
  if (pts.length >= 3) {
    const edge = fitArc(pts)
    const xa = pts[0][0], xb = pts[pts.length - 1][0], xm = (xa + xb) / 2, half = Math.max(1, (xb - xa) * 0.38)
    const IN = [96, 30, 44], TONGUE = [222, 122, 132], RIM = [70, 24, 34]
    for (let x = Math.ceil(xm - half); x <= Math.floor(xm + half); x++) {
      if (x < 0 || x >= w) continue
      const u = (x - xm) / half, dep = depth * Math.sqrt(Math.max(0, 1 - u * u))
      const y0 = Math.max(0, Math.round(edge(x)) - 1)
      for (let y = y0; y < Math.min(h, y0 + Math.ceil(dep) + 1); y++) {
        const v = (y - y0) / Math.max(1, dep), a = Math.max(0, Math.min(1, y0 + dep - y))
        if (a <= 0) continue
        const tg = Math.max(0, Math.min(1, (v - 0.5) / 0.25)) * Math.max(0, Math.min(1, (0.8 - Math.abs(u)) / 0.2))
        const rim = Math.max(0, Math.min(1, 1.6 - (y0 + dep - y)))  // the opening's lower edge, a thin darker line
        const o = (y * w + x) * 4
        for (let c = 0; c < 3; c++) out[o + c] = Math.round((IN[c] * (1 - tg) + TONGUE[c] * tg) * (1 - rim) + RIM[c] * rim)
        out[o + 3] = Math.round(255 * a)
      }
    }
  }
  return compositeIntoRect([{ image: { width: w, height: h, data: out }, rect: { x: 0, y: 0, w, h } }, { image: img, rect: { x: 0, y: 0, w, h: lh } }], { x: 0, y: 0, w, h }, px)
}

/** whether the outer `ring` px of an image are all transparent */
function edgeClear(img: DecodedImage, ring: number): boolean {
  const { width: w, height: h, data } = img
  for (let y = 0; y < h; y++) {
    const inner = y >= ring && y < h - ring
    for (let x = 0; x < w; x += inner && x === ring - 1 ? Math.max(1, w - 2 * ring + 1) : 1) {
      if (data[(y * w + x) * 4 + 3]) return false
    }
  }
  return true
}

/** The textures of one layer (its frames share its box) with a clear 2 px ring round them, within the canvas. The
 *  player samples past a layer's box (the rest of a mesh cell) from its texture's edge and smaller mip levels, so a
 *  texture cut tight against its content, as a PSD layer's bounds are, had that edge stretched into a pale block
 *  beside a nose or under an eye. Unchanged when every edge is clear already */
export function withClearRing(images: DecodedImage[], rect: RectPx, cw: number, ch: number, px: PixelBudget): { images: DecodedImage[]; rect: RectPx } {
  if (images.every((img) => edgeClear(img, 2))) return { images, rect }
  const x0 = Math.max(0, rect.x - 2), y0 = Math.max(0, rect.y - 2)
  const out = { x: x0, y: y0, w: Math.min(cw, rect.x + rect.w + 2) - x0, h: Math.min(ch, rect.y + rect.h + 2) - y0 }
  const made = new Map<DecodedImage, DecodedImage>()  // one frame used twice stays one image
  for (const img of images) if (!made.has(img)) made.set(img, cropImage(img, { x: out.x - rect.x, y: out.y - rect.y, w: out.w, h: out.h }, px))
  return { images: images.map((img) => made.get(img)!), rect: out }
}
