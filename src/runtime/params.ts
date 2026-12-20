// The pose and face a character takes, on their own: what the drivers, the idle motion and the bodies that are not a
// puppet (a PNGTuber, a VRM) work with, so that none of them has to load the renderer for these. puppet.ts exports them too.

export type Params = {
  angleX: number; angleY: number; angleZ: number
  eyeLOpen: number; eyeROpen: number; eyeBallX: number; eyeBallY: number
  browLY: number; browRY: number
  mouthOpen: number; smile: number
  /** the voice's vowel (vowel.ts): -1 round (o, u) .. +1 wide (i, e), 0 neither */
  vowel: number
  bodyX: number; bodyZ: number; breath: number
}
export const defaultParams = (): Params => ({
  angleX: 0, angleY: 0, angleZ: 0, eyeLOpen: 1, eyeROpen: 1, eyeBallX: 0, eyeBallY: 0,
  browLY: 0, browRY: 0, mouthOpen: 0, smile: 0, vowel: 0, bodyX: 0, bodyZ: 0, breath: 0,
})
export const PARAM_RANGES: Record<keyof Params, [number, number]> = {
  angleX: [-30, 30], angleY: [-30, 30], angleZ: [-30, 30], eyeLOpen: [0, 1], eyeROpen: [0, 1],
  eyeBallX: [-1, 1], eyeBallY: [-1, 1], browLY: [-1, 1], browRY: [-1, 1],
  mouthOpen: [0, 1], smile: [0, 1], vowel: [-1, 1], bodyX: [-10, 10], bodyZ: [-10, 10], breath: [0, 1],
}

export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** how opaque a 2D expression patch is drawn at its weight: hidden up to 0.3, whole from 0.7 */
export const patchAlpha = (w: number) => smooth(0.3, 0.7, w)

/** The smile patch's own eyes (a smile's closed eyes, drawn over the open ones) do not fade with the rest of the patch
 *  where a smile stays between hidden and whole: half of each showed two pairs of eyes at any smile held between 0.3
 *  and 0.7. Around each eye they switch instead, in `fade` s, once the smile shown passes `on` (and back once it drops
 *  to `off`): a held smile shows one pair or the other, and the face around them fades as before. A smile asked for at
 *  0.3 or less, or 0.7 or more (a switch of faces, a smile let go) takes its eyes along with the rest of it, as before
 *  0.7.4, so they keep pace with the mouth (smileEyesShown). Where the patch is hidden or whole they are too (patchAlpha 0, 1).
 *  `margin`: how much larger than the eye's layers the switched zone is (of their size); `soft`: where its edge has
 *  faded out (1: the zone's edge, 1.3: 30% further out)
 *  @internal */
export const SMILE_EYES = { on: 0.52, off: 0.48, fade: 0.06, margin: 0.08, soft: 1.3 } as const

/** the smile eyes' switch, a frame on: how far they are in (0..1) and whether they are going in, at the smile shown `w`
 *  @internal */
export function stepSmileEyes(e: number, on: boolean, w: number, dt: number): [number, boolean] {
  const now = w >= SMILE_EYES.on ? true : w <= SMILE_EYES.off ? false : on
  const k = Math.max(0, dt) / SMILE_EYES.fade
  return [now ? Math.min(1, e + k) : Math.max(0, e - k), now]
}

/** how opaque the smile patch's eyes are drawn this frame, from `prev` last frame: the switch `e` (stepSmileEyes),
 *  eased, while the smile asked for (`goal`) is between hidden and whole, so a smile held there, or easing through
 *  there (dozing, a tracked smile, a smoothed one), shows one pair of eyes; once the smile asked for is 0.3 or less, or
 *  0.7 or more (a switch of faces, a smile let go), the rest of the patch at the smile shown `w`, never back the other
 *  way (a smile coming whole from one held part of the way keeps the eyes it shows): as in 0.7.3, to the pixel. A frame
 *  moves them no further than the switch's own fade at its steepest plus what the rest of the patch moved (from the
 *  smile shown last frame, `before`), so going from one to the other never jumps and following never falls behind
 *  @internal */
export function smileEyesShown(prev: number, e: number, w: number, goal: number, dt: number, before = w): number {
  const a = patchAlpha(w)
  const want = goal >= 0.7 ? Math.max(a, prev) : goal <= 0.3 ? Math.min(a, prev) : smooth(0, 1, e)
  const k = (1.5 * Math.max(0, dt)) / SMILE_EYES.fade + Math.abs(a - patchAlpha(before))
  return Math.min(prev + k, Math.max(prev - k, want))
}

/** how opaque the smile patch's eyes are drawn: as shown (smileEyesShown), held to the rest of the patch where that is
 *  hidden or whole (`a`: patchAlpha), so a smile of 0 or 1 draws as it always has
 *  @internal */
export const smileEyesAlpha = (e: number, a: number) => (a >= 1 ? 1 : a <= 0 ? 0 : e)

/** the open eye's opacity (its patch, iris and highlights) at eye-open `open`. With the blink hand-over
 *  (Puppet.blinkHandover) it is drawn whole until it is squashed to a thin slit and goes between 0.06 and 0.03; without,
 *  it fades from 0.2 to 0.02 while the closed eye comes in under it, and the two half there showed the iris as a
 *  see-through grey smear for a few frames of every blink. The closed eye's own fade is the same either way */
export const eyeFade = (open: number, handover: boolean) => (handover ? smooth(0.03, 0.06, open) : smooth(0.02, 0.2, open))

/** how long a blink holds the eyes shut with the hand-over (s). The close takes 75 ms and its bottom is an instant: a
 *  frame (17 ms at 60 fps, 33 ms in a 30 fps recording) often missed it, and that blink never showed the closed eye.
 *  35 ms: every blink has a shut frame at 30 fps too */
export const BLINK_HOLD = 0.035
/** a blink's eye-open value `t` s after it began: shut in 75 ms, held shut for `hold` s, open again in 120 ms */
export const blinkOpen = (t: number, hold = 0) => {
  const b = t / 0.075, h = hold / 0.075
  return Math.max(0, Math.min(1, b < 1 ? 1 - b : b < 1 + h ? 0 : b < 2.6 + h ? (b - 1 - h) / 1.6 : 1))
}
/** profile.eyelids "open_shut" (FORMAT §5): a drawing with an open eye and a shut one only, whose half-closed lid would
 *  uncover skin it does not have. Each eye is drawn shut below this openness (after every squint), else wide open. A
 *  blink stays shut about 90 ms (5 frames at 60 fps); a narrowed look (look squint, a smile) stays open */
export const OPEN_SHUT_BELOW = 0.3
/** whether a blink that began `t` s ago is over */
export const blinkOver = (t: number, hold = 0) => t / 0.075 >= 2.6 + hold / 0.075

/** user-facing "feel" settings (livliv.ai's feel sliders); 1 = default. nod scales up / down on top of turn. hair is how
 *  freely the hair swings; hairFront (the bangs' springs) and hairBack (long hair's, and the swinging pieces': chains)
 *  each take its place when set, so a model saved with hair alone moves both as before.
 *  blink, expr, mouth: how often the idle motion blinks, how readily face tracking reads a smile, how far face tracking
 *  and live lip sync open the mouth (the player reads these, not the renderer).
 *  gaze: the share of the iris's travel it uses, 0-1. Less shows less of what a far look uncovers in the whites and fixes
 *  none of it; above 1 only shows more, so it stops at 1.
 *  fringe: how far the bangs stand off the face, their depth times this (fringeScale): 0 lies on the face, more only up
 *  to FRINGE_MAX */
export type Tuning = {
  turn: number; nod: number; hair: number; blink: number; expr: number; mouth: number; breath: number
  hairFront?: number; hairBack?: number; gaze: number; fringe?: number
  /** the long hair's swing below the shoulders (SWAY), times hairBack: 0 is off (as before 0.6.0), 1 the default */
  hairSway?: number
  /** long hair resting on the body (hairRestOf): the share of the head's motion that hair lying on the body below the neck
   *  gives up to the body's. 0 is as before 0.6.0; unset, the default */
  hairRest?: number
  /** the soft parts' motion (rig.parts), a factor up to 2 (partsGain): 0 is off, a frame as without them */
  parts?: number
  /** each kind's on top of it (partsGains: times parts, at most 2): the ears' swing and twitches, the cheeks' give, the
   *  masses' sway */
  partsEar?: number; partsCheek?: number; partsMass?: number
  /** The effects below are off unless the model (its tuning) or the page (setTuning) turns them on: unset is 0, so a
   *  model that names none of them plays as before. 1 is the designed strength, 1.5 the most; none plays on a mascot
   *  (profile "mascot"). */
  /** the eyelashes' small bounce at the end of a blink, on a model with lid curves */
  lashBounce?: number
  /** light and shade as the head and body turn: a gloss gliding over the bangs, shade on the far cheek and the far side
   *  of the body, and a little depth in the eye sockets */
  shading?: number
  /** the bangs' soft shadow on the forehead */
  bangsShadow?: number
  /** depth as the head turns: the face's (nose, cheeks, eye sockets, the far eye kept in shape; glasses stand off it), and
   *  the shoulders' twist. The face's is off on a model with keyforms, which draw the turn themselves */
  relief?: number
  /** a full-body model's hem waves and flares (a skirt layer of its own drapes), and the waist leans into a turn */
  fullBodyWave?: number
  /** the hair's left and right sides move on their own, with a wave along the strands */
  hairWave?: number
  /** while talking and smiling, the eyes, brows and cheeks move a little with the mouth */
  talkCoupling?: number
  /** the eyes' give when the head moves fast */
  eyeJelly?: number
  /** a switch, 1 on (0 or unset off): the eye highlights (shine_* layers) follow the gaze, twinkle and stay on the iris
   *  through a half-blink, on a model without hair chains too (one with chains has had the first two all along) */
  eyeShine?: number
}
export const defaultTuning = (): Tuning => ({ turn: 1, nod: 1, hair: 1, blink: 1, expr: 1, mouth: 1, breath: 1, gaze: 1 })
/** every feel setting's name this player knows (Tuning's keys)
 *  @internal */
export const TUNING_KEYS: readonly (keyof Tuning)[] = ['turn', 'nod', 'hair', 'hairFront', 'hairBack', 'hairSway', 'hairRest', 'blink', 'expr', 'mouth', 'breath', 'gaze', 'fringe', 'parts', 'partsEar', 'partsCheek', 'partsMass', 'lashBounce', 'shading', 'bangsShadow', 'relief', 'fullBodyWave', 'hairWave', 'talkCoupling', 'eyeJelly', 'eyeShine']
/** a model's own feel settings, as this player plays them: only the keys it knows and valid finite values from 0 up
 *  (unknown keys from newer formats or writer `x-*` extensions stay on the model file and do not leak into player.tuning)
 *  @internal */
export function ownTuning(m: { tuning?: Partial<Tuning> } | null | undefined): Tuning {
  const t = defaultTuning()
  const src = m?.tuning as Record<string, unknown> | undefined
  if (!src) return t
  for (const k of TUNING_KEYS) {
    const v = src[k]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) t[k] = v
  }
  return t
}
