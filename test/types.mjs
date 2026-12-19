// The package as a project that installed it sees it: its entries and types under the moduleResolution settings TypeScript
// projects use, with the declarations checked (skipLibCheck off). A broken declaration fails here; with skipLibCheck on it
// would pass and leave `any` behind, which the @ts-expect-error below catches.
//   npm run build && npm run test:types
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const { name } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
if (!fs.existsSync(path.join(root, 'dist/index.js'))) { console.error('types: build first (npm run build)'); process.exit(1) }
const dir = path.join(root, 'node_modules/.tmp/consumer')
fs.rmSync(dir, { recursive: true, force: true })
fs.mkdirSync(path.join(dir, 'node_modules', path.dirname(name)), { recursive: true })
fs.symlinkSync(root, path.join(dir, 'node_modules', name), 'dir')
fs.writeFileSync(path.join(dir, 'use.ts'), `
import { LivLivError, Player, VERSION, modelFiles, packageModelJson, type TouchReaction, type ActionId, type Driver, type ExpressionOptions, type Fit, type Frame, type Host, type LivLivErrorCode, type LoadOptions, type LoadProgress, type ModelInfo, type PlaybackPose, type Tuning, type View } from '${name}'
import { preloadFaceModel, startFaceTracking, TrackingFilter, parameterRule, readTrackingProfile, TRACKING_PARAMETERS, type TrackingParameter, type TrackingProfile, type ParameterRule, type FaceTracking } from '${name}/tracking'
import { createSpeech, startLipSync, mouthTrack, type ClipHooks, type LipSync, type MouthTrack, type MouthTrackOptions } from '${name}/voice'
import { BODY_LIMIT, BodyPlayer, LivLivError as FromBody, type Body } from '${name}/body'
import { PngBody } from '${name}/png'
import { VrmBody } from '${name}/vrm'
import * as runtimeEntry from '${name}/runtime'
import { Puppet, LIMITS, V, keyformsFit, readModel, readParts, LivelyIdle, IDLE_STYLE, FaceTracker, VoiceMeter, SpeechPlayer, TalkMotion, ActionPlayer, VowelCue, brand, type MeshView, type LayerHit, type Fit as RuntimeFit, type EarDef, type Ear, type Part, type TouchReaction as RuntimeTouchReaction } from '${name}/runtime'
import { importModel, loadAny, packLivLiv, detectFormat, type ExternalFormatId, type FormatDetection, type ImportOptions, type ImportedModel, type ImportReport } from '${name}/import'
declare const canvas: HTMLCanvasElement
const player = new Player(canvas, { parameterProfile: {} })
player.parameterProfile = { angleX: { input: [-20, 20], output: [-30, 30], curve: 1, smoothing: .2 } }
const sampleAngle: number | undefined = player.parameterSample?.output.angleX
void sampleAngle
const model: Promise<ModelInfo> = player.load('/avatars/sena.livliv')
const driver: Driver = { update(frame) { frame.add({ angleX: 1 }) } }
const view: View = player.view
const tracking: Promise<FaceTracking> = startFaceTracking(player)
const channels: readonly TrackingParameter[] = TRACKING_PARAMETERS
const rule: ParameterRule = parameterRule('angleX')
const filter = new TrackingFilter(); filter.apply(player.params, 1 / 60); filter.reset()
const profile: TrackingProfile = readTrackingProfile({ angleX: rule })
void tracking.then((face) => { face.profile = profile; const value: number | undefined = face.sample?.output.angleX; return value })
void channels
// @ts-expect-error breathing is not a camera tracking input
const unsupported: TrackingProfile = { breath: rule }
void unsupported
const sync: Promise<LipSync> = startLipSync(player)
const png = new PngBody({ pixelated: true })
png.pixelated = false
const body: Body = png
const bodyPlayer = new BodyPlayer(canvas, body)
// @ts-expect-error partsSeed is Player-only, not on BodyPlayerOptions
void new BodyPlayer(canvas, body, { partsSeed: 1 })
const anchor = player.getAnchor('head')
const bodyAnchor = bodyPlayer.getAnchor('body')
void [anchor?.rotation, anchor?.scale, bodyAnchor?.x]
// @ts-expect-error only the two documented attachment points are available
player.getAnchor('hand')
player.use(driver)
const hooks: ClipHooks = { onEnd() {}, onFail() {} }
createSpeech(player).say(new Response(new Blob()), hooks)
// a line's mouth ahead of time, for a video made frame by frame; the voice's balance carried by the runtime's VowelCue
const lineOptions: MouthTrackOptions = { text: '你好', lang: 'zh-CN', cue: new VowelCue() }
const line: Promise<MouthTrack | null> = mouthTrack(new Float32Array(2400), 24000, lineOptions)
void line.then((t) => { if (t) { const open: number = t.open[Math.round(1.5 * t.fps)]; const vowel: Float32Array = t.vowel; void [open, vowel] } })
// @ts-expect-error the samples are one channel of floats
void mouthTrack(new Int16Array(2400), 24000, {})
const pose: PlaybackPose = { ...player.getPose(), crouch: -0.02, dip: 0, talk: 0 }
const shot: Fit = 'knee'
player.view.fit = shot
const old: PlaybackPose = { params: pose.params, move: pose.move, expr: {}, view: { x: 0, y: 0, zoom: 1, head: false } }
// @ts-expect-error a shot is one of three
player.view.fit = 'feet'
const tall: boolean = player.model!.fullBody
player.use({ update(f: Frame) { f.talk += f.grounded ? -0.01 : 0 } })
void [old, tall]
player.renderPose(pose, 1 / 30, [640, 960])
void [VERSION, model, view, tracking, sync, preloadFaceModel(), createSpeech(player), BODY_LIMIT, bodyPlayer, new VrmBody()]
// the expressions getter keeps the model's label fields on both players (issue #8): label is a string, labels a map
const playerLabels: string[] = player.expressions.map((e) => e.label)
const playerTranslations: string[] = player.expressions.map((e) => e.labels.en)
const bodyLabels: string[] = bodyPlayer.expressions.map((e) => e.label)
const bodyTranslations: string[] = bodyPlayer.expressions.map((e) => e.labels.en)
void [playerLabels, playerTranslations, bodyLabels, bodyTranslations]
// @ts-expect-error unknown expression fields stay rejected, not widened to any
void player.expressions.map((e) => e.nope)
// a model's suggested hotkeys
const hotkeys: (string | undefined)[] = player.expressions.map((e) => e.hotkey)
void hotkeys
// @ts-expect-error a VRM or PNGTuber has no suggested hotkeys
void bodyPlayer.expressions.map((e) => e.hotkey)
const options: LoadOptions = { signal: new AbortController().signal, poster: '/cover.webp', continueMotion: true, onProgress: (p: LoadProgress) => void (p.step === 'download' ? p.progress : 0) }
const again: Promise<ModelInfo> = player.load('/avatars/sena.livliv', options)
const point: [number, number] = player.canvasToModel(1, 2)
const moved: number = player.poke(point[0], point[1])
const code: LivLivErrorCode | null = again instanceof LivLivError ? again.code : null
const move: ActionId = 'nod'
player.act(move)
const wink: ActionId = 'wink'
player.act(wink)
player.act('flinch')
const exprOpts: ExpressionOptions = { blink: true, speed: 1.2 }
player.setExpression('shy', 0.8, exprOpts)
bodyPlayer.setExpression('happy', 1, exprOpts)
player.setAway(true)
player.maxPixelRatio = 1
// a frame-rate limit, on every kind of player
player.maxFrameRate = 30
bodyPlayer.maxFrameRate = 0
const rate: number = player.maxFrameRate
void rate
// the blink hand-over: a switch on Player; VRM and PNGTuber characters blink their own way
player.blinkHandover = false
const handover: boolean = player.blinkHandover
void handover
// @ts-expect-error not on BodyPlayer
bodyPlayer.blinkHandover = false
void [moved, code, new FromBody('http', 'x', { status: 404 }).status]
const own: string | undefined = packageModelJson(['a/model.json', 'model.json'])
const portable: Promise<Map<string, Blob>> = modelFiles('/characters/k01/')
void [own, portable]
// the feel settings: read as they play, changed live; a host of your own may carry them or not
const feel: Readonly<Tuning> = player.tuning
const blinkRate: number = bodyPlayer.tuning.blink
player.setTuning({ turn: 1.2, hairFront: undefined, fringe: null })
bodyPlayer.setTuning({ mouth: 0.8 })
const host: Host = { use: () => () => {}, blink() {} }
const tuned: Host = { ...host, tuning: player.tuning }
player.use({ update(_f, h) { void h.tuning?.mouth } })
void [feel, blinkRate, tuned]
// soft parts: what the model has, and their motion as a feel setting
const parts: { id: string; kind: string }[] | undefined = player.model?.parts
if (player.model?.parts?.length) player.setTuning({ parts: 0 })
player.setTuning({ partsEar: 1, partsCheek: 0.5, partsMass: 0 })
player.partsSeed = 3; player.partsSeed = null
new Player(document.createElement('canvas'), { partsSeed: 11 })
new Player(document.createElement('canvas'), { maxFrameRate: 30 })
void new BodyPlayer(canvas, body, { maxFrameRate: 24 })
const taken: boolean = player.touch('down', 10, 20)
if (player.touching) player.touch('cancel', 0, 0)
player.touchReaction = { expression: 'shy', weight: 0.8, tap: 1.2 }
player.touchReaction = null
const gestures: TouchReaction = { expression: '', weight: 0.8, tap: 1.2, poke: { expression: 'angry' }, many: { expression: 'sad', from: 6 }, hold: { expression: 'smile', after: 0.8 }, gap: 2 }
player.touchReaction = gestures
player.touchReaction = { ...gestures, expressions: ['shy', 'smile', 'surprised'] }
// @ts-expect-error a list of expression ids
player.touchReaction = { expression: 'shy', weight: 0.8, tap: 1.2, expressions: 'smile' }
const shown: { expression: string; weight: number } | null = player.touchReactionShown
// @ts-expect-error what shows is read, not set
player.touchReactionShown = null
// a subclass names its members as it likes: the player's frame hooks are not on the class
class Mine extends Player { private chosen = 0; protected holding = 'mine'; mine() { return [this.chosen, this.holding] } }
void Mine
// @ts-expect-error a gesture names its expression
player.touchReaction = { expression: 'shy', weight: 0.8, tap: 1.2, poke: { from: 3 } }
// @ts-expect-error a pointer goes down, moves, goes up or is cancelled
player.touch('press', 1, 2)
void [parts, taken, shown]
// @ts-expect-error a copy to read: change them with setTuning
player.tuning.turn = 2
// @ts-expect-error only the feel settings
player.setTuning({ turns: 2 })
// @ts-expect-error a setting is a number
player.setTuning({ blink: 'fast' })
// the advanced entry: the renderer, its inspection methods typed read-only
declare const puppet: Puppet
const views: readonly MeshView[] = puppet.meshes()
const hit: LayerHit | undefined = puppet.layersAt(1, 2, { solid: 3 }).layers[0]
const rgba: [number, number, number, number] | null = puppet.rgbaAt('face', 1, 2)
puppet.prewarm = true; puppet.retune()
const fit: RuntimeFit = 'whole'
const rtReact: RuntimeTouchReaction = { expression: 'shy', weight: 0.8, tap: 1.2 }
void rtReact
const read: Part[] = readParts({ canvas: [1024, 1024], rig: { parts: [{ kind: 'ear', id: 'ear_L', spine: [[330, 300], [210, 40]], width: [120, 45] } satisfies EarDef] } })
const ears: Ear[] = read.filter((p): p is Ear => p.kind === 'ear')
const played: { id: string; kind: string }[] = puppet.parts
puppet.partsSeed = 7
puppet.tuning.parts = 0.5
// the advanced entry's soft parts: readParts, partsGain, PART_KINDS and the types, nothing more
const kinds: readonly string[] = runtimeEntry.PART_KINDS
// @ts-expect-error each kind's strength is the renderer's own working
void runtimeEntry.partsGains
// @ts-expect-error the defaults are the schema's to give
void runtimeEntry.EAR
void kinds
const held: boolean = puppet.touch('down', 1, 2) && puppet.touching
const at: [number, number] | null = puppet.touchAt
void [ears, played, held, at]
// @ts-expect-error the soft parts' motion is the renderer's own
void puppet.soft
void [views, hit, rgba, fit, LIMITS.layers, V, keyformsFit, readModel, new LivelyIdle(), IDLE_STYLE, FaceTracker, VoiceMeter, SpeechPlayer, TalkMotion, ActionPlayer, brand.drawWatermark]
// @ts-expect-error a mesh is a view: not written to
views[0].out[0] = 1
// the types are real, not any: these must be errors
// @ts-expect-error a switch now: setAway
player.act('away')
// @ts-expect-error not part of the API
void player.puppet
// @ts-expect-error nor are the insides
void player.frame
// @ts-expect-error the codes are a list
const nope: LivLivErrorCode = 'nope'
void nope
// @ts-expect-error not an action
player.act('nope')
// @ts-expect-error a name is text
const n: number = (await model).name
void n
// the import entry: detects, compiles, packs, and loads into Player
const detectedFmt: Promise<FormatDetection> = detectFormat(new Map<string, Blob>())
const importOpts: ImportOptions = { enableEffects: true, enableToggles: true }
const imported: Promise<ImportedModel> = importModel(new Map<string, Blob>(), importOpts)
const report: ImportReport = (await imported).report
const packed: Promise<Blob> = packLivLiv(await imported)
const loadedAny: Promise<{ info: ModelInfo; imported: ImportedModel; report: ImportReport }> = loadAny(player, await packed)
const fmtId: ExternalFormatId = (await detectedFmt).format
void [fmtId, report, packed, loadedAny]
// @ts-expect-error format id is a finite union
const badFmt: ExternalFormatId = 'unknown-format'
void badFmt
`)
const tsc = createRequire(path.join(root, 'package.json')).resolve('typescript/bin/tsc')
let failed = 0
for (const [moduleResolution, module] of [['node16', 'node16'], ['nodenext', 'nodenext'], ['bundler', 'esnext']]) {
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { noEmit: true, strict: true, target: 'es2022', lib: ['es2023', 'dom', 'dom.iterable'],
    module, moduleResolution, skipLibCheck: false, types: [] }, files: ['use.ts'] }))
  try {
    execFileSync(process.execPath, [tsc, '-p', dir], { stdio: 'pipe' })
    console.log(`ok   moduleResolution ${moduleResolution}`)
  } catch (e) {
    failed++
    console.log(`FAIL moduleResolution ${moduleResolution}\n${String(e.stdout).split('\n').slice(0, 12).join('\n')}`)
  }
}
fs.rmSync(dir, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
