// Actions: short moves on top of whatever drives the character (webcam, idle, voice), the way VTube Studio plays a
// one-shot animation over tracking. Each is a curve of parameter offsets that fades in and out (~0.2 s), so starting
// one mid-move or pressing it again never jumps. "away" is a state, not a move: eyes closed, head down, slow breath,
// until it is turned off (or, entered because no face was seen for a while, until a face is back for a second).
// The first five are curves; the rest are keyframed (KEYED), for a chat reply's emotion to pick from more than one move.
import { smooth, type Params } from './params'
import { sample, type Track } from './keys'

/** the keyed moves, by the emotion they were made for (a chat's mapping is the page's):
 *  happy: perk (two little bobs, chin up), lean (head tilted, leaning in), wink (one-eye wink, head tilted);
 *  shy: fidget (a small sway, eyes down), turnAway (the face turns aside, the eyes come back at the end);
 *  surprised: startle (head back, brows up), gasp (brows high, small round 'o' mouth), blinks (two quick blinks, then a little bob);
 *  sad: droop (the head sinks slowly with a long breath out), downcast (eyes down and aside);
 *  angry: huff (turns away, chin up, a look back), glare (head down, eyes up from under the brows);
 *  thinking: ponder (eyes up and aside, the head tilts), skeptical (asymmetric brows, half-lidded side glance);
 *  proud/amused: smug (one brow raised, asymmetric half-lid, chin up);
 *  impact: flinch (tight squeeze-shut eyes, crouch recoil, then crisp reopen);
 *  and for any of them: bounce (a small jump: on the ground only its crouches), tremble (a quick small shiver), sigh (a
 *  breath in, the head drops with it out), bow (a shallow bow, eyes shut), laugh (head back, eyes narrowed, a few giggling
 *  bobs), lookAway (the eyes and a little of the head aside), approach (comes a little closer: the picture grows),
 *  stepBack (draws back: the picture shrinks, the head back, brows up), squint (a narrowed, half-lidded look), closeEyes
 *  (eyes shut a moment, the head tilted) */
export type KeyedId = 'perk' | 'lean' | 'fidget' | 'turnAway' | 'startle' | 'blinks' | 'droop' | 'downcast' | 'huff' | 'glare' | 'ponder'
  | 'bounce' | 'tremble' | 'sigh' | 'bow' | 'laugh' | 'lookAway' | 'approach' | 'stepBack' | 'squint' | 'closeEyes'
  | 'wink' | 'smug' | 'skeptical' | 'gasp' | 'flinch'
export type ActionId = 'nod' | 'shake' | 'tilt' | 'hop' | 'shy' | KeyedId | 'away'
type CurveId = 'nod' | 'shake' | 'tilt' | 'hop' | 'shy'

/** eye / eyeL / eyeR: eye opening offsets; s: picture scale added to 1; mouthOpen / vowel: not while talking (speaking) */
type Move = { offsets: Partial<Params>; x: number; y: number; eye?: number; eyeL?: number; eyeR?: number; s?: number; mouthOpen?: number; vowel?: number }
const DUR: Record<CurveId, number> = { nod: 0.95, shake: 1.05, tilt: 1.8, hop: 0.65, shy: 2.4 }
const env = (t: number, d: number) => smooth(0, 0.18, t) * (1 - smooth(d - 0.22, d, t))

/** offsets at t seconds into an action (y: share of the picture's height, up). grounded (a full-body model):
 *  the hop also lands, a short dip after the flight (Puppet.setMove makes the dips crouches, the feet on the ground) */
function curve(id: CurveId, t: number, grounded = false): Move {
  const d = DUR[id], e = env(t, d), o: Partial<Params> = {}
  let y = 0
  if (id === 'nod') o.angleY = -(t < 0.45 ? 11 * Math.sin((Math.PI * t) / 0.45) : 6 * Math.sin((Math.PI * Math.min(t - 0.45, 0.45)) / 0.45)) * e
  if (id === 'shake') { o.angleX = 13 * Math.sin((2 * Math.PI * t) / 0.5) * e; o.bodyX = o.angleX * 0.15 }
  if (id === 'tilt') { o.angleZ = 11 * e; o.angleX = 3 * e; o.angleY = 2 * e }
  if (id === 'hop') {  // crouch, then up: a half-body character can't rise past its cut edge, so for it this is a bob
    y = t < 0.2 ? -0.025 * Math.sin((Math.PI * t) / 0.2) : t < 0.6 ? 0.04 * Math.sin((Math.PI * (t - 0.2)) / 0.4)
      : grounded ? -0.012 * Math.sin((Math.PI * Math.min(t - 0.6, 0.05)) / 0.05) : 0
    o.angleY = t > 0.2 && t < 0.6 ? 5 * Math.sin((Math.PI * (t - 0.2)) / 0.4) * e : 0
  }
  if (id === 'shy') { o.angleY = -12 * e; o.angleX = 9 * e; o.angleZ = -4 * e; o.eyeBallX = 0.7 * e; o.eyeBallY = -0.5 * e }
  return { offsets: o, x: 0, y }
}

/** a keyed move: tracks of offsets that start and end at 0. Angles in degrees, as the curves': the head at most 16
 *  (the idle's moves' reach: 2D turns read well within about 15), the body at most 4. brow adds to both brows, browL/browR
 *  to one (swapped on side -1); eye adds to both eyes' opening (-1 shuts them), eyeL/eyeR to one (swapped on side -1);
 *  mouthOpen/vowel play only when the character is not talking; the gaze sideways at most 0.78 (the idle's: further cuts
 *  the iris), y moves the picture (a share of its height, up; on the ground only its dips, which crouch), s scales it
 *  (added to 1, at most 0.06 either way: closer, further). Each plays on a side picked at random: every X and Z track's
 *  sign, and L/R tracks swapped. wholeEye: its eye track is blinks (or eyes shut a moment), which a weaker strength never
 *  makes half-shut. usesFace: briefly ducks 2D overlay expression patches so the live eyes/mouth of this move stay visible */
type Keyed = {
  dur: number
  wholeEye?: boolean
  usesFace?: boolean
  tracks: Partial<Record<'angleX' | 'angleY' | 'angleZ' | 'bodyX' | 'bodyZ' | 'eyeBallX' | 'eyeBallY' | 'brow' | 'browL' | 'browR' | 'eye' | 'eyeL' | 'eyeR' | 'mouthOpen' | 'vowel' | 'breath' | 'y' | 's', Track>>
}

/** a shiver: keys every half period, alternating, `amp` once in (0.15 s) until it lets go over the last 0.4 s */
function shiver(dur: number, hz: number, amp: number, phase = 0): Track {
  const k: Track = [[0, 0]], half = 0.5 / hz
  let i = 0
  for (let t = half * (0.5 + phase); t < dur - 0.1; t += half, i++) k.push([+t.toFixed(3), +(amp * (i % 2 ? -1 : 1) * Math.min(1, t / 0.15, (dur - t) / 0.4)).toFixed(3)])
  k.push([dur, 0])
  return k
}
export const KEYED: Record<KeyedId, Keyed> = {
  perk: { dur: 1.0, tracks: {
    y: [[0, 0], [0.12, -0.006], [0.3, 0.01], [0.48, 0], [0.6, -0.004], [0.76, 0.006], [0.95, 0]],
    angleY: [[0, 0], [0.14, -2], [0.32, 5], [0.5, 1], [0.64, -1], [0.8, 3], [1.0, 0]],
    angleZ: [[0, 0], [0.3, 4], [0.75, 3], [1.0, 0]] } },
  lean: { dur: 2.2, tracks: {
    angleZ: [[0, 0], [0.45, 10], [1.6, 9], [2.2, 0]], angleY: [[0, 0], [0.45, -4], [1.6, -3], [2.2, 0]],
    angleX: [[0, 0], [0.45, 4], [1.6, 3], [2.2, 0]], bodyZ: [[0, 0], [0.6, 2.5], [1.6, 2], [2.2, 0]],
    eyeBallX: [[0, 0], [0.45, -0.2], [1.6, -0.15], [2.2, 0]] } },
  fidget: { dur: 2.6, tracks: {
    angleZ: [[0, 0], [0.5, -5], [1.0, 4], [1.5, -4], [2.0, 2], [2.6, 0]], angleY: [[0, 0], [0.4, -7], [2.0, -6], [2.6, 0]],
    eyeBallY: [[0, 0], [0.2, -0.6], [2.0, -0.5], [2.4, 0]], eyeBallX: [[0, 0], [0.2, 0.3], [1.2, -0.3], [2.0, 0.2], [2.4, 0]],
    bodyZ: [[0, 0], [0.6, -1.5], [1.1, 1.5], [1.6, -1.2], [2.1, 0.6], [2.6, 0]] } },
  turnAway: { dur: 2.8, tracks: {
    angleX: [[0, 0], [0.4, 13], [1.9, 11.5], [2.6, 0]], angleY: [[0, 0], [0.4, -5], [1.9, -4], [2.6, 0]],
    angleZ: [[0, 0], [0.45, -5], [1.9, -4], [2.6, 0]], bodyX: [[0, 0], [0.7, 2], [2.0, 1.5], [2.8, 0]],
    eyeBallX: [[0, 0], [0.15, 0.6], [1.6, 0.55], [1.9, -0.3], [2.3, -0.2], [2.7, 0]], eyeBallY: [[0, 0], [0.15, -0.3], [1.6, -0.3], [2.0, 0]] } },
  startle: { dur: 1.5, tracks: {
    angleY: [[0, 0], [0.12, 8], [0.6, 6], [1.3, 0]], angleZ: [[0, 0], [0.15, -3], [0.8, -2], [1.4, 0]],
    brow: [[0, 0], [0.1, 0.8], [0.8, 0.6], [1.4, 0]], y: [[0, 0], [0.1, 0.006], [0.5, 0.004], [1.0, 0]] } },
  blinks: { dur: 1.2, wholeEye: true, tracks: {
    eye: [[0, 0], [0.07, -1], [0.16, 0], [0.28, 0], [0.35, -1], [0.44, 0]],
    y: [[0, 0], [0.5, 0], [0.62, -0.008], [0.8, 0.01], [1.0, 0]], angleY: [[0, 0], [0.5, 0], [0.8, 4], [1.1, 0]],
    brow: [[0, 0], [0.1, 0.4], [0.9, 0.3], [1.2, 0]] } },
  droop: { dur: 3.2, tracks: {
    angleY: [[0, 0], [1.0, -10], [2.4, -9], [3.2, 0]], angleZ: [[0, 0], [1.0, 3], [2.4, 3], [3.2, 0]],
    eyeBallY: [[0, 0], [0.6, -0.5], [2.4, -0.45], [3.0, 0]], eye: [[0, 0], [0.8, -0.2], [2.4, -0.2], [3.0, 0]],
    brow: [[0, 0], [0.8, 0.25], [2.4, 0.2], [3.2, 0]], breath: [[0, 0], [0.8, 0.35], [2.2, -0.35], [3.2, 0]] } },
  downcast: { dur: 2.6, tracks: {
    eyeBallX: [[0, 0], [0.25, 0.6], [2.0, 0.55], [2.4, 0]], eyeBallY: [[0, 0], [0.25, -0.7], [2.0, -0.65], [2.4, 0]],
    angleX: [[0, 0], [0.6, 7], [2.0, 6], [2.6, 0]], angleY: [[0, 0], [0.6, -6], [2.0, -5], [2.6, 0]],
    angleZ: [[0, 0], [0.7, -3], [2.0, -2], [2.6, 0]], eye: [[0, 0], [0.3, -0.15], [2.0, -0.15], [2.4, 0]] } },
  huff: { dur: 2.2, tracks: {
    angleX: [[0, 0], [0.22, -12.5], [1.3, -11.5], [1.9, 0]], angleY: [[0, 0], [0.22, 4], [1.3, 3], [1.9, 0]],
    angleZ: [[0, 0], [0.25, 4], [1.3, 3], [1.9, 0]], bodyX: [[0, 0], [0.5, -2], [1.4, -1.5], [2.2, 0]],
    eyeBallX: [[0, 0], [0.12, -0.6], [1.0, -0.55], [1.25, 0.3], [1.6, 0.2], [2.0, 0]], eye: [[0, 0], [0.15, -0.3], [1.3, -0.25], [1.8, 0]] } },
  glare: { dur: 2.0, tracks: {
    angleY: [[0, 0], [0.3, -6], [1.5, -5], [2.0, 0]], eyeBallY: [[0, 0], [0.2, 0.35], [1.5, 0.3], [1.9, 0]],
    brow: [[0, 0], [0.25, -0.5], [1.5, -0.45], [2.0, 0]], eye: [[0, 0], [0.25, -0.2], [1.5, -0.2], [1.9, 0]],
    angleZ: [[0, 0], [0.3, 2], [1.5, 2], [2.0, 0]] } },
  ponder: { dur: 2.4, tracks: {
    eyeBallX: [[0, 0], [0.25, -0.55], [1.7, -0.5], [2.0, 0]], eyeBallY: [[0, 0], [0.25, 0.55], [1.7, 0.5], [2.0, 0]],
    angleX: [[0, 0], [0.6, -7], [1.7, -6], [2.3, 0]], angleY: [[0, 0], [0.6, 5], [1.7, 4], [2.3, 0]],
    angleZ: [[0, 0], [0.7, 6], [1.7, 5], [2.4, 0]], brow: [[0, 0], [0.5, 0.3], [1.7, 0.25], [2.3, 0]] } },
  bounce: { dur: 0.9, tracks: {
    y: [[0, 0], [0.1, -0.01], [0.3, 0.026], [0.5, 0], [0.58, -0.006], [0.72, 0]],
    angleY: [[0, 0], [0.1, -2], [0.3, 5], [0.55, -1], [0.85, 0]], angleZ: [[0, 0], [0.3, 3], [0.85, 0]] } },
  tremble: { dur: 1.6, tracks: {
    angleZ: shiver(1.6, 9, 2), bodyX: shiver(1.6, 9, 1.2, 0.5), angleX: shiver(1.6, 7, 1.5, 0.25),
    angleY: [[0, 0], [0.2, -3], [1.2, -3], [1.6, 0]], brow: [[0, 0], [0.2, 0.35], [1.2, 0.3], [1.6, 0]] } },
  sigh: { dur: 2.6, tracks: {
    breath: [[0, 0], [0.6, 0.6], [1.0, 0.6], [2.2, -0.5], [2.6, 0]], angleY: [[0, 0], [0.6, 3], [1.0, 3], [1.9, -7], [2.6, 0]],
    eye: [[0, 0], [1.0, 0], [1.5, -0.45], [2.2, -0.4], [2.6, 0]], brow: [[0, 0], [1.2, 0.3], [2.2, 0.25], [2.6, 0]],
    angleZ: [[0, 0], [1.6, 3], [2.6, 0]], y: [[0, 0], [0.6, 0.003], [1.9, -0.006], [2.6, 0]] } },
  bow: { dur: 2.0, wholeEye: true, tracks: {
    angleY: [[0, 0], [0.4, -13], [0.55, -14], [1.0, -14], [1.15, -13], [1.6, 0]], y: [[0, 0], [0.45, -0.012], [1.1, -0.012], [1.6, 0]],
    eye: [[0, 0], [0.35, -1], [1.2, -1], [1.5, 0]] } },
  laugh: { dur: 1.8, tracks: {
    angleY: [[0, 0], [0.2, 6], [0.35, 3], [0.5, 6], [0.65, 3], [0.8, 5], [0.95, 2], [1.4, 1], [1.8, 0]],
    y: [[0, 0], [0.2, 0.006], [0.35, -0.003], [0.5, 0.006], [0.65, -0.003], [0.8, 0.004], [1.0, 0]],
    eye: [[0, 0], [0.15, -0.55], [1.3, -0.5], [1.7, 0]], angleZ: [[0, 0], [0.3, 5], [1.3, 4], [1.8, 0]],
    bodyZ: [[0, 0], [0.3, 1.5], [1.3, 1], [1.8, 0]], brow: [[0, 0], [0.2, 0.2], [1.3, 0.15], [1.8, 0]] } },
  lookAway: { dur: 2.4, tracks: {
    eyeBallX: [[0, 0], [0.15, 0.6], [1.8, 0.58], [2.2, 0]], eyeBallY: [[0, 0], [0.15, -0.15], [1.8, -0.1], [2.2, 0]],
    angleX: [[0, 0], [0.5, 7], [1.8, 6], [2.4, 0]], angleZ: [[0, 0], [0.5, -2], [1.8, -2], [2.4, 0]] } },
  approach: { dur: 2.4, tracks: {
    s: [[0, 0], [0.5, 0.05], [1.7, 0.048], [2.4, 0]], angleY: [[0, 0], [0.5, -3], [1.7, -2], [2.4, 0]],
    angleZ: [[0, 0], [0.6, 3], [1.7, 2], [2.4, 0]], brow: [[0, 0], [0.5, 0.2], [1.7, 0.15], [2.4, 0]] } },
  stepBack: { dur: 2.4, tracks: {
    s: [[0, 0], [0.35, -0.05], [1.7, -0.045], [2.4, 0]], angleY: [[0, 0], [0.3, 5], [1.7, 4], [2.4, 0]],
    angleZ: [[0, 0], [0.4, -3], [1.7, -2], [2.4, 0]], brow: [[0, 0], [0.25, 0.5], [1.7, 0.4], [2.4, 0]] } },
  squint: { dur: 2.2, tracks: {
    eye: [[0, 0], [0.3, -0.5], [1.7, -0.5], [2.2, 0]], brow: [[0, 0], [0.3, -0.4], [1.7, -0.35], [2.2, 0]],
    angleY: [[0, 0], [0.4, -3], [1.7, -3], [2.2, 0]], angleZ: [[0, 0], [0.4, 3], [1.7, 3], [2.2, 0]] } },
  closeEyes: { dur: 2.4, wholeEye: true, tracks: {
    eye: [[0, 0], [0.25, -1], [1.8, -1], [2.1, 0]], angleY: [[0, 0], [0.4, -4], [1.8, -3], [2.4, 0]],
    angleZ: [[0, 0], [0.5, 4], [1.8, 3], [2.4, 0]], breath: [[0, 0], [0.6, 0.4], [1.8, -0.3], [2.4, 0]] } },
  wink: { dur: 1.05, wholeEye: true, usesFace: true, tracks: {
    eyeL: [[0, 0], [0.075, -1], [0.58, -1], [0.68, 0]],
    browL: [[0, 0], [0.12, -0.22], [0.58, -0.2], [0.85, 0]], browR: [[0, 0], [0.14, 0.35], [0.6, 0.32], [0.9, 0]],
    angleZ: [[0, 0], [0.22, 8], [0.65, 7], [1.05, 0]], angleX: [[0, 0], [0.22, 4], [0.65, 3.5], [1.05, 0]],
    angleY: [[0, 0], [0.2, 3], [0.65, 2.5], [1.05, 0]], bodyZ: [[0, 0], [0.28, 1.8], [0.68, 1.5], [1.05, 0]] } },
  smug: { dur: 2.0, usesFace: true, tracks: {
    eyeL: [[0, 0], [0.22, -0.34], [1.55, -0.32], [2.0, 0]], eyeR: [[0, 0], [0.22, -0.22], [1.55, -0.2], [2.0, 0]],
    browL: [[0, 0], [0.2, -0.22], [1.55, -0.18], [2.0, 0]], browR: [[0, 0], [0.2, 0.55], [1.55, 0.48], [2.0, 0]],
    angleY: [[0, 0], [0.28, 5], [1.5, 4], [2.0, 0]], angleZ: [[0, 0], [0.32, -5], [1.5, -4], [2.0, 0]],
    angleX: [[0, 0], [0.3, 5], [1.5, 4], [2.0, 0]], eyeBallX: [[0, 0], [0.2, -0.28], [1.5, -0.22], [1.9, 0]] } },
  skeptical: { dur: 2.0, usesFace: true, tracks: {
    eyeL: [[0, 0], [0.22, -0.4], [1.55, -0.38], [2.0, 0]], eyeR: [[0, 0], [0.22, -0.14], [1.55, -0.12], [2.0, 0]],
    browL: [[0, 0], [0.2, -0.45], [1.55, -0.4], [2.0, 0]], browR: [[0, 0], [0.2, 0.48], [1.55, 0.42], [2.0, 0]],
    angleZ: [[0, 0], [0.3, 6], [1.5, 5], [2.0, 0]], angleX: [[0, 0], [0.3, -5], [1.5, -4], [2.0, 0]],
    eyeBallX: [[0, 0], [0.18, 0.45], [1.55, 0.4], [1.9, 0]] } },
  gasp: { dur: 1.35, usesFace: true, tracks: {
    brow: [[0, 0], [0.09, 0.85], [0.75, 0.7], [1.3, 0]],
    mouthOpen: [[0, 0], [0.09, 0.42], [0.65, 0.34], [1.15, 0]], vowel: [[0, 0], [0.08, -0.85], [0.75, -0.8], [1.2, 0]],
    angleY: [[0, 0], [0.1, 7], [0.6, 5], [1.3, 0]], angleZ: [[0, 0], [0.12, -3.5], [0.65, -2.5], [1.3, 0]],
    y: [[0, 0], [0.09, 0.008], [0.45, 0.004], [0.95, 0]] } },
  flinch: { dur: 0.95, wholeEye: true, usesFace: true, tracks: {
    eye: [[0, 0], [0.05, -1], [0.36, -1], [0.46, 0]], brow: [[0, 0], [0.06, -0.55], [0.38, -0.45], [0.75, 0]],
    mouthOpen: [[0, 0], [0.06, 0.28], [0.36, 0.22], [0.65, 0]], vowel: [[0, 0], [0.06, -0.75], [0.4, -0.65], [0.7, 0]],
    angleY: [[0, 0], [0.07, -9], [0.3, -7], [0.72, 2], [0.95, 0]], angleZ: [[0, 0], [0.08, 9], [0.35, 7], [0.9, 0]],
    bodyZ: [[0, 0], [0.1, 2.5], [0.38, 1.8], [0.92, 0]], y: [[0, 0], [0.08, -0.022], [0.34, -0.014], [0.8, 0]] } },
}
// own keys only: `in` would take 'toString', 'constructor' and the rest every object has for keyed moves
const isKeyed = (id: string): id is KeyedId => Object.prototype.hasOwnProperty.call(KEYED, id)
const MIRRORED = new Set(['angleX', 'angleZ', 'bodyX', 'bodyZ', 'eyeBallX'])
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v))

/** a keyed move's offsets at t seconds into it, on its side */
function keyed(id: KeyedId, t: number, side: number, grounded: boolean): Move {
  const K = KEYED[id], o: Partial<Params> = {}
  let y = 0, eye = 0, eyeL = 0, eyeR = 0, s = 0, mouthOpen = 0, vowel = 0
  for (const [k, tr] of Object.entries(K.tracks) as [keyof Keyed['tracks'], Track][]) {
    const v = sample(tr, t) * (MIRRORED.has(k) ? side : 1)
    if (k === 'y') y = grounded ? Math.min(0, v) : v
    else if (k === 's') s = v
    else if (k === 'brow') { const b = clamp1(v); o.browLY = b; o.browRY = b }
    else if (k === 'browL') { const b = clamp1(v); if (side < 0) o.browRY = b; else o.browLY = b }
    else if (k === 'browR') { const b = clamp1(v); if (side < 0) o.browLY = b; else o.browRY = b }
    else if (k === 'eye') eye = clamp1(v)  // a held shut (bow, closeEyes, flinch) bulges past -1 between its keys
    else if (k === 'eyeL') { const e = clamp1(v); if (side < 0) eyeR = e; else eyeL = e }
    else if (k === 'eyeR') { const e = clamp1(v); if (side < 0) eyeL = e; else eyeR = e }
    else if (k === 'mouthOpen') mouthOpen = Math.max(0, Math.min(1, v))
    else if (k === 'vowel') vowel = clamp1(v)
    else o[k] = v
  }
  return { offsets: o, x: 0, y, eye, eyeL, eyeR, s, mouthOpen, vowel }
}
const durOf = (id: Exclude<ActionId, 'away'>) => (isKeyed(id) ? KEYED[id].dur : DUR[id])

/** the idle's gaze limit (idle.ts eyeXCap, eyeYCap): an ellipse through 0.78 aside and 0.55 up / down, past which the
 *  lids cut the iris */
const GAZE_CAP = { x: 0.78, y: 0.55 }

/** add a keyed move's gaze (ax, ay: ActionPlayer.gaze) to where the eyes look in P, as far as the idle's ellipse, or as
 *  far as they already look when that is further (a webcam's look, the 'turn' idle's, is not pulled in). Only the
 *  move's share is cut, so with none P is unchanged: added straight, downcast's eyes down on a look down went to 1, and
 *  twice the ellipse with a look aside */
export function addGaze(P: Params, ax: number, ay: number) {
  if (!ax && !ay) return
  const cx = GAZE_CAP.x, cy = GAZE_CAP.y, bx = P.eyeBallX, by = P.eyeBallY
  const L2 = Math.max(1, (bx / cx) ** 2 + (by / cy) ** 2)
  const e2 = (s: number) => ((bx + s * ax) / cx) ** 2 + ((by + s * ay) / cy) ** 2
  let s = 1
  if (e2(1) > L2) {  // the largest share of the move inside: a root of e2(s) = L2 (e2(0) <= L2)
    const A = (ax / cx) ** 2 + (ay / cy) ** 2, B = 2 * ((bx * ax) / cx ** 2 + (by * ay) / cy ** 2), C = e2(0) - L2
    s = Math.max(0, Math.min(1, (-B + Math.sqrt(Math.max(0, B * B - 4 * A * C))) / (2 * A)))
  }
  P.eyeBallX = Math.max(-1, Math.min(1, bx + s * ax)); P.eyeBallY = Math.max(-1, Math.min(1, by + s * ay))
}

/** the away pose (the player eases toward it by awayW, after everything else, and undoes it next frame) */
const AWAY: Partial<Params> = { eyeLOpen: 0, eyeROpen: 0, angleY: -11, angleZ: 5, angleX: 0, mouthOpen: 0, smile: 0, eyeBallX: 0, eyeBallY: 0 }

export class ActionPlayer {
  /** out: seconds since it was replaced by the same action pressed again (it fades out over 0.15 s), else -1 */
  private playing: { id: Exclude<ActionId, 'away'>; t: number; out: number; strength: number; side: number }[] = []
  /** away: on; auto: entered because no face was seen (leaves by itself when one is back) */
  away = false
  auto = false
  /** how far into the away pose (0..1) */
  awayW = 0
  /** how strongly a live-face move (wink, flinch, gasp, smug, skeptical) ducks 2D overlay expressions (0..1) */
  faceW = 0
  /** character is talking this frame: a move's mouthOpen / vowel tracks give way to the lip sync, and come back only
   *  after a moment of quiet (none for 0.15 s, all after 0.3 s), so the closed frames between syllables don't let them in */
  speaking = false
  /** how long it has been quiet, as a share of 0.3 s */
  private quiet = 1
  private off: Partial<Params> = {}
  y = 0
  /** the picture's scale this frame (approach, stepBack): 1 when no move scales it */
  s = 1
  /** the keyed moves' gaze this frame, a share of update()'s eyeBallX / eyeBallY: a player that keeps the gaze in the
   *  idle's ellipse takes it out of those and adds it with addGaze (the five moves of 0.7.2 keep theirs as they were) */
  readonly gaze = { x: 0, y: 0 }
  /** the character stands on a ground line (a full-body model): the hop lands with a dip */
  grounded = false

  play(id: ActionId, strength = 1) {
    if (id === 'away') { this.setAway(!this.away); return }
    if (!isKeyed(id) && !Object.prototype.hasOwnProperty.call(DUR, id)) return  // a name no move has: nothing to play
    for (const p of this.playing) if (p.id === id && p.out < 0) p.out = 0  // pressed again: the running one fades out
    this.playing.push({ id, t: 0, out: -1, strength: Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 1,
      side: isKeyed(id) && Math.random() < 0.5 ? -1 : 1 })
  }
  setAway(on: boolean, auto = false) { this.away = on; this.auto = on && auto }
  get busy() { return this.playing.length > 0 || this.awayW > 0 }

  /** offsets to add this frame; `y` holds the vertical move */
  update(dt: number): Partial<Params> {
    const o = this.off
    for (const k in o) delete o[k as keyof Params]
    this.y = 0; this.s = 1; this.gaze.x = 0; this.gaze.y = 0
    this.quiet = this.speaking ? 0 : Math.min(1, this.quiet + dt / 0.3)
    if (!this.playing.length && !this.away && this.awayW === 0 && this.faceW === 0) return o
    const mouth = smooth(0.5, 1, this.quiet)
    let wantFace = 0
    for (const p of this.playing) {
      p.t += dt
      if (p.out >= 0) p.out += dt
      const d = durOf(p.id), fade = p.out < 0 ? 1 : 1 - smooth(0, 0.15, p.out), f = p.strength * fade
      const id = p.id, K = isKeyed(id) ? KEYED[id] : null
      const m = isKeyed(id) ? keyed(id, Math.min(p.t, d), p.side, this.grounded) : curve(id, Math.min(p.t, d), this.grounded)
      for (const k in m.offsets) {
        const key = k as keyof Params, v = m.offsets[key]
        if (v) o[key] = (o[key] ?? 0) + v * f
      }
      this.y += m.y * f
      if (m.s) this.s += m.s * f
      if (K) {
        this.gaze.x += (m.offsets.eyeBallX ?? 0) * f; this.gaze.y += (m.offsets.eyeBallY ?? 0) * f
        if (K.usesFace) {
          const fw = smooth(0, 0.05, p.t) * (1 - smooth(d - 0.16, d, p.t)) * fade
          if (fw > wantFace) wantFace = fw
        }
      }
      const eyeScale = K?.wholeEye ? fade : f
      if (m.eye) { const e = m.eye * eyeScale; o.eyeLOpen = (o.eyeLOpen ?? 0) + e; o.eyeROpen = (o.eyeROpen ?? 0) + e }
      if (m.eyeL) o.eyeLOpen = (o.eyeLOpen ?? 0) + m.eyeL * eyeScale
      if (m.eyeR) o.eyeROpen = (o.eyeROpen ?? 0) + m.eyeR * eyeScale
      if (mouth > 0) {
        if (m.mouthOpen) o.mouthOpen = (o.mouthOpen ?? 0) + m.mouthOpen * f * mouth
        if (m.vowel) o.vowel = (o.vowel ?? 0) + m.vowel * f * mouth
      }
    }
    this.playing = this.playing.filter((p) => p.t < durOf(p.id) && p.out < 0.15)
    this.awayW += ((this.away ? 1 : 0) - this.awayW) * Math.min(1, dt * (this.away ? 2.2 : 4))
    if (this.awayW < 0.002 && !this.away) this.awayW = 0
    this.faceW += (wantFace - this.faceW) * Math.min(1, dt * (wantFace > this.faceW ? 24 : 10))
    if (this.faceW < 0.002 && wantFace === 0) this.faceW = 0
    return o
  }

  /** the away pose at time t (breathing slower than awake) */
  awayPose(t: number): Partial<Params> { return { ...AWAY, breath: 0.5 + 0.5 * Math.sin(t * 1.15) } }
}
