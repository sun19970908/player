// @livliv-dev/player: plays a LivLiv model (an exported model package: model.json and textures/) on a canvas, outside
// livliv.ai. The renderer is livliv.ai's own (src/runtime/puppet.ts); this wraps it in a small API: load, a frame
// loop with the idle motion, params, expressions, actions, the corner mark the package carries, and drivers. Face
// tracking and lip sync are separate imports ('@livliv-dev/player/tracking', '@livliv-dev/player/voice'), so the core stays small.
import type { AnchorName, AttachmentAnchor } from './anchors'
export type { AnchorName, AttachmentAnchor } from './anchors'
import type { BrowStyle } from './runtime/facial'
import { FORMAT, FORMAT_VERSION, LEGACY_FORMAT, langOf, pickLabel, readModel } from './runtime/format'
import { loadBlob } from './runtime/load'
import type { KeyformFile, Labels, ModelDef, ModelMeta } from './runtime/model'
import { BLINK_HOLD, PARAM_RANGES, defaultParams, ownTuning, type Params, type Tuning } from './runtime/params'
import { Puppet } from './runtime/puppet'
import type { ToggleInfo } from './runtime/toggles'
import { LivLivError, PlayerBase, aborted, contextGone, frameRateOf, readBody, setFrameHooks, type LivLivErrorCode, type LoadJob, type LoadOptions, type PlayerOptions } from './base'
import { packageModelJson } from './files'
import { Mark } from './mark'
import { claimCanvas } from './release'
import { ZIP_LIMITS, isZip, unzip } from './zip'

export { FORMAT, FORMAT_VERSION, LEGACY_FORMAT, PARAM_RANGES, defaultParams }
export type { BrowStyle, Labels, ModelDef, ModelMeta, Params, ToggleInfo, Tuning }
export { modelFiles, packageModelJson } from './files'
export { LivLivError }
export type { ParameterProfile, ParameterSample, ParameterRule } from './profile'
export type { ActionId, Driver, ExpressionOptions, Fit, Frame, Host, LivLivErrorCode, LoadOptions, LoadProgress, PlaybackPose, PlayerOptions, View } from './base'
export type { TouchReaction } from './runtime/parts'
import type { TouchReaction } from './runtime/parts'

/** this package's version */
export const VERSION = '0.7.3'

/** where a model comes from: the URL of its model.json, of the folder holding it, or of a .livliv package (relative URLs
 *  resolve against the page); a .livliv package itself (a File or Blob: a ZIP of the folder); or its files: a FileList /
 *  File[] from an <input type="file"> (a folder with webkitdirectory, or one picked .livliv), or a map of path -> Blob */
export type ModelSource = string | URL | Blob | FileList | Iterable<File> | Map<string, Blob> | Record<string, Blob>

export interface ModelInfo {
  name: string
  /** model.json's format: FORMAT ("livliv-model"), or LEGACY_FORMAT ("livemaker-puppet") for packages exported before v4 */
  format: string
  /** its version (FORMAT_VERSION is the newest this player reads; a legacy package is 3) */
  version: number
  /** the size the character was drawn at, in pixels */
  size: [number, number]
  /** a full-body character: drawn standing on a ground line, its feet kept there, framed by `view.fit` */
  fullBody: boolean
  /** what setExpression() takes: `id` (smile, shy, angry ... mean the same on every model; x_… is the model's own),
   *  `label` its name in the player's language, `labels` every language's (BCP 47 tag -> name), and `hotkey` the key
   *  its owner suggests for it, "1" to "9", when the model names one (see `@livliv-dev/player/keys`) */
  expressions: { id: string; label: string; labels: Labels; hotkey?: string }[]
  /** the mark drawn over the character: "LivLiv" (the free plan's), the owner's own text, or null */
  watermark: string | null
  /** v4 packages: who made it (author), the terms it comes under (license), what wrote it and when; null before v4 */
  meta: ModelMeta | null
  /** the soft parts this player plays (the model's `rig.parts`, format 4.3: ears, cheeks, masses), empty when none;
   *  `tuning.parts` scales their motion, and partsEar, partsCheek, partsMass each kind's. Players up to 0.6.1 do not set
   *  it, so a page that runs on several versions can ask it before offering those settings */
  parts?: { id: string; kind: string }[]
  /** the parts it switches on and off (its toggle slots, `toggles` in model.json), each with its label in the player's
   *  language; none: empty. Which are on now: `player.toggles` */
  toggles?: ToggleInfo[]
}

/** the build's smile on a model whose list was never written (packages from before 2026-10) */
const SMILE: Labels = { zh: '笑', 'zh-Hant': '笑', en: 'Smile', ja: '笑顔' }

/** what the runtime throws when a canvas gives it no WebGL2 context */
const NO_WEBGL2 = 'this browser has no WebGL2'

/** Plays one LivLiv model on a canvas. Size the canvas with CSS; the drawing follows its size. */
export class Player extends PlayerBase<ModelInfo> {
  /** the renderer underneath: not part of the API, and not in the types
   *  @internal */
  readonly puppet: Puppet
  private mark: Mark

  /** Whether this browser can play a LivLiv model (WebGL2 starts on a new canvas). Where it cannot, new Player() throws */
  static isSupported(): boolean {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()  // the try takes none of the contexts a page may have at once
    return !!gl
  }

  constructor(canvas: HTMLCanvasElement, options: PlayerOptions = {}) {
    frameRateOf(options.maxFrameRate)  // a bad value throws here, before the canvas's WebGL holds anything of ours
    claimCanvas(canvas)
    let puppet: Puppet
    try {
      puppet = new Puppet(canvas)
    } catch (e) {
      if (canvas.getContext('webgl2')?.isContextLost()) throw new LivLivError('context-lost', 'LivLiv: this canvas has lost its WebGL context: use a new canvas', { cause: e })
      throw new LivLivError('no-webgl', typeof WebGL2RenderingContext === 'undefined' ? 'LivLiv: this browser has no WebGL2'
        : (e as Error).message === NO_WEBGL2 ? 'LivLiv: could not start WebGL2 on this canvas: it is turned off in this browser, or the canvas already draws in 2D'
          : `LivLiv: could not start WebGL2 on this canvas (${(e as Error).message})`, { cause: e })
    }
    super(canvas, puppet.params, options)
    this.puppet = puppet
    this.puppet.maxDpr = options.maxPixelRatio ?? 2
    this.partsSeed = options.partsSeed ?? null
    this.puppet.prewarm = true  // the first blink, glance or expression after a load doesn't wait on its pictures
    this.mark = new Mark(this.puppet.gl)
    setFrameHooks(this, {
      holding: () => this.puppet.touching,
      reacting: () => !!this.puppet.touchReactionShown,
      frame: (smile, away) => { this.puppet.smileChosen = smile; this.puppet.away = away },
    })
  }

  /** see PlayerOptions.partsSeed: a change takes effect at the next load */
  get partsSeed(): number | null { return this.puppet.partsSeed }
  set partsSeed(v: number | null) { this.puppet.partsSeed = typeof v === 'number' && Number.isFinite(v) ? v : null }

  /** see PlayerOptions.maxPixelRatio */
  get maxPixelRatio() { return this.puppet.maxDpr }
  set maxPixelRatio(v: number) { this.puppet.maxDpr = v }

  /** Blinks without a see-through iris (true, the default): halfway through a blink the open eye stays whole until it is
   *  a thin slit, and the idle motion holds each blink shut for 35 ms. false: the blink of 0.5. Kept across loads */
  get blinkHandover(): boolean { return this.puppet.blinkHandover }
  set blinkHandover(on: boolean) { this.puppet.blinkHandover = !!on }

  /** @internal */
  protected get gl() { return this.puppet.gl }
  /** @internal */
  protected get drawable() { return !!this.puppet.model }
  /** @internal */
  protected get clock() { return this.puppet.time }
  /** @internal */
  protected get shownExpr() { return this.puppet.expr }
  /** @internal */
  protected get overlayExpressions() { return true }
  /** @internal */
  protected get feel() { return this.puppet.tuning }
  /** @internal */
  protected get ownFeel() { return ownTuning(this.puppet.model) }
  /** @internal */
  protected get blinkHold() { return this.puppet.blinkHandover ? BLINK_HOLD : 0 }
  /** turn, nod, fringe or hairRest changed (the key poses are measured in them): the keyforms are measured again, once,
   *  before the next frame
   *  @internal */
  private retunePending = false
  /** @internal */
  protected retuned(keys: string[]) { if (keys.some((k) => k === 'turn' || k === 'nod' || k === 'fringe' || k === 'hairRest')) this.retunePending = true }
  /** @internal */
  protected seen() { return this.puppet }

  /** A point on the canvas (CSS px from its top left) in the model's own px, as the last frame drew it */
  canvasToModel(x: number, y: number): [number, number] { return this.puppet.canvasToModel(x, y) }

  /** A flick at a point in the model's px (canvasToModel): the swinging pieces passing near it are thrown, the nearest
   *  joint hardest (a tap on a twin tail). Returns how many it moved: none on a model without any */
  poke(x: number, y: number, strength = 1): number { return this.puppet.poke(x, y, strength) }

  /** A pointer on a soft part of the character that takes one: a cheek, which a press dents, a drag pulls a little way
   *  and letting go springs back, at a point in the model's px (canvasToModel), as poke takes it. 'down' returns whether
   *  a cheek took the pointer: keep the gesture from your other uses of it then; not taken, it is yours (a poke, say).
   *  'move', 'up' and 'cancel' (the system took the pointer: a second finger, the page hidden) return whether one was
   *  held. While one is held the idle motion's small moves pause, the character looks where the press went down, and the
   *  touch reaction shows (touchReaction). Players up to 0.6.1 have no touch: ask `typeof player.touch === 'function'` */
  touch(phase: 'down' | 'move' | 'up' | 'cancel', x: number, y: number): boolean { return this.puppet.touch(phase, x, y) }
  /** whether a pointer holds a soft part of the character (touch) */
  get touching(): boolean { return this.puppet.touching }
  /** What a cheek held shows: an expression of the model's (by id; 'shy' also finds a model's own expression labelled as
   *  the standard shy one) at a weight, from the press until `tap` seconds after the pointer lets go, and, by gesture,
   *  others: `poke` from the 3rd press of a run (presses within `gap`, 2 s, of the last letting go), `many` from the 6th,
   *  `hold` once a press is held 0.8 s, and `expressions`, a list each run draws its own from at random (see
   *  TouchReaction). Default { expression: 'shy', weight: 0.8, tap: 1.2 }; null: none. It does not show while you show
   *  another expression. One expression gives way to the next without a frame of the neutral face: the new one comes in
   *  full before the old one goes */
  get touchReaction(): TouchReaction | null { return this.puppet.touchReaction }
  set touchReaction(r: TouchReaction | null) { this.puppet.touchReaction = r }
  /** the touch reaction showing now: the expression on top and its weight as shown; null when none does */
  get touchReactionShown(): { expression: string; weight: number } | null { return this.puppet.touchReactionShown }

  /** Loads a model (see ModelSource) and shows it in place of the one before. A load that fails keeps it; a new load
   *  replaces one still running, which rejects with an AbortError (see LoadOptions) */
  load(source: ModelSource, options: LoadOptions = {}): Promise<ModelInfo> {
    return this.start(options, (job) => this.loadNow(source, job, !!options.continueMotion))
  }

  private async loadNow(source: ModelSource, job: LoadJob, keepMotion: boolean): Promise<ModelInfo> {
    const p = this.puppet, { signal } = job
    let files: Exclude<ModelSource, string | URL> | null = null
    if (typeof source === 'string' || source instanceof URL) {
      const url = new URL(String(source), document.baseURI)
      if (/\.(vrm|glb)$/i.test(url.pathname)) throw vrmHere()  // a VRM by its URL, as a picked one is: said so, nothing fetched
      if (/\.(livliv|zip)$/i.test(url.pathname)) {
        job.progress(0)
        files = await fetchPackage(url.href, job)
        if (signal.aborted) throw signal.reason
      } else {
        job.progress(0)
        await p.load(url.href, { pack: false, signal, keepMotion, onImage: (came, of) => { job.progress(came / of); if (came === of) job.build() } }).catch((e) => { throw explain(e, url.href) })
      }
    } else files = source
    if (files) {
      job.build()
      const { model, image, keyforms } = await fromFiles(files)
      if (signal.aborted) throw signal.reason
      await p.loadModel(model, image, { keyforms, signal, keepMotion }).catch((e) => { throw explain(e, 'model.json') })
    }
    // the model is in: from here it is this load's, whatever came after it
    // (disposed in the moment since: nothing of it may stay or be drawn)
    if (this.disposed) { p.dispose(); throw aborted('the player was disposed') }
    if (p.gl.isContextLost()) throw contextGone()
    const m = p.model
    const ex = m.expressions || (m.layers.some((l) => l.id === 'expr_smile') ? [{ id: 'smile', label: '', labels: SMILE }] : [])
    this.info = {
      name: m.name, format: m.format || LEGACY_FORMAT, version: m.version ?? 3, size: m.canvas, fullBody: p.grounded,
      // a legacy package names each expression once, in the language its owner wrote it in
      expressions: ex.map(({ id, label, labels, key }: { id: string; label: string; labels?: Labels; key?: string }) => {
        const all = labels || { [langOf(label)]: label }
        return { id, label: pickLabel(all, this.lang, id), labels: all, ...(key && /^[1-9]$/.test(key) ? { hotkey: key } : {}) }
      }),
      watermark: m.watermark ?? null, meta: m.meta ?? null, parts: p.parts,
      toggles: p.toggles.map((tg) => (tg.labels ? { ...tg, label: pickLabel(tg.labels, this.lang, tg.id) } : tg)),
    }
    // v4 says which mark it is; before it the text "LivLiv" meant the logo
    const kind = m.meta ? m.meta.watermark?.kind ?? 'none' : m.watermark === 'LivLiv' ? 'livliv' : m.watermark ? 'text' : 'none'
    this.mark.set(kind, m.watermark ?? null, m.meta?.watermark?.center !== false)
    this.retunePending = false  // its keyforms were measured at its own settings
    this.neutral(keepMotion, (id) => this.info!.expressions.some((e) => e.id === id))
    if (!this.playing) this.resize()
    return this.info
  }

  /** Active toggle state map (id -> on/off; empty before load or when the model declares no toggles). */
  get toggles(): Record<string, boolean> { return this.info && !this.disposed ? this.puppet.toggleState : {} }
  /** Switches toggle slots on or off (`{ hat: true }`), apart from the expressions. Switching one of a group on switches
   *  the group's others off; a slot the model does not declare is left alone. A playing player fades them in 0.18 s; a
   *  paused one switches at once (the next draw shows it) */
  setToggles(patch: Record<string, boolean>): void {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('LivLiv: setToggles takes an object of toggle slots, { id: true or false }')
    for (const [k, v] of Object.entries(patch)) if (typeof v !== 'boolean') throw new TypeError(`LivLiv: setToggles: ${k} must be true or false, not ${String(v)}`)
    if (this.info && !this.disposed) this.puppet.setToggles(patch, !this.playing)
  }

  /** A rendered attachment point ('head', 'body', 'eyes', or 'crown') as drawn in the last frame. */
  getAnchor(name: AnchorName): AttachmentAnchor | null { return this.info && !this.disposed ? this.puppet.anchor(name) : null }

  /** @internal */
  protected get shownToggles() { return this.info && !this.disposed ? this.puppet.toggleState : undefined }
  /** @internal */
  protected applyToggles(patch: Record<string, boolean>) { if (this.info && !this.disposed) this.puppet.setToggles(patch, true) }

  /** @internal */
  protected get grounded() { return this.puppet.grounded }

  /** a full-body character keeps its feet on the ground: the sideways move sways it from the ankles, a hop's crouch and
   *  a lean toward the camera crouch it, the talking bob dips its upper body, and only a hop's flight lifts it
   *  @internal */
  protected place(actY: number) {
    const p = this.puppet, f = this.frame
    if (!p.grounded) { super.place(actY); return }
    p.setMove(f.move.x, f.move.s, f.talk, actY, f.move.y)
    f.move.y = p.move.y
    this.ground = { crouch: p.crouch, dip: p.dip, talk: f.talk }
  }

  /** @internal */
  protected show(dt: number) {
    const p = this.puppet, f = this.frame, V = this.view, G = this.ground
    if (this.retunePending) { this.retunePending = false; p.retune() }
    p.view = { x: V.x, y: V.y, s: V.zoom }
    p.focusHead = V.head
    p.fit = V.fit === 'whole' || V.fit === 'knee' ? V.fit : 'frame'
    p.move = { ...f.move }
    p.actS = this.actScale
    p.crouch = G.crouch; p.dip = G.dip
    p.size = this.renderSize
    p.update(dt)
    p.render()
    this.mark.draw(performance.now(), this.renderSize ? 1 : p.gl.drawingBufferWidth / Math.max(1, this.canvas.clientWidth))
  }

  /** @internal */
  protected free() {
    const gl = this.puppet.gl
    this.puppet.dispose(); this.mark.dispose(); gl.deleteProgram(this.puppet.prog)
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
  }
}

/** errors in the words of someone embedding the player (the runtime's own are written for livliv.ai) */
function explain(e: unknown, where: string): unknown {
  const err = e as Error & { status?: number; code?: LivLivErrorCode }
  if (err instanceof LivLivError || err?.name === 'AbortError') return e
  const msg = String(err?.message || e), cause = e
  if (err?.status) return new LivLivError('http', `LivLiv: could not load ${where} (HTTP ${err.status})`, { status: err.status, cause })
  if (msg.startsWith('image ')) {
    return new LivLivError('missing-file', `LivLiv: could not load the image ${msg.slice(6)}: it is missing, or on another origin that sends no CORS header`, { cause })
  }
  if (err instanceof SyntaxError) return new LivLivError('not-a-model', `LivLiv: ${where} is not a model.json (${msg})`, { cause })
  if (err instanceof TypeError && /fetch|load failed|network/i.test(msg)) {
    return new LivLivError('unreachable', `LivLiv: could not load ${where}: unreachable, or on another origin that sends no CORS header`, { cause })
  }
  return new LivLivError(err?.code ?? 'invalid', msg.startsWith('LivLiv') ? msg : `LivLiv: ${msg}`, { cause })
}

/** a file a Player cannot take but a BodyPlayer can: the words that say so */
const vrmHere = () => new LivLivError('not-a-model', 'LivLiv: this is a VRM or glTF file, and a Player plays LivLiv models: use a BodyPlayer with VrmBody (@livliv-dev/player/vrm)')
const isGlb = async (b: Blob) => { const d = new DataView(await b.slice(0, 4).arrayBuffer()); return d.byteLength === 4 && d.getUint32(0, true) === 0x46546c67 }

/** a .livliv package from a URL, as a Blob. One file is one connection to lose where a folder has dozens, and a dropped one
 *  breaks in the body as often as at the start: tried once more, unless the server said no (4xx). What the page gets is
 *  our words, never the browser's ("Failed to fetch", "Load failed") */
async function fetchPackage(url: string, job: LoadJob): Promise<Blob> {
  for (let again = true; ; again = false) {
    try {
      const r = await fetch(url, { signal: job.signal })
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status })
      return await readBody(r, job)
    } catch (e) {
      if (job.signal.aborted) throw e
      const status = (e as { status?: number }).status
      if (status && status < 500) throw explain(e, url)
      if (!again) throw status ? explain(e, url) : new LivLivError('unreachable', `LivLiv: could not load ${url}: unreachable or the connection dropped, or on another origin that sends no CORS header`, { cause: e })
    }
  }
}

/** a model from files: model.json (the shallowest one) and its images by their paths relative to it, and its keyforms
 *  when it declares them. A .livliv package (a Blob, or the one zip among picked files) is opened first; its files may
 *  sit inside one folder (a ZIP made with the system's "compress") */
async function fromFiles(source: Exclude<ModelSource, string | URL>) {
  const files = new Map<string, Blob>()
  const norm = (k: string) => k.replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '')
  const unpack = async (b: Blob) => {
    if (await isGlb(b)) throw vrmHere()
    if (!(await isZip(b))) throw new LivLivError('not-a-model', 'LivLiv: this file is not a .livliv package (not a ZIP)')
    return unzip(b).catch((e) => { throw explain(e, 'the package') })
  }
  if (source instanceof Blob) (await unpack(source)).forEach((b, k) => files.set(k, b))
  else if (source instanceof Map) source.forEach((b, k) => files.set(norm(k), b))
  else if (Symbol.iterator in source) for (const f of source as Iterable<File>) files.set(norm(f.webkitRelativePath || f.name), f)
  else for (const [k, b] of Object.entries(source)) files.set(norm(k), b)
  const isJson = (k: string) => k === 'model.json' || k.endsWith('/model.json')
  if (!(source instanceof Blob) && ![...files.keys()].some(isJson)) {  // one picked package
    for (const b of files.values()) {
      if (await isZip(b)) { const z = await unpack(b); files.clear(); z.forEach((v, k) => files.set(k, v)); break }
    }
  }
  const json = packageModelJson(files.keys())
  if (!json && [...files.keys()].some((k) => /\.(vrm|glb)$/i.test(k))) throw vrmHere()
  if (!json) throw new LivLivError('missing-file', 'LivLiv: no model.json among the files')
  const dir = json.slice(0, json.length - 'model.json'.length)
  if (files.get(json)!.size > ZIP_LIMITS.modelJson) throw new LivLivError('too-large', `LivLiv: ${json} is larger than ${ZIP_LIMITS.modelJson} bytes`)
  let model: ModelDef
  try {
    model = readModel(JSON.parse(await files.get(json)!.text()))
  } catch (e) {
    throw explain(e, json)
  }
  // by path, or by name alone when the files were picked one by one (no folders)
  const byName = new Map<string, Blob>()
  files.forEach((b, k) => byName.set(k.slice(k.lastIndexOf('/') + 1), b))
  const find = (path: string) => files.get(dir + norm(path)) ?? byName.get(path.slice(path.lastIndexOf('/') + 1))
  const image = (path: string) => {
    const b = find(path)
    return b ? loadBlob(b) : Promise.reject(new LivLivError('missing-file', `LivLiv: ${path} is not among the files`))
  }
  let keyforms: KeyformFile | undefined
  const kf = model.keyforms ? find(model.keyforms) : undefined  // read only within its limit (format.ts LIMITS)
  if (kf && kf.size <= ZIP_LIMITS.keyforms) keyforms = await kf.text().then((t) => JSON.parse(t) as KeyformFile).catch(() => undefined)
  if (model.keyforms && !keyforms) console.warn(`LivLiv: ${model.keyforms} is missing or unreadable; the character plays on the rig alone`)
  return { model, image, keyforms }
}
