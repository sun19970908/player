// Soft parts (model.json `rig.parts`, format 4.3): regions of the picture that move on their own, added to a character
// after it is built and without changing any image. A part is a field of weights over the model's lattice, a way the
// weights move what lies in it, and the drivers that push it. Every layer's vertices inside the field move by the same
// rule, so whatever lies there (an ear, the copy of it painted into the hair behind, the hair at its base) moves as one
// picture and nothing under it is uncovered.
//
// Three kinds: an upright animal ear, a band along its spine that turns about its root, a damped spring thrown by the
// head's motion and now and then a twitch; a cheek, an ellipse a pointer presses and pulls; and a soft mass, one or two
// lobes each moving whole as the body moves. Any of them may carry the shared blocks: cuts, pins, a mask and layer
// groups left still. Kinds this player does not know are skipped, and so is a part that needs a field it does not know;
// a part that is not valid is dropped: the model plays on without it, as a player from before 4.3 plays it.
import { GROUPS, LIMITS } from './format'
import type { CheekDef, EarDef, MassDef, SharedDef } from './model'
// their strengths, which the renderer reads every frame, are in the core (parts-gain.ts)
export { PARTS_GAIN_MAX, partsGain } from './parts-gain'

/** the shared building blocks as the player plays them */
export interface Shared {
  cuts: { axis: 'x' | 'y'; from: number; to: number }[]
  pins: { line: [number, number][]; near: number; far: number }[]
  /** the grid's first point, its step (model px), its size in points, a value 0-255 a point, row by row */
  mask: { x0: number; y0: number; step: number; w: number; h: number; data: Uint8Array } | null
  avoid: string[]
}
/** an ear as the player plays it: every field there and in range */
export type Ear = Required<Omit<EarDef, keyof SharedDef>> & Shared
export type Cheek = Required<Omit<CheekDef, keyof SharedDef>> & Shared
export type Mass = Required<Omit<MassDef, keyof SharedDef | 'pair'>> & { pair: { hz: number; gain: number } } & Shared
/** a part as the player plays it */
export type Part = Ear | Cheek | Mass

/** each ear field's default and range (FORMAT.md Appendix E): the values the ears were tuned to */
export const EAR = {
  feather: [0.35, 0, 2], bend: [1, 0.05, 1], hz: [5, 0.5, 20], damp: [0.5, 0, 2], drive: [4, 0, 20], max_angle: [12, 0, 45],
  hang: [0, 0, 1], twitch: [7, 0, 30],
} as const satisfies Record<string, readonly [number, number, number]>
export const EAR_EVERY: readonly [number, number] = [5, 10]
/** twitch_every's range (s) */
export const EVERY_RANGE: readonly [number, number] = [1, 120]
/** a cheek's: as the pinching was tuned */
export const CHEEK = {
  core: [0.4, 0.05, 0.95], hz: [5, 0.5, 20], damp: [0.3, 0.05, 2], inward: [0.4, 0, 1], press: [0.45, 0, 1], squish: [0.5, 0, 1],
} as const satisfies Record<string, readonly [number, number, number]>
/** a cheek's reach when the model gives none, a share of its radius across */
export const CHEEK_REACH = 0.16
/** a mass's (the head, the breath and the talk have ranges by the canvas: MASS_SCALED) */
export const MASS = {
  hz: [2, 0.5, 6], damp: [0.3, 0.05, 1.5], swing: [0.12, 0, 0.5], squash: [0.15, 0, 0.5], drive: [0.5, 0, 3], side: [1, 0, 1.5],
  lag: [0.05, 0, 0.3],
} as const satisfies Record<string, readonly [number, number, number]>
/** the band past a lobe, and its range */
export const MASS_BAND: readonly [number, number, number] = [1.2, 0.9, 0.9], BAND_RANGE: readonly [number, number] = [0.2, 3]
/** the second lobe's spring, and its ranges */
export const MASS_PAIR = { hz: [0.92, 0.7, 1], gain: [0.9, 0.5, 1] } as const
/** the head (px a degree), the breath (px) and the talk (px per opening per second): 0 when missing, at most this share of
 *  the canvas's longer side (a size the motion never comes near, on any canvas) */
export const MASS_SCALED = { head: 1 / 50, breath: 1 / 50, talk: 1 / 2 } as const
/** the kinds this player plays */
export const PART_KINDS: readonly string[] = ['ear', 'cheek', 'mass']
const SHARED_FIELDS = ['kind', 'id', 'needs', 'cuts', 'pins', 'mask', 'avoid'] as const
const KIND_FIELDS: Readonly<Record<Part['kind'], ReadonlySet<string>>> = {
  ear: new Set([...SHARED_FIELDS, 'spine', 'width', 'twitch_every', ...Object.keys(EAR)]),
  cheek: new Set([...SHARED_FIELDS, 'center', 'radius', 'reach', ...Object.keys(CHEEK)]),
  mass: new Set([...SHARED_FIELDS, 'lobes', 'band', 'pair', 'head', 'breath', 'talk', 'max', ...Object.keys(MASS)]),
}
/** every field name a 4.3 part has: a part that `needs` a name its kind does not know is for a newer player
 *  @internal */
export const PART_FIELDS: ReadonlySet<string> = new Set([...KIND_FIELDS.ear, ...KIND_FIELDS.cheek, ...KIND_FIELDS.mass])
/** a part's id: as a layer's (the schema's id) */
const ID = /^[A-Za-z][A-Za-z0-9_]{0,63}$/

/** A twitch is a short push on the spring (sin², TWITCH_PUSH s): it eases in over two or three frames at 60 fps instead
 *  of jumping, and the spring brings the ear back. A character's ears share one rhythm: each time one of them twitches,
 *  or both (TWITCH_BOTH of the time, the second 60-90 ms later), at its own strength times 0.8-1.2. The first comes
 *  2-6 s after the model loads
 *  @internal */
export const TWITCH_PUSH = 0.07, TWITCH_BOTH = 0.35
/** the second ear's lag: from TWITCH_LAG, up to TWITCH_LAG_SPREAD more (s)
 *  @internal */
export const TWITCH_LAG = 0.06, TWITCH_LAG_SPREAD = 0.03
/** the first twitch: TWITCH_FIRST after the load, up to TWITCH_FIRST_SPREAD more (s)
 *  @internal */
export const TWITCH_FIRST = 2, TWITCH_FIRST_SPREAD = 4
/** at most this many of a part's pushes at once (they last TWITCH_PUSH s, a second or more apart) */
const PULSES = 4
/** a spring this close to rest is at rest exactly: the frame draws as without it */
const REST_ANGLE = 1e-5, REST_SPEED = 1e-4

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const point = (q: unknown): q is [number, number] => Array.isArray(q) && q.length === 2 && finite(q[0]) && finite(q[1])
const B64 = /^[A-Za-z0-9+/]*={0,2}$/

/** The soft parts of a model this player plays: its rig.parts read as untrusted input. Never throws: an entry of a kind
 *  this player does not know, or that needs a field it does not know, is skipped; one that is not valid (FORMAT.md
 *  Appendix E) is dropped and said so through `warn`; a list that is no list, or longer than LIMITS.parts, is not read
 *  at all. A field missing or null takes its default (null: a build's None, as everywhere in the model); a number out of
 *  its range is brought into it, a length past the canvas's longer side to that side. Ids are unique across the kinds.
 *  At most LIMITS.ears ears, LIMITS.cheeks cheeks and LIMITS.masses masses, and LIMITS.maskBytes of masks in all */
export function readParts(model: { canvas: [number, number]; rig?: { parts?: unknown } }, warn: (why: string) => void = () => {}): Part[] {
  const raw = model.rig?.parts
  if (raw == null) return []
  if (!Array.isArray(raw) || raw.length > LIMITS.parts) { warn(`rig.parts is not a list of at most ${LIMITS.parts}: none of it is played`); return [] }
  const [W, H] = model.canvas, side = Math.max(W, H)
  const inside = ([x, y]: [number, number]) => x >= -W && x <= 2 * W && y >= -H && y <= 2 * H
  const parts: Part[] = [], ids = new Set<string>(), count: Record<string, number> = {}
  const most: Record<string, number> = { ear: LIMITS.ears, cheek: LIMITS.cheeks, mass: LIMITS.masses }
  let maskBytes = 0
  for (const e of raw as unknown[]) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) { warn('a part is not an object'); continue }
    const d = e as Record<string, unknown>
    const kind = d.kind
    if (kind !== 'ear' && kind !== 'cheek' && kind !== 'mass') continue  // a kind for a newer player (or none)
    const id = typeof d.id === 'string' && ID.test(d.id) && !ids.has(d.id) ? d.id : null
    const name = id ?? (typeof d.id === 'string' ? d.id.slice(0, 64) : `(${typeof d.id} id)`)
    const bad = (why: string) => { warn(`part ${name} is not played: ${why}`); return null }
    if (d.needs != null) {
      const n = d.needs
      if (!Array.isArray(n) || n.length > LIMITS.needs || !n.every((f) => typeof f === 'string')) { bad(`its needs is not a list of at most ${LIMITS.needs} names`); continue }
      if (n.some((f) => !KIND_FIELDS[kind].has(f as string))) continue  // for a newer player, as a kind it does not know
    }
    if (!id) { bad('its id is missing, not an id, or used twice'); continue }
    // a number field: null or missing its default, a number brought into its range, anything else not valid
    const nums = <K extends string>(table: Readonly<Record<K, readonly [number, number, number]>>, into: Record<string, unknown>) => {
      for (const [k, [def, lo, hi]] of Object.entries(table) as [K, readonly [number, number, number]][]) {
        const v = d[k]
        if (v == null) into[k] = def
        else if (finite(v)) into[k] = clamp(v, lo, hi)
        else return bad(`its ${k} is not a number`)
      }
      return true
    }
    const shared = readShared(d, inside, bad)
    if (!shared) continue
    let part: Part | null = null
    if (kind === 'ear') part = readEar(d, id, side, inside, bad, nums)
    else if (kind === 'cheek') part = readCheek(d, id, side, inside, bad, nums)
    else part = readMass(d, id, side, inside, bad, nums)
    if (!part) continue
    Object.assign(part, shared)
    if ((count[kind] ?? 0) >= most[kind]) { bad(`a model has at most ${most[kind]} of kind ${kind}`); continue }
    const bytes = maskBytes + (shared.mask?.data.length ?? 0)
    if (bytes > LIMITS.maskBytes) { bad(`the masks come to more than ${LIMITS.maskBytes} bytes`); continue }
    maskBytes = bytes
    count[kind] = (count[kind] ?? 0) + 1
    ids.add(id)
    parts.push(part)
  }
  return parts
}

type Bad = (why: string) => null
type Nums = <K extends string>(table: Readonly<Record<K, readonly [number, number, number]>>, into: Record<string, unknown>) => true | null

function readEar(d: Record<string, unknown>, id: string, side: number, inside: (q: [number, number]) => boolean, bad: Bad, nums: Nums): Ear | null {
  const s = d.spine
  if (!Array.isArray(s) || s.length < 2 || s.length > LIMITS.partPoints || !s.every(point)) return bad(`its spine is not 2 to ${LIMITS.partPoints} points`)
  if (!s.every(inside)) return bad('its spine leaves the canvas')
  let len = 0
  for (let i = 1; i < s.length; i++) { const dx = s[i][0] - s[i - 1][0], dy = s[i][1] - s[i - 1][1]; len += Math.sqrt(dx * dx + dy * dy) }
  if (!(len >= 4)) return bad('its spine is shorter than 4 px')
  if (!point(d.width) || !(d.width[0] > 0 && d.width[1] > 0)) return bad('its width is not two numbers above 0')
  const ear = { kind: 'ear', id, spine: s.map(([x, y]) => [x, y]), width: [Math.min(d.width[0], side), Math.min(d.width[1], side)] } as unknown as Ear
  if (!nums(EAR, ear as unknown as Record<string, unknown>)) return null
  const ev = d.twitch_every
  if (ev == null) ear.twitch_every = [...EAR_EVERY]
  else if (point(ev)) {
    const a = clamp(ev[0], EVERY_RANGE[0], EVERY_RANGE[1])
    ear.twitch_every = [a, clamp(ev[1], a, EVERY_RANGE[1])]
  } else return bad('its twitch_every is not two numbers')
  return ear
}

function readCheek(d: Record<string, unknown>, id: string, side: number, inside: (q: [number, number]) => boolean, bad: Bad, nums: Nums): Cheek | null {
  if (!point(d.center) || !inside(d.center)) return bad('its center is not a point on the canvas')
  if (!point(d.radius) || !(d.radius[0] > 0 && d.radius[1] > 0)) return bad('its radius is not two numbers above 0')
  const radius: [number, number] = [clamp(d.radius[0], 1, side), clamp(d.radius[1], 1, side)]
  const cheek = { kind: 'cheek', id, center: [d.center[0], d.center[1]], radius } as unknown as Cheek
  if (!nums(CHEEK, cheek as unknown as Record<string, unknown>)) return null
  if (d.reach == null) cheek.reach = CHEEK_REACH * radius[0]
  else if (finite(d.reach) && d.reach > 0) cheek.reach = Math.min(d.reach, side)
  else return bad('its reach is not a number above 0')
  return cheek
}

function readMass(d: Record<string, unknown>, id: string, side: number, inside: (q: [number, number]) => boolean, bad: Bad, nums: Nums): Mass | null {
  const L = d.lobes
  if (!Array.isArray(L) || L.length < 1 || L.length > LIMITS.lobes) return bad(`its lobes are not 1 to ${LIMITS.lobes}`)
  const lobes: Mass['lobes'] = []
  for (const l of L as unknown[]) {
    const o = l as { center?: unknown; radius?: unknown } | null
    if (!o || typeof o !== 'object' || !point(o.center) || !inside(o.center) || !point(o.radius) || !(o.radius[0] > 0 && o.radius[1] > 0)) return bad('a lobe is not a center on the canvas and a radius above 0')
    lobes.push({ center: [o.center[0], o.center[1]], radius: [clamp(o.radius[0], 1, side), clamp(o.radius[1], 1, side)] })
  }
  lobes.sort((a, b) => a.center[0] - b.center[0])  // left first: the second follows the pair's spring
  if (!finite(d.max) || !(d.max > 0)) return bad('its max is not a number above 0')
  const mass = { kind: 'mass', id, lobes, max: Math.min(d.max, side) } as unknown as Mass
  if (!nums(MASS, mass as unknown as Record<string, unknown>)) return null
  const scaled = (k: keyof typeof MASS_SCALED, v: unknown): number | null => (v == null ? 0 : finite(v) ? clamp(v, 0, MASS_SCALED[k] * side) : null)
  const br = scaled('breath', d.breath), tk = scaled('talk', d.talk)
  if (br === null || tk === null) return bad('its breath or talk is not a number')
  mass.breath = br; mass.talk = tk
  if (d.head == null) mass.head = [0, 0, 0]
  else if (Array.isArray(d.head) && d.head.length === 3 && d.head.every(finite)) mass.head = d.head.map((v) => clamp(v, 0, MASS_SCALED.head * side)) as [number, number, number]
  else return bad('its head is not three numbers')
  if (d.band == null) mass.band = [...MASS_BAND]
  else if (Array.isArray(d.band) && d.band.length === 3 && d.band.every(finite)) mass.band = d.band.map((v) => clamp(v, BAND_RANGE[0], BAND_RANGE[1])) as [number, number, number]
  else return bad('its band is not three numbers')
  const p = d.pair as { hz?: unknown; gain?: unknown } | null | undefined
  if (p != null && (typeof p !== 'object' || Array.isArray(p) || (p.hz != null && !finite(p.hz)) || (p.gain != null && !finite(p.gain)))) return bad('its pair is not an object of numbers')
  mass.pair = { hz: p?.hz == null ? MASS_PAIR.hz[0] : clamp(p.hz as number, MASS_PAIR.hz[1], MASS_PAIR.hz[2]),
    gain: p?.gain == null ? MASS_PAIR.gain[0] : clamp(p.gain as number, MASS_PAIR.gain[1], MASS_PAIR.gain[2]) }
  return mass
}

/** the shared building blocks of a part (null: not valid, said so through `bad`) */
function readShared(d: Record<string, unknown>, inside: (q: [number, number]) => boolean, bad: Bad): Shared | null {
  const out: Shared = { cuts: [], pins: [], mask: null, avoid: [] }
  if (d.cuts != null) {
    if (!Array.isArray(d.cuts) || d.cuts.length > LIMITS.cuts) return bad(`its cuts are not a list of at most ${LIMITS.cuts}`)
    for (const c of d.cuts as unknown[]) {
      const o = c as { axis?: unknown; from?: unknown; to?: unknown } | null
      if (!o || (o.axis !== 'x' && o.axis !== 'y') || !finite(o.from) || !finite(o.to) || o.from === o.to) return bad('a cut is not an axis and two different numbers')
      out.cuts.push({ axis: o.axis, from: o.from, to: o.to })
    }
  }
  if (d.pins != null) {
    if (!Array.isArray(d.pins) || d.pins.length > LIMITS.pins) return bad(`its pins are not a list of at most ${LIMITS.pins}`)
    for (const q of d.pins as unknown[]) {
      const o = q as { line?: unknown; near?: unknown; far?: unknown } | null
      const line = o?.line
      if (!o || !Array.isArray(line) || line.length < 2 || line.length > LIMITS.partPoints || !line.every(point) || !line.every(inside)) return bad(`a pin's line is not 2 to ${LIMITS.partPoints} points on the canvas`)
      if (!finite(o.near) || !finite(o.far) || !(o.near >= 0) || !(o.far > o.near)) return bad('a pin\'s near and far are not 0 <= near < far')
      out.pins.push({ line: line.map(([x, y]: [number, number]) => [x, y]), near: o.near, far: o.far })
    }
  }
  if (d.mask != null) {
    const m = d.mask as { origin?: unknown; step?: unknown; size?: unknown; data?: unknown }
    if (typeof m !== 'object' || !point(m.origin) || !inside(m.origin) || !finite(m.step) || !point(m.size)) return bad('its mask is not an origin, a step and a size')
    const [w, h] = m.size
    if (!(Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1 && w * h <= LIMITS.maskCells)) return bad(`its mask's size is not whole numbers of at most ${LIMITS.maskCells} points`)
    // the length and the alphabet first: nothing is decoded that is not what it should be
    if (typeof m.data !== 'string' || m.data.length !== 4 * Math.ceil((w * h) / 3) || !B64.test(m.data)) return bad('its mask\'s data is not base64 of its size')
    let text: string
    try { text = atob(m.data) } catch { return bad('its mask\'s data is not base64') }
    if (text.length !== w * h) return bad('its mask\'s data is not base64 of its size')
    const bytes = new Uint8Array(w * h)
    for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i)
    out.mask = { x0: m.origin[0], y0: m.origin[1], step: clamp(m.step, 2, 64), w, h, data: bytes }
  }
  if (d.avoid != null) {
    if (!Array.isArray(d.avoid) || d.avoid.length > GROUPS.length || !d.avoid.every((g) => GROUPS.includes(g as string))) return bad('its avoid is not a list of layer groups')
    out.avoid = [...new Set(d.avoid as string[])]
  }
  return out
}

// ------------------------------------------------------------------------------------------------ the field

/** where a part acts: its weight (0..1) at a place at rest, model px, and a box outside which it is 0
 *  @internal */
export interface SoftField {
  at(x: number, y: number): number
  /** [x0, y0, x1, y1] */
  box: [number, number, number, number]
  /** the work of one at(), in the units the load's budget counts (segments of the spine and of the pins) */
  cost: number
}

const smooth = (e0: number, e1: number, x: number) => {
  if (!(e1 > e0)) return x < e0 ? 0 : 1
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** a point's distance to a polyline */
function lineDist(x: number, y: number, line: [number, number][]): number {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const ax = line[i - 1][0], ay = line[i - 1][1], vx = line[i][0] - ax, vy = line[i][1] - ay, L2 = vx * vx + vy * vy
    const t = L2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * vx + (y - ay) * vy) / L2)) : 0
    const dx = x - ax - t * vx, dy = y - ay - t * vy
    best = Math.min(best, Math.sqrt(dx * dx + dy * dy))
  }
  return best
}

/** a mask's value at (x, y), 0..1: bilinear between its points, clamped to its edge outside it
 *  @internal */
export function maskAt(m: NonNullable<Shared['mask']>, x: number, y: number): number {
  const fx = Math.min(m.w - 1, Math.max(0, (x - m.x0) / m.step)), fy = Math.min(m.h - 1, Math.max(0, (y - m.y0) / m.step))
  const i = Math.min(Math.max(0, m.w - 2), Math.floor(fx)), j = Math.min(Math.max(0, m.h - 2), Math.floor(fy))
  const u = m.w > 1 ? fx - i : 0, v = m.h > 1 ? fy - j : 0, D = m.data, i2 = Math.min(m.w - 1, i + 1), j2 = Math.min(m.h - 1, j + 1)
  const a = D[j * m.w + i], b = D[j * m.w + i2], c = D[j2 * m.w + i], e = D[j2 * m.w + i2]
  return ((a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + e * u) * v) / 255
}

/** the shared blocks' weight at (x, y): the cuts, the pins and the mask, multiplied
 *  @internal */
export function sharedAt(s: Shared, x: number, y: number): number {
  let w = 1
  for (const c of s.cuts) {
    const v = c.axis === 'x' ? x : y
    w *= c.from < c.to ? smooth(c.from, c.to, v) : 1 - smooth(c.to, c.from, v)
    if (w <= 0) return 0
  }
  for (const p of s.pins) { w *= smooth(p.near, p.far, lineDist(x, y, p.line)); if (w <= 0) return 0 }
  if (s.mask) w *= maskAt(s.mask, x, y)
  return w
}
const pinCost = (s: Shared) => s.pins.reduce((n, p) => n + p.line.length - 1, 0)
const plain = (s: Shared) => !s.cuts.length && !s.pins.length && !s.mask

/** An ear's field: the distance along the spine to the point of it nearest (x, y), as a share of its length, rising
 *  smoothly to 1 at `bend`; times 1 within the width there, easing to 0 across the feather; times the shared blocks
 *  @internal */
export function spineField(e: Ear): SoftField {
  const s = e.spine, n = s.length - 1
  const ax = new Float64Array(n), ay = new Float64Array(n), vx = new Float64Array(n), vy = new Float64Array(n), L2 = new Float64Array(n), L = new Float64Array(n)
  let len = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i < n; i++) {
    ax[i] = s[i][0]; ay[i] = s[i][1]; vx[i] = s[i + 1][0] - ax[i]; vy[i] = s[i + 1][1] - ay[i]
    L2[i] = vx[i] * vx[i] + vy[i] * vy[i]; L[i] = Math.sqrt(L2[i]); len += L[i]
  }
  for (const [x, y] of s) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  const fe = e.feather * e.width[0], pad = Math.max(e.width[0], e.width[1]) + fe + 1
  const bare = plain(e)
  return {
    box: [x0 - pad, y0 - pad, x1 + pad, y1 + pad],
    cost: n + pinCost(e),
    at(x, y) {
      let bd = Infinity, bs = 0, acc = 0
      for (let i = 0; i < n; i++) {
        if (L2[i] > 0) {
          const t = Math.min(1, Math.max(0, ((x - ax[i]) * vx[i] + (y - ay[i]) * vy[i]) / L2[i]))
          const dx = x - ax[i] - t * vx[i], dy = y - ay[i] - t * vy[i], d = Math.sqrt(dx * dx + dy * dy)
          if (d < bd) { bd = d; bs = acc + t * L[i] }
        }
        acc += L[i]
      }
      const u = bs / len
      const hw = e.width[0] + (e.width[1] - e.width[0]) * u
      const w = smooth(0, e.bend, u) * (1 - smooth(hw, hw + fe, bd))
      return bare || w <= 0 ? w : w * sharedAt(e, x, y)
    },
  }
}

/** a cheek's dent reach at (x, y) */
function cheekEnv(c: Cheek, x: number, y: number): number {
  const q = Math.sqrt(((x - c.center[0]) / c.radius[0]) ** 2 + ((y - c.center[1]) / c.radius[1]) ** 2)
  if (q >= 1) return 0
  const w = 1 - smooth(0.8, 1, q)
  return w > 0 ? w * sharedAt(c, x, y) : 0
}

/** A cheek's field: full within `core` of its radii, falling smoothly to 0 at the ellipse; times the shared blocks. `env`:
 *  how far a press's dent reaches there (the ellipse's rim and the shared blocks, not the core)
 *  @internal */
export function cheekField(c: Cheek): SoftField & { env(x: number, y: number): number } {
  const [cx, cy] = c.center, [rx, ry] = c.radius
  const d = (x: number, y: number) => Math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)
  return {
    box: [cx - rx, cy - ry, cx + rx, cy + ry],
    cost: 1 + pinCost(c),
    at(x, y) { const q = d(x, y); if (q >= 1) return 0; const w = 1 - smooth(c.core, 1, q); return w > 0 ? w * sharedAt(c, x, y) : 0 },
    env(x, y) { return cheekEnv(c, x, y) },
  }
}

/** a lobe's weight at (x, y): 1 inside it, falling off outside it over its band, longest up (`up`), across `side`,
 *  down `down`, between them by the angle: the band is side + (up or down - side) uy²/d²; and where the point lies in the
 *  lobe's frame (1 at its outline), into `at`
 *  @internal */
export function lobeAt(l: Mass['lobes'][number], band: Mass['band'], x: number, y: number, at?: [number, number]): number {
  const ux = (x - l.center[0]) / l.radius[0], uy = (y - l.center[1]) / l.radius[1], d = Math.sqrt(ux * ux + uy * uy)
  if (at) { at[0] = ux; at[1] = uy }
  if (d <= 1) return 1
  const v = uy < 0 ? band[0] : band[2], b = band[1] + (v - band[1]) * (uy * uy) / (d * d)
  return 1 - smooth(1, 1 + b, d)
}

/** A mass's field: its lobes' weights joined smoothly (1 - (1 - a)(1 - b)); times the shared blocks
 *  @internal */
export function massField(m: Mass): SoftField {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const reach = 1 + Math.max(...m.band)
  for (const l of m.lobes) {
    x0 = Math.min(x0, l.center[0] - l.radius[0] * reach); x1 = Math.max(x1, l.center[0] + l.radius[0] * reach)
    y0 = Math.min(y0, l.center[1] - l.radius[1] * reach); y1 = Math.max(y1, l.center[1] + l.radius[1] * reach)
  }
  return {
    box: [x0, y0, x1, y1],
    cost: m.lobes.length + pinCost(m),
    at(x, y) {
      let rest = 1
      for (const l of m.lobes) rest *= 1 - lobeAt(l, m.band, x, y)
      const w = 1 - rest
      return w > 0 ? w * sharedAt(m, x, y) : 0
    },
  }
}

/** a part's field, by its kind
 *  @internal */
export function fieldOf(p: Part): SoftField {
  return p.kind === 'ear' ? spineField(p) : p.kind === 'cheek' ? cheekField(p) : massField(p)
}

/** where a layer's mesh can have vertices: its box out to the lattice points round it, [x0, y0, x1, y1] (model px)
 *  @internal */
export function latticeBox(b: { x: number; y: number; w: number; h: number }, cell: number): [number, number, number, number] {
  return [Math.floor(b.x / cell) * cell, Math.floor(b.y / cell) * cell, Math.ceil((b.x + b.w) / cell) * cell, Math.ceil((b.y + b.h) / cell) * cell]
}

/** The parts, in order, whose fields a load can weigh within LIMITS: for each, the vertices its box could hold (every
 *  lattice point inside it of each layer's latticeBox, which no mesh exceeds) times the work of one weight. The parts
 *  past the budget are dropped, said so through `warn`
 *  @internal */
export function withinBudget<P extends { field: SoftField; id: string }>(parts: P[], boxes: { x: number; y: number; w: number; h: number }[], cell: number,
  warn: (why: string) => void = () => {}): P[] {
  let vertices = 0, work = 0
  const kept: P[] = []
  for (const p of parts) {
    const [bx0, by0, bx1, by1] = p.field.box
    let v = 0
    for (const b of boxes) {
      const [lx0, ly0, lx1, ly1] = latticeBox(b, cell)
      const x0 = Math.max(bx0, lx0), y0 = Math.max(by0, ly0), x1 = Math.min(bx1, lx1), y1 = Math.min(by1, ly1)
      if (x1 < x0 || y1 < y0) continue
      v += (Math.floor(x1 / cell) - Math.ceil(x0 / cell) + 1) * (Math.floor(y1 / cell) - Math.ceil(y0 / cell) + 1)
    }
    if (vertices + v > LIMITS.partVertices || work + v * (p.field.cost + 1) > LIMITS.partWork) { warn(`part ${p.id} is not played: its field would cover more than this player weighs`); continue }
    vertices += v; work += v * (p.field.cost + 1)
    kept.push(p)
  }
  return kept
}

// ------------------------------------------------------------------------------------------------ motion and drivers

/** what a part's spring reads each physics sub-step
 *  @internal */
export interface SoftInput {
  dt: number
  /** the time at the sub-step's end (s) */
  time: number
  /** the part's strength (partsGains): 0 is off */
  gain: number
  /** where the head puts an ear's root, or the body a mass's middle, this sub-step (model px) */
  root: [number, number]
  /** the head's roll (rad) */
  roll: number
  /** a mass's: the mouth's opening (0..1) and the breath (the torso's, its four factors multiplied) */
  mouth?: number; breath?: number
}

/** a part as it plays: how its weights move a vertex ('turn': about the root by the spring's angle times the weight;
 *  'shift': by a spring's offset times the weight)
 *  @internal */
export interface SoftPart {
  kind: Part['kind']
  id: string
  def: Part
  field: SoftField
  motion: 'turn' | 'shift'
}
interface RunBase {
  part: SoftPart
  /** the root's (or the middle's) place, speed and acceleration (smoothed), as the springs read them */
  p: [number, number]; v: [number, number]; a: [number, number]; started: boolean
}
/** an ear's motion: its spring's angle
 *  @internal */
export interface TurnRun extends RunBase {
  kind: 'ear'
  def: Ear
  /** the root (model px at rest), the unit axis from it to the tip, the tip's distance, the twitch's outward sign */
  root: [number, number]; ax: [number, number]; reach: number; out: number
  /** the spring's angle (rad) and speed */
  theta: number; omega: number
  /** pushes under way: their start (s) and strength at the top (rad/s²) */
  pulses: { t0: number; k: number }[]
  /** the push strength that peaks this spring at 1 rad */
  unit: number
}
/** a cheek's or a mass's motion: a 2D spring a lobe (a cheek has one), its offset as shown
 *  @internal */
export interface ShiftRun extends RunBase {
  kind: 'cheek' | 'mass'
  def: Cheek | Mass
  /** where the body's motion is measured (model px at rest): a cheek's centre, the mean of a mass's lobes' centres */
  anchor: [number, number]
  /** the springs: 1 or 2 */
  lobes: number
  /** each spring's offset and speed (model px, px/s), x y pairs; and the offsets as shown (the soft limit taken) */
  x: Float64Array; u: Float64Array; shown: Float64Array
  /** the last sub-step's mouth opening */
  mouth: number
  /** a cheek's: the pointer holding it (where it went down, model px as drawn; the drag since, turned into the rest
   *  frame; whether it has moved past DRAG_SLOP; when it went down and up; whether the system took it), the press's dent
   *  (1 pressed in, past 0 on the rebound) and its speed, where the press went down (at rest), the way toward the face's
   *  middle, and the farthest the cheek may be pulled before its mesh would fold over (foldCap) */
  hold: { on: boolean; at: [number, number]; drag: [number, number]; moved: boolean; t0: number; up: number; cancel: boolean; last: number }
  press: number; pv: number; pressAt: [number, number]; dir: [number, number]; cap: number; caps: Float64Array | null
  /** the steepest the dent of strength 1 at the press bends the meshes drawn (dentNorm; 1 where no mesh says) */
  dentNorm: number
}
/** @internal */
export type SoftRun = TurnRun | ShiftRun

/** the push strength that peaks a spring of `hz`, `damp` at 1 rad (a short simulation, once per part)
 *  @internal */
export function pulseUnit(hz: number, damp: number): number {
  const w = 2 * Math.PI * hz, z = damp, h = 1 / 960
  let th = 0, om = 0, peak = 0
  for (let t = 0; t < 0.6; t += h) {
    const f = t < TWITCH_PUSH ? Math.sin((Math.PI * t) / TWITCH_PUSH) ** 2 : 0
    om += (-w * w * th - 2 * z * w * om + f) * h; th += om * h
    peak = Math.max(peak, th)
  }
  return peak > 0 ? 1 / peak : 0
}

/** the head's motion: the tip lags the root, so the root's acceleration across the ear's axis (which turns with the
 *  head's roll) turns it, `drive` times as much as a free pendulum of its length */
function earInertia(R: TurnRun, k: SoftInput): number {
  const c = Math.cos(k.roll), s = Math.sin(k.roll)
  const ex = R.ax[0] * c - R.ax[1] * s, ey = R.ax[0] * s + R.ax[1] * c
  const across = -(R.a[0] * -ey + R.a[1] * ex) / R.reach
  return R.def.drive * k.gain * across
}

/** the twitches of one character's ears: one rhythm for all of them (see TWITCH_PUSH)
 *  @internal */
export class Twitches {
  /** when the next one starts */
  next: number
  /** twitches decided, waiting for their start: the time, the part, degrees */
  pending: { t: number; R: TurnRun; deg: number }[] = []
  private random: () => number
  constructor(random: () => number, now: number) {
    this.random = random
    this.next = now + TWITCH_FIRST + this.random() * TWITCH_FIRST_SPREAD
  }
  frame(turns: TurnRun[], time: number, gain: number) {
    if (gain <= 0) this.pending = []
    if (time < this.next) return
    const tw = turns.filter((R) => R.def.twitch > 0)
    if (gain > 0 && tw.length) {
      const both = this.random() < TWITCH_BOTH, first = Math.floor(this.random() * tw.length)
      tw.forEach((R, k) => {
        if (!both && k !== first) return
        const deg = R.def.twitch * (0.8 + 0.4 * this.random()) * gain
        const t = time + (both && k !== first ? TWITCH_LAG + TWITCH_LAG_SPREAD * this.random() : 0)
        this.pending.push({ t, R, deg })
      })
    }
    const ev = (tw[0] ?? turns[0])?.def.twitch_every ?? EAR_EVERY
    this.next = time + ev[0] + this.random() * (ev[1] - ev[0])
  }
  force(R: TurnRun, k: SoftInput) {
    if (this.pending.length) {
      for (const q of this.pending) if (q.R === R && q.t <= k.time) { R.pulses.push({ t0: q.t, k: R.out * R.unit * (q.deg * Math.PI) / 180 }); q.t = Infinity }
      if (R.pulses.length > PULSES) R.pulses.splice(0, R.pulses.length - PULSES)
    }
    let push = 0
    for (const q of R.pulses) { const u = k.time - q.t0; if (u > 0 && u < TWITCH_PUSH) push += q.k * Math.sin((Math.PI * u) / TWITCH_PUSH) ** 2 }
    if (R.pulses.length && k.time - R.pulses[0].t0 > TWITCH_PUSH) R.pulses = R.pulses.filter((q) => k.time - q.t0 <= TWITCH_PUSH)
    return push
  }
  /** after every part's sub-step: what has started is no longer waiting */
  settle() { if (this.pending.length) this.pending = this.pending.filter((q) => q.t !== Infinity) }
}

/** the twitches' own numbers when no seed is given: from the platform's random bytes, never from Math.random, which the
 *  idle motion draws its blinks and glances from (a model with soft parts, on or off, leaves that stream as it was)
 *  @internal */
export function softRandom(): () => number {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto
  const seed = c?.getRandomValues ? c.getRandomValues(new Uint32Array(1))[0] : (Date.now() ^ (performance.now() * 1e3)) >>> 0
  return seeded(seed)
}

/** a generator of numbers in [0, 1) from a seed (mulberry32): the same twitches on every run, for tests and recordings
 *  @internal */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** a soft limit: about v while small, never past m */
const softLimit = (v: number, m: number) => m * Math.tanh(v / m)
/** a shift spring this close to rest, with nothing pulling it from there, is at rest exactly (model px, px/s) */
const REST_PX = 1e-4, REST_PX_SPEED = 1e-3

/** A cheek held: its spring while held, stiff so it stays under the finger (Hz, damping ratio); the press's own, quick and
 *  hardly bouncing; a tap is held in at least MIN_PRESS s, so the quickest click dents it; a pointer that moves past
 *  DRAG_SLOP model px is a drag; it is taken where the cheek's weight is past TAKE (on hair a mask leaves out, it is not)
 *  @internal */
export const HOLD_HZ = 9, HOLD_DAMP = 0.85, PRESS_IN_HZ = 14, PRESS_IN_DAMP = 0.9, MIN_PRESS = 0.09, DRAG_SLOP = 4, TAKE = 0.15
/** the dent: its radius, a share of the cheek's smaller radius; its strength held within DENT_MAX, so the middle never
 *  folds through; and the share of the field's steepest slope a pull may reach before the mesh would fold (foldCap)
 *  @internal */
export const DENT_R = 0.4, DENT_MAX = 0.9, FOLD_SHARE = 0.65
/** what the pull and the dent together may bend a triangle, at most (1 turns it over)
 *  @internal */
export const BEND_MAX = 0.95

const freeHold = (): ShiftRun['hold'] => ({ on: false, at: [0, 0], drag: [0, 0], moved: false, t0: -Infinity, up: -Infinity, cancel: false, last: -Infinity })

/** A drag (dx, dy) as the cheek follows it: softly capped (tanh) at `reach`, and toward the face's middle (`dir`, a unit
 *  vector, or none) at `inward` of that: the drag is measured where inward counts 1 / inward as far, capped as one
 *  length there, and taken back
 *  @internal */
export function dragCap(dx: number, dy: number, dir: [number, number], reach: number, inward: number): [number, number] {
  const k = Math.max(1e-3, inward), a = dx * dir[0] + dy * dir[1], tx = dx - a * dir[0], ty = dy - a * dir[1], ia = a > 0 ? a / k : a
  const L = Math.sqrt(ia * ia + tx * tx + ty * ty)
  if (!(L > 1e-6) || !(reach > 0)) return [0, 0]
  const c = (reach * Math.tanh(L / reach)) / L, ca = ia * c * (a > 0 ? k : 1)
  return [ca * dir[0] + tx * c, ca * dir[1] + ty * c]
}

/** The steepest slope of weights `w` over a mesh (`rest` x y pairs, `tri` index triples), as the mesh interpolates them
 *  across each triangle. An offset u moved by weights turns a triangle inside out when u · its slope reaches -1: a pull
 *  of FOLD_SHARE / this never folds the mesh drawn (foldCap). A triangle of no area is passed over
 *  @internal */
export function meshSlope(rest: ArrayLike<number>, tri: ArrayLike<number>, w: ArrayLike<number>): number {
  let g = 0
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2], wa = w[a], wb = w[b], wc = w[c]
    if (wa === wb && wb === wc) continue
    const ax = rest[2 * a], ay = rest[2 * a + 1], ux = rest[2 * b] - ax, uy = rest[2 * b + 1] - ay, vx = rest[2 * c] - ax, vy = rest[2 * c + 1] - ay
    const det = ux * vy - uy * vx
    if (!(Math.abs(det) > 1e-9)) continue
    const db = wb - wa, dc = wc - wa, gx = (db * vy - dc * uy) / det, gy = (dc * ux - db * vx) / det
    g = Math.max(g, Math.sqrt(gx * gx + gy * gy))
  }
  return g
}
/** the farthest a cheek may be pulled over meshes whose steepest slope is `slope` (meshSlope)
 *  @internal */
export const foldCap = (slope: number) => (slope > 0 ? FOLD_SHARE / slope : Infinity)

/** directions round the circle measured for directional pull caps (pullSlopes, capAlong)
 *  @internal */
export const CAP_WAYS = 32
const CAP_COS = Float64Array.from({ length: CAP_WAYS }, (_, k) => Math.cos((2 * Math.PI * k) / CAP_WAYS))
const CAP_SIN = Float64Array.from({ length: CAP_WAYS }, (_, k) => Math.sin((2 * Math.PI * k) / CAP_WAYS))

/** For each direction round the circle, the steepest negative directional derivative -(u · grad w) over a mesh's
 *  triangles: pulling along u closes a triangle at rate max(0, -(u · grad w)), whereas pulling along +grad w only
 *  stretches it. Merges into `out` when given
 *  @internal */
export function pullSlopes(rest: ArrayLike<number>, tri: ArrayLike<number>, w: ArrayLike<number>, out: Float64Array = new Float64Array(CAP_WAYS)): Float64Array {
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2], wa = w[a], wb = w[b], wc = w[c]
    if (wa === wb && wb === wc) continue
    const ax = rest[2 * a], ay = rest[2 * a + 1], ux = rest[2 * b] - ax, uy = rest[2 * b + 1] - ay, vx = rest[2 * c] - ax, vy = rest[2 * c + 1] - ay
    const det = ux * vy - uy * vx
    if (!(Math.abs(det) > 1e-9)) continue
    const db = wb - wa, dc = wc - wa, gx = (db * vy - dc * uy) / det, gy = (dc * ux - db * vx) / det
    for (let k = 0; k < CAP_WAYS; k++) {
      const s = -(gx * CAP_COS[k] + gy * CAP_SIN[k])
      if (s > out[k]) out[k] = s
    }
  }
  return out
}

/** The farthest a cheek may be pulled along (dx, dy) without folding its mesh: takes the stricter of the two bounding
 *  sampled directions, never below R.cap
 *  @internal */
export function capAlong(R: { cap: number; caps: Float64Array | null }, dx: number, dy: number): number {
  if (!R.caps || !(dx * dx + dy * dy > 1e-12)) return R.cap
  const a = (((Math.atan2(dy, dx) / (2 * Math.PI)) % 1) + 1) % 1 * CAP_WAYS
  const i0 = Math.floor(a) % CAP_WAYS, i1 = (i0 + 1) % CAP_WAYS
  return Math.max(R.cap, Math.min(R.caps[i0], R.caps[i1]))
}

/** How steeply the dent of strength 1 at `at` (radius `rp`) bends a mesh: over each triangle, the largest stretch of
 *  its displacement -env · exp(-|q|² / rp²) · q (q from the press; `env` the dent's reach at each vertex, 0 where it
 *  does not move it). A triangle moved by the pull u (|u| · its slope) and a dent of strength k stays the right way
 *  round while |u| · slope + k · this is under 1: the dent is held there (BEND_MAX)
 *  @internal */
export function dentNorm(rest: ArrayLike<number>, tri: ArrayLike<number>, env: ArrayLike<number>, at: [number, number], rp: number): number {
  const n = rest.length / 2, dx = new Float64Array(n), dy = new Float64Array(n), r2 = rp * rp
  for (let i = 0; i < n; i++) {
    if (!(env[i] > 0)) continue
    const qx = rest[2 * i] - at[0], qy = rest[2 * i + 1] - at[1], g = env[i] * Math.exp(-(qx * qx + qy * qy) / r2)
    dx[i] = -g * qx; dy[i] = -g * qy
  }
  let most = 0
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2]
    if (!env[a] && !env[b] && !env[c]) continue
    const ax = rest[2 * a], ay = rest[2 * a + 1], ux = rest[2 * b] - ax, uy = rest[2 * b + 1] - ay, vx = rest[2 * c] - ax, vy = rest[2 * c + 1] - ay
    const det = ux * vy - uy * vx
    if (!(Math.abs(det) > 1e-9)) continue
    // the displacement's gradient over the triangle: [[dDx/dx, dDx/dy], [dDy/dx, dDy/dy]], and its largest singular value
    const gx = (f: Float64Array) => ((f[b] - f[a]) * vy - (f[c] - f[a]) * uy) / det, gy = (f: Float64Array) => ((f[c] - f[a]) * ux - (f[b] - f[a]) * vx) / det
    const m00 = gx(dx), m01 = gy(dx), m10 = gx(dy), m11 = gy(dy)
    const T = m00 * m00 + m01 * m01 + m10 * m10 + m11 * m11, D = m00 * m11 - m01 * m10
    most = Math.max(most, Math.sqrt((T + Math.sqrt(Math.max(0, T * T - 4 * D * D))) / 2))
  }
  return most
}

/** a pointer held this long with no word from the page (no move) lets go, as a lost pointerup would have (s)
 *  @internal */
export const HOLD_LOST = 10

const SHY_LABELS = new Set(['shy', '\u5bb3\u7f9e', '\u7167\u308c'])  // Shy, and the zh and ja labels of Appendix A
const isShyLabel = (v: unknown) => typeof v === 'string' && SHY_LABELS.has(v.trim().toLowerCase())

/** The expression a touch reaction shows: the one whose id is `name`; failing that, for 'shy', one labelled as the
 *  standard shy expression is (FORMAT.md Appendix A, any case: a model built before the standard ids names its own)
 *  @internal */
export function reactionExpression(expressions: { id: string; label?: string; labels?: Record<string, string> }[] | undefined, name: string): string | null {
  const E = expressions ?? []
  if (E.some((e) => e.id === name)) return name
  if (name !== 'shy') return null
  return E.find((e) => isShyLabel(e.label) || Object.values(e.labels ?? {}).some(isShyLabel))?.id ?? null
}

/** A touch reaction's weight as shown this frame, from `shown` last frame: it comes in REACT_IN s from a press, stays
 *  while held and `tap` s after the pointer lets go, and goes in REACT_OUT s (at once when the system took the pointer,
 *  when another expression shows, or with no reaction)
 *  @internal */
export function stepReaction(shown: number, dt: number, time: number, t: SoftRig['touchT'], held: boolean, r: { weight: number; tap: number } | null, other: boolean): number {
  const on = reactionOn(time, t, held, r, other)
  if (!(dt > 0)) return shown
  return on > shown ? Math.min(on, shown + dt / REACT_IN) : Math.max(on, shown - dt / REACT_OUT)
}
/** a touch reaction comes in and goes in this long (s): quickly and evenly, as a patch half shown draws both faces
 *  @internal */
export const REACT_IN = 0.12, REACT_OUT = 0.2

/** The weight a touch reaction is shown at now: its own while a cheek is held and `tap` s after the pointer lets go;
 *  0 after the system took the pointer, while another expression shows, or with no reaction
 *  @internal */
export function reactionOn(time: number, t: SoftRig['touchT'], held: boolean, r: { weight: number; tap: number } | null, other: boolean): number {
  const w = r && Number.isFinite(r.weight) ? Math.min(1, Math.max(0, r.weight)) : 0
  return r && !other && (held || (t.up >= t.down && !t.cancel && time - t.up < (Number.isFinite(r.tap) ? r.tap : 0))) ? w : 0
}

/** What a cheek held shows (Puppet.touchReaction): `expression` at `weight`, from the press until `tap` s after the
 *  pointer lets go. By gesture, others: presses that each come within `gap` s of the last one letting go are a run, and
 *  from its `poke.from`-th press poke's expression shows, from its `many.from`-th many's (over poke's); a press held
 *  `hold.after` s turns to hold's, which stays after it lets go. An expression is an id of the model's ('shy' also finds
 *  a model's own expression labelled as the standard shy one); '' or one the model does not have: none by it (for poke,
 *  many and hold: as if not given). With `expressions`, each run shows one of them, drawn at its first press, in place
 *  of `expression` */
export interface TouchReaction {
  expression: string
  weight: number
  tap: number
  /** each run of presses draws one of these at random at its first press, never the one the run before showed while
   *  there is another, and shows it in place of `expression` (poke, many and hold still show over it). Ids the model
   *  does not have are left out; none left (or none given): `expression`. Drawn from partsSeed's numbers when it is set.
   *  A change counts from the next run: the run going on keeps the one it drew. The first 64 are read */
  expressions?: readonly string[]
  /** from the run's `from`-th press (default 3) */
  poke?: { expression: string; from?: number }
  /** from the run's `from`-th press (default 6), over poke */
  many?: { expression: string; from?: number }
  /** once a press is held `after` s (default 0.8): once a press, and it stays after letting go */
  hold?: { expression: string; after?: number }
  /** a press within this many seconds of the last one letting go goes on its run (default 2) */
  gap?: number
}
/** the gestures' defaults: poke from the 3rd press of a run, many from the 6th, hold after 0.8 s, a run's gap 2 s
 *  @internal */
export const REACT_POKE_FROM = 3, REACT_MANY_FROM = 6, REACT_HOLD_AFTER = 0.8, REACT_GAP = 2
/** at most this many of a touch reaction's `expressions` are read
 *  @internal */
export const REACT_POOL_MAX = 64

/** a touch reaction's expressions as a model has them, its numbers in range
 *  @internal */
export interface ReactionIds {
  tap: string | null
  /** the expressions a run draws from, as the model has them (each once); [] none */
  pool: string[]
  poke: { id: string; from: number } | null
  many: { id: string; from: number } | null
  hold: { id: string; after: number } | null
  gap: number
}
/** A touch reaction as a model plays it: the tap's expression (its id, or for 'shy' one labelled so; '' none), and
 *  poke's, many's and hold's where the model has that id (one it does not have is as if not given, so a run falls back
 *  many, poke, the tap's). A number that is not valid is its default: a press count below 1 (one with a fraction taken up
 *  to the next whole press), a hold not above 0 s, a gap below 0 s. null: no reaction
 *  @internal */
export function reactionIds(expressions: { id: string; label?: string; labels?: Record<string, string> }[] | undefined, r: unknown): ReactionIds | null {
  if (!r || typeof r !== 'object') return null
  const R = r as Record<string, unknown>, E = expressions ?? []
  const field = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)
  const has = (v: unknown): v is string => typeof v === 'string' && v !== '' && E.some((e) => e.id === v)
  const count = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.ceil(v) : d)
  const p = field(R.poke), m = field(R.many), h = field(R.hold)
  const pool = Array.isArray(R.expressions) ? R.expressions.slice(0, REACT_POOL_MAX).map((v) => (typeof v === 'string' && v !== '' ? reactionExpression(E, v) : null)) : []
  return {
    tap: typeof R.expression === 'string' && R.expression !== '' ? reactionExpression(E, R.expression) : null,
    pool: [...new Set(pool.filter((v): v is string => v !== null))],
    poke: p && has(p.expression) ? { id: p.expression, from: count(p.from, REACT_POKE_FROM) } : null,
    many: m && has(m.expression) ? { id: m.expression, from: count(m.from, REACT_MANY_FROM) } : null,
    hold: h && has(h.expression) ? { id: h.expression, after: typeof h.after === 'number' && Number.isFinite(h.after) && h.after > 0 ? h.after : REACT_HOLD_AFTER } : null,
    gap: typeof R.gap === 'number' && Number.isFinite(R.gap) && R.gap >= 0 ? R.gap : REACT_GAP,
  }
}
/** The press a cheek took at `time` goes on the run (n + 1) when it comes within `gap` s of the last press letting go,
 *  and starts one (1) otherwise or when the system took that one; `t` the last press's times, before this one
 *  @internal */
export function reactionRun(n: number, t: SoftRig['touchT'], time: number, gap: number): number {
  return reactionGoesOn(t, time, gap) ? n + 1 : 1
}
/** whether a press at `time` goes on the run of the last one (`t` its times): within `gap` s of it letting go, and not
 *  ended by the system
 *  @internal */
export function reactionGoesOn(t: SoftRig['touchT'], time: number, gap: number): boolean {
  return !t.cancel && t.up >= t.down && time - t.up <= gap
}
/** The expression a touch reaction picks for the run's n-th press at `time`: hold's once that press is (or was) held
 *  `after` s, else many's from its from-th, poke's from its from-th, else the run's own (`drawn`, from the pool), else
 *  the tap's; null: none
 *  @internal */
export function reactionPick(ids: ReactionIds, n: number, t: SoftRig['touchT'], held: boolean, time: number, drawn: string | null = null): string | null {
  if (ids.hold && !t.cancel && (held ? time - t.down : t.up - t.down) >= ids.hold.after) return ids.hold.id
  if (ids.many && n >= ids.many.from) return ids.many.id
  if (ids.poke && n >= ids.poke.from) return ids.poke.id
  return drawn ?? ids.tap
}
/** The expression a new run draws from the pool (not empty): any but `last`, the one the run before showed by its own,
 *  while the pool has another, each as likely; one number from `random` a draw
 *  @internal */
export function reactionDraw(pool: string[], last: string | null, random: () => number): string {
  const from = pool.length > 1 && last !== null && pool.includes(last) ? pool.filter((id) => id !== last) : pool
  return from[Math.min(from.length - 1, Math.floor(random() * from.length))]
}
/** the touch reaction's draws take their own numbers from partsSeed (this mixed in), so the twitches stay as they were
 *  @internal */
export const REACT_SEED = 0x51ed2701

/** a face a touch reaction shows: its expression, its weight as shown, and whether it is on its way out
 *  @internal */
export type ReactFace = { id: string; shown: number; going: boolean }
/** The touch reaction's faces this frame, newest last. The one picked (`id` at weight `on`; on 0 or no id: none) is the
 *  newest and moves as stepReaction moves one: up in REACT_IN s, down in REACT_OUT s. The others keep their weight until
 *  it is in full, then go in REACT_OUT s, and one on its way out keeps going. An expression draws a whole face, so with
 *  one of them always in full no frame shows the neutral face between them. With nothing picked, all go. With one face,
 *  every frame as stepReaction
 *  @internal */
export function stepReactions(faces: ReactFace[], id: string | null, on: number, dt: number): ReactFace[] {
  if (!(dt > 0)) return faces
  const pick = id !== null && on > 0 ? id : null
  let list = faces
  if (pick !== null && list[list.length - 1]?.id !== pick) {
    const k = list.findIndex((f) => f.id === pick)
    list = [...list.filter((_, i) => i !== k), { id: pick, shown: k >= 0 ? list[k].shown : 0, going: false }]
  }
  const top = pick !== null ? list[list.length - 1] : null
  const now = top ? (on > top.shown ? Math.min(on, top.shown + dt / REACT_IN) : Math.max(on, top.shown - dt / REACT_OUT)) : 0
  const full = !top || now >= on
  const out: ReactFace[] = []
  for (const f of list) {
    if (f === top) { out.push({ id: f.id, shown: now, going: false }); continue }
    const going = f.going || full
    const shown = going ? Math.max(0, f.shown - dt / REACT_OUT) : f.shown
    if (shown > 0) out.push({ id: f.id, shown, going })
  }
  return out
}

/** A model's soft parts in motion: each part's spring, stepped with the physics, and the twitches they share
 *  @internal */
export class SoftRig {
  /** every part, in the model's order */
  readonly runs: SoftRun[]
  /** the ears, and the cheeks and masses */
  readonly turns: TurnRun[]
  readonly shifts: ShiftRun[]
  readonly hasCheeks: boolean
  readonly twitches: Twitches
  /** `fields`: the parts' fields when the caller has them already (one each, in order); `midX`: the face's middle across
   *  (between the eyes), which a cheek is pushed toward */
  constructor(parts: Part[], headCx: number, now: number, random: () => number = softRandom(), fields?: SoftField[], midX = headCx) {
    this.twitches = new Twitches(random, now)
    this.runs = parts.map((def, i): SoftRun => {
      const field = fields?.[i] ?? fieldOf(def)
      const start = { p: [0, 0] as [number, number], v: [0, 0] as [number, number], a: [0, 0] as [number, number], started: false }
      if (def.kind === 'ear') {
        const part: SoftPart = { kind: 'ear', id: def.id, def, field, motion: 'turn' }
        const s = def.spine, r = s[0], t = s[s.length - 1]
        const reach = Math.hypot(t[0] - r[0], t[1] - r[1]) || 1
        const ax: [number, number] = [(t[0] - r[0]) / reach, (t[1] - r[1]) / reach]
        // a +theta turn moves the tip along (-ax.y, ax.x); outward is away from the head's centre line
        const out = Math.sign(-ax[1] * (t[0] - headCx)) || 1
        return { kind: 'ear', part, def, root: [r[0], r[1]], ax, reach, out, theta: 0, omega: 0, ...start, pulses: [], unit: pulseUnit(def.hz, def.damp) }
      }
      const part: SoftPart = { kind: def.kind, id: def.id, def, field, motion: 'shift' }
      const lobes = def.kind === 'mass' ? def.lobes.length : 1
      const anchor: [number, number] = def.kind === 'mass'
        ? [def.lobes.reduce((n, l) => n + l.center[0], 0) / lobes, def.lobes.reduce((n, l) => n + l.center[1], 0) / lobes]
        : [def.center[0], def.center[1]]
      const dir: [number, number] = def.kind === 'cheek' ? [Math.sign(midX - def.center[0]), 0] : [0, 0]
      return { kind: def.kind, part, def, anchor, lobes, x: new Float64Array(4), u: new Float64Array(4), shown: new Float64Array(4), mouth: 0, ...start,
        hold: freeHold(), press: 0, pv: 0, pressAt: [anchor[0], anchor[1]], dir, cap: Infinity, caps: null, dentNorm: 1 }
    })
    this.turns = this.runs.filter((R): R is TurnRun => R.kind === 'ear')
    this.shifts = this.runs.filter((R): R is ShiftRun => R.kind !== 'ear')
    this.hasCheeks = this.shifts.some((R) => R.kind === 'cheek')
  }

  /** once a frame, before its sub-steps: `gain` the ears' */
  frame(time: number, gain: number) {
    if (this.turns.length) this.twitches.frame(this.turns, time, gain)
  }

  /** the root's velocity and acceleration, low-passed (~40 ms) as the hair's drive is */
  private follow(R: SoftRun, wx: number, wy: number, dt: number) {
    const inv = 1 / Math.max(dt, 1e-4)
    if (!R.started) { R.p = [wx, wy]; R.v = [0, 0]; R.a = [0, 0]; R.started = true }
    const ks = Math.min(1, dt * 25)
    const vx = R.v[0] + ((wx - R.p[0]) * inv - R.v[0]) * ks, vy = R.v[1] + ((wy - R.p[1]) * inv - R.v[1]) * ks
    R.a[0] += ((vx - R.v[0]) * inv - R.a[0]) * ks; R.a[1] += ((vy - R.v[1]) * inv - R.a[1]) * ks
    R.p = [wx, wy]; R.v = [vx, vy]
  }

  /** one physics sub-step of an ear: its root's place this sub-step, the head's roll, the time at the sub-step's end.
   *  At gain 0 the part is at rest, at once */
  step(R: TurnRun, k: SoftInput) {
    if (!(k.gain > 0)) { this.rest(R); return }
    if (!Number.isFinite(k.root[0]) || !Number.isFinite(k.root[1])) { this.rest(R); return }
    const D = R.def, dt = k.dt
    if (!(dt > 0)) return
    this.follow(R, k.root[0], k.root[1], dt)
    const w = 2 * Math.PI * D.hz, z = D.damp
    const rest = -Math.min(1, D.hang * k.gain) * k.roll
    const f0 = earInertia(R, k), f1 = this.twitches.force(R, k)
    // the spring, semi-implicit: stable while (w h)² + 4 z w h stays below 4; a stiff, heavily damped one (20 Hz, damping
    // 2 at 120 Hz) is stepped n times within the sub-step, its pushes held
    const n = substeps(w, z, dt), h = dt / n
    for (let j = 0; j < n; j++) {
      const alpha = -w * w * (R.theta - rest) - 2 * z * w * R.omega + f0 + f1
      R.omega += alpha * h; R.theta += R.omega * h
    }
    const m = (D.max_angle * Math.PI) / 180
    if (R.theta > m + rest) { R.theta = m + rest; R.omega = Math.min(0, R.omega) }
    if (R.theta < -m + rest) { R.theta = -m + rest; R.omega = Math.max(0, R.omega) }
    if (!Number.isFinite(R.theta) || !Number.isFinite(R.omega) || !Number.isFinite(R.a[0] + R.a[1] + R.v[0] + R.v[1])) this.rest(R)
    else if (Math.abs(rest) < REST_ANGLE && Math.abs(R.theta) < REST_ANGLE && Math.abs(R.omega) < REST_SPEED && !R.pulses.length) { R.theta = 0; R.omega = 0 }
  }

  /** One physics sub-step of a cheek or a mass. A mass: its middle's place where the body puts it (`root`), the mouth and
   *  the breath. The body's acceleration there throws it (`drive`, `side` of it sideways), a pull against the body's
   *  velocity trails it (`lag`, kept softly within half of `max`), the mouth opening pushes it down (`talk`) and the
   *  breath lifts where it rests (`breath`); the second lobe takes the same pushes on its own spring. At gain 0, or with a
   *  place that is no number, it does not move; a spring that went wrong is at rest again */
  stepShift(R: ShiftRun, k: SoftInput) {
    if (!(k.gain > 0)) { this.restShift(R); return }
    const dt = k.dt, [wx, wy] = k.root
    if (!(dt > 0) || !Number.isFinite(wx) || !Number.isFinite(wy)) return
    const D = R.def
    if (D.kind === 'cheek') {
      // Held, it follows the drag (softly capped at its reach) on a stiff spring that keeps it under the finger; a press
      // that has not moved dents it and pushes it a little in, for at least MIN_PRESS (the quickest tap shows); let go,
      // its own spring takes it back. The reach is the cheek's times the strength, never past where its mesh would fold
      if (R.hold.on && k.time - R.hold.last > HOLD_LOST) this.touchUp(k.time, true)
      const h = R.hold, held = h.on || (k.time - h.t0 < MIN_PRESS && h.up >= h.t0 && !h.cancel), pressT = held && !h.moved ? 1 : 0
      if (!held && R.x.every((v) => v === 0) && R.u.every((v) => v === 0) && R.press === 0 && R.pv === 0) { this.show(R, k.gain); return }
      const cap = h.on && h.moved ? capAlong(R, h.drag[0], h.drag[1]) : R.cap
      const reach = Math.min(k.gain * D.reach, cap), n = R.dir
      const [dx, dy] = h.on && h.moved ? dragCap(h.drag[0], h.drag[1], n, reach, D.inward) : [0, 0]
      const tx = dx + pressT * D.squish * Math.min(k.gain * D.reach, R.cap) * n[0], ty = dy + pressT * D.squish * Math.min(k.gain * D.reach, R.cap) * n[1]
      this.spring(R, 0, 2 * Math.PI * (held ? HOLD_HZ : D.hz), held ? HOLD_DAMP : D.damp, 0, 0, tx, ty, dt)
      const wp = 2 * Math.PI * (pressT ? PRESS_IN_HZ : D.hz * 1.3), zp = pressT ? PRESS_IN_DAMP : D.damp, m = substeps(wp, zp, dt), hp = dt / m
      for (let j = 0; j < m; j++) { R.pv += (-wp * wp * (R.press - pressT) - 2 * zp * wp * R.pv) * hp; R.press += R.pv * hp }
      if (!held && R.x.every((v) => Math.abs(v) < REST_PX) && R.u.every((v) => Math.abs(v) < REST_PX_SPEED) && Math.abs(R.press) < 1e-5 && Math.abs(R.pv) < 1e-4) {
        R.x.fill(0); R.u.fill(0); R.press = 0; R.pv = 0
      }
    } else {
      const mouth = Number.isFinite(k.mouth) ? Math.min(1, Math.max(0, k.mouth!)) : 0
      if (!R.started) R.mouth = mouth
      this.follow(R, wx, wy, dt)
      const g = k.gain, w = 2 * Math.PI * D.hz, w2 = w * w, lm = 0.5 * D.max, inv = 1 / Math.max(dt, 1e-4)
      const dm = Math.max(0, mouth - R.mouth) * inv; R.mouth = mouth
      const fx = g * (-D.drive * D.side * R.a[0] - w2 * softLimit(D.lag * R.v[0], lm))
      const fy = g * (-D.drive * R.a[1] - w2 * softLimit(D.lag * R.v[1], lm) + D.talk * dm)
      const by = -g * D.breath * (Number.isFinite(k.breath) ? k.breath! : 0)
      this.spring(R, 0, w, D.damp, fx, fy, 0, by, dt)
      if (R.lobes > 1) this.spring(R, 1, w * D.pair.hz, D.damp, fx, fy, 0, by, dt)
      if (by === 0 && R.x.every((v) => Math.abs(v) < REST_PX) && R.u.every((v) => Math.abs(v) < REST_PX_SPEED)) { R.x.fill(0); R.u.fill(0) }
    }
    if (!R.x.every(Number.isFinite) || !R.u.every(Number.isFinite) || !Number.isFinite(R.a[0] + R.a[1] + R.v[0] + R.v[1] + R.press + R.pv)) { this.restShift(R); return }
    this.show(R, k.gain)
  }

  /** spring `j` of a shift run, a sub-step: toward (tx, ty), pushed by (fx, fy), semi-implicit, subdivided as an ear's */
  private spring(R: ShiftRun, j: number, w: number, z: number, fx: number, fy: number, tx: number, ty: number, dt: number) {
    const n = substeps(w, z, dt), h = dt / n, X = R.x, U = R.u, i = 2 * j, w2 = w * w, c = 2 * z * w
    for (let s = 0; s < n; s++) {
      U[i] += (-w2 * (X[i] - tx) - c * U[i] + fx) * h
      U[i + 1] += (-w2 * (X[i + 1] - ty) - c * U[i + 1] + fy) * h
      X[i] += U[i] * h; X[i + 1] += U[i + 1] * h
    }
  }

  /** the offsets as shown: a mass's within its soft limit (the second lobe's `gain` inside it), a cheek's as they are */
  private show(R: ShiftRun, cheekGain = 1) {
    const X = R.x, S = R.shown, D = R.def
    if (D.kind === 'mass') {
      S[0] = softLimit(X[0], D.max); S[1] = softLimit(X[1], D.max)
      if (R.lobes > 1) { S[2] = softLimit(D.pair.gain * X[2], D.max); S[3] = softLimit(D.pair.gain * X[3], D.max) }
    } else {
      // never past the fold, whatever the spring does (a weak one let go at speed, a cheek loaded again smaller)
      const cap = capAlong(R, X[0], X[1])
      const L = Math.sqrt(X[0] * X[0] + X[1] * X[1]), k = L > cap ? cap / L : 1
      S[0] = X[0] * k; S[1] = X[1] * k; S[3] = 0
      // the dent, within what the pull leaves of a triangle's bend (|u| · slope, the slope FOLD_SHARE / cap)
      const room = Math.max(0, BEND_MAX - (cap < Infinity ? (FOLD_SHARE * L * k) / cap : 0)) / Math.max(1e-6, R.dentNorm), most = Math.min(DENT_MAX, room)
      S[2] = R.press === 0 ? 0 : Math.max(-most, Math.min(most, R.press * (D as Cheek).press * cheekGain))
    }
  }

  /** after every part has taken a sub-step */
  settle() { this.twitches.settle() }

  /** every part at rest exactly: a frame draws as without them */
  get still(): boolean { return this.turns.every((R) => R.theta === 0) && this.shifts.every((R) => R.shown.every((v) => v === 0)) }

  // ---------------------------------------------------------------- the pointer (cheeks)
  /** the cheek a pointer holds, if any */
  get held(): ShiftRun | null { return this.shifts.find((R) => R.hold.on) ?? null }
  /** the last press's times: down, up (up below down while held), and whether the system took it (cancel) */
  touchT = { down: -Infinity, up: -Infinity, cancel: false }
  /** a pointer goes down on cheek R at `at` (model px as drawn), `rest` the place under it at rest, at `time` */
  touchDown(R: ShiftRun, at: [number, number], rest: [number, number], time: number) {
    const h = this.held
    if (h) this.touchUp(time, true)
    R.hold = { on: true, at: [at[0], at[1]], drag: [0, 0], moved: false, t0: time, up: -Infinity, cancel: false, last: time }
    R.pressAt = [rest[0], rest[1]]; R.dentNorm = 1
    this.touchT = { down: time, up: -Infinity, cancel: false }
  }
  /** the held pointer has moved by (dx, dy) since it went down, turned into the rest frame (model px), at `time` */
  touchMove(dx: number, dy: number, time = this.held?.hold.last ?? 0) {
    const R = this.held
    if (!R || !Number.isFinite(dx) || !Number.isFinite(dy)) return
    R.hold.drag = [dx, dy]; R.hold.last = time
    if (!R.hold.moved && Math.hypot(dx, dy) > DRAG_SLOP) R.hold.moved = true
  }
  /** the pointer lets go (or the system takes it: `cancel`) at `time` */
  touchUp(time: number, cancel = false) {
    const R = this.held
    if (!R) return
    R.hold.on = false; R.hold.up = time; R.hold.cancel = cancel
    this.touchT = { ...this.touchT, up: time, cancel }
  }

  private rest(R: TurnRun) { R.theta = 0; R.omega = 0; R.started = false; R.pulses = [] }
  private restShift(R: ShiftRun) {
    R.x.fill(0); R.u.fill(0); R.shown.fill(0); R.started = false; R.mouth = 0; R.press = 0; R.pv = 0
    if (R.hold.on) this.touchT = { ...this.touchT, up: -Infinity, cancel: true }
    R.hold = freeHold()
  }
  /** all at rest, nothing waiting (the twitches keep their rhythm) */
  reset() {
    for (const R of this.turns) this.rest(R)
    for (const R of this.shifts) this.restShift(R)
    this.twitches.pending = []; this.touchT = { down: -Infinity, up: -Infinity, cancel: false }
  }

  /** the motion of the parts with the same id and kind in `b` (the same character loaded again) goes on here, `now` */
  carry(b: SoftRig, now = b.touchT.down, cheekGain = 1) {
    const old = new Map(b.runs.map((R) => [R.part.id, R]))
    for (const R of this.runs) {
      const o = old.get(R.part.id)
      if (!o || o.kind !== R.kind) continue
      if (R.kind === 'ear' && o.kind === 'ear') {
        Object.assign(R, { theta: o.theta, omega: o.omega, pulses: o.pulses.map((q) => ({ ...q })) })
        // the root's place, speed and acceleration only where the root is where it was: an edit that moved it would take
        // the jump for a speed and throw the ear to its limit
        if (o.root[0] === R.root[0] && o.root[1] === R.root[1]) Object.assign(R, { p: [...o.p], v: [...o.v], a: [...o.a], started: o.started })
      } else if (R.kind !== 'ear' && o.kind !== 'ear' && R.lobes === o.lobes) {
        // a hold is not carried: the pointer that held it lets go now
        R.x.set(o.x); R.u.set(o.u); R.mouth = o.mouth; R.press = o.press; R.pv = o.pv; R.pressAt = [...o.pressAt]; R.dentNorm = o.dentNorm
        this.show(R, cheekGain)  // as this part shows them (within its own cap)
        if (o.anchor[0] === R.anchor[0] && o.anchor[1] === R.anchor[1]) Object.assign(R, { p: [...o.p], v: [...o.v], a: [...o.a], started: o.started })
      }
    }
    this.twitches.next = b.twitches.next
    // the reaction goes on; a pointer that held a cheek has let go now
    this.touchT = b.held ? { down: b.touchT.down, up: now, cancel: false } : { ...b.touchT }
    const runs = new Map(this.turns.map((R) => [R.part.id, R]))
    this.twitches.pending = b.twitches.pending.flatMap((q) => { const R = runs.get(q.R.part.id); return R && q.t !== Infinity ? [{ ...q, R }] : [] })
  }
}

/** how many steps a spring of `w` (rad/s), damping `z` takes within dt to stay stable: semi-implicit Euler holds while
 *  (w h)² + 4 z w h stays below 4; past (w h)² + 4 z w h = 1 it is subdivided, at most 32 times */
function substeps(w: number, z: number, dt: number): number {
  const a = w * w * dt * dt, b = 2 * z * w * dt
  let n = 1
  while (a / (n * n) + (2 * b) / n > 1 && n < 32) n++
  return n
}

// ------------------------------------------------------------------------------------------------ the vertices

const lobeUV: [number, number] = [0, 0]

/** What a vertex at rest at (x, y), of weight w in R's field, keeps for moveVertices: an ear's weight and its place from
 *  the root; a cheek's weight, the dent's reach there and its place; a mass's shares of each lobe (times the weight),
 *  how much more it travels low in each, and where it lies across each (for the squash)
 *  @internal */
export function vertexData(R: SoftRun, x: number, y: number, w: number, out: number[]) {
  if (R.kind === 'ear') { out.push(w, x - R.root[0], y - R.root[1]); return }
  const D = R.def
  if (D.kind === 'cheek') { out.push(w, cheekEnv(D, x, y), x, y); return }
  const a = lobeAt(D.lobes[0], D.band, x, y, lobeUV), ua = lobeUV[0], va = lobeUV[1]
  let b = 0, ub = 0, vb = 0
  if (D.lobes.length > 1) { b = lobeAt(D.lobes[1], D.band, x, y, lobeUV); ub = lobeUV[0]; vb = lobeUV[1] }
  const n = a + b
  if (!(n > 1e-6)) { out.push(0, 0, 1, 1, 0, 0); return }
  const sw = (v: number) => 1 + D.swing * clamp(v, -1, 1.5)
  out.push((a / n) * w, (b / n) * w, sw(va), sw(vb), clamp(ua, -1.5, 1.5), clamp(ub, -1.5, 1.5))
}

/** Move a layer's vertices in R's field (their indices `i`, 3/4/6 numbers each in `d`) by R's motion this
 *  frame: added to `out` (and `outB`, a layer's second copy). An ear: each place AT REST turns about the root by the
 *  spring's angle times its weight, that offset turned with the head's roll. A cheek: its offset times the weight, turned
 *  with the roll. A mass: each lobe's offset times the vertex's share of it, a little more low in the lobe (`swing`),
 *  narrowed as it drops (`squash`). Worked out from the rest place, so every layer at one place moves alike
 *  @internal */
export function moveVertices(R: SoftRun, i: Int32Array, d: Float32Array, out: Float32Array, outB: Float32Array | undefined, rc: number, rs: number) {
  if (R.kind === 'ear') {
    if (R.theta === 0) return
    for (let k = 0; k < i.length; k++) {
      const a = R.theta * d[3 * k]
      if (a === 0) continue
      const v = i[k], c = Math.cos(a) - 1, s = Math.sin(a), qx = d[3 * k + 1], qy = d[3 * k + 2]
      const dx = c * qx - s * qy, dy = s * qx + c * qy
      const ox = dx * rc - dy * rs, oy = dx * rs + dy * rc
      out[2 * v] += ox; out[2 * v + 1] += oy
      if (outB) { outB[2 * v] += ox; outB[2 * v + 1] += oy }
    }
    return
  }
  const S = R.shown
  if (S[0] === 0 && S[1] === 0 && S[2] === 0 && S[3] === 0) return
  if (R.kind === 'cheek') {
    // the offset times the weight; the dent draws the skin round the press in toward it, by its strength times the
    // dent's reach there and a bell round the press; turned with the roll
    const D = R.def as Cheek, dent = S[2], rp = DENT_R * Math.min(D.radius[0], D.radius[1]), px = R.pressAt[0], py = R.pressAt[1]
    for (let k = 0; k < i.length; k++) {
      const j = 4 * k, w = d[j]
      let ux = S[0] * w, uy = S[1] * w
      if (dent !== 0) {
        const qx = d[j + 2] - px, qy = d[j + 3] - py, g = Math.exp(-(qx * qx + qy * qy) / (rp * rp)) * d[j + 1] * dent
        ux -= g * qx; uy -= g * qy
      }
      if (ux === 0 && uy === 0) continue
      const v = i[k], ox = ux * rc - uy * rs, oy = ux * rs + uy * rc
      out[2 * v] += ox; out[2 * v + 1] += oy
      if (outB) { outB[2 * v] += ox; outB[2 * v + 1] += oy }
    }
    return
  }
  const X = S[0], Y = S[1], two = R.lobes > 1, X2 = two ? S[2] : X, Y2 = two ? S[3] : Y, sq = (R.def as Mass).squash
  for (let k = 0; k < i.length; k++) {
    const j = 6 * k, ka = d[j], kb = d[j + 1], pa = d[j + 2], pb = d[j + 3]
    const ox = ka * (X * pa - sq * Y * d[j + 4]) + kb * (X2 * pb - sq * Y2 * d[j + 5]), oy = ka * Y * pa + kb * Y2 * pb
    const v = i[k]
    out[2 * v] += ox; out[2 * v + 1] += oy
    if (outB) { outB[2 * v] += ox; outB[2 * v + 1] += oy }
  }
}
