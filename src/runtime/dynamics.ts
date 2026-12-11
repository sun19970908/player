// The effects' motion (format 4.3 tuning; pure math, no WebGL or DOM).
//
// Encapsulates secondary motion, 3D facial/glasses/shoulder relief, expressive talk/smile coupling,
// and full-body 3D turn hierarchy + garment-volume hem physics so `puppet.ts` stays focused on WebGL2:
//  1. L/R independent dual-phase hair springs (`frontL/R`, `sideL/R`, `backL/R`) blended via ONE
//     smooth C∞ spatial field across `u = (x - head.cx) / head.rx` -> zero seam tearing.
//  2. Eye Jelly 2.0: frame-rate-independent Q-弹 iris squash-stretch, follow-through lag, crisp
//     water-droplet `shine_*` spring bounce + sparkle, and rapid-double-blink-safe eyelid overshoot.
//  3. True 3D facial & glasses relief (`facialReliefZ`, `glassesReliefZ`) with far-eye shape
//     preservation so 3/4 turns feel volumetric without squishing the far eye or crowding glasses.
//  4. Full-body 3D torso turn hierarchy (`fullBodyTorsoTwist`) + half-body `shoulderTwistDy`:
//     clear Head -> Chest/Shoulders -> Waist -> Pelvis response with 0.00 px foot drift.
//  5. VBridger-lite talking & smile micro-coupling (`computeTalkCoupling`).
//  6. Full-body garment-volume hem physics (`fullBodyHemWave`): width-proportional 2.5D bell rotation,
//     traveling multi-pleat cloth wave, trailing-edge flare, lateral wrist/hand guard, tight
//     below-hem thigh guard, and strict 0.000 px foot drift below `ankleY`.
//
// All displacements scale strictly from face units (`fw`, `fh`, `head.rx`, `head.ry`) so behavior is
// invariant across 1024x1536 half-body AND 1536x3072 full-body models (both `frame` and `whole` shots).

import { smooth, type Params, type Tuning } from './params'
import type { BodyAnchors, FullBody } from './fullbody'

/** How strong each effect is in a frame, from the tuning key it is named after: 0 unless the model or the page turns
 *  it on, at most 1.5 (1 is the designed strength).
 *  - `relief` is the face's depth and the glasses standing off it, none on a model with keyforms (they draw the turn
 *    themselves); `twist` the shoulders' twist, from the same key
 *  - `hem` and `waist` are full_body_wave's: the hem's wave and flare, the waist's lean into a turn
 *  - `shine` is a switch: 1 or 0 */
export interface Effects {
  lash: number; shading: number; shadow: number; relief: number; twist: number; hem: number; waist: number
  hairWave: number; talk: number; jelly: number; shine: number
}
export const NO_EFFECTS: Readonly<Effects> = { lash: 0, shading: 0, shadow: 0, relief: 0, twist: 0, hem: 0, waist: 0, hairWave: 0, talk: 0, jelly: 0, shine: 0 }

/** the effects a frame draws: none on a mascot, none at physicsScale 0 */
export function effectsOf(t: Tuning, mascot: boolean, keyforms: boolean, physicsScale: number): Readonly<Effects> {
  if (mascot || !(physicsScale > 0)) return NO_EFFECTS
  const g = (v: number | undefined) => (v != null && v > 0 ? Math.min(1.5, v) : 0)
  const relief = g(t.relief), wave = g(t.fullBodyWave)
  return { lash: g(t.lashBounce), shading: g(t.shading), shadow: g(t.bangsShadow), relief: keyforms ? 0 : relief, twist: relief,
    hem: wave, waist: wave, hairWave: g(t.hairWave), talk: g(t.talkCoupling), jelly: g(t.eyeJelly), shine: (t.eyeShine ?? 0) > 0 ? 1 : 0 }
}

/** a hair spring: one segment's offset from rest and its velocity (model px, px/s) */
export interface Spring2 { x: number; y: number; vx: number; vy: number }
export const makeSpring2 = (): Spring2 => ({ x: 0, y: 0, vx: 0, vy: 0 })

/** how a two-segment hair spring takes the head's motion: how hard the head's velocity throws its root (x, y), and how
 *  far its tip goes for the root's offset (x, y) */
export interface Throw { vx: number; vy: number; tipX: number; tipY: number }
/** the group chains (rig.hair) */
export const CHAIN_THROW: Throw = { vx: 0.06, vy: 0.04, tipX: 1.6, tipY: 1.4 }
/** the L/R hair field (hair_wave) */
const FIELD_THROW: Throw = { vx: 0.085, vy: 0.055, tipX: 1.78, tipY: 1.52 }

export interface HairFieldState {
  frontL: [Spring2, Spring2]
  frontR: [Spring2, Spring2]
  sideL: [Spring2, Spring2]
  sideR: [Spring2, Spring2]
  backL: [Spring2, Spring2]
  backR: [Spring2, Spring2]
}

export interface EyeJelly {
  gx: number; gy: number; open: number; started: boolean
  ix: number; ivx: number; iy: number; ivy: number; sq: number; vsq: number
  sx: number; svx: number; sy: number; svy: number; sp: number; vsp: number
  lo: number; vlo: number
}

export const createEyeJelly = (): EyeJelly => ({
  gx: 0, gy: 0, open: 1, started: false,
  ix: 0, ivx: 0, iy: 0, ivy: 0, sq: 0, vsq: 0,
  sx: 0, svx: 0, sy: 0, svy: 0, sp: 0, vsp: 0,
  lo: 0, vlo: 0,
})

export const createHairField = (): HairFieldState => ({
  frontL: [makeSpring2(), makeSpring2()],
  frontR: [makeSpring2(), makeSpring2()],
  sideL: [makeSpring2(), makeSpring2()],
  sideR: [makeSpring2(), makeSpring2()],
  backL: [makeSpring2(), makeSpring2()],
  backR: [makeSpring2(), makeSpring2()],
})

export function cloneHairField(hf: HairFieldState): HairFieldState {
  const cp = (p: [Spring2, Spring2]): [Spring2, Spring2] => [{ ...p[0] }, { ...p[1] }]
  return {
    frontL: cp(hf.frontL), frontR: cp(hf.frontR),
    sideL: cp(hf.sideL), sideR: cp(hf.sideR),
    backL: cp(hf.backL), backR: cp(hf.backR),
  }
}

function resetHairField(hf: HairFieldState): void {
  for (const pair of [hf.frontL, hf.frontR, hf.sideL, hf.sideR, hf.backL, hf.backR]) {
    Object.assign(pair[0], makeSpring2())
    Object.assign(pair[1], makeSpring2())
  }
}

/** One step of a two-segment hair spring (`pair`: root, tip), springs [k1, c1] and [k2, c2]: the root pulled toward `wind` +
 *  `grav` (x) and thrown by the head's velocity (`vx`, `vy`) times `g` and `t`'s, and by its acceleration (`ax`, `ay`)
 *  times `drive`; the tip pulled toward the root's offset times `t`'s. `s` scales the throw; both are kept within `lim`
 *  (y: 0.6 `lim`) */
export function stepSpring2(
  pair: [Spring2, Spring2], dt: number,
  k1: number, c1: number, g: number, k2: number, c2: number, t: Throw,
  vx: number, vy: number, ax: number, ay: number, drive: number,
  wind: number, grav: number, s: number, lim: number,
): void {
  const [a, b] = pair
  let fx = -k1 * (a.x - wind - grav) - c1 * a.vx - vx * g * k1 * t.vx * s
  let fy = -k1 * a.y - c1 * a.vy - vy * g * k1 * t.vy * s
  if (drive) {
    const m = drive * s
    fx -= ax * m; fy -= ay * m
  }
  a.vx += fx * dt; a.vy += fy * dt; a.x += a.vx * dt; a.y += a.vy * dt
  const bx = -k2 * (b.x - a.x * t.tipX) - c2 * b.vx
  const by = -k2 * (b.y - a.y * t.tipY) - c2 * b.vy
  b.vx += bx * dt; b.vy += by * dt; b.x += b.vx * dt; b.y += b.vy * dt
  for (const q of [a, b]) {
    q.x = Math.max(-lim, Math.min(lim, q.x))
    q.y = Math.max(-lim * 0.6, Math.min(lim * 0.6, q.y))
  }
}

/** Advance L/R independent dual-phase hair springs one physics substep. */
export function stepHairField(
  hf: HairFieldState,
  dt: number,
  time: number,
  P: Params,
  tuning: Tuning,
  hairRig: { front: number[]; back: number[]; side?: number[] },
  drive: number[] | undefined,
  windScale: number,
  lim: number,
  physicsScale: number,
  hairWave: number,
  vx: number,
  vy: number,
  dvAx: number,
  dvAy: number,
  fullBody = false,
): void {
  if (!(hairWave > 0)) {
    resetHairField(hf)
    return
  }
  const sF = physicsScale * (tuning.hairFront ?? tuning.hair) * hairWave
  const sB = physicsScale * (tuning.hairBack ?? tuning.hair) * hairWave
  const sideLim = lim
  const backLim = fullBody ? lim * 1.35 : lim
  const fbBoost = fullBody ? 1.25 : 1.0
  const [fk1, fc1, fg, fk2, fc2] = hairRig.front
  const [bk1, bc1, bg, bk2, bc2] = hairRig.back
  const [sk1, sc1, sg, sk2, sc2] = hairRig.side ?? hairRig.back
  const dF = drive ? drive[0] : 0
  const dB = drive ? drive[1] : 0
  const dS = drive ? (drive[2] ?? drive[0]) : 0

  // Gentle turn-induced curtain flare (kept restrained so hair seams & hair-ties stay 100% intact on fast sweeps!)
  const turnFlare = (P.angleX / 30) * 0.14 * lim
  const trailL = Math.max(0, turnFlare) - Math.max(0, -turnFlare) * 0.25
  const trailR = Math.max(0, -turnFlare) - Math.max(0, turnFlare) * 0.25

  // Front bangs L vs R (differentiated stiffness & gentle outer-strand phase)
  stepSpring2(
    hf.frontL, dt, fk1 * 0.78, fc1 * 0.80, fg * 1.12, fk2 * 0.72, fc2 * 0.78, FIELD_THROW,
    vx, vy, dvAx, dvAy, dF * 1.15,
    Math.sin(time * 2.35 + 0.9) * 0.85 * sF * windScale - trailL * 0.22 * sF,
    -P.angleZ * 0.22 * sF, sF, lim,
  )
  stepSpring2(
    hf.frontR, dt, fk1 * 0.68, fc1 * 0.74, fg * 1.20, fk2 * 0.64, fc2 * 0.72, FIELD_THROW,
    vx, vy, dvAx, dvAy, dF * 1.22,
    Math.sin(time * 2.70 + 2.55) * 0.92 * sF * windScale + trailR * 0.22 * sF,
    -P.angleZ * 0.25 * sF, sF, lim,
  )

  // Side locks L vs R (smooth asynchronous sway without tearing against adjacent hair/ribbons)
  stepSpring2(
    hf.sideL, dt, sk1 * 0.86, sc1 * 0.82, sg * 1.18, sk2 * 0.78, sc2 * 0.80, FIELD_THROW,
    vx, vy, dvAx, dvAy, dS * 1.20,
    (Math.sin(time * 1.65 + 0.4) + 0.30 * Math.sin(time * 3.1 + 1.2)) * 1.35 * sF * windScale
      - trailL * 0.45 * sF,
    -P.angleZ * 0.30 * sF, sF, sideLim,
  )
  stepSpring2(
    hf.sideR, dt, sk1 * 0.74, sc1 * 0.74, sg * 1.28, sk2 * 0.68, sc2 * 0.72, FIELD_THROW,
    vx, vy, dvAx, dvAy, dS * 1.30,
    (Math.sin(time * 1.88 + 2.75) + 0.30 * Math.sin(time * 3.45 + 3.6)) * 1.48 * sF * windScale
      + trailR * 0.45 * sF,
    -P.angleZ * 0.34 * sF, sF, sideLim,
  )

  // Back long hair L vs R (silky L/R pendulum follow-through without opposing swayX abruptly)
  stepSpring2(
    hf.backL, dt, bk1 * 0.88, bc1 * 0.82, bg * 1.18 * fbBoost, bk2 * 0.78, bc2 * 0.78, FIELD_THROW,
    vx, vy, dvAx, dvAy, dB * 1.20 * fbBoost,
    (Math.sin(time * 1.18 + 0.3) + 0.35 * Math.sin(time * 2.3 + 1.6)) * 1.90 * fbBoost * sB * windScale
      - trailL * 0.50 * fbBoost * sB,
    -P.angleZ * 0.28 * fbBoost * sB, sB, backLim,
  )
  stepSpring2(
    hf.backR, dt, bk1 * 0.76, bc1 * 0.74, bg * 1.28 * fbBoost, bk2 * 0.68, bc2 * 0.70, FIELD_THROW,
    vx, vy, dvAx, dvAy, dB * 1.30 * fbBoost,
    (Math.sin(time * 1.35 + 2.75) + 0.35 * Math.sin(time * 2.60 + 4.2)) * 2.05 * fbBoost * sB * windScale
      + trailR * 0.50 * fbBoost * sB,
    -P.angleZ * 0.32 * fbBoost * sB, sB, backLim,
  )
}

/** Sample L/R blended hair spring displacements into `out` [f0x,f0y,f1x,f1y, s0x,s0y,s1x,s1y, b0x,b0y,b1x,b1y].
 *  Single continuous C∞ function of `u = (x - head.cx) / head.rx` so `front_hair`, `side_hair`, `back_hair`,
 *  and `brows` stay pixel-locked across every seam. */
export function sampleHairLR(
  hf: HairFieldState,
  u: number,
  time: number,
  hairWave: number,
  sFront: number,
  sBack: number,
  baseFront: [Spring2, Spring2],
  baseSide: [Spring2, Spring2] | null,
  baseBack: [Spring2, Spring2],
  out: Float64Array,
): void {
  const hw = Math.min(1.4, hairWave)
  const rMix = smooth(-0.68, 0.68, u)
  const edgeW = Math.min(1, (0.28 + 0.72 * smooth(0.10, 0.78, Math.abs(u))) * Math.min(1, hw))
  const sideW = Math.min(1, (0.45 + 0.55 * smooth(0.15, 0.85, Math.abs(u))) * Math.min(1, hw))
  const backW = Math.min(1, (0.38 + 0.62 * smooth(0.12, 0.82, Math.abs(u))) * Math.min(1, hw))

  // Front bangs
  const fl0x = hf.frontL[0].x * (1 - rMix) + hf.frontR[0].x * rMix
  const fl0y = hf.frontL[0].y * (1 - rMix) + hf.frontR[0].y * rMix
  const fl1x = hf.frontL[1].x * (1 - rMix) + hf.frontR[1].x * rMix
  const fl1y = hf.frontL[1].y * (1 - rMix) + hf.frontR[1].y * rMix
  const f0x = baseFront[0].x * (1 - edgeW) + fl0x * edgeW
  const f0y = baseFront[0].y * (1 - edgeW) + fl0y * edgeW
  let f1x = baseFront[1].x * (1 - edgeW) + fl1x * edgeW
  const f1y = baseFront[1].y * (1 - edgeW) + fl1y * edgeW
  f1x += Math.sin(time * 2.55 + u * 4.2) * (1.7 + 0.14 * Math.abs(f1x)) * sFront * hw

  // Side locks
  const sl0x = hf.sideL[0].x * (1 - rMix) + hf.sideR[0].x * rMix
  const sl0y = hf.sideL[0].y * (1 - rMix) + hf.sideR[0].y * rMix
  const sl1x = hf.sideL[1].x * (1 - rMix) + hf.sideR[1].x * rMix
  const sl1y = hf.sideL[1].y * (1 - rMix) + hf.sideR[1].y * rMix
  const bs0 = baseSide ? baseSide[0] : baseBack[0]
  const bs1 = baseSide ? baseSide[1] : baseBack[1]
  const s0x = bs0.x * (1 - sideW) + sl0x * sideW
  const s0y = bs0.y * (1 - sideW) + sl0y * sideW
  const s1x = bs1.x * (1 - sideW) + sl1x * sideW + Math.sin(time * 2.1 + u * 3.1) * (1.6 * sFront * hw)
  const s1y = bs1.y * (1 - sideW) + sl1y * sideW

  // Back long hair
  const bl0x = hf.backL[0].x * (1 - rMix) + hf.backR[0].x * rMix
  const bl0y = hf.backL[0].y * (1 - rMix) + hf.backR[0].y * rMix
  const bl1x = hf.backL[1].x * (1 - rMix) + hf.backR[1].x * rMix
  const bl1y = hf.backL[1].y * (1 - rMix) + hf.backR[1].y * rMix
  const b0x = baseBack[0].x * (1 - backW) + bl0x * backW
  const b0y = baseBack[0].y * (1 - backW) + bl0y * backW
  const b1x = baseBack[1].x * (1 - backW) + bl1x * backW + Math.sin(time * 1.55 + u * 2.6) * (2.3 * sBack * hw)
  const b1y = baseBack[1].y * (1 - backW) + bl1y * backW

  out[0] = f0x; out[1] = f0y; out[2] = f1x; out[3] = f1y
  out[4] = s0x; out[5] = s0y; out[6] = s1x; out[7] = s1y
  out[8] = b0x; out[9] = b0y; out[10] = b1x; out[11] = b1y
}

/** True 3D facial height relief (in skull-radius z units) added inside `headXform` when turning/nodding.
 *  Includes gentle far-eye shape-preservation cushion (`sy` aware) so 3/4 turns give bold nose/mouth/cheek
 *  3D parallax WITHOUT squishing the far anime eye! Strictly 0 at rest (`sy === 0, sp === 0`). */
export function facialReliefZ(u: number, v: number, g: number, sy = 0): number {
  if (!(g > 0)) return 0
  if (Math.abs(u) > 1.18 || v < -0.78 || v > 1.08) return 0
  // 1) Crisp 3D nose bridge & tip relief -> unmistakable 3/4 face parallax
  const nu = u / 0.23
  const nv = (v - 0.16) / 0.27
  const nose = 0.155 * Math.exp(-(nu * nu + nv * nv))
  // 2) Subtle lower mouth & chin forward projection -> coherent 3D jaw line on turns
  const mu = u / 0.34
  const mv = (v - 0.56) / 0.26
  const mouthChin = 0.082 * Math.exp(-(mu * mu + mv * mv))
  // 3) Bilateral 3/4 cheek-bone roundness -> sculpted anime cheek volume
  const cu = (Math.abs(u) - 0.52) / 0.34
  const cv = (v - 0.28) / 0.30
  const cheek = 0.068 * Math.exp(-(cu * cu + cv * cv))
  // 4) Subtle brow-ridge convexity above eyes
  const bu = u / 0.64
  const bv = (v + 0.26) / 0.18
  const brow = 0.036 * Math.exp(-(bu * bu + bv * bv))
  // 5) Far-eye anti-squish cushion: gently softens steep paraboloid compression on the outer half of the far eye
  //    (when sy < 0 turning left, far eye is u < 0 -> u * sy > 0; raising outer z offsets -2*u*bulge slope!)
  let farEyeKeep = 0
  if (Math.abs(sy) > 0.03 && u * sy > 0) {
    const au = Math.abs(u)
    const feu = (au - 0.52) / 0.20
    const fev = (v - 0.02) / 0.20
    farEyeKeep = 0.075 * Math.min(1, Math.abs(sy) / 0.35) * Math.exp(-(feu * feu + fev * fev))
  }
  return (nose + mouthChin + cheek + brow + farEyeKeep) * g
}

/** Bridge-curved 3D eyeglass standoff depth (skull-radius z units): protrudes cleanly over the nose
 *  bridge (`u = 0`) and wraps smoothly back toward the temples (`|u| >= 0.72`) so the far lens rim
 *  never crowds the far eye during ±25 deg turns! */
export function glassesReliefZ(u: number, g: number): number {
  if (!(g > 0)) return 0
  const au = Math.min(1.1, Math.abs(u))
  const bridge = Math.exp(-(au * au) / (0.48 * 0.48))
  return (0.058 * bridge - 0.014 * smooth(0.45, 0.90, au)) * g
}

/** Subtle 3D shoulder vertical twist during half-body torso yaw (near shoulder dips slightly, far rises).
 *  Strictly 0 when `yaw === 0` or `t <= 0`. */
export function shoulderTwistDy(u: number, t: number, yaw: number, headRy: number, gain: number): number {
  if (!(t > 0) || yaw === 0 || !(gain > 0)) return 0
  return -yaw * u * 0.036 * headRy * Math.pow(t, 1.35) * gain
}

/** Full-body 3D upper-torso turn hierarchy (`Head -> Shoulders/Chest -> Waist`):
 *  Adds true cylindrical chest/shoulder yaw projection (near shoulder opens & drops slightly, far shoulder
 *  foreshortens & rises smoothly) so full-body turns read with clear anatomical depth instead of a flat cutout.
 *  Strictly 0 when `yaw === 0` or `t <= 0`. */
export function fullBodyTorsoTwist(
  u: number,
  t: number,
  yaw: number,
  bw: number,
  headRy: number,
  g: number,
  out: [number, number],
): void {
  if (!(t > 0) || yaw === 0 || !(g > 0)) { out[0] = 0; out[1] = 0; return }
  const t1 = Math.pow(t, 1.12)
  const t2 = Math.pow(t, 1.35)
  // Cylindrical torso lateral turn follow + asymmetric near-open / far-foreshorten compression
  // Turning left => yaw < 0, character's chest shifts left (dx < 0), far edge is viewer-left (u < 0 -> u*yaw > 0)
  const au = Math.abs(u)
  const isFar = u * yaw > 0
  const compress = isFar ? -0.145 * Math.abs(yaw) * g : 0.042 * Math.abs(yaw) * g
  const dx = yaw * bw * (0.26 * (1 - 0.14 * au * au) * t1) + u * bw * compress * t1
  // Near shoulder drops gently forward, far shoulder lifts & recedes
  const dy = -yaw * u * 0.048 * headRy * t2 * g
  out[0] = dx
  out[1] = dy
}

/** Advance Eye Jelly 2.0 damped springs one physics substep (strictly 0 when physicsScale === 0 or eyeJelly === 0). */
export function stepEyeJellyPair(
  jelly: Record<'L' | 'R', EyeJelly>,
  dt: number,
  P: Params,
  fw: number,
  headVx: number,
  headVy: number,
  physicsScale: number,
  eyeJelly: number,
): void {
  const g = physicsScale * eyeJelly
  if (!(g > 0)) {
    jelly.L = createEyeJelly()
    jelly.R = createEyeJelly()
    return
  }
  const f = Math.max(40, fw)
  const hKx = Math.max(-2.8, Math.min(2.8, headVx / f))
  const hKy = Math.max(-2.8, Math.min(2.8, headVy / f))
  for (const side of ['L', 'R'] as const) {
    const j = jelly[side]
    const open = side === 'L' ? P.eyeLOpen : P.eyeROpen
    if (!j.started) {
      j.gx = P.eyeBallX; j.gy = P.eyeBallY; j.open = open; j.started = true
      continue
    }
    const dGx = Math.max(-1.5, Math.min(1.5, P.eyeBallX - j.gx))
    const dGy = Math.max(-1.5, Math.min(1.5, P.eyeBallY - j.gy))
    const dOpen = Math.max(-1.0, Math.min(1.0, open - j.open))
    j.gx = P.eyeBallX; j.gy = P.eyeBallY; j.open = open
    const reopen = open > 0.25 && dOpen > 0 ? dOpen : 0
    const dart = Math.hypot(dGx, dGy)

    // 1) Iris follow-through lag spring (~1.8 Q-弹 bounces clearly visible even at half-body distance)
    const irK = 260, irC = 11.0
    j.ivx += (-dGx * 0.30 * f - hKx * 0.68 * f * dt) * g
    j.ivy += (dGy * 0.25 * f - hKy * 0.68 * f * dt) * g
    j.ivx += (-irK * j.ix - irC * j.ivx) * dt
    j.ivy += (-irK * j.iy - irC * j.ivy) * dt
    j.ix += j.ivx * dt; j.iy += j.ivy * dt
    const irLim = 0.032 * f * g
    j.ix = Math.max(-irLim, Math.min(irLim, j.ix)); j.iy = Math.max(-irLim, Math.min(irLim, j.iy))

    // 2) Iris Q-弹 squash & stretch (blink reopen + eye darts + energetic head nods)
    const sqK = 295, sqC = 10.2
    j.vsq += (reopen * 2.35 - dart * 0.45 - hKy * 0.22 * dt) * g
    j.vsq += (-sqK * j.sq - sqC * j.vsq) * dt
    j.sq = Math.max(-0.10, Math.min(0.115, j.sq + j.vsq * dt))

    // 3) Independent 3D shine_* water-droplet spring (crisp, controlled sparkle -> zero lash clutter!)
    const shK = 185, shC = 7.4
    const phaseSign = side === 'L' ? 1 : -1
    j.svx += (-dGx * 0.46 * f - reopen * 0.06 * f * phaseSign - hKx * 1.05 * f * dt) * g
    j.svy += (dGy * 0.40 * f - reopen * 0.24 * f - hKy * 1.05 * f * dt) * g
    j.svx += (-shK * j.sx - shC * j.svx) * dt
    j.svy += (-shK * j.sy - shC * j.svy) * dt
    j.sx += j.svx * dt; j.sy += j.svy * dt
    const shLim = 0.036 * f * g
    j.sx = Math.max(-shLim, Math.min(shLim, j.sx)); j.sy = Math.max(-shLim, Math.min(shLim, j.sy))

    // Shine crisp elastic sparkle pulse (kept restrained so highlights stay jewel-clean at normal viewing size)
    j.vsp += (reopen * 2.8 + dart * 1.2) * g
    j.vsp += (-240 * j.sp - 9.8 * j.vsp) * dt
    j.sp = Math.max(-0.10, Math.min(0.16, j.sp + j.vsp * dt))

    // 4) Eyelid reopen micro-overshoot
    j.vlo += (open > 0.45 && dOpen > 0 ? dOpen * 1.25 * g : 0)
    j.vlo += (-250 * j.lo - 13.0 * j.vlo) * dt
    j.lo = Math.max(-0.02, Math.min(0.06, j.lo + j.vlo * dt))
  }
}

export interface TalkCoupling {
  /** Gentle happy lower-eyelid squint reduction on eyeOpen (0..0.085) when smiling/talking warmly */
  eyeHappySquint: number
  /** Sympathetic brow micro-lift (normalized brow units) on lively speech peaks */
  browSpeechLift: number
  /** Subtle iris/pupil micro-dilation scale (1.0 at rest, up to ~1.035 on smile/speech + gentle breath pulse) */
  irisEmotionScale: number
  /** Gentle cheek-puff upward micro-lift (model px) on the lower cheeks during speech/smile */
  cheekLiftPx: number
}

/** VBridger-lite expressive coupling: speaking & smiling naturally engage lower eyelids, brows, cheeks & iris life.
 *  Strictly neutral (0 / 1.0) at rest (`mouthOpen=0, smile=0, time=0`) or when `physicsScale === 0`. */
export function computeTalkCoupling(
  P: Params,
  time: number,
  fh: number,
  physicsScale: number,
  talkCoupling: number,
): TalkCoupling {
  const g = Math.min(1.5, talkCoupling * physicsScale)
  if (!(g > 0)) {
    return { eyeHappySquint: 0, browSpeechLift: 0, irisEmotionScale: 1, cheekLiftPx: 0 }
  }
  const mo = Math.max(0, Math.min(1, P.mouthOpen))
  const sm = Math.max(0, Math.min(1, P.smile))
  const wide = Math.max(0, P.vowel || 0)
  const breathPulse = time > 0 ? Math.sin(time * 2.2) * 0.008 * g : 0
  const warmth = Math.min(1, sm * 0.85 + mo * (0.28 + 0.22 * wide))
  return {
    eyeHappySquint: warmth * 0.075 * g,
    browSpeechLift: (mo * 0.16 + sm * 0.10) * g,
    irisEmotionScale: 1 + warmth * 0.026 * g + breathPulse,
    cheekLiftPx: warmth * 0.015 * fh * g,
  }
}

/** Organic full-body skirt/dress/coat hem physics:
 *  - `splitLayer = false` (legacy single-layer `body` where skirt & legs share ONE PNG):
 *      keeps hem motion strictly within the leg-safe envelope (matching stock gentle sway + lateral wrist guard)
 *      so thighs NEVER bend like rubber noodles during animated swings!
 *  - `splitLayer = true` (dedicated separated `skirt` layer above independent `body`/legs layer):
 *      unlocks full 2.5D cloth bell rotation, traveling multi-pleat cloth wave, trailing-edge flare, and
 *      centrifugal hem lift with ZERO distortion to the straight legs underneath!
 *  - Always guarantees 0.000 px foot drift below `ankleY` and 0.000 px outer-wrist distortion outside `hem_x`. */
export function fullBodyHemWave(
  x: number,
  y: number,
  fb: FullBody,
  B: BodyAnchors,
  hemX: number,
  hemV: number,
  breath: number,
  bodyYaw: number,
  time: number,
  physicsScale: number,
  waveGain: number,
  out: [number, number],
  splitLayer = false,
  skirtTopY?: number,
): void {
  if (B.hem_y == null) return
  const fw = fb.fw
  const hem = B.hem_y
  // For a separated skirt layer, hug the waistband & upper pelvis snugly (top ~25% of skirt stays tailored on hips)
  // and unfurl smoothly toward the lower hem with a quadratic curve so it reads as draped cloth, not a rigid board!
  const rawTop = skirtTopY != null ? Math.min(skirtTopY, hem - 0.5 * fw) : fb.hy - 1.15 * fw
  const skirtH = Math.max(0.5 * fw, hem - rawTop)
  const top = splitLayer ? rawTop + 0.18 * skirtH : fb.hy - 0.40 * fw
  if (y <= top) return
  const g = splitLayer
    ? (y <= hem ? Math.pow(Math.min(1, Math.max(0, (y - top) / Math.max(1, hem - top))), 2.05) : 1)
    : (y <= hem
      ? Math.pow(Math.min(1, Math.max(0, (y - top) / Math.max(1, hem - top))), 1.6)
      : 1 - smooth(hem, hem + 0.45 * fw, y))
  if (!(g > 0)) return

  const hx0 = B.hem_x ? (B.hem_x[0] + B.hem_x[1]) / 2 : fb.hx
  const halfW = B.hem_x ? Math.max(0.55 * fw, (B.hem_x[1] - B.hem_x[0]) / 2) : 0.9 * fw
  const rawU = (x - hx0) / halfW
  // Lateral wrist/hand guard on merged single-layer bodies; separated skirt layers only contain skirt pixels!
  const latEnv = !splitLayer && B.hem_x ? 1 - smooth(0.95, 1.12, Math.abs(rawU)) : 1
  if (!(latEnv > 0)) return

  const footGuard = smooth(fb.ankleY, fb.ankleY - 0.25 * fw, y)
  const mask = g * latEnv * footGuard
  if (!(mask > 0)) return

  if (!splitLayer) {
    // Legacy merged single-layer body: stay strictly gentle so thighs below hem_y remain straight and natural!
    const safeHem = Math.max(-0.14 * fw, Math.min(0.14 * fw, hemX))
    out[0] += (safeHem + (x - hx0) * 0.012 * breath) * mask
    return
  }

  // Dedicated separated skirt layer: 3D cylindrical garment wrap + thigh-collision asymmetric drape + soft hem pleat ripple.
  // Leading edge floats gently outward while trailing edge stays draped against the hip/thigh (never swings like a flat sheet!).
  const u = Math.max(-1.15, Math.min(1.15, rawU))
  const wScale = waveGain * physicsScale
  const yawN = Math.max(-1, Math.min(1, bodyYaw / 20))
  const dressScale = 0.80 + 0.20 * Math.min(1.35, Math.max(0.9, halfW / (0.95 * fw)))
  // Long knee/floor dresses (tall skirtH) carry extra lower-tier cloth ripple without turning into a rigid swinging slab
  const lenFlow = Math.min(1.60, Math.max(1.0, skirtH / (1.45 * fw)))
  const baseHemX = Math.max(-0.135 * fw * dressScale, Math.min(0.135 * fw * dressScale, hemX * dressScale))
  // C∞ smooth thigh-collision drape: leading side (same sign as baseHemX) floats gently (1.0x),
  // trailing side rests against the leg (0.30x) so the skirt never pulls away into a flat vertical cliff!
  const dirS = Math.tanh(baseHemX / Math.max(1, 0.035 * fw))
  const drape = 0.65 + 0.35 * Math.tanh(u * dirS * 1.8)
  const cyl = Math.max(0.18, Math.cos(Math.min(1, Math.abs(u)) * Math.PI * 0.5))

  let dx = baseHemX * drape + (x - hx0) * 0.010 * breath
  let dy = 0
  if (wScale > 0) {
    // 1) 3D cylindrical yaw wrap: center pleats turn gracefully around the waist while outer edges stay anchored on hips!
    const bellRotX = yawN * 0.046 * fw * dressScale * (0.85 + 0.15 * lenFlow) * cyl * wScale
    const bellRotY = -yawN * u * 0.010 * fw * wScale
    // 2) Fine multi-pleat cloth wave concentrated in the lower half of the skirt (tailored above, airy hem below)
    const hemOnly = g
    const phase = u * 6.8 - yawN * 0.9 - (baseHemX / Math.max(1, halfW)) * 1.6
    const pleatAmp = (0.010 * fw + 0.018 * fw * Math.abs(yawN) + 0.036 * Math.abs(baseHemX)) * lenFlow * wScale
    const pleatX = Math.sin(phase + time * 2.2) * pleatAmp * (0.28 + 0.72 * cyl) * hemOnly
    const pleatY = Math.cos(phase + time * 2.2) * pleatAmp * 0.30 * hemOnly
    // 3) Subtle outward centrifugal bell flare & slight hem lift on the leading edge
    const swingMag = Math.abs(baseHemX) + Math.abs(hemV) * 0.022
    const outwardFlare = Math.min(0.022 * fw * dressScale * lenFlow, swingMag * 0.095 * lenFlow) * u * wScale
    const lift = -Math.min(0.012 * fw * dressScale, Math.abs(baseHemX) * 0.044 * (0.2 + 0.8 * Math.abs(u))) * wScale
    dx += bellRotX + pleatX + outwardFlare
    dy += bellRotY + pleatY + lift
  }
  out[0] += dx * mask
  out[1] += dy * mask
}
