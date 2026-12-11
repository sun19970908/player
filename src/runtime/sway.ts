// The long hair's swing below the shoulders, and what it is read from at load: where the body covers the picture, which
// hair hangs from the head; and where one layer lies over another (the brows over the bangs)
import { latticeOf } from './format'
import type { LayerImages } from './load'
import type { LayerDef, ModelDef } from './model'
import { smooth } from './params'

/** The long hair's swing below the shoulders. Below the jaw, long hair follows the torso and its springs take only the head's speed,
 *  so its tips moved less than the hair at the shoulders. A pendulum hung between the hair's root and the neck, thrown by that point's
 *  acceleration (head and torso), swings the hair sideways from `top` head half-heights below the neck, rising to the hair's own
 *  bottom by the power `curve`; `freq` Hz and damping ratio `damp` (it settles by itself); `drive` how hard it is thrown at tuning 1;
 *  `limit` how far it may swing, in face widths at the tips (times the strength above 1). Over the body (its alpha blurred `bodyBlur`
 *  face widths) it is taken down by `body`, so a lock between an arm and the torso does not slide behind the arm in pieces. Only hair
 *  that hangs from the head swings: hair-layer pixels apart from it by more than 2 x `bridge` face widths (a scrap of a cape left in a
 *  hair layer) keep to the body as before. Strength = tuning.hairBack (or hair) x tuning.hairSway; at 0 every frame is as before */
export const SWAY = { top: 0.5, curve: 1.3, freq: 1.1, damp: 0.2, drive: 1.0, limit: 0.35, body: 0.75, bodyBlur: 0.25, bridge: 0.12 }
export interface SwayState { x: number; vx: number; px: number; pvx: number; ax: number; started: boolean }
export const swayState = (): SwayState => ({ x: 0, vx: 0, px: 0, pvx: 0, ax: 0, started: false })
/** a coverage map of the canvas: cells `g` model px wide, `w` x `h` of them, values 0-1 */
export interface Field { g: number; w: number; h: number; a: Float32Array }
/** lattice cells (the meshes' one lattice) of the hair that hangs from the head: `w` x `h` from lattice cell (`ox`, `oy`), 1 = hangs */
export interface Hang { ox: number; oy: number; w: number; h: number; r: Uint8Array }

/** one step of the swing: the pivot's x this step (model px), the strength (0 holds it still at 0), the face width (its limit). The
 *  pivot's acceleration is low-passed (~40 ms) so a tracked face's jitter does not shake it */
export function stepSway(sw: SwayState, px: number, dt: number, strength: number, fw: number) {
  // a number that is none (a NaN from anywhere) would stay in the pendulum for good: such a step is skipped, and a state
  // gone bad starts again at rest
  if (!Number.isFinite(px) || !Number.isFinite(dt) || !Number.isFinite(strength) || !Number.isFinite(fw)) return
  if (![sw.x, sw.vx, sw.px, sw.pvx, sw.ax].every(Number.isFinite)) Object.assign(sw, swayState())
  const inv = 1 / Math.max(dt, 1e-4), ks = Math.min(1, dt * 25)
  if (!sw.started) Object.assign(sw, { px, pvx: 0, ax: 0, started: true })
  const vx = sw.pvx + ((px - sw.px) * inv - sw.pvx) * ks
  sw.ax += ((vx - sw.pvx) * inv - sw.ax) * ks
  sw.px = px; sw.pvx = vx
  if (strength === 0 && Math.abs(sw.x) < 1e-3 && Math.abs(sw.vx) < 1e-2) { sw.x = 0; sw.vx = 0; return }  // strength 0: as before, exactly
  const w = 2 * Math.PI * SWAY.freq, a = -w * w * sw.x - 2 * SWAY.damp * w * sw.vx - SWAY.drive * strength * sw.ax
  sw.vx += a * dt; sw.x += sw.vx * dt
  const lim = SWAY.limit * fw * Math.max(1, strength)
  if (Math.abs(sw.x) > lim) { sw.x = Math.sign(sw.x) * lim; sw.vx = 0 }
}

/** how much of the swing a hair vertex at height `y` takes: none at `top` and above, rising to all of it `len` below; none in the
 *  bangs (`f`); less over the body (`cover`, 0-1). One function of position for every hair layer, so no seam can open */
export function swayWeight(y: number, top: number, len: number, f: number, cover: number) {
  return (1 - f) * Math.pow(smooth(0, 1, (y - top) / Math.max(1, len)), SWAY.curve) * (1 - SWAY.body * cover)
}

/** which of the hair layers' lattice cells (`cells`, 1 = some hair layer draws there; `w` x `h`) hang from the head: flood-filled
 *  from those in the first `seed` rows (above the neck), across gaps of up to 2 x `bridge` cells (a hair tie, a ribbon the cut took
 *  out of a twin tail). What stays apart is a scrap of the clothes or the body that the cut left in a hair layer */
export function hangingCells(cells: Uint8Array, w: number, h: number, seed: number, bridge: number) {
  const out = new Uint8Array(w * h), stack: number[] = []
  // the gaps bridged: each row widened, then each column, by a running count over the window (as long whatever the
  // bridge: an untrusted model's face width sets it)
  const b = Math.max(0, Math.floor(bridge)), a = widen(cells, w, h, b, 1, w), d = widen(a, h, w, b, w, 1)
  for (let i = 0; i < Math.min(h, Math.max(0, seed)) * w; i++) if (cells[i]) { out[i] = 1; stack.push(i) }
  while (stack.length) {
    const i = stack.pop()!, x = i % w, y = (i - x) / w
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j >= 0 && d[j] && !out[j]) { out[j] = 1; stack.push(j) }
    }
  }
  return out
}

/** each cell set where a cell within `b` of it along a line is: `n` lines of `len` cells, `step` apart along a line and
 *  `across` apart between lines (rows: 1 and w; columns: w and 1). One pass per line, a running count over the window */
function widen(src: Uint8Array, len: number, n: number, b: number, step: number, across: number) {
  const out = new Uint8Array(src.length)
  for (let l = 0; l < n; l++) {
    const o = l * across
    let count = 0
    for (let k = 0; k <= Math.min(len - 1, b); k++) count += src[o + k * step]
    for (let k = 0; k < len; k++) {
      if (count) out[o + k * step] = 1
      const add = k + b + 1, drop = k - b
      if (add < len) count += src[o + add * step]
      if (drop >= 0) count -= src[o + drop * step]
    }
  }
  return out
}

/** whether the lattice point (gx, gy) borders a cell of the hair that hangs from the head; all of it does without a map */
export function hangsAt(H: Hang | undefined, gx: number, gy: number) {
  if (!H) return true
  for (let dy = -1; dy <= 0; dy++) for (let dx = -1; dx <= 0; dx++) {
    const x = gx + dx - H.ox, y = gy + dy - H.oy
    if (x >= 0 && y >= 0 && x < H.w && y < H.h && H.r[y * H.w + x]) return true
  }
  return false
}

/** a box blur of radius r cells, rows then columns, twice (close to a Gaussian); values stay within those given */
export function blurField(a: Float32Array, w: number, h: number, r: number) {
  let cur = Float32Array.from(a)
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float32Array(cur.length), c = new Float32Array(cur.length)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) { s += cur[y * w + k]; n++ }
      b[y * w + x] = s / n
    }
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
      let s = 0, n = 0
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) { s += b[k * w + x]; n++ }
      c[y * w + x] = s / n
    }
    cur = c
  }
  return cur
}

/** the field at model point (x, y), bilinear; 0 without one */
export function fieldAt(F: Field | undefined, x: number, y: number) {
  if (!F) return 0
  const fx = Math.min(F.w - 1, Math.max(0, x / F.g - 0.5)), fy = Math.min(F.h - 1, Math.max(0, y / F.g - 0.5))
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(F.w - 1, x0 + 1), y1 = Math.min(F.h - 1, y0 + 1), u = fx - x0, v = fy - y0
  const at = (xx: number, yy: number) => F.a[yy * F.w + xx]
  return (at(x0, y0) * (1 - u) + at(x1, y0) * u) * (1 - v) + (at(x0, y1) * (1 - u) + at(x1, y1) * u) * v
}

/** the body's coverage, coarse (a cell a sixteenth of the face wide) and blurred SWAY.bodyBlur face widths: from its texture's
 *  alpha, or with `alpha` undefined (a texture the page may not read) from its box */
export function coverField(L: { x: number; y: number; w: number; h: number }, canvas: [number, number], fw: number,
  alpha?: (w: number, h: number, g: number) => Float32Array): Field {
  const g = Math.max(4, fw / 16), w = Math.ceil(canvas[0] / g), h = Math.ceil(canvas[1] / g)
  let a: Float32Array
  if (alpha) a = alpha(w, h, g)
  else {
    a = new Float32Array(w * h)
    for (let y = Math.max(0, Math.floor(L.y / g)); y < Math.min(h, Math.ceil((L.y + L.h) / g)); y++) {
      for (let x = Math.max(0, Math.floor(L.x / g)); x < Math.min(w, Math.ceil((L.x + L.w) / g)); x++) a[y * w + x] = 1
    }
  }
  return { g, w, h, a: blurField(a, w, h, Math.max(1, Math.round((SWAY.bodyBlur * fw) / g))) }
}

/** the body's coverage field (coverField) from its texture's alpha; from its box when the page may not read the texture (another
 *  site's, without CORS: getImageData throws on a tainted canvas) */
export function bodyCoverOf(img: HTMLImageElement, L: LayerDef, canvas: [number, number], fw: number): Field {
  try {
    return coverField(L, canvas, fw, (w, h, g) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h
      const x2 = c.getContext('2d', { willReadFrequently: true })!
      x2.drawImage(img, L.x / g, L.y / g, L.w / g, L.h / g)
      const d = x2.getImageData(0, 0, w, h).data, a = new Float32Array(w * h)
      for (let i = 0; i < a.length; i++) a[i] = d[4 * i + 3] / 255
      return a
    })
  } catch {
    return coverField(L, canvas, fw)
  }
}

/** Puppet.hairHang: the hair layers' cells (alphaGrid's, as their meshes have them) joined on the lattice, and which hang from the head.
 *  None (all of the hair swings) where a texture cannot be read */
export function hairHangOf(model: ModelDef, imgs: LayerImages[], fw: number): Hang | undefined {
  const cell = latticeOf(model)
  const hair = model.layers.map((L, i) => ({ L, i })).filter(({ L, i }) => L.group.startsWith('hair') && !L.rigid && imgs[i]?.main)
  if (!hair.length) return undefined
  const box = hair.map(({ L }) => [Math.floor(L.x / cell), Math.floor(L.y / cell), Math.ceil((L.x + L.w) / cell), Math.ceil((L.y + L.h) / cell)])
  const ox = Math.min(...box.map((b) => b[0])), oy = Math.min(...box.map((b) => b[1]))
  const w = Math.max(...box.map((b) => b[2])) - ox, h = Math.max(...box.map((b) => b[3])) - oy
  const cells = new Uint8Array(w * h)
  try {
    hair.forEach(({ L, i }, k) => {
      const [gx0, gy0, gx1, gy1] = box[k], cols = gx1 - gx0, rows = gy1 - gy0
      const occ = alphaGrid([imgs[i].main, ...imgs[i].frames], cols, rows, (L.x - gx0 * cell) / cell, (L.y - gy0 * cell) / cell, L.w / cell, L.h / cell)
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (occ[r * cols + c]) cells[(gy0 - oy + r) * w + gx0 - ox + c] = 1
    })
  } catch {
    return undefined
  }
  // the face no wider than the canvas, the bridge no more than 64 cells: an untrusted model's numbers set them
  const face = Math.min(Math.max(0, fw), model.canvas[0])
  const r = hangingCells(cells, w, h, Math.floor(model.anchors.neck_y / cell) - oy, Math.min(64, Math.max(1, Math.round((SWAY.bridge * face) / cell))))
  return { ox, oy, w, h, r }
}

/** per vertex of a layer (`img` at box L), how much of what it draws within one lattice cell of the vertex lies over
 *  `under` (another layer's image at its box U): under's alpha, weighted by the layer's own; under's plain mean near a
 *  vertex where the layer draws nothing */
export function coverAt(img: HTMLImageElement, L: LayerDef, under: HTMLImageElement, U: LayerDef, pts: Float32Array, cell: number) {
  const c = document.createElement('canvas'); c.width = L.w; c.height = L.h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0, L.w, L.h)
  const a = g.getImageData(0, 0, L.w, L.h).data
  g.clearRect(0, 0, L.w, L.h)
  g.drawImage(under, U.x - L.x, U.y - L.y, U.w, U.h)
  const b = g.getImageData(0, 0, L.w, L.h).data
  const out = new Float32Array(pts.length / 2)
  for (let i = 0; i < out.length; i++) {
    const cx = pts[2 * i] - L.x, cy = pts[2 * i + 1] - L.y
    let sa = 0, sab = 0, sb = 0, k = 0
    for (let y = Math.max(0, Math.round(cy - cell)); y < Math.min(L.h, Math.round(cy + cell)); y++) {
      for (let x = Math.max(0, Math.round(cx - cell)); x < Math.min(L.w, Math.round(cx + cell)); x++) {
        const j = 4 * (y * L.w + x) + 3, wa = a[j] / 255, wb = b[j] / 255
        sa += wa; sab += wa * wb; sb += wb; k++
      }
    }
    out[i] = sa > 1 ? sab / sa : k ? sb / k : 0
  }
  return out
}

/** which cells of a cols x rows grid the images (drawn at ox, oy, w x h cells) cover, and the cells next to them */
export function alphaGrid(imgs: HTMLImageElement[], cols: number, rows: number, ox = 0, oy = 0, w = cols, h = rows) {
  const c = document.createElement('canvas'); c.width = cols; c.height = rows
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.imageSmoothingEnabled = true
  for (const img of imgs) g.drawImage(img, ox, oy, w, h)
  const d = g.getImageData(0, 0, cols, rows).data
  const occ = new Uint8Array(cols * rows)
  for (let i = 0; i < cols * rows; i++) occ[i] = d[4 * i + 3] > 0 ? 1 : 0
  const out = occ.slice()
  for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
    if (occ[r * cols + q]) continue
    for (let dr = -1; dr <= 1; dr++) for (let dq = -1; dq <= 1; dq++) {
      const rr = r + dr, qq = q + dq
      if (rr >= 0 && rr < rows && qq >= 0 && qq < cols && occ[rr * cols + qq]) out[r * cols + q] = 1
    }
  }
  return out
}
