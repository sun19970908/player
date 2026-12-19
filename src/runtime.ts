// @livliv-dev/player/runtime: the renderer and the motion modules underneath Player and BodyPlayer, for code that runs its
// own frame loop and drives them itself (livliv.ai does). An advanced entry: it is the runtime as it is, outside the
// compatibility promise of the package's other entries, and may change in a minor version. Pin the exact version.
// It shares its code with the other entries (no second copy on a page that imports both); MediaPipe still loads only
// when face tracking starts.

// the renderer
export { Puppet, type MeshView, type LayerHit } from './runtime/puppet'
export { IdleDriver } from './runtime/idle'
export { defaultParams, PARAM_RANGES, smooth, eyeFade, BLINK_HOLD, blinkOpen, blinkOver, defaultTuning, type Params, type Tuning } from './runtime/params'
export { lidCurveFits } from './runtime/eyes'
export { loadBlob, loadImage, packUrl } from './runtime/load'
// the model file: what it holds, reading it, its limits
export { defaultRig, FRINGE_MAX, fringeScale, fringeTop } from './runtime/model'
export type {
  ModelDef, LayerDef, KeyformFile, Rig, ChainDef, BrowLine, Labels, ModelMeta, ModelFiles, Watermark, SharedDef, EarDef, CheekDef, MassDef, PartDef,
} from './runtime/model'
export {
  readModel, keyformsFit, FORMAT, FORMAT_VERSION, LEGACY_FORMAT, LEGACY_VERSION, FEATURES, LIMITS, latticeCell, latticeOf, pickLabel, langOf, uiLang,
} from './runtime/format'
// soft parts (rig.parts): reading them as the player does, their fields and motion
export { readParts, partsGain, PART_KINDS } from './runtime/parts'
export type { Shared, Ear, Cheek, Mass, Part, TouchReaction } from './runtime/parts'
// full-body characters
export { fullBody, fitBox, BODY_POINTS, type Fit, type FullBody, type BodyAnchors } from './runtime/fullbody'
// motion: the idle, actions, talking, filters
export { LivelyIdle, IDLE_STYLE, IDLE_MOVES, pointAt, type IdleStyle } from './runtime/idle'
export { ActionPlayer, addGaze, type ActionId } from './runtime/actions'
export { TalkMotion } from './runtime/talk'
export { OneEuro } from './runtime/filters'
// face tracking, voice, speech, recorded face traces
export { FaceTracker, LOST_AFTER, V, loadFaceModel, setFaceModelFiles, type StartStep } from './runtime/tracking'
export { VoiceMeter } from './runtime/voice'
export { VowelCue, vowelTrack } from './runtime/vowel'
export { SpeechPlayer, envelope, type ClipHooks } from './runtime/speech'
export { TraceSource, TraceRecorder, SynthStats, synthTrace, BS, LM, type Frame as TraceFrame } from './runtime/trace'
// the mark: its look and how it is drawn
export * as brand from './runtime/brand'
