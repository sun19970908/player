// What the eyes' images say at load: whether the closed lid is a drawn row of lashes the eye can close along, and how
// far each iris has room toward the nose
import type { LayerDef, ModelDef } from './model'

/** an iris's room toward the nose (model px, nasalRoom): how far its eye's whites go on past its inner visible edge,
 *  the side the nose is on (+1: +x), that edge at rest, and the iris's visible width */
export interface Nasal { room: number; sign: number; inner: number; w: number }

/** lidCurve's models: front-view anime and painterly characters, whose closed eye is a drawn row of lashes. Not chibi or
 *  mascot (the closed eye is an arc or a bead: the fitted line came out tilted and the eye closed into a lemon or a half
 *  moon), not glasses (the frame may sit in the lid layer), not turned builds: those were not checked */
export function lidCurveFits(m: ModelDef): boolean {
  const p = m.profile, i = p?.class?.input
  return !!p && (p.id === 'anime_half' || p.id === 'painterly') && i?.facing === 'front' && i.glasses !== true
    && !m.layers.some((L) => L.id === 'glasses')
}

/** the closed lash a lid layer draws, as model y by model x (lidCurve): in each column the darkest opaque pixel, if it is
 *  dark enough to be lash, then one smooth arc through them (a parabola fitted twice, the second time without the
 *  columns far off the first: lash tips, the tail at the outer corner, a strand crossing). Column by column the line
 *  jumps between the top and the bottom of a thick lash and the squashed lash came out as a zigzag. Beyond the lash the
 *  ends hold. null when fewer than a fifth of the columns have lash. The idea comes from Mesh Avatar Studio's eyelid line;
 *  the code is ours */
/** an iris's room toward the nose (sign: the side it is on), from its texture and its eye's whites mask: at the iris's
 *  widest visible rows (alpha 200 inside the whites), how far the whites go on past its inner edge (median) and its
 *  width there; null when no iris shows in the whites */
export function nasalRoom(iris: HTMLImageElement, I: LayerDef, mask: HTMLImageElement, E: LayerDef, sign: number): Nasal | null {
  const read = (img: HTMLImageElement) => {
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(img, 0, 0)
    return { w, h, d: g.getImageData(0, 0, w, h).data }
  }
  const a = read(iris), m = read(mask)
  const ux = I.w / a.w, uy = I.h / a.h
  const white = (x: number, y: number) => {  // as the stencil tests it: mask alpha 0.5
    const u = Math.floor(((x - E.x) / E.w) * m.w), v = Math.floor(((y - E.y) / E.h) * m.h)
    return u >= 0 && v >= 0 && u < m.w && v < m.h && m.d[4 * (v * m.w + u) + 3] >= 128
  }
  const rows: [number, number, number, number][] = []  // y, visible texels, the centres nearest and farthest from the nose
  for (let v = 0; v < a.h; v++) {
    const y = I.y + (v + 0.5) * uy
    let n = 0, lo = Infinity, hi = -Infinity
    for (let u = 0; u < a.w; u++) {
      const x = I.x + (u + 0.5) * ux
      if (a.d[4 * (v * a.w + u) + 3] < 200 || !white(x, y)) continue
      n++; lo = Math.min(lo, x); hi = Math.max(hi, x)
    }
    if (n) rows.push([y, n, sign > 0 ? hi : lo, sign > 0 ? lo : hi])
  }
  if (!rows.length) return null
  const top = Math.max(...rows.map((r) => r[1]))
  const room: number[] = [], inner: number[] = [], width: number[] = []
  for (const [y, n, near, far] of rows) {
    if (n < 0.9 * top) continue
    let k = 0
    while (white(near + sign * (k + 1) * ux, y)) k++
    room.push(k * ux); inner.push(near + sign * ux / 2); width.push(Math.abs(near - far) + ux)
  }
  const med = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1]
  return { room: med(room), sign, inner: med(inner), w: med(width) }
}

export function closedLashLine(img: HTMLImageElement, L: LayerDef): ((x: number) => number) | null {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0)
  const d = g.getImageData(0, 0, w, h).data
  const ys: number[] = new Array(w).fill(NaN)
  for (let x = 0; x < w; x++) {
    let best = 255, by = -1
    for (let y = 0; y < h; y++) {
      const k = 4 * (y * w + x)
      if (d[k + 3] < 200) continue
      const l = 0.3 * d[k] + 0.59 * d[k + 1] + 0.11 * d[k + 2]
      if (l < best) { best = l; by = y }
    }
    if (by >= 0 && best < 110) ys[x] = by
  }
  const found = ys.filter((v) => !Number.isNaN(v)).length
  if (found < 0.2 * w) return null
  const pts: [number, number][] = []
  ys.forEach((v, x) => { if (!Number.isNaN(v)) pts.push([L.x + (x + 0.5) * (L.w / w), L.y + (v + 0.5) * (L.h / h)]) })
  const fit = (P: [number, number][]) => {  // least squares y = a + b u + c u², u centred and scaled for conditioning
    const m = P.reduce((s, p) => s + p[0], 0) / P.length, sc = Math.max(1, (P[P.length - 1][0] - P[0][0]) / 2)
    const S = new Array(5).fill(0), T = [0, 0, 0]
    for (const [x, y] of P) { const u = (x - m) / sc; let q = 1; for (let k = 0; k < 5; k++) { S[k] += q; if (k < 3) T[k] += q * y; q *= u } }
    const M = [[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]]
    const det = (A: number[][]) => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0])
    const D = det(M)
    if (!(Math.abs(D) > 1e-9)) return null  // too few distinct columns for a curve
    const co = [0, 1, 2].map((j) => det(M.map((r, i) => r.map((v, k) => (k === j ? T[i] : v)))) / D)
    if (!co.every(Number.isFinite)) return null
    return (x: number) => { const u = (x - m) / sc; return co[0] + co[1] * u + co[2] * u * u }
  }
  let f = fit(pts)
  if (!f) return null
  const res = pts.map(([x, y]) => Math.abs(y - f!(x))).sort((a, b) => a - b)
  const tol = Math.max(1.5, 2.5 * res[res.length >> 1])
  let used = pts
  const kept = pts.filter(([x, y]) => Math.abs(y - f!(x)) <= tol)
  const refit = kept.length >= 0.6 * pts.length ? fit(kept) : null
  if (refit) { f = refit; used = kept }
  const x0 = used[0][0], x1 = used[used.length - 1][0], line = f
  return (x: number) => line(Math.min(x1, Math.max(x0, x)))
}
