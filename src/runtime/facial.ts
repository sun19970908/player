// Optional facial feel helpers (format 4.3): brow transparency/3-point curve shaping and eyelash blink-open spring.
// Pure data + math (no WebGL / DOM), Rest MAE === 0.0 when inactive or at steady state.

/** optional brow rendering & 3-point curve shaping (format 4.3):
 *  - `over_bangs_alpha`: opacity of neutral `brows` over the bangs (0..1; 1 = opaque default, leaves expr_brows/brow_tex intact)
 *  - `curve`: [inner, mid, outer] signed shaping weights (-1..1; applied only on models with anchors.brow_lines, 0 at rest) */
export interface BrowStyle {
  over_bangs_alpha?: number
  curve?: [number, number, number]
}

/** sanitize external / JSON BrowStyle; returns null when effectively default (alpha == 1 and curve == [0,0,0]) */
export function sanitizeBrowStyle(s: BrowStyle | null | undefined): BrowStyle | null {
  if (!s || typeof s !== 'object') return null
  const out: BrowStyle = {}
  if (typeof s.over_bangs_alpha === 'number' && Number.isFinite(s.over_bangs_alpha)) {
    const a = Math.min(1, Math.max(0, s.over_bangs_alpha))
    if (a < 1) out.over_bangs_alpha = a
  }
  if (Array.isArray(s.curve) && s.curve.length === 3 && s.curve.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    const c: [number, number, number] = [
      Math.min(1, Math.max(-1, s.curve[0])),
      Math.min(1, Math.max(-1, s.curve[1])),
      Math.min(1, Math.max(-1, s.curve[2])),
    ]
    if (c[0] !== 0 || c[1] !== 0 || c[2] !== 0) out.curve = c
  }
  return out.over_bangs_alpha !== undefined || out.curve !== undefined ? out : null
}

/** 3-point quadratic Lagrange shaping delta along normalized brow coordinate u in [0=inner .. 1=outer] */
export function browCurveDelta(u: number, curve: readonly [number, number, number], liftUp: number, liftDown: number): number {
  const c = curve[0] * (1 - u) * (1 - 2 * u) + curve[1] * 4 * u * (1 - u) + curve[2] * u * (2 * u - 1)
  return c > 0 ? Math.min(1, c) * liftUp : Math.max(-1, c) * liftDown
}

/** eyelash end-of-blink damped overshoot spring (strictly 0 at rest and when gain === 0 or lidCurve inactive) */
export class LashSpring {
  l = 0; lv = 0; prevL = 1; shutL = false
  r = 0; rv = 0; prevR = 1; shutR = false

  reset(openL = 1, openR = 1): void {
    this.l = 0; this.lv = 0; this.prevL = openL; this.shutL = false
    this.r = 0; this.rv = 0; this.prevR = openR; this.shutR = false
  }

  carry(prev: LashSpring): void {
    this.l = prev.l; this.lv = prev.lv; this.prevL = prev.prevL; this.shutL = prev.shutL
    this.r = prev.r; this.rv = prev.rv; this.prevR = prev.prevR; this.shutR = prev.shutR
  }

  /** detect rapid blink-open completion once per frame and impart damped overshoot impulse */
  trigger(dt: number, openL: number, openR: number, active: boolean, gain: number, physicsScale: number): void {
    if (!active || gain <= 0) {
      this.l = 0; this.lv = 0; this.r = 0; this.rv = 0
      this.prevL = openL; this.prevR = openR; this.shutL = false; this.shutR = false
      return
    }
    // a frame of no time (a paused player drawn again) leaves the bounce where it is
    if (!(dt > 0)) { this.prevL = openL; this.prevR = openR; return }
    const inv = 1 / Math.max(dt, 1e-4)
    const kick = (open: number, prev: number, shut: boolean): [number, boolean] => {
      let s = shut
      if (open < 0.35) s = true
      const dOpen = (open - prev) * inv
      if (s && open >= 0.85 && prev < 0.85 && dOpen > 1.2) {
        return [Math.min(1, Math.max(0.45, dOpen / 8.5)) * 3.4 * gain * physicsScale, false]
      }
      if (open >= 0.95) s = false
      return [0, s]
    }
    const [kl, sl] = kick(openL, this.prevL, this.shutL)
    const [kr, sr] = kick(openR, this.prevR, this.shutR)
    this.lv += kl; this.shutL = sl; this.prevL = openL
    this.rv += kr; this.shutR = sr; this.prevR = openR
  }

  /** advance damped harmonic oscillator by sub-step dt */
  step(dt: number): void {
    if (!(dt > 0) || (this.l === 0 && this.lv === 0 && this.r === 0 && this.rv === 0)) return
    const w = 2 * Math.PI * 8.5, w2 = w * w, c = 2 * 0.42 * w
    const adv = (x: number, v: number): [number, number] => {
      if (x === 0 && v === 0) return [0, 0]
      const nv = v + (-w2 * x - c * v) * dt
      const nx = Math.max(-0.04, Math.min(0.07, x + nv * dt))
      if (Math.abs(nx) < 1e-4 && Math.abs(nv) < 1e-3) return [0, 0]
      return [nx, nv]
    }
    ;[this.l, this.lv] = adv(this.l, this.lv)
    ;[this.r, this.rv] = adv(this.r, this.rv)
  }
}
