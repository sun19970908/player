// What Player and BodyPlayer have in common, in one place: the frame loop, the pose each frame, expressions, actions,
// drivers, the pointer and the order loads run in. A subclass says what it draws and how it loads.
//
// Each frame the pose is put together from scratch: your `params`, then the idle motion (head, eyes, brows, body, breath;
// follow.ts: livliv.ai's, following the pointer with the eyes and the face), then the drivers in order, then actions and
// expressions, kept in the ranges of PARAM_RANGES. Nothing the player adds is written back to `params`, so a value you set
// stays until you change it, and turning a driver off leaves no trace.
import { ActionPlayer, addGaze, type ActionId as AnyAction } from './runtime/actions'
import { uiLang } from './runtime/format'
import { PARAM_RANGES, TUNING_KEYS, defaultParams, defaultTuning, patchAlpha, type Params, type Tuning } from './runtime/params'
import { factor } from './feel'
import { LivLivError } from './errors'
import { Idle, type Seen } from './follow'
import { releaseCanvas } from './release'
import { TrackingFilter, type ParameterProfile, type ParameterSample } from './profile'

export { LivLivError, type LivLivErrorCode } from './errors'
export type { Tuning }

/** a short move: see act() */
export type ActionId = Exclude<AnyAction, 'away'>

/** Options for setExpression(): optional blink hand-over and transition speed. */
export interface ExpressionOptions {
  /** Trigger a quick blink across neutral <-> expression switches while idle and not face-tracked (default false). */
  blink?: boolean
  /** Transition speed multiplier: 1 = default, >1 faster, 0 = immediate. */
  speed?: number
}

export interface PlayerOptions {
  /** Map final live parameters after idle, drivers and actions. Recorded poses bypass this mapping. */
  parameterProfile?: ParameterProfile
  /** move by itself: breathe, blink, sway, look around (default true). Off: only your params and drivers move it */
  idle?: boolean
  /** the eyes and head follow the pointer anywhere on the page ('page', the default), only over the canvas
   *  ('canvas'), or not at all (false) */
  followPointer?: 'page' | 'canvas' | false
  /** drawing-buffer pixels per CSS pixel at most (default 2; 1 saves power on high-DPI screens) */
  maxPixelRatio?: number
  /** start the frame loop at once (default true) */
  autoplay?: boolean
  /** keep drawing outside the viewport (default false), for live pose/output streams. Browser background throttling still applies */
  renderWhenHidden?: boolean
  /** draw at most this many frames a second (default: every frame the screen shows). 30 on a 60 Hz screen draws every
   *  other frame, about half the work; the motion keeps to the clock, only shown less often. At least 16 (less counts as
   *  16: the idle motion moves at most 0.1 s a frame, and from 16 up no frame is ever longer, on any screen); 0 or
   *  Infinity: no limit. A VRM character's hair (three-vrm's spring bones) swings by frames, so capped it swings
   *  differently; a LivLiv character's keeps to the clock */
  maxFrameRate?: number
  /** the language expression names are picked in (`expressions[].label`; a BCP 47 tag, default the browser's) */
  lang?: string
  /** LivLiv models: a seed for the soft parts' twitches and the touch reaction's draws (`expressions`), so every load
   *  twitches at the same moments and draws the same (tests, recordings); missing or null, they come at random. The idle
   *  motion's own randomness is not this */
  partsSeed?: number | null
}

/** what the canvas shows of a full-body character: 'frame' its head and chest, as a half-body character fills the
 *  canvas; 'whole' the whole figure; 'knee' from the head down to a little below the knees */
export type Fit = 'frame' | 'whole' | 'knee'

/** where the character sits in the canvas: x, y move it by shares of the canvas (y up), zoom scales it about the
 *  center; head: frame the head instead of the whole drawing (avatars, chat bubbles; a BodyPlayer does not use it);
 *  fit: a full-body character's shot ('frame' when missing). A half-body character fills the canvas whatever it says,
 *  and a BodyPlayer does not use it */
export interface View { x: number; y: number; zoom: number; head: boolean; fit?: Fit }

/** A complete displayed pose, independent of the character format. Safe to keep for a recording or send to another
 *  player. The move includes actions; the view is applied separately. */
export interface PlaybackPose {
  /** the final params, in the ranges of PARAM_RANGES */
  params: Params
  /** the picture's move: x, y shares of the canvas (y up), s a scale. Actions, the talking bob and drivers included.
   *  On a full-body character, see crouch */
  move: { x: number; y: number; s: number }
  /** the share of move.s an action asks for (approach, stepBack; 1 when missing). The player keeps an action's growth
   *  from pushing the top of the character out of view, live and in a replay alike */
  actionScale?: number
  /** each expression's weight as shown, 0..1 */
  expr: Record<string, number>
  /** active toggle slots as set (id -> on/off); omitted when the model declares no toggles */
  toggles?: Record<string, boolean>
  /** the player's view (see View) */
  view: View
  /** Full-body characters only (never set for a half-body one, which ignores them). A full-body character keeps its
   *  feet on the ground: `move.x` sways it from the ankles instead of sliding it, `move.y` is only an action's lift
   *  (>= 0), `crouch` how far the hips go down (a hop's crouch, a lean toward the camera) and `dip` how far the upper
   *  body dips on a syllable, as shares of the frame's height (<= 0). `talk` is the talking bob the dip came from (a
   *  share of the canvas, <= 0): renderPose() draws the dip, not it */
  crouch?: number
  /** see crouch */
  dip?: number
  /** see crouch */
  talk?: number
}

/** one frame being put together, as a driver sees it */
export interface Frame {
  /** the pose so far: write to it (for this frame only) */
  readonly params: Params
  /** seconds since the last frame, and since the model loaded */
  readonly dt: number
  readonly time: number
  /** a face tracker drives the head this frame (lip sync then leaves the head alone) */
  tracked: boolean
  /** add to params, kept in their ranges */
  add(offsets: Partial<Params>): void
  /** move the picture: x, y shares of the canvas (y up), s a scale. A full-body character keeps its feet on the ground:
   *  x sways it from the ankles, and a move down crouches it (a little at most) instead of sinking it */
  readonly move: { x: number; y: number; s: number }
  /** a talking bob (a share of the canvas, <= 0), apart from move: a full-body character dips its upper body on it
   *  instead of sinking whole. Lip sync writes it */
  talk: number
  /** the character stands on a ground line (a full-body character): the player keeps its feet there */
  readonly grounded: boolean
}

/** something that moves the character each frame: face tracking and lip sync are drivers, and your own code can be */
export interface Driver {
  /** lower runs first: face tracking -10, yours 0 (default), lip sync 10 */
  order?: number
  update(frame: Frame, player: Host): void
  /** called when it is removed, or the player disposed */
  dispose?(): void
}

/** what a driver, the lip sync and the face tracking need of a player: a Player, or a BodyPlayer (@livliv-dev/player/body) */
export interface Host {
  /** adds a driver; returns a function that removes it */
  use(driver: Driver): () => void
  /** blinks now (with the idle motion on) */
  blink(): void
  /** the character's feel settings (see Tuning). Lip sync reads `mouth`, face tracking `mouth` and `expr`. A host of your
   *  own may leave it out: everything at 1 */
  readonly tuning?: Readonly<Tuning>
}

/** how far a load has come: the files coming in (0..1, in step order, 1 once they are all here; where the size is not
 *  known it stays at 0 until then), then the character going in */
export type LoadProgress = { step: 'download'; progress: number } | { step: 'build' }

export interface LoadOptions {
  /** calls the load off: it rejects with an AbortError (or the signal's own reason) and the character before stays. An
   *  already aborted signal rejects at once and leaves a load that is running alone */
  signal?: AbortSignal
  onProgress?: (progress: LoadProgress) => void
  /** the new character takes the motion over where the one before is, instead of starting at rest: for the same character
   *  edited and loaded again (an editor's change), so its next frame goes on from its last. Its springs (hair, swinging
   *  pieces), the body's lag behind the head, the long hair's swing and the expression showing go on; its own feel settings
   *  are still the new file's. Default false: a new character starts at rest, as before */
  continueMotion?: boolean
  /** the URL of a picture to show until the first frame (a character's cover.webp), as the canvas's CSS background: it
   *  fits the canvas's box, adds nothing to the page, and the canvas's own background comes back after. Only while the
   *  canvas shows nothing yet: over a character, that one stays until the next is ready */
  poster?: string
}

/** what a running load gives its steps
 *  @internal */
export interface LoadJob {
  signal: AbortSignal
  /** the files have come this far (0..1) */
  progress(share: number): void
  /** they are all here, and the character goes in */
  build(): void
}

/** @internal */
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** what a load rejects with when it is called off. A DOMException like a fetch's, so `e.name === 'AbortError'` tells
 *  @internal */
export const aborted = (why: string) => new DOMException(`LivLiv: ${why}`, 'AbortError')

/** @internal */
export const contextGone = () => new LivLivError('context-lost', 'LivLiv: this canvas has lost its WebGL context: use a new canvas and a new player')

/** a response's bytes, saying how far they have come
 *  @internal */
export async function readBody(r: Response, job: LoadJob, share = (p: number) => p): Promise<Blob> {
  const size = r.headers.get('content-encoding') ? 0 : Number(r.headers.get('content-length')) || 0
  if (!r.body) return r.blob()
  const reader = r.body.getReader(), parts: Uint8Array<ArrayBuffer>[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.byteLength
    if (size) job.progress(share(Math.min(1, got / size)))
  }
  return new Blob(parts)
}

const DEFAULTS = defaultParams()
const KEYS = Object.keys(PARAM_RANGES) as (keyof Params)[]

/** in range whoever set it; a value that is no number (one NaN stays in the springs for good) counts as not set */
function inRange(P: Params) {
  for (const k of KEYS) {
    const v = +P[k]
    P[k] = v === v ? clamp(v, PARAM_RANGES[k][0], PARAM_RANGES[k][1]) : DEFAULTS[k]
  }
}
const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
/** What a renderer tells the frame loop each frame: whether a pointer holds a soft part (pauses idle moves), whether a
 *  touch reaction is showing (blocks idle hover smile), and the frame's page-chosen smile and doze weight. Kept off the
 *  class in a module WeakMap so no name can collide with a subclass of Player or BodyPlayer
 *  @internal */
export interface FrameHooks { holding(): boolean; reacting(): boolean; frame(smile: boolean, away: number): void }
const hooks = new WeakMap<object, FrameHooks>()
/** a renderer's frame hooks (Player sets its own)
 *  @internal */
export function setFrameHooks(player: object, h: FrameHooks) { hooks.set(player, h) }
const FITS: readonly Fit[] = ['frame', 'whole', 'knee']
/** the deepest a recorded pose may crouch or dip a full-body character (a share of its frame's height): live ones reach
 *  about 0.07, and a whole frame's height would fold the legs past the feet */
const DOWN = 0.15
/** maxFrameRate as a player keeps it (Infinity: no limit); a TypeError for anything else than a number of frames a second.
 *  Player checks it before it takes up its canvas's WebGL
 *  @internal */
export function frameRateOf(v: number | null | undefined): number {
  if (v != null && (typeof v !== 'number' || !(v >= 0))) throw new TypeError('LivLiv: maxFrameRate is a number of frames a second (0 or Infinity: no limit)')
  return v ? Math.max(16, v) : Infinity
}

export abstract class PlayerBase<Info extends { expressions: { id: string }[] }> implements Host {
  readonly canvas: HTMLCanvasElement
  /** your values for the pose and face (ranges in PARAM_RANGES). The player never changes them */
  readonly params: Params = defaultParams()
  /** see PlayerOptions.idle */
  idle: boolean
  /** Scale torso turn and lean before the user parameter mapping (0..1). Replayed poses are already scaled. */
  bodyMotion = 1
  /** see PlayerOptions.followPointer */
  followPointer: 'page' | 'canvas' | false
  /** see PlayerOptions.renderWhenHidden */
  renderWhenHidden: boolean
  /** see PlayerOptions.maxFrameRate (Infinity: no limit); it can be changed at any time */
  get maxFrameRate(): number { return this.frameRate }
  set maxFrameRate(v: number) {
    this.frameRate = frameRateOf(v)
    this.gap = this.frameRate < Infinity ? 1000 / this.frameRate : 0
  }
  readonly view: View = { x: 0, y: 0, zoom: 1, head: false, fit: 'frame' }
  /** see PlayerOptions.lang */
  readonly lang: string
  /** Called when the canvas's WebGL context is lost (a phone reclaiming the page's GPU memory, a driver reset, too many
   *  contexts on the page). The character is gone from this canvas and does not come back by itself: put a new canvas in
   *  its place and make a new player. On a page with many players, a new context can push out another: release those
   *  that have left (dispose({ release: true })) */
  onContextLost?: () => void
  /** Called after a frame is drawn, with an independent copy of its final pose. */
  onFrame?: (pose: PlaybackPose) => void

  /** @internal */
  private replaying = false
  private replaySize: [number, number] | null = null
  protected renderSize: [number, number] | null = null

  /** @internal */
  protected info: Info | null = null
  /** the feel settings it plays with now, live (a Player's are its puppet's)
   *  @internal */
  protected abstract get feel(): Tuning
  /** the character's own feel settings, as it was loaded with them: what a setting set back to undefined returns to
   *  @internal */
  protected abstract get ownFeel(): Partial<Tuning>
  /** how long the idle motion holds each blink shut (s): a Player's follows its puppet's blink hand-over; 0: as before
   *  @internal */
  protected get blinkHold() { return 0 }
  /** @internal */
  protected disposed = false
  private idler = new Idle()
  private parameterFilter = new TrackingFilter()
  /** last frame's: a face tracker drove it, the mouth moved (the idle starts no move while the character talks) */
  private was = { tracked: false, mouth: 0 }
  /** frames were drawn with the idle motion off since it last ran: when it goes on, it eases in from them */
  private idleGap = false
  /** @internal */
  protected actions = new ActionPlayer()
  private drivers: Driver[] = []
  private expr: Record<string, number> = {}
  private exprId: string | null = null
  private exprDelay = 0
  /** a switch from one expression shown straight to another (2D): the one just left, held at most exprHold s more while
   *  the new one comes in, then going (exprGoing) faster than one let go of by itself (setExpression) */
  private exprHold = 0
  private exprPrev: string | null = null
  private exprGoing: string | null = null
  private exprRate = 8
  private smile = 0
  private raf = 0
  private last = 0
  private frameRate = Infinity
  /** maxFrameRate's: ms between drawn frames (0: draw every frame), when the next is due, the screen's frame time (ms) */
  private gap = 0
  private due = 0
  private tick = 1000 / 60
  private visible = true
  private io?: IntersectionObserver
  private queue: Promise<unknown> = Promise.resolve()
  private lost = false
  /** the load that a new one replaces */
  private running: AbortController | null = null
  /** the canvas's own background while a poster is showing */
  private posterOver: Record<string, string> | null = null
  /** @internal */
  protected frame: Frame & { move: { x: number; y: number; s: number }; grounded: boolean }
  /** a full-body character's crouch and dip this frame, and the talking bob they came from (see PlaybackPose)
   *  @internal */
  protected ground = { crouch: 0, dip: 0, talk: 0 }
  /** this frame's share of move.s from an action (approach, stepBack), for the puppet's room above the head
   *  @internal */
  protected actScale = 1

  /** pose: the Params the subclass draws from, written to each frame */
  constructor(canvas: HTMLCanvasElement, pose: Params, options: PlayerOptions) {
    this.canvas = canvas
    this.parameterProfile = options.parameterProfile ?? {}
    this.idle = options.idle ?? true
    this.followPointer = options.followPointer ?? 'page'
    this.lang = options.lang || uiLang()
    this.renderWhenHidden = options.renderWhenHidden ?? false
    this.maxFrameRate = options.maxFrameRate ?? Infinity
    this.frame = {
      params: pose, dt: 0, time: 0, tracked: false, move: { x: 0, y: 0, s: 1 }, talk: 0, grounded: false,
      add(o) {
        for (const [k, v] of Object.entries(o) as [keyof Params, number | undefined][]) {
          if (v) pose[k] = clamp(pose[k] + v, PARAM_RANGES[k][0], PARAM_RANGES[k][1])
        }
      },
    }
    addEventListener('pointermove', this.onMove)
    document.addEventListener('pointerleave', this.onLeave)
    canvas.addEventListener('webglcontextlost', this.onLost)
    if (typeof IntersectionObserver !== 'undefined') {
      this.io = new IntersectionObserver((e) => { this.visible = e[e.length - 1].isIntersecting })
      this.io.observe(canvas)
    }
    if (options.autoplay ?? true) this.play()
  }

  /** something is loaded to draw
   *  @internal */
  protected abstract get drawable(): boolean
  /** seconds this character has played
   *  @internal */
  protected abstract get clock(): number
  /** each expression's weight as shown, eased in draw()
   *  @internal */
  protected abstract get shownExpr(): Record<string, number>
  /** where the head is drawn, for where the eyes look
   *  @internal */
  protected abstract seen(): Seen
  /** draws the pose put together in frame
   *  @internal */
  protected abstract show(dt: number): void
  /** frees what it drew with
   *  @internal */
  protected abstract free(): void
  /** the character stands on a ground line (a full-body character)
   *  @internal */
  protected get grounded(): boolean { return false }
  /** 2D overlay patches (Player) hold the outgoing face until the incoming one is opaque; VRM crossfades in parallel.
   *  @internal */
  protected get overlayExpressions(): boolean { return false }
  /** active toggle states for PlaybackPose capture (undefined when the model has no toggles)
   *  @internal */
  protected get shownToggles(): Record<string, boolean> | undefined { return undefined }
  /** restore toggle states during renderPose()
   *  @internal */
  protected applyToggles(_toggles: Record<string, boolean>): void {}

  /** this frame's move from the drivers' (frame.move), their talking bob (frame.talk) and an action's (actY): added up,
   *  as a half-body character moves. A full-body character's player turns them into a sway, a crouch and a dip
   *  @internal */
  protected place(actY: number) {
    const f = this.frame
    f.move.y = f.move.y + f.talk + actY
    this.ground.crouch = 0; this.ground.dip = 0; this.ground.talk = 0
  }

  /** the context this draws with, where it has one and has started it
   *  @internal */
  protected abstract get gl(): WebGLRenderingContext | WebGL2RenderingContext | null

  /** the canvas's WebGL context is gone: nothing draws, and load() rejects with code 'context-lost' */
  get contextLost(): boolean { return this.lost || !!this.gl?.isContextLost() }

  /** the loaded character (null before the first load) */
  get model(): Info | null { return this.info }

  /** The character's feel settings as they play now (see Tuning): a Player's come from
   *  its model's `tuning`, and each load starts again from the new character's own. A frozen copy */
  get tuning(): Readonly<Tuning> {
    const f = this.feel
    if (this.feelView?.of !== f) this.feelView = { of: f, view: Object.freeze({ ...f }) }
    return this.feelView.view
  }
  /** the frozen copy `tuning` gives, until the settings change (setTuning) or are replaced (a load) */
  private feelView: { of: Tuning; view: Readonly<Tuning> } | null = null

  /** Changes some of the character's feel settings while it plays, without loading it again (an editor's sliders): each
   *  a number from 0 up, above 10 counted as 10 (a model file's own play as written); `undefined` or `null` puts one back
   *  to the character's own. The next
   *  frame shows them (on a paused player, call resize()). A name that is no setting, or a value that is no number from 0
   *  up, throws a TypeError and changes nothing, except a name `tuning` holds handed back with the value it has there
   *  (`setTuning({ ...player.tuning, mouth: 1.2 })` with a model that brings settings of its own): that one is left as it
   *  is. A load starts again from the new character's own settings. On a BodyPlayer, blink, expr and mouth count (the
   *  rest are kept, for tuning to read back) */
  setTuning(changes: Partial<Record<keyof Tuning, number | null | undefined>>): void {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new TypeError('LivLiv: setTuning takes an object of feel settings')
    const entries = Object.entries(changes)
    for (const [k, v] of entries) {
      if (!(TUNING_KEYS as readonly string[]).includes(k)) throw new TypeError(`LivLiv: setTuning: "${k}" is not a feel setting (${TUNING_KEYS.join(', ')})`)
      if (v != null && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)) throw new TypeError(`LivLiv: setTuning: ${k} must be a number from 0 up, not ${String(v)}`)
    }
    const T = this.feel as unknown as Record<string, number | undefined>, own = this.ownFeel as Record<string, number | undefined>
    const changed: string[] = [], blinkWas = factor(T.blink), defs = defaultTuning()
    for (const [k, v] of entries) {
      const before = T[k]
      if (v != null) T[k] = Math.min(10, v)
      else if (own[k] !== undefined) T[k] = own[k]
      else if (k in defs) T[k] = 1
      else delete T[k]
      if (!Object.is(before, T[k])) changed.push(k)
    }
    // the next blink comes as soon as the new rate has it: the wait left is scaled by the change (else a slower rate's long
    // wait would hold a faster one back for seconds)
    const lv = this.idler.lv, now = this.clock, rate = (b: number) => Math.max(0.2, b)
    if (changed.includes('blink') && lv.blinkT < 0 && lv.nextBlink > now) lv.nextBlink = now + (lv.nextBlink - now) * rate(blinkWas) / rate(factor(T.blink))
    if (changed.length) { this.feelView = null; this.retuned(changed) }
  }

  /** feel settings have changed (their names): what the subclass must do for them besides reading them each frame
   *  @internal */
  protected retuned(_keys: string[]) {}
  // the return type is the model's own expressions: without it the declaration emitter resolves Info['expressions']
  // to the constraint ({ id: string }[]) and consumers lose `label` / `labels`
  get expressions(): Info['expressions'] { return this.info?.expressions ?? [] as Info['expressions'] }
  get playing() { return this.raf !== 0 }

  /** runs a load: the one running is called off, and this one's steps are told how to be. A load called off rejects like
   *  any other, but nobody has to catch it (player.load(a); player.load(b) reports nothing); a real error is still
   *  reported when nobody catches it
   *  @internal */
  protected start<T>({ signal, onProgress, poster }: LoadOptions, load: (job: LoadJob) => Promise<T>): Promise<T> {
    let give!: (v: T) => void, refuse!: (e: unknown) => void
    const out = new Promise<T>((a, b) => { give = a; refuse = b })
    const fail = (e: unknown) => {
      if ((e as Error | null)?.name === 'AbortError') out.catch(() => {})
      refuse(e)
    }
    if (signal?.aborted) { fail(signal.reason); return out }
    if (this.disposed) { fail(aborted('the player was disposed')); return out }
    if (this.contextLost) { fail(contextGone()); return out }
    this.running?.abort(aborted('a newer load took its place'))
    const ctl = this.running = new AbortController()
    const calledOff = () => ctl.abort(signal!.reason)
    signal?.addEventListener('abort', calledOff, { once: true })
    this.setPoster(poster)
    const tell = (p: LoadProgress) => { try { onProgress?.(p) } catch (e) { console.error(e) } }
    let shown = -1, built = false
    const job: LoadJob = {
      signal: ctl.signal,
      progress(share) { if (share > shown && !built) { shown = share; tell({ step: 'download', progress: share }) } },
      build() { if (!built) { if (shown >= 0 && shown < 1) tell({ step: 'download', progress: 1 }); built = true; tell({ step: 'build' }) } },
    }
    const end = () => {
      signal?.removeEventListener('abort', calledOff)
      if (this.running === ctl) this.running = null
    }
    load(job).then((v) => { end(); give(v) }, (e) => {
      const mine = this.running === ctl
      end()
      if (mine) this.setPoster()  // the page can say why; a newer load has already set its own
      fail(ctl.signal.aborted ? ctl.signal.reason : e)
    })
    return out
  }

  /** the poster over an empty canvas, or none */
  private setPoster(url?: string) {
    const s = this.canvas.style
    if (this.posterOver) { for (const [k, v] of Object.entries(this.posterOver)) s.setProperty(k, v); this.posterOver = null }
    if (!url || this.info) return
    const set = { 'background-image': `url(${JSON.stringify(String(url))})`, 'background-position': 'center', 'background-size': 'contain', 'background-repeat': 'no-repeat' }
    this.posterOver = Object.fromEntries(Object.keys(set).map((k) => [k, s.getPropertyValue(k)]))
    for (const [k, v] of Object.entries(set)) s.setProperty(k, v)
  }

  /** runs `load` after the loads before it
   *  @internal */
  protected inTurn<T>(load: () => Promise<T>): Promise<T> {
    const run = this.queue.then(load)
    this.queue = run.catch(() => {})
    return run
  }

  /** a new character starts on a neutral face; with `go` on (LoadOptions.continueMotion), it goes on with the expression
   *  asked for (if it has it), the smile and the motion's smoothing
   *  @internal */
  protected neutral(go = false, has: (id: string) => boolean = () => false) {
    this.replaying = false
    this.exprDelay = 0; this.exprHold = 0; this.exprPrev = null; this.exprGoing = null; this.exprRate = 8
    if (go) {
      if (this.exprId && !has(this.exprId)) this.exprId = null
      for (const k of Object.keys(this.expr)) if (!has(k)) delete this.expr[k]
      return
    }
    this.exprId = null; this.expr = {}; this.smile = 0; this.parameterFilter.reset()
    this.ground = { crouch: 0, dip: 0, talk: 0 }; this.actScale = 1
  }

  /** Shared motion response for idle, pointer, tracking and speech. Setting it does not restart drivers. */
  get parameterProfile(): ParameterProfile { return this.parameterFilter.profile }
  set parameterProfile(value: ParameterProfile) { this.parameterFilter.profile = value }
  /** Final live parameters before and after the response mapping; null before the first live frame. */
  get parameterSample(): ParameterSample | null { return this.parameterFilter.sample }

  /** Shows an expression (an id from `expressions`), easing over from the one before; null goes back to neutral.
   *  weight: how strongly, 0..1; options: its speed and a blink across it (ExpressionOptions). False when the model has
   *  no such expression. On a 2D character each expression is a whole face drawn over the character's, so easing two at
   *  once shows the character's own face between them: from one expression shown straight to another, the one just left
   *  is kept as it is while the new one comes in (3 times as fast) to min(0.72, 0.9 × its weight), at most 0.12 s, then
   *  goes twice as fast; let go at once when dozing or a move with a face of its own hides them. A switch is over in
   *  about 0.1 s at the default speed. A smile neither waits nor is waited for (the smile gives way under the patches),
   *  and from neutral and back to it every frame is as in 0.7.2 */
  setExpression(id: string | null, weight = 1, options?: ExpressionOptions): boolean {
    if (id !== null && !this.expressions.some((e) => e.id === id)) return false
    const w = clamp(weight, 0, 1)
    const prevId = this.exprId
    const wasShowing = prevId === 'smile' ? this.smile > 0.02 : prevId !== null && (this.shownExpr[prevId] ?? 0) > 0.02
    const nextId = w > 0 ? id : null
    const sp = options?.speed, instant = sp === 0
    this.exprRate = instant ? Infinity : 8 * (typeof sp === 'number' && Number.isFinite(sp) && sp > 0 ? clamp(sp, 0.25, 4) : 1)
    // 2D: the expression just left waits for the new one (no neutral frame between them); a smile neither waits nor is
    // waited for (0.7.3 held it, and the old face 0.28 s: it lagged, and showed a laughing eye over a sad mouth)
    if (this.overlayExpressions && !instant && wasShowing && prevId !== 'smile' && nextId !== null && nextId !== 'smile'
      && nextId !== prevId && w > 0.02) {
      this.exprHold = 0.12; this.exprPrev = prevId; this.exprGoing = null
    } else {
      this.exprHold = 0; this.exprPrev = null
    }
    if (options?.blink && !instant && this.idle && !this.was.tracked && !this.actions.away) {
      if (!wasShowing && nextId !== null && w > 0.02) { this.idler.blink(this.clock - 1e-3); this.exprDelay = 0.08 }
      else if (wasShowing && (nextId === null || w <= 0.02)) { this.idler.blink(this.clock - 1e-3); this.exprDelay = 0 }
      else this.exprDelay = 0
    } else this.exprDelay = 0
    this.exprId = nextId
    this.smile = nextId === 'smile' ? w : 0
    this.expr = nextId === null || nextId === 'smile' ? {} : { [nextId]: w }
    return true
  }

  /** Plays a short move over whatever drives the character: one of ActionId (nod, shake, tilt, hop, shy and the keyed
   *  moves, API.md); a name no move has does nothing */
  act(action: ActionId, strength = 1) {
    if ((action as string) === 'away') throw new TypeError("LivLiv: act('away') is setAway(true) now")
    this.actions.play(action, strength)
  }

  /** Dozes (eyes closed, head down, a slow breath, expressions hidden), easing in, until setAway(false) */
  setAway(on: boolean) { this.actions.setAway(on) }

  /** Looks toward (x, y), each -1..1 from the canvas center (y up), instead of following the pointer; null goes back to
   *  following it. Needs the idle motion on */
  lookAt(x: number | null, y = 0) {
    this.idler.lookAt(this.seen(), x === null ? null : clamp(x, -1, 1), clamp(y, -1, 1), this.canvas.clientWidth, this.canvas.clientHeight)
  }

  /** Blinks now (with the idle motion on) */
  blink() { this.idler.blink(this.clock) }

  /** Adds a driver; returns a function that removes it. On a disposed player it is disposed at once: what started
   *  while the player went (a camera, a microphone) does not stay on */
  use(driver: Driver): () => void {
    if (this.disposed) { driver.dispose?.(); return () => {} }
    this.drivers.push(driver)
    this.drivers.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    return () => {
      const i = this.drivers.indexOf(driver)
      if (i >= 0) { this.drivers.splice(i, 1); driver.dispose?.() }
    }
  }

  play() {
    if (this.raf || this.disposed) return
    this.replaying = false
    this.last = this.due = performance.now()
    let prev = this.last
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop)
      const gap = this.gap
      if (gap) {
        // maxFrameRate: draw the screen's frame nearest to when the next one is due (half a screen frame either way), so
        // 30 on a 60 Hz screen draws every other frame and 24 averages 24; the frames skipped go into the next one's dt
        this.tick += (Math.min(now - prev, 50) - this.tick) / 8; prev = now
        if (now < this.due - this.tick / 2) return
        this.due = now - this.due < gap ? this.due + gap : now + gap
      }
      const dt = Math.min(Math.max(0.05, gap / 500), (now - this.last) / 1000)
      this.last = now
      if (this.visible || this.renderWhenHidden) this.draw(dt)
    }
    this.raf = requestAnimationFrame(loop)
  }

  pause() { cancelAnimationFrame(this.raf); this.raf = 0 }

  /** Draws now at the canvas's current size. A playing player follows the size by itself; call this after resizing a
   *  paused one */
  resize() { if (this.replaying) this.renderPose(this.getPose()); else this.draw(0) }

  /** The current frame as an image (PNG data URL), as the pose is now, the mark included */
  snapshot(): string {
    if (this.replaying) this.renderPose(this.getPose(), 0, this.replaySize ?? undefined)
    else this.draw(0)
    return this.canvas.toDataURL('image/png')
  }

  /** The final pose of the last frame, copied so a recording cannot change the player. */
  getPose(): PlaybackPose {
    const pose: PlaybackPose = { params: { ...this.frame.params }, move: { ...this.frame.move }, expr: { ...this.shownExpr }, view: { ...this.view } }
    const tg = this.shownToggles
    if (tg && Object.keys(tg).length) pose.toggles = { ...tg }
    if (this.grounded) Object.assign(pose, this.ground)
    if (this.actScale !== 1) pose.actionScale = this.actScale
    return pose
  }

  /** Draws a recorded pose without running idle motion, drivers or actions again. Pause first. `dt` advances hair and
   *  other physics; `size` sets exact output pixels even on a detached canvas. The model's mark is retained. The player
   *  takes the pose's view. Nothing is drawn before a model is loaded, after dispose() or once the context is lost */
  renderPose(pose: PlaybackPose, dt = 0, size?: [number, number]): void {
    if (this.playing) throw new TypeError('LivLiv: pause the player before rendering a recorded pose')
    if (!Number.isFinite(dt) || dt < 0 || (size && (size.length !== 2 || size.some((n) => !Number.isInteger(n) || n < 1)))) {
      throw new TypeError('LivLiv: renderPose needs a nonnegative dt and positive integer output dimensions')
    }
    if (!this.drawable || this.disposed || this.contextLost) return
    // a pose from elsewhere (a file, another page) is kept in range like a live one: a NaN would stay in the springs.
    // crouch, dip and talk are a full-body character's: a half-body one draws without them
    const f = this.frame, V = this.view, M = pose.move, W = pose.view
    Object.assign(f.params, pose.params)
    inRange(f.params)
    Object.assign(f.move, { x: finite(M?.x, 0), y: finite(M?.y, 0), s: finite(M?.s, 1) })
    this.actScale = finite(pose.actionScale, 1) > 0 ? finite(pose.actionScale, 1) : 1
    // a full-body character stands on the ground: a pose lifts it (a hop's flight) but never sinks it, and crouches and
    // dips it no deeper than live motion could
    const g = this.grounded, down = (v: unknown) => (g ? clamp(finite(v, 0), -DOWN, 0) : 0)
    if (g) f.move.y = Math.max(0, f.move.y)
    this.ground = { crouch: down(pose.crouch), dip: down(pose.dip), talk: down(pose.talk) }
    Object.assign(V, { x: finite(W?.x, V.x), y: finite(W?.y, V.y), zoom: finite(W?.zoom, V.zoom), head: typeof W?.head === 'boolean' ? W.head : V.head,
      fit: FITS.includes(W?.fit as Fit) ? W!.fit : V.fit })
    const expr = this.shownExpr
    for (const key of Object.keys(expr)) delete expr[key]
    for (const [key, w] of Object.entries(pose.expr ?? {})) expr[key] = clamp(finite(w, 0), 0, 1)
    this.exprHold = 0; this.exprPrev = null; this.exprGoing = null  // a switch under way was between the faces it replaced
    if (pose.toggles && typeof pose.toggles === 'object') this.applyToggles(pose.toggles)
    this.replaying = true; this.replaySize = size ?? null
    this.renderSize = this.replaySize
    hooks.get(this)?.frame(false, 0)
    try { this.show(dt) } finally { this.renderSize = null }
    this.onFrame?.(this.getPose())
  }

  /** Stops, removes the drivers and frees the GPU memory. A load still running rejects. The canvas keeps its WebGL context
   *  and can take a new player afterwards. release: also give the context up, when the canvas is leaving the page: a
   *  browser allows about 16 at once and drops the oldest past that, which may be a character still showing. A canvas
   *  released this way takes no new player, unless it is made at once, in the same task (a framework's unmount and mount).
   *  Safari does not get the room back: reuse canvases there */
  dispose({ release = false }: { release?: boolean } = {}) {
    const gl = this.gl
    this.stop()
    if (release) releaseCanvas(this.canvas, gl)
  }

  private stop() {
    if (this.disposed) return
    this.pause()
    this.disposed = true
    this.running?.abort(aborted('the player was disposed'))
    this.setPoster()
    removeEventListener('pointermove', this.onMove)
    document.removeEventListener('pointerleave', this.onLeave)
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.io?.disconnect()
    for (const d of this.drivers.splice(0)) d.dispose?.()
    this.onFrame = undefined
    this.free()
    this.info = null
  }

  private draw(dt: number) {
    // (the context itself, not only the event, which comes a little later: three.js throws starting on a lost context)
    if (!this.drawable || this.disposed || this.contextLost) return
    const f = this.frame, P = f.params, t = this.clock, E = this.shownExpr, A = this.actions
    // the pose from scratch: your values, the idle motion, the drivers
    this.idler.shown(P)
    Object.assign(P, this.params)
    this.idler.lv.blinkRate = factor(this.feel.blink)
    this.idler.lv.blinkHold = this.blinkHold
    if (this.idle && this.idleGap) {  // from the page's values, kept in range (a NaN would stay in the idle's springs)
      const from = { ...P }
      inRange(from)
      this.idler.resume(from, t); this.idleGap = false
    }
    else if (!this.idle) this.idleGap = true
    const h = hooks.get(this)
    let exprShown = false
    for (const k in E) if (E[k] > 0.02) { exprShown = true; break }
    if (this.idle) {
      this.idler.apply(P, t, dt, { busy: A.busy || this.was.mouth > 0.05, tracked: this.was.tracked, hold: h?.holding() ?? false,
        faceFree: !this.smile && !this.exprId && !exprShown && !(h?.reacting()) })
    }
    Object.assign(f, { dt, time: t, tracked: false, talk: 0, grounded: this.grounded })
    Object.assign(f.move, { x: 0, y: 0, s: 1 })
    for (const d of this.drivers) d.update(f, this)
    this.was = { tracked: f.tracked, mouth: P.mouthOpen }
    A.grounded = f.grounded
    A.speaking = this.was.mouth > 0.05
    // the moves; a keyed move's gaze as far as the idle's ellipse (or the look's own reach), the five of 0.7.2 as before
    const moved = A.update(dt), g = A.gaze
    if (g.x || g.y) { moved.eyeBallX = (moved.eyeBallX ?? 0) - g.x; moved.eyeBallY = (moved.eyeBallY ?? 0) - g.y }
    f.add(moved)
    addGaze(P, g.x, g.y)
    const body = Number.isFinite(this.bodyMotion) ? clamp(this.bodyMotion, 0, 1) : 1
    P.bodyX *= body; P.bodyZ *= body
    if (this.exprDelay > 0) this.exprDelay = Math.max(0, this.exprDelay - dt)
    const delayed = this.exprDelay > 0
    const activeId = delayed ? null : this.exprId
    const faceW = this.overlayExpressions ? A.faceW : 0
    const suppress = Math.max(A.awayW, faceW)
    const visible = 1 - suppress
    // (dozing takes the smile back with its own pose below, as in 0.7.2: only a live-face move ducks it here)
    const smileTarget = (delayed ? 0 : this.smile) * (1 - faceW)
    // 2D: a smile under the expression patches (the idle's, the tracker's, the page's) shows through them as a second pair
    // of smile eyes, so it gives way as far as they are drawn: all of it under a whole patch, none under a faint one
    if (this.overlayExpressions) {
      let cover = 0
      for (const k in E) if (k !== 'smile') cover = Math.max(cover, patchAlpha(E[k]))
      if (cover > 0) P.smile *= 1 - cover
    }
    if (smileTarget > 0) P.smile = Math.max(P.smile, smileTarget)
    h?.frame(smileTarget > 0.02, A.awayW)
    if (A.awayW) for (const [k, v] of Object.entries(A.awayPose(t)) as [keyof Params, number][]) P[k] += (v - P[k]) * A.awayW
    inRange(P)
    Object.assign(P, this.parameterFilter.apply(P, dt))
    // expressions ease in and out (one no longer shown eases back to 0); dozing and live-face moves duck overlay patches
    const activeW = activeId && activeId !== 'smile' ? (this.expr[activeId] ?? 0) : 0
    if (activeId && activeId !== 'smile' && !(activeId in E)) E[activeId] = 0
    const rate = this.exprRate
    if (this.exprHold > 0) {
      this.exprHold = Math.max(0, this.exprHold - dt)
      const ready = activeId === null || (E[activeId] ?? 0) >= Math.min(0.72, activeW * 0.9)
      if (ready || this.exprHold === 0 || suppress > 0.05) { this.exprGoing = this.exprPrev; this.exprHold = 0; this.exprPrev = null }
    }
    // only the face just switched away from waits (one from before it fades as usual); the new one comes in 3 times as
    // fast meanwhile, and the one let go goes twice as fast until its patches are hidden
    const held = this.overlayExpressions && this.exprHold > 0 ? this.exprPrev : null, coming = held !== null ? activeId : null
    for (const k in E) {
      const isTarget = k === activeId
      if (k === held && !isTarget) continue
      const goal = isTarget ? activeW * visible : 0
      const r = k === coming ? 3 : k === this.exprGoing && !isTarget ? 2 : 1
      const next = E[k] + (goal - E[k]) * (rate === Infinity ? 1 : Math.min(1, dt * rate * r))
      if (k === this.exprGoing && (next < 0.3 || isTarget)) this.exprGoing = null
      if (!isTarget && next < 0.002 && goal === 0) delete E[k]
      else E[k] = next
    }
    if (this.exprGoing !== null && !(this.exprGoing in E)) this.exprGoing = null
    // what the drivers wrote, kept to numbers (a NaN would stay in a full-body character's springs for good)
    const M = f.move
    M.x = finite(M.x, 0); M.y = finite(M.y, 0); M.s = finite(M.s, 1); f.talk = finite(f.talk, 0)
    M.s *= A.s  // approach, stepBack: a little closer or further, on top of the webcam's distance
    this.actScale = A.s
    this.place(A.y)
    this.show(dt)
    this.onFrame?.(this.getPose())
    if (this.posterOver) this.setPoster()
  }

  private onMove = (e: PointerEvent) => {
    if (!this.followPointer) return
    const r = this.canvas.getBoundingClientRect()
    // 'canvas': off it the pointer has left the stage, and the character looks back at the viewer
    const inside = !(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    this.idler.pointer(this.seen(), e.clientX - r.left, e.clientY - r.top, r.width, r.height, this.followPointer === 'page' || inside)
  }
  private onLeave = () => this.idler.leave()
  private onLost = () => {
    this.lost = true
    this.running?.abort(contextGone())
    this.onContextLost?.()
  }
}
