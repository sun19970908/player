// LivLiv puppet runtime: loads a LivLiv model (layers + anchors: format.ts reads model.json, v4 `livliv-model` or v3
// `livemaker-puppet`) and animates it with an automatic rig. WebGL2, no dependencies.
//
// Rig summary (procedural, derived from anchors written by the pipeline):
//  - head layers sit on a paraboloid "head bulge"; yaw/pitch rotate it and
//    per-layer depth adds parallax (front hair > eyes > face > back hair);
//    hair depth fades to zero on the skull ellipse so hair never tears
//  - hair is skinned between head and body by height and driven by a
//    two-segment spring chain (head motion + roll "gravity" + idle wind)
//  - eyes: blank-white eye patch squashes onto the lid line over the closed
//    patch; the iris slides inside the whites, cut by them (a soft mask once it
//    moves); a closing lid covers the iris instead of squashing it
//  - mouth: closed -> half -> open frames by loudness, and (in newer builds) a round o / u and a wide i / e frame by
//    the voice's vowel (vowel.ts); smile is a whole-face expression
//  - brows: local lift of every head layer but the irises (one field: no layer's copy of the lid slides out), or of
//    the `brows` layer alone where the build gave the brows one (drawn over the bangs); that layer moves with
//    the bangs where it lies over them
//  - body: lags the head turn / tilt, breathes (shoulders + chest), optional chest spring
import { projectedAnchor, type AnchorName, type AttachmentAnchor } from '../anchors'
import { LIMITS, coded, keyformsFit, latticeOf, readModel, sampleField, sampleMask } from './format'
import { CROUCH_CAM, TOP_ROOM, FB_ANKLE, FB_ANKLE_BAND, FB_CAM_SWAY, FB_GAIN, FB_HEM_C, FB_HEM_K, FB_HEM_LAG, FB_HEM_MAX, FB_HEM_WIND,
  FB_HIP_BACK, FB_HIP_C, FB_HIP_IDLE, FB_HIP_K, FB_HIP_REACH, FB_HIP_SLIDE, FB_HIP_TILT, FB_SHOULDER_ANSWER, FB_WAIST,
  fitBox, fullBody, type Fit, type FullBody } from './fullbody'
import {
  OPEN_SHUT_BELOW, PARAM_RANGES, SMILE_EYES, defaultParams, defaultTuning, eyeFade, ownTuning, patchAlpha, smileEyesAlpha, smileEyesShown, smooth, stepSmileEyes, type Params, type Tuning,
} from './params'
import { CHAIN_THROW, NO_EFFECTS, cloneHairField, computeTalkCoupling, createEyeJelly, createHairField, effectsOf, facialReliefZ, fullBodyHemWave, fullBodyTorsoTwist, glassesReliefZ, sampleHairLR, shoulderTwistDy, stepEyeJellyPair, stepHairField, stepSpring2, makeSpring2, type Effects, type EyeJelly, type HairFieldState, type Spring2 } from './dynamics'
import type { ReactFace, ReactionIds, SoftRig, TouchReaction } from './parts'
import { partsGains, partsOn, type PartsGains } from './parts-gain'
import { LashSpring, browCurveDelta, sanitizeBrowStyle, type BrowStyle } from './facial'
import { ToggleStore, type ToggleInfo } from './toggles'
import { closedLashLine, lidCurveFits, nasalRoom, type Nasal } from './eyes'
import { fetchImage, loadBlob, loadImage, loadPack, locate, packUrl, type LayerImages } from './load'
import { defaultRig, fringeScale, hairRestOf, type BrowLine, type ChainDef, type KeyformFile, type LayerDef, type ModelDef, type Rig } from './model'
import { SWAY, alphaGrid, bodyCoverOf, coverAt, fieldAt, hairHangOf, hangsAt, stepSway, swayState, swayWeight, type Field, type Hang, type SwayState } from './sway'

/** parts.ts, the soft parts (rig.parts: reading them, their motion, the touch reaction), is a chunk of its own. The load
 *  of a model that has any fetches it before the model goes in (loadModel), so every frame of such a model has it; a page
 *  whose models have none never downloads it. partsCode: the code once it has come. What of it runs below runs only on
 *  a model with soft parts (this.soft) */
type PartsCode = typeof import('./parts')
let partsCode: PartsCode | null = null
let partsComing: Promise<PartsCode> | null = null
/** whether a model asks for soft parts: rig.parts there and not an empty list (one that is no list is read too, to be
 *  said so) */
function asksParts(model: ModelDef): boolean {
  const p: unknown = model.rig?.parts
  return p != null && !(Array.isArray(p) && !p.length)
}
/** the soft parts' code, fetched once, from beside this module wherever it is served. One that does not come rejects with
 *  an error coded 'unreachable', and the next load asks again
 *  @internal */
export function loadParts(): Promise<PartsCode> {
  return partsComing ??= import('./parts').then((m) => (partsCode = m), (e: unknown) => {
    partsComing = null
    throw coded('unreachable', `could not load the player's code for soft parts (${e instanceof Error ? e.message : String(e)})`)
  })
}

interface GLLayer {
  def: LayerDef
  tex: WebGLTexture; frames: WebGLTexture[]; mask?: WebGLTexture; talk?: WebGLTexture; browTex?: WebGLTexture
  vao: WebGLVertexArrayObject; pos: WebGLBuffer; uvs: WebGLBuffer; tris: WebGLBuffer; count: number
  rest: Float32Array; out: Float32Array
  /** the mesh's triangles (vertex indices, the index buffer's) */
  tri: Uint32Array
  /** the main texture's size in texels */
  tw: number; th: number
  /** the GL buffer holds `out` as deform left it (several renders of one frame, as the multi-view player does, upload
   *  it once: re-uploading a buffer a draw still uses waited on that draw, 94 ms a frame drawing one puppet thrice) */
  uploaded?: boolean
  wHead: Float32Array; wPhys1: Float32Array; wPhys2: Float32Array; dep: Float32Array; wFront: Float32Array
  /** how much of the long hair's swing (Puppet.sway) the vertex takes: 0 at the shoulders, 1 at the tips (hair layers only) */
  wSway: Float32Array
  /** how much the vertex rests on the body (hair layers only): the body's coverage there, from the neck down, 0 in the bangs;
   *  the head's weight is wHead x (1 - hairRest x wHold) */
  wHold?: Float32Array
  wBrow: Float32Array; browSide: Int8Array; browU: Float32Array; wJaw: Float32Array
  /** the most the brow field moves each vertex (model px; Infinity: no cap), from brow_lines' cap */
  browCap: Float32Array
  /** body (neckFollow): how much of the head's roll each vertex takes about the neck */
  wNeck?: Float32Array
  /** body (rig.neck): how much of the head's sideways shift at the chin each vertex takes */
  wTwist?: Float32Array
  /** brows drawn over the bangs: per vertex how far it moves as the front hair does instead of as the head
   *  (fol; folB for the brows an expression drew, browTex, drawn from outB), and the front hair's weights there (alt:
   *  dep, wHead, wPhys1, wPhys2, wFront per vertex) */
  fol?: Float32Array; folB?: Float32Array; outB?: Float32Array; alt?: Float32Array
  stencilRef: number
  /** eye patch and iris (lidCurve): per vertex, the height its column squashes toward, the closed lash the lid layer draws */
  pivY?: Float32Array
  /** iris (lidCurve): that height at the iris's centre, where irisLid's drop is measured */
  pivC?: number
  /** shine_*: sibling iris_* layer on the same eye, so half-blink lid drop and soft mask stay locked onto the iris */
  irisRef?: GLLayer
  /** iris: how far it sits off its eye patch this frame (model px, at most 1): 0 at rest, where the stencil cuts it as
   *  always; above it the soft mask takes over (softIris). Eye patch: the channel of the mask texture its whites
   *  were drawn into this frame, -1 none (the stencil) */
  soft: number
  maskCh: number
  /** a smile patch (role expr, the smile's): each eye's zone, where its own eyes switch (SMILE_EYES): centre and half
   *  size in its texture coordinates, left eye then right (a side without eye layers lies far off) */
  eyeZone?: Float32Array
  /** per keyform (Puppet.keys order): how far each vertex sits from where the rig alone puts it at that key pose */
  kf?: (Float32Array | null)[]
  /** the chains bending it (LayerDef.bones), and for brows over chained bangs the bangs' chains (alt) */
  skin?: Skin; altSkin?: Skin
  /** soft parts (rig.parts): for each part whose field takes in some of this layer's vertices, the part (index into
   *  Puppet.soft.runs), those vertices and what each keeps at rest (parts.ts vertexData) */
  inParts?: { k: number; i: Int32Array; d: Float32Array }[]
}
/** per vertex and bone (n x B, flat): the chain (index into Puppet.chainRuns), the segment its nearest point lies on, how
 *  far along it, the vertex's offset from that point, and its weight */
interface Skin { B: number; c: Int16Array; seg: Int16Array; t: Float32Array; ux: Float32Array; uy: Float32Array; w: Float32Array
  /** per vertex, how much of the chains it takes in all (0: out of their reach, skipped) */
  sum: Float32Array }
interface ChainRun {
  def: ChainDef
  /** rest joints, current and previous joints (the root's frame, model px), segment lengths, arc length (0..1) */
  R: Float32Array; p: Float32Array; q: Float32Array; len: Float32Array; s: Float32Array
  /** per joint: displacement from rest and how far the rope turned there (rad) */
  disp: Float32Array; beta: Float32Array
  /** the root in the world, its velocity, its smoothed acceleration, and the turn of its frame (rad) */
  W: [number, number]; V: [number, number]; acc: [number, number]; rho: number; started: boolean; phase: number
  /** any joint off its rest place (else the chain bends nothing and its layers skip it) */
  moving: boolean
}

const VS = `#version 300 es
in vec2 aPos; in vec2 aUv; uniform vec4 uView; out vec2 vUv; out vec2 vPos;
void main(){ vUv=aUv; vPos=aPos; vec2 p=aPos*uView.xy+uView.zw; gl_Position=vec4(p.x,-p.y,0.,1.); }`
/** uMode 0: a layer; 1: an eye's whites as coverage, into the mask texture; 2: an iris times its whites there (the
 *  channel uMaskSel picks, at this pixel), from the 0.5 cut the stencil makes (uSoft 0) to their alpha (1);
 *  3: warm multiplicative cast shadow absorption (with blendFuncSeparate(ZERO, ONE_MINUS_SRC_COLOR, ZERO, ONE))
 *  for 2.5D dynamic bangs shadow clipped to the face silhouette;
 *  4: the hair's ring of light (luminance-adaptive, ink-preserving), added to the colour as far as the canvas is covered
 *  there (blendFuncSeparate(DST_ALPHA, ONE, ZERO, ONE)), so a see-through canvas's half-covered hair tips stay premultiplied;
 *  5: 2.5D directional 3D face-turn far-cheek multiplicative shading (clipped to face silhouette);
 *  6: subtle upper-eyelid eye-socket depth shadow (multiplicative, clipped under shine_*);
 *  7: the smile patch with its eyes switched on their own: uZone instead of uAlpha within each eye's zone (uEyes: centre
 *  and half size in the patch's texture coordinates, a rounded box), fading back to uAlpha by SMILE_EYES.soft */
const FS = `#version 300 es
precision mediump float; in vec2 vUv; in vec2 vPos; uniform sampler2D uTex; uniform float uAlpha; uniform float uCut; out vec4 o;
uniform int uMode; uniform sampler2D uMask; uniform highp ivec2 uMaskOff; uniform vec4 uMaskSel; uniform float uSoft; uniform vec4 uLight;
uniform vec4 uEyes[2]; uniform float uZone;
void main(){ vec4 c=texture(uTex,vUv); if(c.a<uCut) discard;
  if(uMode==1){ o=vec4(c.a); return; }
  if(uMode==7){ float z=0.;
    for(int i=0;i<2;i++){ vec2 q=abs(vUv-uEyes[i].xy)/uEyes[i].zw; q*=q; q*=q; z=max(z,1.-smoothstep(1.,${SMILE_EYES.soft.toFixed(2)},sqrt(sqrt(q.x+q.y)))); }
    o=c*mix(uAlpha,uZone,z); return; }
  if(uMode==3){ float a=c.a*uAlpha; o=vec4(0.48*a,0.76*a,0.68*a,0.); return; }
  if(uMode==4){
    vec2 q=(vPos-uLight.xy)/uLight.zw;
    float arch=q.y+0.24*q.x*q.x;
    float band=exp(-arch*arch*44.0)*exp(-q.x*q.x*1.35);
    float s1=0.5+0.5*sin(q.x*16.0+0.4)*cos(q.x*27.0-0.5);
    float notch=0.22+0.78*pow(s1,1.35);
    float lum=dot(c.rgb,vec3(0.299,0.587,0.114));
    float inkKeep=smoothstep(0.09,0.24,lum);
    float whiteGuard=1.0-0.55*smoothstep(0.78,0.98,lum);
    float g=band*notch*inkKeep*whiteGuard*c.a*uAlpha;
    vec3 tint=mix(c.rgb,vec3(1.0,0.99,0.97),0.46);
    o=vec4(tint*g,0.); return;
  }
  if(uMode==5){
    float dir=uLight.w;
    float nx=(vPos.x-uLight.x)/max(1.0,uLight.z);
    float side=smoothstep(0.18,1.05,nx*dir);
    float vig=smoothstep(1.30,0.20,abs((vPos.y-uLight.y)/max(1.0,uLight.z)));
    float a=side*vig*c.a*uAlpha;
    o=vec4(0.42*a,0.72*a,0.66*a,0.); return;
  }
  if(uMode==6){
    float ty=(vPos.y-uLight.y)/max(1.0,uLight.w);
    float topBand=(1.0-smoothstep(0.02,0.26,ty))*smoothstep(-0.10,0.02,ty);
    float a=topBand*c.a*uAlpha;
    o=vec4(0.52*a,0.64*a,0.44*a,0.); return;
  }
  if(uMode==2){ highp ivec2 q=ivec2(gl_FragCoord.xy)-uMaskOff, n=textureSize(uMask,0);
    float m=all(greaterThanEqual(q,ivec2(0)))&&all(lessThan(q,n))?dot(texelFetch(uMask,q,0),uMaskSel):0.;
    c*=mix(step(.5,m),m,uSoft); }
  o=c*uAlpha; }`

/** mouthOpen where the half and the open frame take over, the dead band around each switch, and how long a frame is
 *  held at least (s): a voice envelope crosses the thresholds ~11 times a second and a fifth of its swings last a single
 *  frame, which as mouth shapes is flicker, not speech. 55 ms: no shape shorter than 50 ms, 97% of loud syllables still
 *  reach the open frame (20 chat voice clips) */
const MOUTH_AT = [0.12, 0.5], MOUTH_HYST = 0.04, MOUTH_HOLD = 0.055
/** how far below the chin the build's jaw-shadow layer reaches, in face heights */
const NECK_SHADOW = 0.3
/** |vowel| that switches an open mouth to the round / wide frame, and below which it goes back to the loudness frames:
 *  the cue crosses 0.65 on held o / u / i / e and on the w of "wa" (rounded lips: right), stays under it on a and
 *  on the glides of ia / iao */
const VOWEL_IN = 0.65, VOWEL_OUT = 0.35
/** how long after the last open frame the character still counts as talking (s): the gaps between syllables */
const TALK_LATCH = 0.4

const interp = (xs: number[], ys: number[], x: number) => {
  if (x <= xs[0]) return ys[0]
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1])
  return ys[ys.length - 1]
}
const browWx = (b: number[], x: number) => 1 - smooth(0, (b[2] - b[0]) * 0.45, Math.max(b[0] - x, x - b[2], 0))
const browUp = (b: number[]) => (b[3] - b[1]) * 1.6 + 6
/** brow lift weight at (x, y): fading out above the brow box, full down to the brow's lowest pixel in this column and
 *  gone at the lash's highest (brow_lines, in newer builds), so a drooping brow moves whole and the lash never does.
 *  Older builds took the top of the lash for the brow on almost every character: lifting it ghosted the lash, and moving
 *  the whole eye stack stretches the eye instead, so their brows stay still (no brow_lines) */
function browWeight(b: number[], line: BrowLine, x: number, y: number) {
  if (y < b[1]) return browWx(b, x) * (1 - smooth(0, browUp(b), b[1] - y))
  const bot = interp(line.x, line.bottom, x)
  return y <= bot ? browWx(b, x) : browWx(b, x) * (1 - smooth(bot, interp(line.x, line.lid, x), y))
}

/** how far the brows may move (model px) before the mesh folds: the falloff above the brow (raise) and the gap between
 *  brow and lash (lower) must stay ~1.5x longer than the move where it applies. Both brows share the smaller limit */
function browLimits(A: ModelDef['anchors'], amp: number): [number, number] {
  let up = amp, down = amp, any = false
  A.brows?.forEach((b, side) => {
    const line = A.brow_lines?.[side]
    if (!b || !line) return
    any = true
    up = Math.min(up, 0.6 * browUp(b))
    line.x.forEach((x, k) => { down = Math.min(down, (0.6 * (line.lid[k] - line.bottom[k])) / Math.max(1e-3, browWx(b, x))) })
  })
  return any ? [up, down] : [0, 0]
}

/** what a caller may give a load: see Puppet.load */
interface LoadExtras {
  signal?: AbortSignal; onImage?: (came: number, of: number) => void
  /** the new model takes the motion over where the one before is (carryMotion): the same character, edited and loaded again */
  keepMotion?: boolean
}


type Group = 'front' | 'back' | 'side'
/** where hair at head height takes the side chain instead of the bangs' (rig.hair.side): from 0 to 1 between
 *  these distances from the head's centre line, in skull half-widths. One function of position, like place()'s f, so
 *  two layers meeting at a seam swing alike */
const SIDE_AT = [0.5, 0.85]

export class Puppet {
  gl: WebGL2RenderingContext
  canvas: HTMLCanvasElement
  model!: ModelDef
  private anchorModel: ModelDef | null = null
  layers: GLLayer[] = []
  byId = new Map<string, GLLayer>()
  /** the bangs the effects shade: the largest hair_front layer (a model's first one may be a sideburn) */
  private bangs: GLLayer | null = null
  params: Params = defaultParams()
  prog: WebGLProgram
  uView: WebGLUniformLocation; uAlpha: WebGLUniformLocation; uTex: WebGLUniformLocation; uCut: WebGLUniformLocation
  uMode: WebGLUniformLocation; uMaskOff: WebGLUniformLocation; uMaskSel: WebGLUniformLocation; uSoft: WebGLUniformLocation; uLight: WebGLUniformLocation
  uEyes: WebGLUniformLocation; uZone: WebGLUniformLocation
  /** softIris: the whites of the eyes whose iris moved, drawn as they show this frame over the eyes' box (a channel
   *  each), and that box's size as allocated (it only grows) */
  maskFb: WebGLFramebuffer | null = null
  maskTex: WebGLTexture | null = null
  maskSize: [number, number] = [0, 0]
  /** per hair group a 2-segment chain [root->mid, mid->tip]: the bangs', long hair's (side hair takes either by where it
   *  lies, place()'s f), and the side hair's when the rig has one (rig.hair.side) */
  chains: Record<Group, [Spring2, Spring2]> = { front: [makeSpring2(), makeSpring2()], back: [makeSpring2(), makeSpring2()], side: [makeSpring2(), makeSpring2()] }
  /** the hair wave's L/R hair springs (dynamics.ts) */
  hairField: HairFieldState = createHairField()
  /** the eye jelly's springs (dynamics.ts) */
  jelly: Record<'L' | 'R', EyeJelly> = { L: createEyeJelly(), R: createEyeJelly() }
  private hairBuf = new Float64Array(12)
  private shadowVerts: Float32Array | null = null
  lastHead = { x: 0, y: 0, roll: 0 }
  /** rig.hair_drive's pivot: the face's centre on the head, its smoothed velocity and acceleration (model px, s) */
  drive = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, started: false }
  /** the long hair's swing (SWAY): x is model px at the hair's tips; the layers take it by wSway */
  sway: SwayState = swayState()
  /** where the long hair ends (the swing's reach), and the body's coverage (less swing over it), set when a model is built */
  swayBottom = 0
  bodyCover?: Field
  /** ... and which hair hangs from the head (the rest keeps to the body) */
  hairHang?: Hang
  /** smoothed torso pose (degrees): the body lags the head */
  body = { yaw: 0, roll: 0 }
  /** chest spring: position / velocity, relative to the chest anchor's rigid motion */
  bust = { x: 0, y: 0, vx: 0, vy: 0, px: 0, py: 0 }
  time = 0
  background: [number, number, number, number] = [0, 0, 0, 0]
  zoom = 1
  panY = 0
  /** where the user put the character, on top of zoom / panY: x, y as shares of the canvas width / height (y up), s a
   *  scale around the canvas center (dragging and zooming in the live window) */
  view = { x: 0, y: 0, s: 1 }
  /** automatic movement on top of that, same units (talking hops, head position, actions). It never lifts a bottom
   *  edge the drawing is cut off at (half-body characters) above where `view` alone puts it: render() moves the
   *  picture down by whatever it would show */
  move = { x: 0, y: 0, s: 1 }
  /** the share of move.s an action asks for (approach above 1, stepBack below): render() keeps the top of the figure in
   *  view as it grows (TOP_ROOM) */
  actS = 1
  /** the drawing reaches its bottom edge (cut off there): set on load from anchors.bottom_y (never on a full-body model) */
  cutBottom = false
  /** what the camera fits into the view on a full-body model: its head-chest frame (the default, as a half-body
   *  picture), the whole figure, or down to the knees. A model without anchors.frame always fits its canvas */
  fit: Fit = 'frame'
  /** full-body models: the crouch and the talking dip automatic movement asks for (setMove; shares of the frame's
   *  height, <= 0). The crouch drops the hips, the legs shorten as straight lines and the feet stay; the dip lowers
   *  only what is above the waist band */
  crouch = 0
  dip = 0
  /** full-body models: the share of the hips' slow shift of weight (0: they stay still); physicsScale scales
   *  all of the hips' and the hem's motion */
  fbIdle = 1
  /** the model stands on a ground line (anchors.body): automatic movement keeps its feet there */
  get grounded() { return !!this.fb }
  private fb: FullBody | null = null
  /** the hips' shift (model px) and its speed, their tilt (rad), the hem's spring (model px) */
  private fbm = { hs: 0, hv: 0, tilt: 0, tanTilt: 0, hem: 0, hemV: 0, breath: 0 }
  /** body layers take the hips' tilt and the hem on top (deform sets it per layer; hair has its own chains) */
  private fbParts = false
  /** full-body hem mode for current layer: 'split' on dedicated skirt layer, 'merged' on single-layer body, 'none' on legs beneath split skirt */
  private fbHemMode: 'none' | 'merged' | 'split' = 'none'
  /** waistband pivot Y for a separated skirt layer so pleats arc smoothly from waist to hem */
  private fbSkirtTop: number | undefined
  /** true when the loaded full-body model has a separated skirt layer above body/legs (it drapes only with
   *  full_body_wave; off, the model's body layers take the hem as before it) */
  private hasSplitSkirt = false
  /** a full-body model's pose, worked out once per change (bodyOffset runs for every vertex): the waist's and the
   *  ankles' turns (rad, with their cos / sin), the hips' shift, the crouch and the dip (model px) */
  private pv = { roll: NaN, yaw: NaN, cr: NaN, dp: NaN, mx: NaN, hs: NaN, tilt: NaN, aw: 0, cw: 1, sw: 0, aa: 0, ca: 1, sa: 0, x: 0, y: 0, dip: 0 }
  /** device pixels per CSS pixel at most (the power-saving mode draws at 1) */
  maxDpr = 2
  /** draw at exactly this many pixels (a video's frame) instead of the canvas's size on the page */
  size: [number, number] | null = null
  physicsScale = 1
  /** the effects this frame draws (effectsOf: worked out in update(), from the tuning), none while keyforms are measured */
  private fx: Readonly<Effects> = NO_EFFECTS
  hidden = new Set<string>()
  tuning: Tuning = defaultTuning()
  /** the bangs layer's own depth (0: none), which the brows over them (alt) were weighted with: tuning.fringe scales it */
  bangsDepth = 0
  rig: Rig = defaultRig()
  /** extra expression weights by layer param name (smile lives in params) */
  expr: Record<string, number> = {}
  /** displayed smile: eases toward params.smile so switching it never pops */
  smileShown = 0
  /** the smile patch's own eyes: how far they are switched in (0..1), and whether toward in (stepSmileEyes) */
  private smileEyes = 0
  private smileEyesOn = false
  /** and how opaque they are drawn (smileEyesShown), at the smile shown then (smileEyesW); the touch reaction's smile as
   *  asked for (0: none) */
  private smileEyesDrawn = 0
  private smileEyesW = 0
  private reactSmile = 0
  /** toggle slots declared by the loaded model (toggles.ts), orthogonal to expressions */
  private toggleStore = new ToggleStore()
  /** brow transparency & 3-point curve shaping (model.brow_style or setBrowStyle()) */
  private _browStyle: BrowStyle | null = null
  /** eyelash end-of-blink damped spring state (facial.ts; 0 at rest) */
  private lashSpring = new LashSpring()
  private lidCurveActive = false
  /** mouth frame shown (0 the picture's own mouth, 1 half, 2 open, then round / wide / shut where the build has them, see vis): follows
   *  mouthOpen and vowel with hysteresis and a minimum hold, and switches at once. Any fade between two different
   *  drawings shows both half transparent (a pale double mouth), and while talking the frames change so often that a
   *  ~70 ms fade meant the mouth was nearly always mid-fade.
   *  mouthW: each frame's weight for the jaw, which eases after the frame in ~40 ms */
  mouthFrame = 0
  mouthW = [1, 0, 0]
  mouthHeld = 1
  /** loudness level (0 closed, 1 half, 2 open) and vowel shape of the frame shown: the states the hysteresis runs from */
  mouthAmp = 0
  mouthShape: '' | 'round' | 'wide' = ''
  /** frame index of the round / wide mouth, when the build has them, and of the closed mouth a picture drawn with
   *  its mouth open talks with between syllables */
  vis: { round?: number; wide?: number; shut?: number } = {}
  /** each frame's kind (closed, half, open, round, wide) and jaw drop (model px) */
  frameKind: string[] = ['closed', 'half', 'open']
  frameJaw: number[] = [0, 0, 0]
  /** jaw drop for builds whose edits measured none (most in newer builds: the open edits rarely move the drawn jaw line), as a
   *  share of the face height at the open frame (half 0.45, round 0.7, wide 0.35 of it). 1.5 %: the chin line moves
   *  4-8 px, no gap at the neck on the 20 shown characters open / turned / tilted. 0 turns it off; set before load() */
  procJaw = 0.015
  /** the chin as one piece while talking and nodding: the mouth frames hold
   *  the original lower face round the mouth (and on some builds the chin line): they follow the jaw like the face, the
   *  frame's own squeeze fading out toward the chin; the neck right under the chin follows the head and the jaw, so the
   *  drawn chin shadow stays under the chin. false: as before. Set before load() */
  chinFollow = true
  /** how far below the chin the neck still follows the head, as a share of the face height (chinFollow) */
  chinNeck = 0.08
  /** across, from the face's centre line: the neck follows fully within the first share of the face width and not at
   *  all past the second (chinFollow) */
  chinNeckX: [number, number] = [0.2, 0.34]
  /** the shoulders by the neck tilt with the head's roll this much, fading out within neckFollowY face heights
   *  below the neck line and from neckFollowX face widths across; 0: still, as before. Set before load() */
  neckFollow = 0.2
  neckFollowY = 0.6
  neckFollowX: [number, number] = [0.6, 1.3]
  /** time left of 'talking' (TALK_LATCH after the last half / open frame) */
  talkLeft = 0
  /** center the view on the head (eval / close-up shots) */
  focusHead = false
  /** the model's keyforms (param, value, and the tuning they were measured at); kfOff: the rig alone (while measuring
   *  it, and for side-by-side comparisons) */
  keys: { param: 'angleX' | 'angleY' | 'diag'; value: number; scale: number }[] = []
  /** keyforms.json's interp 'hermite': per key, the key on the other side of 0 of the same angle (-1: none) */
  private kfPair: number[] | null = null
  kfOff = false
  /** the soft parts in motion (rig.parts), or null: none this player plays
   *  @internal */
  soft: SoftRig | null = null
  /** A seed for the soft parts' twitches and the touch reaction's draws, which each load starts from: the same twitches
   *  at the same moments and the same draws on every run, for tests and recordings (any number, taken as a 32-bit whole
   *  one). null: from the platform's random bytes.
   *  Never from Math.random, which the idle motion draws its blinks and glances from. Not a secret's randomness */
  partsSeed: number | null = null
  /** what a cheek held shows (touch): an expression (an id of the model's; 'shy' also finds a model's own expression
   *  labelled as the standard shy one) at a weight, from the press until `tap` s after the pointer lets go, and by
   *  gesture others (poke, many, hold: TouchReaction), or each run one drawn from `expressions`; null: none. It does
   *  not show while the page shows another expression */
  touchReaction: TouchReaction | null = { expression: 'shy', weight: 0.8, tap: 1.2 }
  /** the touch reaction's faces as shown, newest last (stepReactions), and the run of presses the last one was in */
  private reactFaces: ReactFace[] = []
  private pressN = 0
  /** the expression the run drew from the touch reaction's pool (reactionDraw; null: none drawn), the one it showed by
   *  its own at its first press (drawn or the tap's: the next run draws another), and the numbers it draws with, from
   *  partsSeed at each load */
  private runFace: string | null = null
  private ownFace: string | null = null
  private reactRandom: (() => number) | null = null
  /** the touch reaction as this model plays it, kept while its fields read the same (zero per-frame allocations) */
  private reactIds: { key: unknown[]; ids: ReactionIds | null } = { key: [], ids: null }
  /** set by a player while the page shows the smile as an expression of its choosing (not the idle's or a tracked one):
   *  the touch reaction does not show over it
   *  @internal */
  smileChosen = false
  /** set by a player while dozing (setAway, 0..1): hides the touch reaction like any other expression
   *  @internal */
  away = 0
  /** the head's roll as the last frame drew it (cos, sin): a drag is turned into the parts' rest frame by it */
  private softRoll: [number, number] = [1, 0]
  /** the keyforms the keys were measured from, kept to measure them again when turn, nod, fringe or hairRest changes
   *  (retune), and their fields decoded */
  private kfFile: KeyformFile | undefined = undefined
  private kfBytes: Map<string, Uint8Array> | undefined = undefined
  /** each key's weight (Puppet.keys order) set by the caller instead of taken from the angle: a player switching
   *  between puppets of drawn views morphs each toward the other's layout over a fixed time */
  keyWeights: number[] | null = null
  /** draw only the layers this accepts (a player composing one picture from several puppets: the hair of one, the face
   *  of another); null draws all */
  only: ((d: LayerDef) => boolean) | null = null
  /** draw the mask layers (roles hole, edge, edge_wide: moved like any layer, never drawn otherwise) */
  masks = false
  /** a half-closed eye squashes toward the closed lash its lid layer draws, column by column, on the models lidCurveFits
   *  allows; false: toward one height per eye on every model, as before (for comparisons). Set before load() */
  lidCurve = true
  /** a half-closed eye covers the iris like a lid: the eye patch and its whites squash as before; the iris above
   *  the line they squash toward keeps its shape, drops irisDrop of the way its centre would have gone (the pupil
   *  stays in the slit) and goes under the upper lid, the part below squashes with the lower lid (its round bottom
   *  stays on the lower lash: cut there instead, a big iris came out a box at 45 %). Only irises with gaze travel: one
   *  without fills its eye (a chibi's bead, a mascot's pupil), and cut flat by an undrawn lid it read as a dark bar;
   *  it squashes whole, as before. false: every iris squashes with its patch, flat (for comparisons) */
  irisLid = true
  irisDrop = 0.3
  /** an iris off its eye patch (a glance, a blink) is cut by the whites' alpha, antialiased; false: by the 1-bit
   *  stencil at mask alpha 0.5 everywhere, stepped along the cut (for comparisons). At rest it is the
   *  stencil either way, so the rest pose stays as built */
  softIris = true
  /** draw everything a model may draw once on its first frame, out of sight (warm): off by default here, on in Player */
  prewarm = false
  /** the model's textures and ways of drawing have not been used yet: the next render draws them once first (warm) */
  private cold = false
  /** a look toward the nose stops the iris's inner edge at the drawn inner corner, where the whites end: past it
   *  the whites' straight end cut the iris. Its far edge travels on, so the iris narrows as an eyeball
   *  turning does, to irisNasalNarrow of its width at most, and then stops whole (1: stops whole at the corner, the eyes
   *  diverge). Outward, up and down as before; false: the build's travel both ways (for comparisons) */
  irisNasal = true
  irisNasalNarrow = 0.7
  /** the blink hand-over (eyeFade): the open eye stays whole until it is a thin slit, so no see-through iris shows
   *  mid-blink. A player holds each blink shut for BLINK_HOLD with it on. false: the blink as before */
  blinkHandover = true
  /** the model's profile.eyelids is "open_shut": each eye is drawn wide open or shut, never between (drawnOpen) */
  private openShut = false
  /** per eye side (L / R): its iris's room toward the nose, measured at load */
  private nasal: Partial<Record<string, Nasal>> = {}
  /** the model's swinging pieces (rig.chains), simulated in update() */
  chainRuns: ChainRun[] = []
  /** a model with swinging chains (rig.chains): its highlights follow the gaze and sparkle */
  get chained() { return this.chainRuns.length > 0 }
  /** multi-view players (one puppet per drawn view): leave out the body (a side view drawn over the front one keeps the
   *  front's torso) or everything but the body (the front's head once the side view has taken over) */
  bodyHidden = false
  headHidden = false
  /** the last frame's view transform (render): scale x / y, offset x / y in clip space, and the drawing buffer size */
  lastView: [number, number, number, number, number, number] = [1, 1, 0, 0, 1, 1]

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: true, preserveDrawingBuffer: true, stencil: true })
    if (!gl) throw new Error('this browser has no WebGL2')
    this.gl = gl
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader')
      return s
    }
    const p = gl.createProgram()!
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS))
    gl.bindAttribLocation(p, 0, 'aPos'); gl.bindAttribLocation(p, 1, 'aUv')
    gl.linkProgram(p)
    this.prog = p
    this.uView = gl.getUniformLocation(p, 'uView')!
    this.uAlpha = gl.getUniformLocation(p, 'uAlpha')!
    this.uTex = gl.getUniformLocation(p, 'uTex')!
    this.uCut = gl.getUniformLocation(p, 'uCut')!
    this.uMode = gl.getUniformLocation(p, 'uMode')!
    this.uMaskOff = gl.getUniformLocation(p, 'uMaskOff')!
    this.uMaskSel = gl.getUniformLocation(p, 'uMaskSel')!
    this.uSoft = gl.getUniformLocation(p, 'uSoft')!
    this.uLight = gl.getUniformLocation(p, 'uLight')!
    this.uEyes = gl.getUniformLocation(p, 'uEyes')!
    this.uZone = gl.getUniformLocation(p, 'uZone')!
    gl.useProgram(p)
    gl.uniform1i(gl.getUniformLocation(p, 'uMask'), 1)
  }

  /** baseUrl: the model's folder, or its model.json (the SDK: any name ending in .json); the images are read relative to
   *  it. png: load the lossless layer PNGs even where a WebP copy exists (eval: rest-pose PSNR is scored against the
   *  source, and quality-92 WebP alone costs 1.3–6.4 dB on line art). pack: try the server's textures.bin first (an
   *  exported package has none: the SDK turns it off rather than ask for it and get a 404). signal: calls the load off
   *  until the model starts going in, which then happens at once and whole; it rejects with the signal's reason and the
   *  model before stays. onImage: each image that has come in, of how many */
  async load(baseUrl: string, { png = false, pack: usePack = true, signal, onImage, keepMotion }: { png?: boolean; pack?: boolean } & LoadExtras = {}) {
    const { file, base, query } = locate(baseUrl)
    const r = await fetch(file + (query ? `?${query}` : ''), { cache: 'no-store', signal })
    if (!r.ok) throw Object.assign(new Error(r.status === 404 ? 'model not found' : `model.json ${r.status}`), { status: r.status })
    const text = await r.text()
    if (text.length > LIMITS.modelJson) throw coded('too-large', `model.json is larger than ${LIMITS.modelJson} bytes`)
    const model = readModel(JSON.parse(text))
    // layer files keep their names when a character is rebuilt and are cached for hours, while model.json never is:
    // tag them with the version of their bytes the server sends with it (tex), so a save of the feel settings, which rewrites
    // model.json, keeps them cached. Without it (a copy served elsewhere), a hash of the layer list and of model.json's
    // date: a rebuild can keep every layer's box, and with the list alone browsers kept
    // drawing the old images for up to four hours
    let tag = model.tex
    if (!tag) {
      const sig = JSON.stringify(model.layers) + (r.headers.get('last-modified') || '')
      let h = 0
      for (let i = 0; i < sig.length; i++) h = (h * 31 + sig.charCodeAt(i)) | 0
      tag = (h >>> 0).toString(36)
    }
    const v = `?v=${tag}${query ? `&${query}` : ''}`
    // alongside the images, not before them. Without it the character still plays, on the rig alone
    const keyforms = model.keyforms ? fetch(base + model.keyforms + v, { signal }).then(async (k) => {
      const t = k.ok ? await k.text() : ''
      return t && t.length <= LIMITS.keyforms ? JSON.parse(t) as KeyformFile : undefined
    }).catch(() => undefined) : undefined
    // all of them in one file when the server has it: one request instead of ~30
    const pack = png || !usePack ? null : await loadPack(packUrl(baseUrl, tag), signal)
    // (an <img> cannot be called off: setting src to '' is an error, removing it never ends)
    const fetched = (f: string) => (signal ? fetchImage(base + f + v, signal) : loadImage(base + f + v))
    await this.loadModel(model, (f) => { const b = pack?.get(f); return b ? loadBlob(b) : fetched(f) }, { png, keyforms, signal, onImage, keepMotion })
  }

  /** a model from anywhere (the SDK: files the user picked): its model.json, and each image it names by its path there */
  async loadModel(raw: ModelDef, image: (path: string) => Promise<HTMLImageElement>,
    { png = false, keyforms: keyformsComing, signal, onImage, keepMotion = false }: { png?: boolean; keyforms?: KeyformFile | Promise<KeyformFile | undefined> } & LoadExtras = {}) {
    const model = readModel(raw)
    // a model with soft parts: their code comes along with the images, and is here before the model goes in
    const partsCame = asksParts(model) ? loadParts() : undefined
    let asked = 0, came = 0
    const arrived = (i: HTMLImageElement) => { onImage?.(++came, asked); return i }
    // every image at once: a layer's second image waiting for its first cost a round trip each on a slow path
    const [imgs, keyforms] = await Promise.all([Promise.all(model.layers.map(async (L) => {
      const load = (p: string) => { asked++; return image(L.webp && !png ? p.replace(/\.png$/, '.webp') : p).then(arrived) }
      const [main, frames, mask, talk, brows] = await Promise.all([load(L.texture), Promise.all((L.frames || []).map(load)),
        L.mask ? load(L.mask) : undefined, L.talk ? load(L.talk) : undefined, L.brow_tex ? load(L.brow_tex) : undefined])
      return { main, frames, mask, talk, brows }
    })), keyformsComing, partsCame])
    if (signal?.aborted) throw signal.reason
    // before anything reaches the GPU (an image's size is known once it loads, before it is decoded in full)
    const most = Math.min(LIMITS.texture, (this.gl?.getParameter(this.gl.MAX_TEXTURE_SIZE) as number) || LIMITS.texture)
    let texels = 0
    for (const im of imgs) for (const i of [im.main, ...im.frames, im.mask, im.talk, im.brows]) {
      if (!i) continue
      const w = i.naturalWidth || i.width, h = i.naturalHeight || i.height
      if (w > most || h > most || (texels += w * h) > LIMITS.texels) {
        throw coded('too-large', `this model's images are too large (${w} x ${h}: ${most} px a side and ${LIMITS.texels} pixels in all at most)`)
      }
    }
    this.install(model, imgs, keyforms, keepMotion)
  }

  /** the model in place of the one before, or, if anything throws on the way (its layers, its keyforms, the GPU out of
   *  memory), the one before exactly as it was: its layers on the GPU, every field, every spring. All in one go: no frame
   *  runs in between. The GPU holds both for that moment */
  private install(model: ModelDef, imgs: LayerImages[], keyforms: KeyformFile | undefined, keepMotion = false) {
    const gl = this.gl
    // every field; copies of the two this changes in place rather than replaces
    const before = { ...this, drive: { ...this.drive }, sway: { ...this.sway },
      chains: Object.fromEntries(Object.entries(this.chains).map(([g, c]) => [g, c.map((q) => ({ ...q }))])) as Puppet['chains'] }
    const built: GLLayer[] = []
    for (let i = 0; i < 8 && gl.getError(); i++);  // an error left by anything earlier is not this model's
    try {
      this.build(model, imgs, keyforms, built)
      for (let i = 0, e; i < 8 && (e = gl.getError()); i++) {  // (one flag at a time, in no set order)
        if (e === gl.OUT_OF_MEMORY) throw coded('too-large', 'the GPU ran out of memory for this model')
      }
    } catch (e) {
      this.freeLayers(built)
      Object.assign(this, before)
      throw e
    }
    if (keepMotion) this.carryMotion(before as unknown as Puppet)
    this.freeLayers(before.layers)
    this.freeMask()
  }

  /** What goes on from the model before (`b`, as it was) to this one, built in its place: the hair groups' springs, the
   *  hair wave's and the eye jelly's, each swinging chain with the same id and as many joints, the torso's lag behind
   *  the head, the face's drive, the long hair's swing, a full-body figure's motion, and the expressions as they show.
   *  For the same character edited and loaded again: its next frame goes on from its last instead of starting at rest.
   *  Anything else of it starts as a new model's does */
  private carryMotion(b: Puppet) {
    for (const [g, c] of Object.entries(b.chains) as [Group, [Spring2, Spring2]][]) this.chains[g]?.forEach((q, i) => { if (c[i]) Object.assign(q, c[i]) })
    const runs = new Map(b.chainRuns.map((C) => [C.def.id, C]))
    for (const C of this.chainRuns) {
      const o = runs.get(C.def.id)
      if (!o || o.p.length !== C.p.length) continue
      C.p.set(o.p); C.q.set(o.q); C.disp.set(o.disp); C.beta.set(o.beta)
      C.W = [...o.W]; C.V = [...o.V]; C.acc = [...o.acc]; C.rho = o.rho; C.started = o.started; C.moving = o.moving; C.phase = o.phase
    }
    Object.assign(this, { lastHead: { ...b.lastHead }, drive: { ...b.drive }, body: { ...b.body }, bust: { ...b.bust }, fbm: { ...b.fbm }, sway: { ...b.sway },
      crouch: b.crouch, dip: b.dip, expr: { ...b.expr }, smileShown: b.smileShown, smileEyes: b.smileEyes, smileEyesOn: b.smileEyesOn,
      smileEyesDrawn: b.smileEyesDrawn, smileEyesW: b.smileEyesW, reactSmile: b.reactSmile,
      hairField: cloneHairField(b.hairField), jelly: { L: { ...b.jelly.L }, R: { ...b.jelly.R } } })
    this.lashSpring.carry(b.lashSpring)
    this.toggleStore.carry(b.toggleStore)
    if (this.soft && b.soft) this.soft.carry(b.soft, this.time, partsGains(this.tuning).cheek)
    // the touch reaction goes on only onto a model with cheeks (another shows none: what it showed goes at once)
    const cheeks = this.soft?.hasCheeks ?? !!this.soft?.shifts.some((R) => R.kind === 'cheek')
    const hasExpr = (id: string) => !this.model?.expressions || this.model.expressions.some((e) => e.id === id)
    this.reactFaces = cheeks ? b.reactFaces.filter((f) => hasExpr(f.id)).map((f) => ({ ...f })) : []; this.pressN = cheeks ? b.pressN : 0
    // the run's drawn face goes on where this model has it
    this.runFace = cheeks && b.runFace !== null && !!this.model?.expressions?.some((e) => e.id === b.runFace) ? b.runFace : null
    this.ownFace = cheeks ? b.ownFace : null
    this.pv.roll = NaN
  }

  private build(model: ModelDef, imgs: LayerImages[], keyforms: KeyformFile | undefined, built: GLLayer[]) {
    this.model = model
    this.openShut = model.profile?.eyelids === 'open_shut'
    this.cold = true
    // where the long hair ends (the swing's reach): the lowest hair layer's box, the drawing's bottom at most (one value for every hair
    // layer, so their weights stay one field). Twin tails that end at the chest swing to their tips, not to the picture's bottom edge
    const hairBoxes = model.layers.filter((L) => (L.group === 'hair_back' || L.group === 'hair_side' || L.group === 'hair_inner') && !L.rigid)
    const A0 = model.anchors
    this.swayBottom = Math.min(A0.body && A0.hair_bottom_y != null ? A0.hair_bottom_y : A0.bottom_y,
      hairBoxes.length ? Math.max(...hairBoxes.map((L) => L.y + L.h)) : A0.bottom_y)
    // ... and where the body is (blurred): long hair over the body or between the arms and the torso swings less
    const bi = model.layers.findIndex((L) => L.id === 'body')
    this.bodyCover = bi >= 0 && imgs[bi]?.main ? bodyCoverOf(imgs[bi].main, model.layers[bi], model.canvas, A0.face[2] - A0.face[0]) : undefined
    // ... and which of it hangs from the head: a scrap of a cape left in the hair layers stays put instead of swinging off
    this.hairHang = hairHangOf(model, imgs, A0.face[2] - A0.face[0])
    this.chainRuns = (model.rig?.chains || []).map(chainRun)
    const mouth = model.layers.find((L) => L.role === 'mouth')
    this.frameKind = (mouth?.frames || ['', '', '']).map((_, i) => mouth?.visemes?.[i] || ['closed', 'half', 'open'][i] || '')
    // the jaw drop each frame was drawn with (a half drop moves the jaw only where the open one does, as it always has)
    const J = model.anchors.jaw as Record<string, number> | undefined
    this.frameJaw = this.frameKind.map((k) => (J && k !== 'closed' && (k !== 'half' || J.open > 0) ? J[k] || 0 : 0))
    const procJaw = this.procJaw > 0 ? model.rig?.jaw ?? this.procJaw : 0  // off stays off (comparisons)
    if (J && procJaw > 0 && !this.frameJaw.some((j) => j > 0)) {
      const fh = model.anchors.face[3] - model.anchors.face[1], amt: Record<string, number> = { half: 0.45, open: 1, round: 0.7, wide: 0.35 }
      this.frameJaw = this.frameKind.map((k) => procJaw * fh * (amt[k] ?? 0))
    }
    this.vis = {}
    this.frameKind.forEach((k, i) => { if (k === 'round' || k === 'wide' || k === 'shut') this.vis[k] = i })
    // the brows layers lie over the bangs where the build put them there: they follow what is under them
    const fi = model.layers.findIndex((L) => L.group === 'hair_front')
    const bangs = fi >= 0 ? { img: imgs[fi].main, def: model.layers[fi] } : undefined
    this.bangsDepth = bangs?.def.depth ?? 0
    model.layers.forEach((L, i) => built.push(this.buildLayer(L, imgs[i].main, imgs[i].frames, imgs[i].mask, imgs[i].talk, imgs[i].brows,
      L.id === 'brows' || L.role === 'expr_brows' || L.brow_tex ? bangs : undefined)))
    this.layers = built
    this.byId = new Map(this.layers.map((l) => [l.def.id, l]))
    this.bangs = built.filter((L) => L.def.group === 'hair_front').reduce<GLLayer | null>((a, L) => (!a || L.def.w * L.def.h > a.def.w * a.def.h ? L : a), null)
    this.soft = this.buildSoft(model)
    // each iris's room toward the nose: the nose lies toward the eyes' midpoint (a view with one eye has no limit)
    this.nasal = {}
    const eyes = model.anchors.eyes
    if (eyes && eyes.length >= 2) {
      const mid = eyes.reduce((s, b) => s + (b[0] + b[2]) / 2, 0) / eyes.length
      model.layers.forEach((I, i) => {
        const side = I.role?.startsWith('iris_') ? I.role.slice(5) : ''
        const j = I.clip ? model.layers.findIndex((E) => E.id === I.clip) : -1
        const mask = j >= 0 ? imgs[j].mask : undefined
        if (!side || !I.range || !mask || this.nasal[side]) return
        const n = nasalRoom(imgs[i].main, I, mask, model.layers[j], mid > I.x + I.w / 2 ? 1 : -1)
        if (n) this.nasal[side] = n
      })
    }
    // link each shine_* layer to its sibling iris_* layer so half-blink drop and soft eye mask stay pixel-locked
    for (const side of ['L', 'R']) {
      const irisL = this.layers.find((L) => L.def.role === `iris_${side}`)
      if (!irisL) continue
      for (const L of this.layers) if (L.def.role === `shine_${side}`) L.irisRef = irisL
    }
    // a smile patch's eyes switch on their own (SMILE_EYES) over each eye's layers (the open eye, its iris and highlights,
    // the closed lashes), a little beyond their box: the smile's closed eyes are drawn there
    for (const P of this.layers) {
      const pd = P.def
      if (pd.role !== 'expr' || (pd.param && pd.param !== 'smile') || !(pd.w > 0 && pd.h > 0)) continue
      const z = new Float32Array(8)
      let any = false
      ;['L', 'R'].forEach((side, k) => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
        for (const E of this.layers) {
          const r = E.def.role
          if (r !== `eye_${side}` && r !== `lid_${side}` && r !== `iris_${side}` && r !== `shine_${side}`) continue
          x0 = Math.min(x0, E.def.x); y0 = Math.min(y0, E.def.y); x1 = Math.max(x1, E.def.x + E.def.w); y1 = Math.max(y1, E.def.y + E.def.h)
        }
        if (!(x1 > x0 && y1 > y0)) { z.set([-9, -9, 1, 1], 4 * k); return }
        const g = 1 + SMILE_EYES.margin
        z.set([((x0 + x1) / 2 - pd.x) / pd.w, ((y0 + y1) / 2 - pd.y) / pd.h, ((x1 - x0) / 2) * g / pd.w, ((y1 - y0) / 2) * g / pd.h], 4 * k)
        any = true
      })
      if (any) P.eyeZone = z
    }
    this.lidCurveActive = false
    if (this.lidCurve && lidCurveFits(model)) {
      for (const side of ['L', 'R']) {
        const i = model.layers.findIndex((L) => L.role === `lid_${side}`)
        const line = i >= 0 ? closedLashLine(imgs[i].main, model.layers[i]) : null
        if (!line) continue  // no lash found: the single pivot, as before
        this.lidCurveActive = true
        for (const L of this.layers) {
          if (L.def.role !== `eye_${side}` && L.def.role !== `iris_${side}` && L.def.role !== `shine_${side}`) continue
          L.pivY = new Float32Array(L.rest.length / 2)
          for (let k = 0; k < L.pivY.length; k++) L.pivY[k] = line(L.rest[2 * k])
          L.pivC = line(L.def.x + L.def.w / 2)
        }
      }
    }
    this._browStyle = sanitizeBrowStyle(model.brow_style)
    this.tuning = ownTuning(model)
    // the chest spring (rig.body.bust) follows the model; a model that saved 0 (all livliv.ai builds since 2025-11)
    // stays still. Breathing is separate, with the chest lift every other figure has
    this.rig = { ...defaultRig(), ...(model.rig || {}), hair: { ...defaultRig().hair, ...(model.rig?.hair || {}) },
      body: { ...defaultRig().body, ...(model.rig?.body || {}) } }
    this.expr = {}
    // new ones, so the model before keeps its own: put back as it was if this one fails, or carried over from (carryMotion)
    this.toggleStore = new ToggleStore(model.toggles)
    this.lashSpring = new LashSpring()
    this.resetMouth(); this.talkLeft = 0
    this.fb = model.anchors.body ? fullBody(model.anchors, model.canvas) : null
    this.hasSplitSkirt = !!this.fb && this.layers.some((L) => L.def.role === 'skirt')
    this.cutBottom = !this.fb && model.anchors.bottom_y >= model.canvas[1] - 4
    // all that carries over from frame to frame starts again: nothing of the model before moves this one (and a NaN
    // in the torso's smoothing once stayed there for good, whatever was loaded next)
    this.resetPhysics()
    this.keys = []; this.kfPair = null; this.kfFile = undefined; this.kfBytes = undefined
    if (keyforms && keyformsFit(keyforms)) { this.kfFile = keyforms; this.prepareKeyforms(keyforms) }
    else if (keyforms) console.warn('LivLiv: keyforms.json is not one this player reads; the character plays on the rig alone')
  }

  /** The soft parts this player plays (rig.parts, within LIMITS), and each layer's vertices inside their fields: what
   *  each keeps at rest (vertexData). One field over the lattice: every layer at a place moves alike, the copy of an ear
   *  painted into the hair behind it with the ear; the layers of a group a part avoids are left out of it */
  private buildSoft(model: ModelDef): SoftRig | null {
    for (const L of this.layers) L.inParts = undefined
    this.reactIds = { key: [], ids: null }  // fresh key array per load so install() rollback leaves the old one untouched
    this.runFace = null; this.ownFace = null; this.reactRandom = null
    if (!asksParts(model)) return null
    if (!partsCode) throw new Error('the soft parts\' code has not come: a model with rig.parts goes in through loadModel')
    const M = partsCode, { readParts, withinBudget, fieldOf, seeded, softRandom, REACT_SEED, latticeBox, vertexData, meshSlope, pullSlopes, foldCap } = M
    const warn = (why: string) => console.warn(`LivLiv: ${why}`)
    const parts = readParts(model, warn)
    if (!parts.length) return null
    const cell = latticeOf(model)
    const kept = withinBudget(parts.map((p) => ({ id: p.id, field: fieldOf(p), p })), model.layers, cell, warn)
    if (!kept.length) return null
    // the face's middle across, which a cheek is pushed toward: between the eyes; with one eye, the face's box's middle
    const A = model.anchors, eyes = A.eyes ?? []
    const midX = eyes.length >= 2 ? eyes.reduce((n, e) => n + (e[0] + e[2]) / 2, 0) / eyes.length : A.face ? (A.face[0] + A.face[2]) / 2 : A.head.cx
    const seed = typeof this.partsSeed === 'number' && Number.isFinite(this.partsSeed) ? this.partsSeed : null
    const rig = new M.SoftRig(kept.map((k) => k.p), A.head.cx, this.time, seed !== null ? seeded(seed) : softRandom(), kept.map((k) => k.field), midX)
    this.reactRandom = seed !== null ? seeded(seed ^ REACT_SEED) : softRandom()
    for (const L of this.layers) {
      const [lx0, ly0, lx1, ly1] = latticeBox(L.def, cell), sets: NonNullable<GLLayer['inParts']> = []
      rig.runs.forEach((R, k) => {
        const f = R.part.field, [x0, y0, x1, y1] = f.box
        if (x0 > lx1 || x1 < lx0 || y0 > ly1 || y1 < ly0 || R.def.avoid.includes(L.def.group)) return
        const ii: number[] = [], dd: number[] = []
        for (let i = 0; i < L.rest.length / 2; i++) {
          const x = L.rest[2 * i], y = L.rest[2 * i + 1]
          if (x < x0 || x > x1 || y < y0 || y > y1) continue
          const w = f.at(x, y)
          if (w > 1e-3) { ii.push(i); vertexData(R, x, y, w, dd) }
        }
        if (ii.length) sets.push({ k, i: Int32Array.from(ii), d: Float32Array.from(dd) })
      })
      if (sets.length) L.inParts = sets
    }
    // a cheek is pulled no farther than its weights over the meshes drawn allow before a triangle would turn over:
    // whichever way (the steepest slope), and each way round (the most a pull that way closes a triangle)
    const slope = new Map<number, number>(), ways = new Map<number, Float64Array>()
    for (const L of this.layers) for (const s of L.inParts ?? []) {
      if (rig.runs[s.k].kind !== 'cheek') continue
      const w = new Float32Array(L.rest.length / 2)
      for (let j = 0; j < s.i.length; j++) w[s.i[j]] = s.d[4 * j]
      slope.set(s.k, Math.max(slope.get(s.k) ?? 0, meshSlope(L.rest, L.tri, w)))
      ways.set(s.k, pullSlopes(L.rest, L.tri, w, ways.get(s.k)))
    }
    for (const [k, g] of slope) {
      const R = rig.runs[k]
      if (R.kind !== 'ear') { R.cap = foldCap(g); R.caps = Float64Array.from(ways.get(k)!, foldCap) }
    }
    return rig
  }

  /** the soft parts this player plays for the model loaded (rig.parts): their ids and kinds */
  get parts(): { id: string; kind: string }[] { return (this.soft?.runs ?? []).map((R) => ({ id: R.part.id, kind: R.part.kind })) }

  /** each key pose's fields, as a per-vertex offset from the rig's own pose at that key: measured once here with the
   *  springs at rest, the torso settled and the face neutral, so at the key the character stands exactly as in the clip
   *  and everything else (physics, blinks, mouth, brows, roll) keeps moving on top of it */
  private prepareKeyforms(K: KeyformFile) {
    // base64 to bytes, each field once (one field can serve every head layer). A plain loop: Uint8Array.from(text, mapper)
    // calls back per character, which took half of the refined Nana's load
    // (kept with the keyforms: measuring again for a change of turn, nod, fringe or hairRest, as a slider moves, decodes
    // nothing again)
    const seen = this.kfBytes ??= new Map<string, Uint8Array>()
    const bytes = (b64: string) => {
      let out = seen.get(b64)
      if (!out) {
        const text = atob(b64)
        out = new Uint8Array(text.length)
        for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
        seen.set(b64, out)
      }
      return out
    }
    const save = { params: this.params, body: { ...this.body }, bust: { ...this.bust }, mouthW: this.mouthW, smile: this.smileShown,
      chains: Object.values(this.chains).map((c) => c.map((q) => ({ ...q }))) }
    const B = this.rig.body, tt = this.tuning.turn
    K.keys.forEach((key, ki) => {
      const P = { ...defaultParams(), [key.param]: key.value }
      this.params = P
      this.body = { yaw: P.bodyX + P.angleX * B.yaw * tt, roll: P.bodyZ + P.angleZ * this.rig.body.roll * tt }
      for (const c of Object.values(this.chains)) for (const q of c) Object.assign(q, makeSpring2())
      Object.assign(this.bust, { x: 0, y: 0, vx: 0, vy: 0 })
      this.mouthW = [1, 0, 0]; this.smileShown = 0
      this.kfOff = true; const fx = this.fx; this.fx = NO_EFFECTS
      this.deform()
      this.kfOff = false; this.fx = fx
      for (const L of this.layers) {
        // "torso": one field for every body layer (a drawn view's neck and collar), where the file has one
        const has = (f: string) => !!key.fields[f] || !!key.same?.includes(f)
        const g = Object.hasOwn(key.fields, L.def.id) ? L.def.id : L.def.group === 'head' ? 'head' : L.def.group.startsWith('hair') ? 'hair'
          : L.def.group === 'body' && has('torso') ? 'torso' : L.def.id
        const b64 = key.fields[g] ?? (key.same?.includes(g) ? key.fields.head : undefined)
        L.kf ||= []
        if (!b64) { L.kf[ki] = null; continue }
        const raw = bytes(b64)
        const f = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1)
        const m = K.mask?.[g] ? bytes(K.mask[g]) : undefined
        const d = new Float32Array(L.rest.length)
        for (let i = 0; i < d.length; i += 2) {
          const [dx, dy] = sampleField(f, K, L.rest[i], L.rest[i + 1])
          const w = m ? sampleMask(m, K, L.rest[i], L.rest[i + 1]) : 1
          d[i] = (L.rest[i] + dx - L.out[i]) * w; d[i + 1] = (L.rest[i + 1] + dy - L.out[i + 1]) * w
        }
        L.kf[ki] = d
      }
      // the key's angle in the tuning of today: a change in the feel settings of turn / nod scales the rig's turn, and the key with it
      const nod = key.param === 'angleY'
      this.keys.push({ param: key.param, value: key.value, scale: (tt * (nod ? this.tuning.nod : 1)) / (K.turn * (nod ? K.nod : 1)) })
    })
    this.params = save.params; this.body = save.body; Object.assign(this.bust, save.bust); this.mouthW = save.mouthW
    this.smileShown = save.smile
    Object.values(this.chains).forEach((c, i) => c.forEach((q, j) => Object.assign(q, save.chains[i][j])))
    this.kfPair = K.interp === 'hermite'
      ? this.keys.map((k) => this.keys.findIndex((o) => o.param === k.param && k.param !== 'diag' && o.value === -k.value)) : null
  }

  dispose() {
    this.anchorModel = null
    this.freeLayers(this.layers)
    this.freeMask()
    if (this.pickFb) { this.gl.deleteFramebuffer(this.pickFb); this.pickFb = null }
    this.layers = []; this.bangs = null
  }

  private freeLayers(layers: GLLayer[]) {
    const gl = this.gl
    for (const L of layers) {
      gl.deleteTexture(L.tex); L.frames.forEach((t) => gl.deleteTexture(t)); if (L.mask) gl.deleteTexture(L.mask); if (L.talk) gl.deleteTexture(L.talk)
      if (L.browTex) gl.deleteTexture(L.browTex)
      gl.deleteVertexArray(L.vao); gl.deleteBuffer(L.pos); gl.deleteBuffer(L.uvs); gl.deleteBuffer(L.tris)
    }
  }

  private freeMask() {
    const gl = this.gl
    if (this.maskFb) { gl.deleteFramebuffer(this.maskFb); gl.deleteTexture(this.maskTex); this.maskFb = this.maskTex = null; this.maskSize = [0, 0] }
  }

  private texture(img: HTMLImageElement) {
    const gl = this.gl
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    } catch (e) {
      gl.deleteTexture(t)
      throw e
    }
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }

  private buildLayer(L: LayerDef, img: HTMLImageElement, frames: HTMLImageElement[], mask?: HTMLImageElement, talk?: HTMLImageElement,
    brows?: HTMLImageElement, bangs?: { img: HTMLImageElement; def: LayerDef }): GLLayer {
    const gl = this.gl
    const A = this.model.anchors
    const browLayer = this.model.layers.some((l) => l.id === 'brows')
    // every layer's vertices sit on ONE global lattice, so the piecewise-linear deformation is identical
    // for overlapping layers: patches (eyes, mouth, expressions) can never drift off the face at big angles
    const cell = latticeOf(this.model)
    const gx0 = Math.floor(L.x / cell), gy0 = Math.floor(L.y / cell)
    const cols = Math.ceil((L.x + L.w) / cell) - gx0, rows = Math.ceil((L.y + L.h) / cell) - gy0
    const occ = alphaGrid([img, ...frames], cols, rows, (L.x - gx0 * cell) / cell, (L.y - gy0 * cell) / cell, L.w / cell, L.h / cell)
    const vid = new Int32Array((cols + 1) * (rows + 1)).fill(-1)
    const pos: number[] = [], uv: number[] = [], idx: number[] = []
    const vert = (c: number, r: number) => {
      const k = r * (cols + 1) + c
      if (vid[k] < 0) {
        vid[k] = pos.length / 2
        const X = (gx0 + c) * cell, Y = (gy0 + r) * cell
        pos.push(X, Y); uv.push((X - L.x) / L.w, (Y - L.y) / L.h) // outside [0,1] samples the transparent crop pad
      }
      return vid[k]
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!occ[r * cols + c]) continue
      const a = vert(c, r), b = vert(c + 1, r), d = vert(c, r + 1), e = vert(c + 1, r + 1)
      idx.push(a, b, d, b, e, d)
    }
    const n = pos.length / 2
    const rest = new Float32Array(pos)
    const wHead = new Float32Array(n), wPhys1 = new Float32Array(n), wPhys2 = new Float32Array(n), wSway = new Float32Array(n)
    const wHold = this.bodyCover && L.group !== 'head' && L.group !== 'body' ? new Float32Array(n) : undefined
    const dep = new Float32Array(n), wBrow = new Float32Array(n), browSide = new Int8Array(n).fill(-1), browU = new Float32Array(n), wFront = new Float32Array(n)
    const browCap = new Float32Array(n).fill(Infinity)
    const wJaw = new Float32Array(n)
    const wNeck = this.neckFollow > 0 && L.group === 'body' ? new Float32Array(n) : undefined
    const NT = this.model.rig?.neck
    const wTwist = NT && NT.twist > 0 && L.group === 'body' ? new Float32Array(n) : undefined
    // a brows layer moves, near each vertex, as what it is drawn over at rest: the front hair as far as the bangs are
    // opaque under its strokes, the head elsewhere. It carries the strand outlines crossing a brow and is unmixed
    // against the bangs under it; moved with the head alone, the brow and those bits of strand slid 2-4 px off the
    // bangs on every tilt and turn, a dark bar with a comb of strand pieces over black hair (Rei), 1-2 px on Aster
    // The brows an expression drew likewise: unmixed against the bangs under them, they show only where
    // they differ from them
    const fol = bangs && (L.id === 'brows' || L.role === 'expr_brows') ? coverAt(img, L, bangs.img, bangs.def, rest, cell) : undefined
    const folB = bangs && brows ? coverAt(brows, L, bangs.img, bangs.def, rest, cell) : undefined
    const alt = fol || folB ? new Float32Array(5 * n) : undefined
    const fw = A.face[2] - A.face[0]
    const h = A.head
    // long hair only starts to swing below the jaw: anything at head height (hats, side locks) stays rigid
    const hairTop = A.neck_y - 0.1 * h.ry
    // ... and swings fully at its own tips: on a full-body model the drawing's bottom is the feet, far below them
    const hairLen = Math.max(1, (A.body && A.hair_bottom_y != null ? A.hair_bottom_y : A.bottom_y) - hairTop)
    // the swing's reach (SWAY): from the shoulders down to the hair's own bottom
    const swayTop = A.neck_y + SWAY.top * h.ry
    const swayLen = this.swayBottom - swayTop
    for (let i = 0; i < n; i++) {
      const x = rest[2 * i], y = rest[2 * i + 1]
      const rr = Math.hypot((x - h.cx) / h.rx, (y - h.cy) / h.ry)
      dep[i] = L.group === 'head' ? L.depth
        : L.group === 'hair_front' ? L.depth * smooth(L.fall_end ?? 1.0, L.fall ?? 0.55, rr)
          : L.depth * smooth(L.fall_end ?? 1.0, L.fall_end === undefined ? 0.7 : L.fall ?? 0.7, rr)
      // long-hair skinning / physics (shared by side + back, and by front hair near the skull outline)
      const longHead = 1 - smooth(A.neck_y + 0.05 * h.ry, A.neck_y + 1.1 * h.ry, y) // hair beside the jaw moves with the head
      const tl = Math.min(1, Math.max(0, (y - hairTop) / hairLen))
      const lp1 = smooth(0, 0.55, tl), lp2 = Math.pow(smooth(0.25, 1, tl), 1.3)
      // ONE weight field for every hair layer, a function of position only: two layers that overlap at a seam
      // always get the same head-follow and physics weights, so they can never tear apart on a tilt or turn.
      // f = 1 inside the skull and above the neck (bangs-like), 0 for long hair; blends smoothly in between.
      const f = smooth(0.95, 0.7, rr) * (1 - smooth(A.neck_y - 0.2 * h.ry, A.neck_y + 0.3 * h.ry, y))
      const tb = smooth(A.hair_root_y + 0.25 * h.ry, h.cy + 0.7 * h.ry, y)
      if (L.group === 'head') wHead[i] = 1
      else if (L.group === 'body') wHead[i] = 0
      else {
        wHead[i] = f + (1 - f) * longHead
        wPhys1[i] = f * tb + (1 - f) * lp1; wPhys2[i] = f * tb * tb + (1 - f) * lp2
        wFront[i] = f
        if (L.group === 'hair_inner') { wHead[i] *= 0.5; wPhys1[i] *= 0.35; wPhys2[i] *= 0.35 }
        // resting on the body: one field of position for every hair layer, so the inner hair and the back hair under a strand
        // give up as much of the head's motion as the strand does; from the neck down, none of it in the bangs (f)
        if (wHold) wHold[i] = (1 - f) * fieldAt(this.bodyCover, x, y) * smooth(A.neck_y - 0.1 * h.ry, A.neck_y + 0.35 * h.ry, y)
        wSway[i] = hangsAt(this.hairHang, Math.round(x / cell), Math.round(y / cell)) ? swayWeight(y, swayTop, swayLen, f, fieldAt(this.bodyCover, x, y)) : 0
      }
      if (alt && bangs) {  // the front hair's own weights at this vertex: the same lattice point moves the same way
        const k = 5 * i
        alt[k] = bangs.def.depth * smooth(1.0, bangs.def.fall ?? 0.55, rr); alt[k + 1] = f + (1 - f) * longHead
        alt[k + 2] = f * tb + (1 - f) * lp1; alt[k + 3] = f * tb * tb + (1 - f) * lp2; alt[k + 4] = f
      }
      const hairFront = L.group === 'hair_side' || L.group === 'hair_front'
      const mouthCopy = this.chinFollow && L.role === 'mouth'
      // the jaw's shadow on the neck is cast by the jaw: it drops with it, like the chin over it
      if ((L.id === 'face' || L.role === 'expr' || hairFront || mouthCopy || L.role === 'neck_shadow') && A.jaw && this.frameJaw.some((j) => j > 0)) {
        // lower face follows the jaw when the mouth opens (chin line meets the open-mouth frame). The same field, a
        // function of position only, for every layer that holds a copy of the lower face: the expression patches (a still
        // patch over the dropped face showed two chin lines while the character talked with one held, Elio) and the hair
        // in front of it, around the jaw line only (strands over the jaw keep a piece of the chin line: left behind, the
        // chin line broke into steps beside the hair, Nemo / Mochi)
        const vy = smooth(A.jaw.top - 0.02 * h.ry, A.jaw.chin, y) * (hairFront ? 1 - smooth(A.jaw.chin, A.jaw.chin + 0.15 * h.ry, y) : 1)
        const vx = 1 - smooth(0.22 * fw, 0.5 * fw, Math.abs(x - h.cx))
        wJaw[i] = vy * vx
      }
      if (L.role === 'neck_shadow' && A.jaw) {
        // the jaw's shadow on the neck goes with the head and the jaw right under the jaw and less further down,
        // to still at the depth the build split it to: one piece on a turn. Moved rigidly with the head, the end of a long
        // shadow slid off the neck's own shading and its tip doubled (Elio)
        const k = 1 - smooth(A.jaw.chin, A.jaw.chin + NECK_SHADOW * (A.face[3] - A.face[1]), y)
        wHead[i] = k
        wJaw[i] *= k
      }
      if (this.chinFollow && L.group === 'body' && A.jaw) {
        // the neck right under the chin goes with the head and the jaw: the chin's shadow is drawn on the body, and with
        // the body still the chin slid off it, a light band and the shadow's edge as a second chin line on every look
        // up (the hidden neck under the face, lit, came out) and on a talking jaw drop. Under the face the body moves as
        // the face does; below the chin that fades out within chinNeck face heights, on the neck's width only (a collar
        // or the hair beside it stays with the body)
        const fh = A.face[3] - A.face[1]
        const wy = 1 - smooth(A.jaw.chin, A.jaw.chin + this.chinNeck * fh, y)
        const wx = 1 - smooth(this.chinNeckX[0] * fw, this.chinNeckX[1] * fw, Math.abs(x - h.cx))
        const w = wy * wx
        if (w > 0) {
          wHead[i] = w
          if (this.frameJaw.some((j) => j > 0)) {
            const vy = smooth(A.jaw.top - 0.02 * h.ry, A.jaw.chin, y)
            wJaw[i] = vy * (1 - smooth(0.22 * fw, 0.5 * fw, Math.abs(x - h.cx))) * w
          }
        }
      }
      if (wNeck) {
        // the shoulders and collar by the neck tilt a little with the head: the hair resting on them follows the
        // head almost fully there and the body only with its own lean, so a twin tail lifted off Nana's hoodie and left
        // a gap on every tilt. The roll alone: following the whole head as well, a turn bent the neck's outline below
        // the chin. What chinFollow already moves with the head takes only the rest
        const fh = A.face[3] - A.face[1]
        wNeck[i] = Math.max(0, this.neckFollow * (1 - smooth(A.neck_y, A.neck_y + this.neckFollowY * fh, y))
          * (1 - smooth(this.neckFollowX[0] * fw, this.neckFollowX[1] * fw, Math.abs(x - h.cx))) - wHead[i])
      }
      if (wTwist && NT) {
        // the neck's column below the chin goes a share of the way the chin goes sideways: with the neck
        // still, a turn slid the jaw across a front-facing neck and its shading. On the neck's width only, like
        // chinFollow; what chinFollow already moves with the head takes only the rest
        const fh = A.face[3] - A.face[1], cy = A.jaw?.chin ?? A.neck_y
        wTwist[i] = Math.max(0, NT.twist * (1 - smooth(cy, cy + (NT.reach ?? 0.45) * fh, y))
          * (1 - smooth(this.chinNeckX[0] * fw, this.chinNeckX[1] * fw, Math.abs(x - h.cx))) - wHead[i])
      }
      if (A.brows && L.group === 'head' && !(L.role || '').startsWith('iris_') && (!browLayer || L.id === 'brows')) {
        // ONE brow field for every head layer, a function of position only (like the hair weights): eye patches, lid
        // skin and expression patches hold their own copy of the skin, crease and lash near the brow, and lifting
        // the face alone slid the face's copy out from under them, a second lash line / brow over each eye.
        // The iris follows the gaze instead. Brows with a layer of their own move alone: no other layer holds
        // them, and bending the face there slid the skin and bangs drawn on it against the strand lines
        A.brows.forEach((b, side) => {
          const line = A.brow_lines?.[side]
          if (!b || !line) return
          const w = browWeight(b, line, x, y)
          if (w > wBrow[i]) {
            wBrow[i] = w; browSide[i] = side; browCap[i] = line.cap ? interp(line.x, line.cap, x) : Infinity
            const bw = Math.max(1e-3, b[2] - b[0]), rawU = Math.min(1, Math.max(0, (x - b[0]) / bw))
            browU[i] = (b[0] + b[2]) * 0.5 < A.head.cx ? 1 - rawU : rawU
          }
        })
      }
    }
    // chained layers: the chains replace the hair springs (the brows over chained bangs follow the bangs' chains)
    const skin = L.bones?.length ? this.skinOf(L.bones, rest) : undefined
    // the chains replace the hair springs, except where reaching chains leave a layer partly to them
    if (skin && !L.bones!.every((id) => this.chainRuns.find((c) => c.def.id === id)?.def.reach !== undefined)) { wPhys1.fill(0); wPhys2.fill(0) }
    if (L.rigid) { wPhys1.fill(0); wPhys2.fill(0) }
    const altSkin = alt && bangs?.def.bones?.length ? this.skinOf(bangs.def.bones, rest) : undefined
    if (alt && altSkin) for (let i = 0; i < n; i++) { alt[5 * i + 2] = 0; alt[5 * i + 3] = 0 }
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    const pb = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, pb); gl.bufferData(gl.ARRAY_BUFFER, rest, gl.DYNAMIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    const ub = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, ub); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0)
    const ib = gl.createBuffer()!
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
    const tri = new Uint32Array(idx)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    // an upload can throw (a canvas's image it may not read): nothing of this layer stays on the GPU
    const made: WebGLTexture[] = []
    const texture = (i: HTMLImageElement) => { const t = this.texture(i); made.push(t); return t }
    let tex: WebGLTexture, frameTex: WebGLTexture[], maskTex: WebGLTexture | undefined, talkTex: WebGLTexture | undefined, browTex: WebGLTexture | undefined
    try {
      tex = texture(img); frameTex = frames.map(texture); maskTex = mask && texture(mask); talkTex = talk && texture(talk); browTex = brows && texture(brows)
    } catch (e) {
      made.forEach((t) => gl.deleteTexture(t))
      gl.deleteVertexArray(vao); gl.deleteBuffer(pb); gl.deleteBuffer(ub); gl.deleteBuffer(ib)
      throw e
    }
    return {
      def: L, tex, frames: frameTex, mask: maskTex, talk: talkTex, browTex,
      vao, pos: pb, uvs: ub, tris: ib, count: idx.length, rest, out: new Float32Array(rest.length), tri, tw: img.naturalWidth || img.width, th: img.naturalHeight || img.height,
      wHead, wPhys1, wPhys2, wSway, wHold, dep, wBrow, browSide, browU, browCap, wFront, wJaw, wNeck, wTwist, fol, folB, alt,
      outB: folB ? new Float32Array(rest.length) : undefined, stencilRef: 0, soft: 0, maskCh: -1, skin, altSkin,
    }
  }

  /** each vertex's place on the chains `ids` (rig.chains): its nearest point on each chain's line (segment, how far
   *  along), its offset from there, and a weight by distance (a Gaussian of sigma, normalised over the chains) */
  private skinOf(ids: string[], rest: Float32Array): Skin | undefined {
    const cs = ids.map((id) => this.chainRuns.findIndex((c) => c.def.id === id)).filter((c) => c >= 0)
    if (!cs.length) return undefined
    const n = rest.length / 2, B = cs.length
    const S: Skin = { B, c: new Int16Array(n * B), seg: new Int16Array(n * B), t: new Float32Array(n * B),
      ux: new Float32Array(n * B), uy: new Float32Array(n * B), w: new Float32Array(n * B), sum: new Float32Array(n) }
    for (let i = 0; i < n; i++) {
      const x = rest[2 * i], y = rest[2 * i + 1]
      let sum = 0
      cs.forEach((ci, b) => {
        const C = this.chainRuns[ci], R = C.R, m = R.length / 2
        let best = Infinity, bk = 0, bt = 0
        for (let k = 0; k < m - 1; k++) {
          const ax = R[2 * k], ay = R[2 * k + 1], dx = R[2 * k + 2] - ax, dy = R[2 * k + 3] - ay
          const L2 = dx * dx + dy * dy || 1
          let t = ((x - ax) * dx + (y - ay) * dy) / L2
          // before the root and past the tip the line goes on straight: the area round the root turns with it too
          if (k > 0) t = Math.max(0, t)
          if (k < m - 2) t = Math.min(1, t)
          const px = ax + dx * t, py = ay + dy * t, d = Math.hypot(x - px, y - py)
          if (d < best) { best = d; bk = k; bt = t }
        }
        const j = i * B + b, k = bk, tt = Math.min(1, bt)  // past the tip: the offset from the tip, turning with it
        const px = R[2 * k] + (R[2 * k + 2] - R[2 * k]) * tt, py = R[2 * k + 1] + (R[2 * k + 3] - R[2 * k + 1]) * tt
        const sg = C.def.sigma ?? 40
        S.c[j] = ci; S.seg[j] = k; S.t[j] = bt; S.ux[j] = x - px; S.uy[j] = y - py
        S.w[j] = Math.exp(-((best / sg) ** 2)) + 1e-6
        sum += S.w[j]
      })
      // reach: a vertex beyond it keeps less of the chains (the normalised weights scaled down by its distance)
      let near = Infinity, reach = Infinity
      for (let b = 0; b < B; b++) {
        const C = this.chainRuns[S.c[i * B + b]]
        S.w[i * B + b] /= sum
        if (C.def.reach !== undefined) reach = Math.min(reach, C.def.reach)
        near = Math.min(near, Math.hypot(S.ux[i * B + b], S.uy[i * B + b]))
      }
      if (reach < Infinity) { const k = 1 - smooth(reach, 1.6 * reach, near); for (let b = 0; b < B; b++) S.w[i * B + b] *= k }
      for (let b = 0; b < B; b++) S.sum[i] += S.w[i * B + b]
    }
    return S
  }

  /** a vertex's offset from the chains bending it (world px), into o */
  private skinOffset(S: Skin, i: number, o: [number, number]) {
    let ox = 0, oy = 0
    if (S.sum[i] < 1e-4) { o[0] = 0; o[1] = 0; return }
    for (let b = 0; b < S.B; b++) {
      const j = i * S.B + b, C = this.chainRuns[S.c[j]], k = S.seg[j]
      if (!C.moving) continue
      // before the root the rope has not moved; past the tip it goes on as the last segment does
      const t = Math.min(1, Math.max(0, S.t[j])), e = S.t[j] < 0 ? 0 : 1
      const dx = (C.disp[2 * k] + (C.disp[2 * k + 2] - C.disp[2 * k]) * t) * e
      const dy = (C.disp[2 * k + 1] + (C.disp[2 * k + 3] - C.disp[2 * k + 1]) * t) * e
      const be = (C.beta[k] + (C.beta[k + 1] - C.beta[k]) * t) * e
      const c = Math.cos(be), s = Math.sin(be), ux = S.ux[j], uy = S.uy[j]
      const lx = dx + ux * c - uy * s - ux, ly = dy + ux * s + uy * c - uy
      const cr = Math.cos(C.rho), sr = Math.sin(C.rho)  // the root's frame is turned with the head / torso
      ox += S.w[j] * (lx * cr - ly * sr); oy += S.w[j] * (lx * sr + ly * cr)
    }
    o[0] = ox; o[1] = oy
  }

  /** where a chain's root is in the world and how far its frame is turned (rad), into o: [x, y, rho] */
  private chainRoot(def: ChainDef, P: Params, nb: [number, number], o: number[]) {
    const [rx, ry] = def.points[0], A = this.model.anchors
    if (def.attach === 'body') {
      const b: [number, number] = [0, 0]
      this.bodyOffset(rx, ry, P, b)
      o[0] = rx + b[0]; o[1] = ry + b[1]
      // the torso's lean there, as bodyOffset turns it (a full-body model: the waist's and the ankles' turns)
      o[2] = this.fb ? this.fbTurn(ry) : (this.body.roll * Math.PI) / 180 * smooth(A.bottom_y, A.neck_y, ry)
    } else {
      const h: [number, number] = [0, 0]
      this.headXform(rx, ry, def.depth ?? 0, P, h)
      o[0] = h[0] + nb[0]; o[1] = h[1] + nb[1]
      o[2] = (P.angleZ * Math.PI) / 180 * this.rig.roll * this.tuning.turn
    }
  }

  /** how opaque an expression patch (or its brows) is drawn */
  private exprAlpha(d: LayerDef) {
    return patchAlpha(d.param === 'smile' || !d.param ? this.exprOf('smile') : this.exprOf(d.param))
  }
  /** how opaque a smile patch's own eyes are drawn (its eyeZone), `a` the rest of it (exprAlpha); a patch without: a */
  private eyesAlpha(L: GLLayer, a: number) {
    return L.eyeZone ? smileEyesAlpha(this.smileEyesDrawn, a) : a
  }
  /** an expression's weight as set (the smile as shown), or the touch reaction's where it shows more of it */
  private exprOf(param: string) {
    const v = param === 'smile' ? this.smileShown : this.expr[param] ?? 0
    let w = v
    for (const f of this.reactFaces) if (f.id === param && f.shown > w) w = f.shown
    return w
  }

  /** the loaded model's toggle slots (labels by language, no label picked) */
  get toggles(): Omit<ToggleInfo, 'label'>[] { return this.toggleStore.list() }
  /** which slots are on (id: on) */
  get toggleState(): Record<string, boolean> { return this.toggleStore.state() }
  /** switch slots on and off (the offs first; one on in a group turns the others off), fading unless immediate */
  setToggles(patch: Record<string, boolean>, immediate = false): void { this.toggleStore.setMany(patch, immediate) }

  /** current brow style (transparency over bangs & 3-point curve), or null when default */
  get browStyle(): BrowStyle | null {
    return this._browStyle ? { ...this._browStyle, ...(this._browStyle.curve ? { curve: [...this._browStyle.curve] as [number, number, number] } : {}) } : null
  }
  /** live-update brow transparency / 3-point curve (null resets to default) */
  setBrowStyle(style: BrowStyle | null) { this._browStyle = sanitizeBrowStyle(style) }
  /** whether the loaded model has anchors.brow_lines (required for 3-point curved brow shaping) */
  get hasBrowLines(): boolean { return !!this.model?.anchors?.brow_lines?.some(Boolean) }

  /** how far the toggles and expressions show a layer (toggle, toggle_show, show, hide), whatever its role: 1 without them */
  private moodAlpha(d: LayerDef) {
    return d.show || d.hide || d.toggle || d.toggle_show ? this.toggleStore.layerAlpha(d, (id) => this.exprOf(id)) : 1
  }

  /** how open an eye is drawn: its parameter, or on an open_shut model (profile.eyelids) wide open or shut. Every
   *  read of an eye's openness for drawing goes through here, after any squint, so blink, idle, look, smile and face
   *  tracking all draw one or the other */
  private drawnOpen(open: number) { return this.openShut ? (open < OPEN_SHUT_BELOW ? 0 : 1) : open }

  /** whether render() will draw the layer this frame (deform() skips the rest) */
  private shown(L: GLLayer) {
    const d = L.def, role = d.role || ''
    if (this.hidden.has(d.id)) return false
    if (d.group === 'body' ? this.bodyHidden : this.headHidden) return false
    if (this.moodAlpha(d) <= 0.01) return false
    if (role === 'expr') { const a = this.exprAlpha(d); return Math.max(a, this.eyesAlpha(L, a)) > 0.01 }
    if (role === 'expr_brows') return this.exprAlpha(d) > 0.01
    if (role.startsWith('lid_')) return 1 - smooth(0.05, 0.35, this.drawnOpen(role === 'lid_L' ? this.params.eyeLOpen : this.params.eyeROpen)) > 0.01
    if (role === 'blush') {
      let a = 0
      for (const [k, v] of Object.entries(d.blush || {})) a += v * this.exprOf(k)
      return a > 0.01
    }
    return true
  }

  /** every chain one step: verlet rope pulled toward its drawn shape (counter-turned by the tilt as far as it hangs,
   *  bent by expressions, swayed by wind), thrown by its root's acceleration, its segments kept at length */
  private stepChains(dt: number) {
    if (!this.chainRuns.length || dt <= 0) return
    const P = this.params, A = this.model.anchors
    const nb: [number, number] = [0, 0]
    this.bodyOffset(A.head.cx, A.neck_y, P, nb)
    const g = this.physicsScale * (this.tuning.hairBack ?? this.tuning.hair), r = [0, 0, 0]  // long hair, pendants
    for (const C of this.chainRuns) {
      const d = C.def, R = C.R, p = C.p, q = C.q, m = R.length / 2
      this.chainRoot(d, P, nb, r)
      if (!C.started) { C.W = [r[0], r[1]]; C.V = [0, 0]; C.acc = [0, 0]; C.started = true }
      const vx = (r[0] - C.W[0]) / dt, vy = (r[1] - C.W[1]) / dt
      const ax = (vx - C.V[0]) / dt, ay = (vy - C.V[1]) / dt
      C.W = [r[0], r[1]]; C.V = [vx, vy]; C.rho = r[2]
      const ks = Math.min(1, dt * 30)  // one frame's jitter in the root is not a throw
      C.acc[0] += (ax - C.acc[0]) * ks; C.acc[1] += (ay - C.acc[1]) * ks
      const cr = Math.cos(-C.rho), sr = Math.sin(-C.rho)
      const lax = C.acc[0] * cr - C.acc[1] * sr, lay = C.acc[0] * sr + C.acc[1] * cr
      let bias = 0
      for (const [k, v] of Object.entries(d.bias || {})) bias += v * this.exprOf(k)
      const turn = -C.rho * d.hang + (bias * Math.PI) / 180, ct = Math.cos(turn), st = Math.sin(turn)
      const f = d.freq ?? 0.5, wt = 2 * Math.PI * f * this.time + C.phase
      const wind = d.wind * g * this.rig.wind * (Math.sin(wt) + 0.4 * Math.sin(1.7 * wt + 2 * C.phase))
      const damp = Math.max(0, 1 - d.damp * dt)
      for (let j = 1; j < m; j++) {
        const s = C.s[j], k = d.k[0] + (d.k[1] - d.k[0]) * s
        const tx = R[2 * j] - R[0], ty = R[2 * j + 1] - R[1]
        const gx = R[0] + tx * ct - ty * st + wind * s, gy = R[1] + tx * st + ty * ct
        const fx = k * (gx - p[2 * j]) - d.drive * g * lax, fy = k * (gy - p[2 * j + 1]) - d.drive * g * lay
        const nx = p[2 * j] + (p[2 * j] - q[2 * j]) * damp + fx * dt * dt
        const ny = p[2 * j + 1] + (p[2 * j + 1] - q[2 * j + 1]) * damp + fy * dt * dt
        q[2 * j] = p[2 * j]; q[2 * j + 1] = p[2 * j + 1]; p[2 * j] = nx; p[2 * j + 1] = ny
      }
      // segments keep their length, root pinned; no joint wanders further than limit
      const lim = d.limit ?? Infinity
      for (let j = 1; j < m; j++) {
        const dx = p[2 * j] - p[2 * j - 2], dy = p[2 * j + 1] - p[2 * j - 1], l = Math.hypot(dx, dy) || 1
        p[2 * j] = p[2 * j - 2] + (dx / l) * C.len[j]; p[2 * j + 1] = p[2 * j - 1] + (dy / l) * C.len[j]
        const ex = p[2 * j] - R[2 * j], ey = p[2 * j + 1] - R[2 * j + 1], e = Math.hypot(ex, ey)
        if (e > lim) { p[2 * j] = R[2 * j] + (ex * lim) / e; p[2 * j + 1] = R[2 * j + 1] + (ey * lim) / e }
      }
      let mv = 0
      for (let j = 0; j < m; j++) {
        C.disp[2 * j] = p[2 * j] - R[2 * j]; C.disp[2 * j + 1] = p[2 * j + 1] - R[2 * j + 1]
        mv = Math.max(mv, Math.abs(C.disp[2 * j]), Math.abs(C.disp[2 * j + 1]))
      }
      C.moving = mv > 1e-3
      // how far each segment turned, then per joint; the root joint does not turn (what lies round and before the
      // root stays put, so the layer cannot tear there)
      const al: number[] = []
      for (let k = 0; k < m - 1; k++) {
        const rx = R[2 * k + 2] - R[2 * k], ry = R[2 * k + 3] - R[2 * k + 1], cx = p[2 * k + 2] - p[2 * k], cy = p[2 * k + 3] - p[2 * k + 1]
        al.push(Math.atan2(rx * cy - ry * cx, rx * cx + ry * cy))
      }
      C.beta[0] = 0
      for (let j = 1; j < m - 1; j++) C.beta[j] = 0.5 * (al[j - 1] + al[j])
      C.beta[m - 1] = al[m - 2]
    }
  }

  // ---------------------------------------------------------------- rig
  /** the head's turn, nod and roll as sines and cosines: the same for every vertex of a frame, so worked out once per
   *  pose (it was six trig calls per vertex, the biggest part of a frame) */
  private hxC = { ax: NaN, ay: NaN, az: NaN, t: NaN, n: NaN, ry: NaN, rp: NaN, rr: NaN, pe: NaN, cy: 1, sy: 0, cp: 1, sp: 0, cr: 1, sr: 0 }
  private headTrig(P: Params) {
    const c = this.hxC, R = this.rig, tt = this.tuning.turn, nd = this.tuning.nod ?? 1, pe = R.pitch_ease ?? 0.25
    if (c.ax !== P.angleX || c.ay !== P.angleY || c.az !== P.angleZ || c.t !== tt || c.n !== nd || c.ry !== R.yaw ||
      c.rp !== R.pitch || c.rr !== R.roll || c.pe !== pe) {
      // up / down eases off toward the ends of the range (a full nod turns 25% less, small nods the same): live
      // tracking reaches ±30 on every big nod, and that is where the bangs slide furthest over the face
      const py = P.angleY / 30
      const yaw = (P.angleX / 30) * R.yaw * tt, pitch = py * (1 - pe * py * py) * R.pitch * tt * nd
      const roll = (P.angleZ * Math.PI) / 180 * R.roll * tt
      Object.assign(c, { ax: P.angleX, ay: P.angleY, az: P.angleZ, t: tt, n: nd, ry: R.yaw, rp: R.pitch, rr: R.roll, pe,
        cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch), cr: Math.cos(roll), sr: Math.sin(roll) })
    }
    return c
  }

  private headXform(x: number, y: number, depth: number, P: Params, out: [number, number]) {
    const h = this.model.anchors.head
    const u = (x - h.cx) / h.rx, v = (y - h.cy) / h.ry
    const R = this.rig
    const q = R.bulge_shape ?? 1  // q = 1: the paraboloid, the same float operations as before the field
    const E = R.bulge_extent  // the head's volume past the skull ellipse: u, v as shares of it
    let ex = E ? E[0] : 1
    if (E && E.length > 3 && v > 0) {
      const t = Math.min(1, v / (E[2] * (E[4] ?? 1)))
      ex += (E[3]! - E[0]) * t * t * (3 - 2 * t)
    }
    const bu = E ? u / ex : u, bv = E ? v / (v < 0 ? E[1] : E[2]) : v
    const bulge = R.bulge * Math.max(0, q === 1 ? 1 - bu * bu - bv * bv : 1 - Math.pow(bu * bu + bv * bv, q))
    const relief = this.fx.relief
    const { cy, sy, cp, sp, cr, sr } = this.headTrig(P)
    const turnAmt = Math.hypot(sy, sp)
    const dz = relief > 0 && turnAmt > 1e-4 ? facialReliefZ(u, v, relief, sy) : 0
    const z = bulge + depth + dz
    let u2 = u * cy + z * sy
    const z2 = -u * sy + z * cy
    let v2 = v * cp - z2 * sp
    // Cheek/jaw contour 3D perspective taper strictly inside the skull/jaw silhouette (never pulls distant rigid twin-tail roots!)
    if (relief > 0 && Math.abs(sy) > 1e-4) {
      const headMask = 1 - smooth(0.95, 1.25, Math.hypot(u, v))
      const jawOuter = Math.max(smooth(0.56, 0.94, Math.abs(u)), smooth(0.18, 0.62, v)) * headMask
      if (jawOuter > 0) {
        const kP = 0.16 * jawOuter * relief
        const zYaw = Math.max(-0.45, Math.min(0.45, -u * sy))
        const pScale = 1 / Math.max(0.88, 1 - kP * zYaw)
        u2 *= pScale
        v2 *= 1 + 0.14 * (pScale - 1)
      }
    }
    const dr = R.drift
    u2 += (dr ? dr[0] : 0.12) * sy; v2 -= (dr ? dr[1] : 0.08) * sp // whole head drifts a little toward the turn
    let X = h.cx + u2 * h.rx, Y = h.cy + v2 * h.ry
    const nx = h.cx, ny = this.model.anchors.neck_y
    const dx = X - nx, dy = Y - ny
    X = nx + dx * cr - dy * sr; Y = ny + dx * sr + dy * cr
    out[0] = X; out[1] = Y
  }

  /** rigid torso motion at (x, y): breathing, turn-follow, lean; plus the chest bump when `bust`. A full-body model
   *  (anchors.body) moves by fullBodyOffset instead */
  private bodyOffset(x: number, y: number, P: Params, out: [number, number], bust = true) {
    if (this.fb) { this.fullBodyOffset(x, y, P, out, bust); return }
    const A = this.model.anchors, h = A.head, B = this.rig.body
    const t = smooth(A.bottom_y, A.neck_y, y) // 0 at the bottom edge, 1 at the neck
    const fw = A.face[2] - A.face[0]
    const br = P.breath * this.tuning.breath * this.rig.breath * B.breath
    // breathing: shoulders rise, the chest widens a little
    let dx = (x - h.cx) * 0.01 * br * t
    let dy = -br * 0.024 * h.ry * Math.pow(t, 1.3)
    // turn-follow: the upper torso slides toward the turn, the far side compresses & subtly recedes (3D shoulder twist!)
    const yaw = this.body.yaw / 30
    const bw = 1.4 * fw
    const u = Math.max(-1.6, Math.min(1.6, (x - h.cx) / bw))
    const twistGain = this.fx.twist
    dx += yaw * bw * 0.16 * Math.pow(t, 1.2) * (1 - 0.18 * u * u) + yaw * (x - h.cx) * (-0.04 - 0.055 * twistGain) * Math.sign(u) * t
    if (twistGain > 0 && yaw !== 0) dy += shoulderTwistDy(u, t, yaw, h.ry, twistGain)
    // lean: rotate the upper body about a pivot below the hips
    const a = (this.body.roll * Math.PI / 180) * t
    if (a !== 0) {
      const px = h.cx, py = A.bottom_y + 0.4 * (A.bottom_y - A.neck_y)
      const rx = x - px, ry = y - py, c = Math.cos(a), s = Math.sin(a)
      dx += rx * (c - 1) - ry * s; dy += rx * s + ry * (c - 1)
    }
    const C = A.chest
    if (C && bust) {
      const ux = (x - C.cx) / C.rx, uy = (y - C.cy) / C.ry, d = Math.sqrt(ux * ux + uy * uy)  // per vertex: hypot allocates
      const w = 1 - smooth(0.2, 1.15, d)
      if (w > 0) {
        dy -= br * 0.012 * h.ry * w * (0.4 + B.bust) // the chest lifts more than the shoulders when breathing in
        dx += this.bust.x * w; dy += this.bust.y * w
      }
    }
    out[0] = dx; out[1] = dy
  }

  /** the upper body's own motion at (x, y) on a full-body model, `t` of the way from the hips (0) to the neck (1):
   *  breathing and the turn-follow slide as bodyOffset has them (the slide FB_GAIN of it), and the waist's turn about
   *  the hips' midpoint by its weight `w` there (0 below the waist band, 1 above it: the upper body turns as one piece
   *  and stays straight) */
  private upperOffset(x: number, y: number, t: number, w: number, P: Params, out: [number, number], bust: boolean, v = this.fbPose()) {
    const A = this.model.anchors, h = A.head, B = this.rig.body, fb = this.fb!
    const br = P.breath * this.tuning.breath * this.rig.breath * B.breath
    let dx = (x - h.cx) * 0.01 * br * t
    let dy = -br * 0.024 * h.ry * Math.pow(t, 1.3)
    const yaw = (this.body.yaw / 30) * FB_GAIN
    const bw = 1.4 * fb.fw
    const u = Math.max(-1.6, Math.min(1.6, (x - h.cx) / bw))
    const twistGain = this.fx.twist
    if (twistGain > 0 && yaw !== 0 && t > 0) {
      const tw: [number, number] = [0, 0]
      fullBodyTorsoTwist(u, t, yaw, bw, h.ry, twistGain, tw)
      dx += tw[0]; dy += tw[1]
    } else {
      dx += yaw * bw * 0.16 * Math.pow(t, 1.2) * (1 - 0.18 * u * u) + yaw * (x - h.cx) * -0.04 * Math.sign(u) * t
    }
    if (v.aw !== 0 && w > 0) {
      const rx = x - fb.hx, ry = y - fb.hy
      dx += (rx * (v.cw - 1) - ry * v.sw) * w; dy += (rx * v.sw + ry * (v.cw - 1)) * w
    }
    const C = A.chest
    if (C && bust) {
      const ux = (x - C.cx) / C.rx, uy = (y - C.cy) / C.ry, d = Math.sqrt(ux * ux + uy * uy)
      const wc = 1 - smooth(0.2, 1.15, d)
      if (wc > 0) {
        dy -= br * 0.012 * h.ry * wc * (0.4 + B.bust)
        dx += this.bust.x * wc; dy += this.bust.y * wc
      }
    }
    out[0] = dx; out[1] = dy
  }

  /** a full-body model's weight of the waist's turn (and the talking dip) at height y: 0 below the waist band, 1 above */
  private fbWaist(y: number) {
    const fb = this.fb!
    return smooth(fb.hy + FB_WAIST * fb.fw, fb.hy - FB_WAIST * fb.fw, y)
  }

  /** ... and of the sway from the ankles: 0 at the ankles and below (the feet stay), 1 above the ankle band */
  private fbAnkle(y: number) {
    const fb = this.fb!
    return smooth(fb.ankleY - FB_ANKLE_BAND[0] * fb.fw, fb.ankleY - FB_ANKLE_BAND[1] * fb.fw, y)
  }

  /** how far a full-body model's body is turned at height y (rad): the waist's turn and the ankles' by their weights */
  private fbTurn(y: number) {
    const v = this.fbPose()
    return v.aw * this.fbWaist(y) + v.aa * this.fbAnkle(y)
  }

  /** a full-body model's pose (model px, rad), worked out again only when what it is made of changed: the lean
   *  (body.roll, FB_GAIN of it) split into the waist's turn (1 - FB_ANKLE, less the shoulders' answer to the hips'
   *  tilt) and the ankles' (FB_ANKLE), the webcam's sideways move added to the ankles' as the angle that moves the neck
   *  by move.x frame widths (at most about FB_CAM_SWAY), the hips' shift, the crouch and the dip */
  private fbPose() {
    const v = this.pv, m = this.fbm
    if (v.roll === this.body.roll && v.yaw === this.body.yaw && v.cr === this.crouch && v.dp === this.dip && v.mx === this.move.x && v.hs === m.hs
      && v.tilt === m.tilt) return v
    const fb = this.fb!, A = this.model.anchors
    const lean = (this.body.roll * FB_GAIN * Math.PI) / 180, lim = (FB_CAM_SWAY * Math.PI) / 180
    // a soft limit: a hard one stopped the sway dead at 3 degrees while the head still turned
    const cam = lim * Math.tanh(Math.atan2(this.move.x * fb.uw, Math.max(1, fb.ankleY - A.neck_y)) / lim)
    const fbWave = this.fx.waist
    // Coordinated contrapposto waist lean on yaw turns (strictly 0 when body.yaw === 0; feet stay 0.000 px locked!)
    const yawLean = (this.body.yaw / 30) * 0.042 * fbWave
    const aw = lean * (1 - FB_ANKLE) - FB_SHOULDER_ANSWER * m.tilt + yawLean, aa = lean * FB_ANKLE + cam
    v.roll = this.body.roll; v.yaw = this.body.yaw; v.cr = this.crouch; v.dp = this.dip; v.mx = this.move.x; v.hs = m.hs; v.tilt = m.tilt
    v.aw = aw; v.cw = Math.cos(aw); v.sw = Math.sin(aw); v.aa = aa; v.ca = Math.cos(aa); v.sa = Math.sin(aa)
    v.x = m.hs; v.y = -this.crouch * fb.uh; v.dip = -this.dip * fb.uh
    return v
  }

  /** a full-body model's body motion at (x, y), the waist's part first, then the ankles':
   *  - the upper body's own motion (upperOffset: breathing and the turn-follow from the hips up, the waist's turn as one
   *    piece above the waist band);
   *  - the legs take the hips' shift and the crouch by a weight going straight from 1 at the hips to 0 at the ankles, so
   *    a leg stays a straight line and the feet stay; the talking dip moves only what is above the waist band;
   *  - body layers: the hips' tilt and the hem (partsOffset);
   *  - then everything above the ankle band turns about the ankles' midpoint (the legs lean as straight lines).
   *  Arms go by height: a hand hanging beside the thigh moves with the thigh */
  private fullBodyOffset(x: number, y: number, P: Params, out: [number, number], bust: boolean) {
    const fb = this.fb!, A = this.model.anchors
    const t = smooth(fb.hy, A.neck_y, y), w = this.fbWaist(y), v = this.fbPose()
    this.upperOffset(x, y, t, w, P, out, bust, v)
    if (v.x !== 0 || v.y !== 0) {
      const wl = Math.min(1, Math.max(0, (fb.ankleY - y) / (fb.ankleY - fb.hy)))
      out[0] += v.x * wl; out[1] += v.y * wl
    }
    if (v.dip !== 0) out[1] += v.dip * w
    if (this.fbParts) this.partsOffset(x, y, out)
    if (v.aa !== 0) {
      const wa = this.fbAnkle(y)
      if (wa > 0) {
        // the turn's rise and fall (X sin) builds up from the ankle band's top to the hips: in one go within the band a
        // wide stance had one shin stretched and the other pressed by up to 15 %
        const X = x + out[0] - fb.ax, Y = y + out[1] - fb.ay, top = fb.ankleY - FB_ANKLE_BAND[1] * fb.fw
        const wl = Math.min(1, Math.max(0, (top - y) / Math.max(1, top - fb.hy)))
        out[0] += (X * (v.ca - 1) - Y * v.sa) * wa; out[1] += (X * v.sa * wl + Y * (v.ca - 1)) * wa
      }
    }
  }

  /** what a full-body model's body layers take on top: the hips' tilt (its own band at the hips, and down the legs) and
   *  the hem (from a little above the hips, most at the hem line, gone a little below it), with a slow breath across
   *  its width */
  private partsOffset(x: number, y: number, out: [number, number]) {
    const fb = this.fb!, m = this.fbm, B = this.model.anchors.body!, fw = fb.fw
    if (m.tilt !== 0) {
      const below = Math.min(1, Math.max(0, (fb.ankleY - y) / Math.max(1, fb.ankleY - fb.hy)))
      const band = y < fb.hy ? smooth(fb.hy - 1.3 * fw, fb.hy - 0.2 * fw, y) : below
      out[1] += m.tanTilt * (x - fb.hx) * band
    }
    const wave = this.fx.hem
    if (wave > 0) {
      if (this.fbHemMode !== 'none') {
        fullBodyHemWave(
          x, y, fb, B, m.hem, m.hemV, m.breath, this.body.yaw, this.time,
          this.physicsScale, wave, out, this.fbHemMode === 'split', this.fbSkirtTop,
        )
      }
      return
    }
    // full_body_wave off: the hem as before it, a skirt layer or not
    const top = fb.hy - 0.4 * fw
    if (B.hem_y != null && y > top) {
      const hem = B.hem_y
      const g = y <= hem ? Math.pow(Math.min(1, Math.max(0, (y - top) / Math.max(1, hem - top))), 1.6) : 1 - smooth(hem, hem + 0.45 * fw, y)
      if (g > 0) {
        const hx0 = B.hem_x ? (B.hem_x[0] + B.hem_x[1]) / 2 : fb.hx
        out[0] += (m.hem + (x - hx0) * 0.012 * m.breath) * g
      }
    }
  }

  /** a full-body model's springs, one sub-step: the hips follow the upper body and shift their weight a little by
   *  themselves; when a dedicated skirt layer exists, the hem responds richly to waist/yaw inertia without touching legs,
   *  otherwise stays strictly within the stock straight-leg envelope. physicsScale scales all of it (0: they rest) */
  private stepFb(dt: number) {
    const fb = this.fb!, m = this.fbm, t = this.time, A = this.model.anchors, fw = fb.fw, k = this.physicsScale
    const v = this.fbPose()
    // a skirt layer of its own drapes only with full_body_wave: off, the hem springs as before it
    const split = this.hasSplitSkirt && this.fx.hem > 0
    const fbWave = split ? this.fx.hem : 0
    const slide = (this.body.yaw / 30) * FB_GAIN * 1.4 * fw * 0.16, leanMove = Math.sin(v.aw) * (fb.hy - A.neck_y)
    const idle = FB_HIP_IDLE * fw * (Math.sin((t * 2 * Math.PI) / 8.6) * 0.75 + Math.sin((t * 2 * Math.PI) / 3.9 + 1.1) * 0.25)
    const target = k * (FB_HIP_SLIDE * slide - FB_HIP_BACK * leanMove + this.fbIdle * idle)
    m.hv += (-FB_HIP_K * (m.hs - target) - FB_HIP_C * m.hv) * dt
    m.hs += m.hv * dt
    m.tilt = -FB_HIP_TILT * Math.max(-1.2, Math.min(1.2, m.hs / (FB_HIP_REACH * fw)))
    m.tanTilt = Math.tan(m.tilt)
    if (this.model.anchors.body!.hem_y == null) return
    m.breath = Math.sin(t * 1.7) * k  // the hem's slow breath across its width (partsOffset)
    if (split) {
      const waistDrive = (fb.hy - A.neck_y) * Math.sin(v.aw) * 0.12 * fbWave
      const yawDrive = slide * 0.32 * fbWave
      const push = -k * FB_HEM_LAG * (1 + 0.12 * fbWave) * (m.hs + (fb.ankleY - fb.hy) * Math.sin(v.aa) * 0.45 + waistDrive + yawDrive)
      const wind = k * FB_HEM_WIND * (1 + 0.10 * fbWave) * fw * (Math.sin(t * 1.25) + 0.45 * Math.sin(t * 2.7 + 0.6))
      const hemLim = FB_HEM_MAX * 0.72 * fw
      m.hemV += (-FB_HEM_K * 1.15 * (m.hem - push - wind) - FB_HEM_C * 1.25 * m.hemV - m.hv * 0.18 * fbWave) * dt
      m.hem = Math.max(-hemLim, Math.min(hemLim, m.hem + m.hemV * dt))
    } else {
      const push = -k * FB_HEM_LAG * (m.hs + (fb.ankleY - fb.hy) * Math.sin(v.aa) * 0.6)
      const wind = k * FB_HEM_WIND * fw * (Math.sin(t * 1.3) + 0.5 * Math.sin(t * 2.9 + 0.6))
      m.hemV += (-FB_HEM_K * (m.hem - push - wind) - FB_HEM_C * m.hemV) * dt
      m.hem = Math.max(-FB_HEM_MAX * fw, Math.min(FB_HEM_MAX * fw, m.hem + m.hemV * dt))
    }
  }

  /** torso lags the head; the chest spring lags the torso (only when the rig asks for it) */
  private stepBody(dt: number) {
    const P = this.params, B = this.rig.body
    const tt = this.tuning.turn
    const ty = P.bodyX + P.angleX * B.yaw * tt, tr = P.bodyZ + P.angleZ * B.roll * tt
    const k = Math.min(1, dt * 5)
    this.body.yaw += (ty - this.body.yaw) * k
    this.body.roll += (tr - this.body.roll) * k
    const C = this.model.anchors.chest
    if (!C || B.bust <= 0) { this.bust.x = this.bust.y = 0; return }
    const o: [number, number] = [0, 0]
    this.bodyOffset(C.cx, C.cy, P, o, false)
    const inv = 1 / Math.max(dt, 1e-4)
    const ax = (o[0] - this.bust.px) * inv, ay = (o[1] - this.bust.py) * inv // chest anchor velocity
    this.bust.px = o[0]; this.bust.py = o[1]
    const s = B.bust * this.physicsScale
    const K = 70, D = 7 // ~1.3 Hz, a few soft overshoots
    this.bust.vx += (-K * this.bust.x - D * this.bust.vx - ax * 3.2 * s) * dt
    this.bust.vy += (-K * this.bust.y - D * this.bust.vy - ay * 4.2 * s) * dt
    this.bust.x += this.bust.vx * dt; this.bust.y += this.bust.vy * dt
    const lim = 0.035 * this.model.anchors.head.ry * (0.5 + s)
    this.bust.x = Math.max(-lim, Math.min(lim, this.bust.x)); this.bust.y = Math.max(-lim, Math.min(lim, this.bust.y))
  }

  /** automatic movement (the player's drivers and actions): the webcam's sideways move `x` and distance `s`, a talking bob `talkHop`
   *  (<= 0), an action's move `actY` (a hop: a crouch, then a flight) and the webcam's lean `camY`, as shares of the view
   *  (y up). A half-body model moves the picture by their sum, as `move` always has. A full-body model (anchors.body)
   *  keeps its feet on the ground line: the sideways move sways it from the ankles (fbPose; render() does not slide
   *  it), a hop's crouch and the webcam's lean down (at most CROUCH_CAM) crouch it, the talking bob dips only the upper
   *  body, only an action's flight lifts the whole figure, and a lean up is not followed (it would float). `actS`: the
   *  share of `s` an action asks for (approach, stepBack), which render() keeps from pushing the figure's top out of view */
  setMove(x: number, s: number, talkHop: number, actY: number, camY: number, actS = 1) {
    this.move.x = x; this.move.s = s; this.actS = actS
    if (!this.fb) { this.move.y = talkHop + actY + camY; this.crouch = 0; this.dip = 0; return }
    this.move.y = Math.max(0, actY)
    this.crouch = Math.min(0, actY) + Math.max(-CROUCH_CAM, Math.min(0, camY))
    this.dip = Math.min(0, talkHop)
  }

  /** closed mouth, no hold pending (a new model, a test starting a clip) */
  resetMouth() {
    this.mouthFrame = 0; this.mouthAmp = 0; this.mouthShape = ''; this.mouthHeld = 1
    this.mouthW = this.frameKind.map((_, i) => (i === 0 ? 1 : 0))
  }

  private stepMouth(dt: number) {
    const m = Math.min(1, Math.max(0, this.params.mouthOpen)), v = Math.min(1, Math.max(-1, this.params.vowel || 0))
    const [t1, t2] = MOUTH_AT, h = MOUTH_HYST
    this.mouthHeld += dt
    // loudness: closed / half / open, each step from the level shown
    let a = this.mouthAmp
    if (a === 0 && m > t1 + h) a = m > t2 + h ? 2 : 1
    else if (a === 1 && (m < t1 - h || m > t2 + h)) a = m < t1 - h ? 0 : 2
    else if (a === 2 && m < t2 - h) a = m < t1 - h ? 0 : 1
    // vowel: an open mouth (half or more) takes the round / wide frame while the cue holds past VOWEL_IN; a model
    // without them talks with the three loudness frames as before
    let s = this.mouthShape
    if (!s || (s === 'round' ? v > -VOWEL_OUT : v < VOWEL_OUT)) s = v < -VOWEL_IN ? 'round' : v > VOWEL_IN ? 'wide' : ''
    let want = a > 0 && s && this.vis[s] !== undefined ? this.vis[s]! : a
    // a picture drawn with its mouth open (a fanged grin) keeps it at rest, frame 0, and closes it between syllables
    // while talking; with only frame 0 it never closed its mouth while talking
    if (want === 0 && this.talkLeft > 0 && this.vis.shut !== undefined) want = this.vis.shut
    if (want === this.mouthFrame) { this.mouthAmp = a; this.mouthShape = s }
    else if (this.mouthHeld >= MOUTH_HOLD) { this.mouthFrame = want; this.mouthAmp = a; this.mouthShape = s; this.mouthHeld = 0 }
    const f = this.mouthFrame
    this.talkLeft = f > 0 && f !== this.vis.shut ? TALK_LATCH : Math.max(0, this.talkLeft - dt)
    const k = Math.min(1, dt * 28)
    for (let i = 0; i < this.mouthW.length; i++) this.mouthW[i] += ((i === f ? 1 : 0) - this.mouthW[i]) * k
  }

  /** how far frame `i` is along with mouthOpen `m` (0..1): within a frame the opening keeps moving a little */
  private frameEase(i: number, m: number) {
    const [t1, t2] = MOUTH_AT, kind = this.frameKind[i]
    return kind === 'half' ? smooth(t1, t2, m) : kind === 'open' ? smooth(t2, 1, m) : smooth(t1, 1, m)
  }

  /** the long hair's swing one step: its pivot halfway between the hair's root on the head and the neck on the torso. Strength =
   *  tuning.hairBack (or hair) x tuning.hairSway (1 by default): 0 keeps every frame as before */
  private stepSway(dt: number) {
    const P = this.params, A = this.model.anchors
    const s = this.physicsScale * (this.tuning.hairBack ?? this.tuning.hair) * (this.tuning.hairSway ?? 1)
    const hp: [number, number] = [0, 0], bp: [number, number] = [0, 0]
    this.headXform(A.head.cx, A.hair_root_y, 0, P, hp)
    this.bodyOffset(A.head.cx, A.neck_y, P, bp)
    stepSway(this.sway, 0.5 * hp[0] + 0.5 * (A.head.cx + bp[0]), dt, s, A.face[2] - A.face[0])
  }

  private stepPhysics(dt: number) {
    const P = this.params, A = this.model.anchors
    const ht: [number, number] = [0, 0]
    this.headXform(A.head.cx, A.hair_root_y, 0, P, ht)
    const inv = 1 / Math.max(dt, 1e-4)
    const vx = (ht[0] - this.lastHead.x) * inv, vy = (ht[1] - this.lastHead.y) * inv
    this.lastHead = { x: ht[0], y: ht[1], roll: P.angleZ }
    const D = this.rig.hair_drive, dv = this.drive
    if (D) {  // the pivot's acceleration, low-passed (~40 ms) so a tracked face's jitter does not shake the hair
      const fp: [number, number] = [0, 0]
      this.headXform(A.head.cx, A.head.cy, 0, P, fp)
      if (!dv.started) Object.assign(dv, { x: fp[0], y: fp[1], vx: 0, vy: 0, ax: 0, ay: 0, started: true })
      const ks = Math.min(1, dt * 25)
      const svx = dv.vx + ((fp[0] - dv.x) * inv - dv.vx) * ks, svy = dv.vy + ((fp[1] - dv.y) * inv - dv.vy) * ks
      dv.ax += ((svx - dv.vx) * inv - dv.ax) * ks; dv.ay += ((svy - dv.vy) * inv - dv.ay) * ks
      Object.assign(dv, { x: fp[0], y: fp[1], vx: svx, vy: svy })
    }
    // [k1, c1, gain, k2, c2]: roots stiffer than tips, bangs stiffer than long hair
    const R = this.rig
    const cfg = { front: R.hair.front, back: R.hair.back, side: R.hair.side } as Record<Group, number[]>
    const lim = A.head.ry * R.hair_limit
    for (const key of (R.hair.side ? ['front', 'back', 'side'] : ['front', 'back']) as Group[]) {
      const [k1, c1, g, k2, c2] = cfg[key]
      // the feel settings' two hair sliders: every hair vertex blends the two chains by one field of its position (place()'s
      // f), so two levels part smoothly across the bangs' edge instead of tearing a seam
      // the side hair goes with the bangs' slider: both frame the face at head height
      const s = this.physicsScale * ((key === 'back' ? this.tuning.hairBack : this.tuning.hairFront) ?? this.tuning.hair)
      const wind = key === 'side' ? Math.sin(this.time * 1.5 + 0.7) * 1.2 * s * R.wind
        : Math.sin(this.time * (key === 'front' ? 1.9 : 1.15)) * (key === 'front' ? 0.6 : 1.8) * s * R.wind
      const gravity = -P.angleZ * 0.2 * s
      const drive = D ? (key === 'front' ? D[0] : key === 'back' ? D[1] : D[2] ?? D[0]) : 0
      stepSpring2(this.chains[key], dt, k1, c1, g, k2, c2, CHAIN_THROW, vx, vy, dv.ax, dv.ay, drive, wind, gravity, s, lim)
    }
    // the hair wave's L/R springs and the eye jelly (dynamics.ts)
    stepHairField(this.hairField, dt, this.time, P, this.tuning, R.hair, D, R.wind, lim, this.physicsScale, this.fx.hairWave, vx, vy, dv.ax, dv.ay, !!this.fb)
    const eyesP = this.openShut ? { ...P, eyeLOpen: this.drawnOpen(P.eyeLOpen), eyeROpen: this.drawnOpen(P.eyeROpen) } : P
    stepEyeJellyPair(this.jelly, dt, eyesP, Math.max(40, A.face[2] - A.face[0]), vx, vy, this.physicsScale, this.fx.jelly)
    this.stepSway(dt)
  }

  /** one frame: time, physics, the mesh. `mesh` false keeps the physics going without moving the mesh (a puppet not
   *  drawn this frame: the multi-view player's drawn views, only one or two of which show at a time) */
  update(dt: number, mesh = true) {
    if (!this.model) return
    this.time += dt
    const P = this.params
    this.smileShown += (P.smile - this.smileShown) * Math.min(1, dt * 7)
    this.toggleStore.step(dt)
    this.stepMouth(dt)
    this.fx = effectsOf(this.tuning, this.model.profile?.id === 'mascot', this.keys.length > 0, this.physicsScale)
    this.lashSpring.trigger(dt, this.drawnOpen(P.eyeLOpen), this.drawnOpen(P.eyeROpen), this.lidCurveActive, this.fx.lash, this.physicsScale)
    // inputs never leave their range (webcam yaw can overshoot); the rig maps the range to a modest turn
    for (const k of ['angleX', 'angleY', 'angleZ'] as const) P[k] = Math.max(PARAM_RANGES[k][0], Math.min(PARAM_RANGES[k][1], P[k]))
    const steps = Math.max(1, Math.ceil(dt / (1 / 120))) // sub-step physics for stability
    this.fbParts = false
    // the soft parts: off (tuning.parts 0, or a kind's 0), at rest and not stepped; a model without any: none of it
    const S = this.soft, gains = S ? partsGains(this.tuning) : null, soft = S && partsOn(gains!) ? S : null
    if (S && dt > 0) S.frame(this.time, gains!.ear)
    if (S && !soft) S.reset()
    for (let i = 0; i < steps; i++) {
      const subDt = dt / steps, t = this.time - dt + (i + 1) * subDt
      this.stepBody(subDt); this.stepPhysics(subDt); this.stepChains(subDt)
      if (dt > 0) this.lashSpring.step(subDt)
      if (soft?.turns.length) this.stepSoft(subDt, t, gains!.ear)
      if (this.fb) this.stepFb(subDt)
      if (soft?.shifts.length) this.stepShift(subDt, t, gains!.cheek, gains!.mass)
    }
    if (S?.hasCheeks || this.reactFaces.length) this.stepReaction(dt, gains?.cheek ?? 0)
    else this.reactSmile = 0  // (one carried from a character with cheeks to one without goes with them)
    // the smile's own eyes, from the smile as this frame draws it (the touch reaction's included, stepped just above)
    const smileW = this.exprOf('smile')
    ;[this.smileEyes, this.smileEyesOn] = stepSmileEyes(this.smileEyes, this.smileEyesOn, smileW, dt)
    this.smileEyesDrawn = smileEyesShown(this.smileEyesDrawn, this.smileEyes, smileW, Math.max(P.smile, this.reactSmile), dt, this.smileEyesW)
    this.smileEyesW = smileW
    if (mesh) this.deform(gains)
  }

  /** every layer's vertices at the current params, springs and torso: into each layer's out */
  private deform(gains?: PartsGains | null) {
    const P = this.params, A = this.model.anchors
    this.fbParts = false
    const neckBody: [number, number] = [0, 0]
    this.bodyOffset(A.head.cx, A.neck_y, P, neckBody)
    const hp: [number, number] = [0, 0], bp: [number, number] = [0, 0]
    const [liftUp, liftDown] = browLimits(A, A.head.ry * this.rig.brow)
    const lift = (v: number) => (v > 0 ? Math.min(1, v) * liftUp : Math.max(-1, v) * liftDown)
    const hf = this.hairField, jelly = this.jelly
    const fx = this.fx
    const jellyOn = fx.jelly > 0
    const shineLive = fx.shine > 0
    const talkC = computeTalkCoupling(P, this.time, Math.max(40, A.face[3] - A.face[1]), this.physicsScale, fx.talk)
    const browLift = [
      lift(P.browLY) + (jellyOn ? Math.max(0, jelly.L.lo) * 0.45 * liftUp : 0) + talkC.browSpeechLift * liftUp,
      lift(P.browRY) + (jellyOn ? Math.max(0, jelly.R.lo) * 0.45 * liftUp : 0) + talkC.browSpeechLift * liftUp,
    ]
    // the jaw follows the frame shown (each frame was drawn with its own jaw drop), opening a little further with mouthOpen
    const mo = Math.min(1, Math.max(0, P.mouthOpen))
    let jawDrop = 0
    this.mouthW.forEach((w, i) => {
      if (w > 0 && this.frameJaw[i] > 0) jawDrop += w * this.frameJaw[i] * (this.frameKind[i] === 'half' ? 0.6 + 0.4 * this.frameEase(i, mo) : 0.75 + 0.25 * this.frameEase(i, mo))
    })
    // where the head, the body and the hair springs take the point (x, y) of a layer with these weights: into pt
    const pt: [number, number] = [0, 0]
    const swayX = this.kfOff ? 0 : this.sway.x
    const sideOn = !!this.rig.hair.side
    const hw = fx.hairWave
    const waveOn = hw > 0
    const sWaveF = waveOn ? this.physicsScale * (this.tuning.hairFront ?? this.tuning.hair) : 0
    const sWaveB = waveOn ? this.physicsScale * (this.tuning.hairBack ?? this.tuning.hair) : 0
    const hb = (this.hairBuf ??= new Float64Array(12))
    const place = (x: number, y: number, wh: number, dep: number, w1: number, w2: number, f: number) => {
      // a point that moves with the head alone takes nothing of the torso: no need to work it out
      if (wh < 1) this.bodyOffset(x, y, P, bp); else { bp[0] = 0; bp[1] = 0 }
      let X = x + bp[0], Y = y + bp[1]
      if (wh > 0) {
        this.headXform(x, y, dep, P, hp)
        X = X * (1 - wh) + (hp[0] + neckBody[0]) * wh
        Y = Y * (1 - wh) + (hp[1] + neckBody[1]) * wh
      }
      if (w1 > 0 || w2 > 0) {
        if (waveOn) {
          const u = (x - A.head.cx) / Math.max(1, A.head.rx)
          sampleHairLR(hf, u, this.time, hw, sWaveF, sWaveB, this.chains.front, sideOn ? this.chains.side : null, this.chains.back, hb)
          const sd = smooth(SIDE_AT[0], SIDE_AT[1], Math.abs(u)), ff = f * (1 - sd), fs = f * sd
          const c0x = hb[0] * ff + hb[4] * fs + hb[8] * (1 - f), c0y = hb[1] * ff + hb[5] * fs + hb[9] * (1 - f)
          const c1x = hb[2] * ff + hb[6] * fs + hb[10] * (1 - f), c1y = hb[3] * ff + hb[7] * fs + hb[11] * (1 - f)
          X += c0x * w1 + c1x * w2; Y += c0y * w1 + c1y * w2
        } else if (sideOn) {
          const b = this.chains.back, fr = this.chains.front, sc = this.chains.side
          const sd = smooth(SIDE_AT[0], SIDE_AT[1], Math.abs(x - A.head.cx) / A.head.rx), ff = f * (1 - sd), fs = f * sd
          const c0x = fr[0].x * ff + sc[0].x * fs + b[0].x * (1 - f), c0y = fr[0].y * ff + sc[0].y * fs + b[0].y * (1 - f)
          const c1x = fr[1].x * ff + sc[1].x * fs + b[1].x * (1 - f), c1y = fr[1].y * ff + sc[1].y * fs + b[1].y * (1 - f)
          X += c0x * w1 + c1x * w2; Y += c0y * w1 + c1y * w2
        } else {
          const b = this.chains.back, fr = this.chains.front
          const c0x = fr[0].x * f + b[0].x * (1 - f), c0y = fr[0].y * f + b[0].y * (1 - f)
          const c1x = fr[1].x * f + b[1].x * (1 - f), c1y = fr[1].y * f + b[1].y * (1 - f)
          X += c0x * w1 + c1x * w2; Y += c0y * w1 + c1y * w2
        }
      }
      pt[0] = X; pt[1] = Y
    }
    // keyform weights: 0 at rest, 1 at the key pose, on along the same side up to the end of the range (at most 2x)
    const so: [number, number] = [0, 0]
    const kw = this.kfOff ? [] : this.keyWeights ?? this.keys.map((k) => k.param === 'diag' ? 0 : Math.min(2, Math.max(0, (P[k.param] * k.scale) / k.value)))
    if (this.kfPair && !this.kfOff && !this.keyWeights) {
      // Hermite between 0 and the key (u = 1), its slope at 0 the mean of both sides' (the same speed through the
      // front, and exactly linear where the two keys mirror each other), linear past the key
      const u = kw.slice()
      for (let k = 0; k < u.length; k++) {
        const j = this.kfPair[k]
        if (j < 0 || u[k] <= 0 || u[k] >= 1) continue
        const t = u[k], h10 = t * t * t - 2 * t * t + t
        kw[k] = 3 * t * t - 2 * t * t * t + 0.5 * h10 + t * t * t - t * t
        kw[j] -= 0.5 * h10
      }
    }
    const roll = (P.angleZ * Math.PI) / 180 * this.rig.roll * this.tuning.turn
    const g = this.tuning.gaze, gz = typeof g === 'number' && g >= 0 && g < 1 ? g : 1  // the feel settings' eye movement; anything else is the full travel
    // rig.neck: how far the chin goes sideways from where the torso alone puts it (model px)
    let chinDx = 0
    if (this.rig.neck) {
      const cy = A.jaw?.chin ?? A.neck_y
      this.headXform(A.head.cx, cy, 0, P, hp); this.bodyOffset(A.head.cx, cy, P, bp)
      chinDx = hp[0] + neckBody[0] - (A.head.cx + bp[0])
    }
    // tuning.fringe: the bangs' depth, and the brows over them that move as the bangs do (alt), scaled where read
    const fringeB = fringeScale(this.bangsDepth, this.tuning.fringe)
    const holdK = hairRestOf(this.tuning)  // long hair resting on the body
    // soft parts: not while the keyforms are measured (the rig alone), nor when they are off or every one is at rest
    const softOn = !!this.soft && !this.kfOff && partsOn(gains ?? partsGains(this.tuning)) && !this.soft.still
    let softC = 1, softS = 0
    if (this.soft) {  // (a model without soft parts: none of it)
      softC = Math.cos(roll); softS = Math.sin(roll)
      if (!this.kfOff) this.softRoll = [softC, softS]
    }
    const browCurve = !this.kfOff ? this._browStyle?.curve : undefined
    const hasBrowCurve = !!browCurve && (browCurve[0] !== 0 || browCurve[1] !== 0 || browCurve[2] !== 0)
    const hasSplitSkirt = this.hasSplitSkirt && fx.hem > 0
    for (const L of this.layers) {
      const isSplitSkirt = L.def.role === 'skirt'
      this.fbParts = !!this.fb && L.def.group === 'body'
      this.fbHemMode = !this.fb || L.def.group !== 'body' ? 'none' : hasSplitSkirt ? (isSplitSkirt ? 'split' : 'none') : 'merged'
      this.fbSkirtTop = isSplitSkirt ? L.def.y + 0.08 * L.def.h : undefined
      // a layer not drawn this frame (an expression that is off, closed lashes on an open eye) is not moved either;
      // measuring keyforms needs every layer where the rig puts it
      if (!this.kfOff && !this.shown(L)) continue
      const d = L.def, r = L.rest, o = L.out
      const fringeL = d.group === 'hair_front' ? fringeScale(d.depth, this.tuning.fringe) : 1
      L.uploaded = false
      const n = r.length / 2
      const role = d.role || ''
      const eyeSide = role.endsWith('_L') ? 'L' : role.endsWith('_R') ? 'R' : ''
      const isEye = role.startsWith('eye_') || role.startsWith('iris_') || role.startsWith('shine_')
      const open = eyeSide === 'L' ? this.drawnOpen(P.eyeLOpen) : eyeSide === 'R' ? this.drawnOpen(P.eyeROpen) : 1
      const jEye = jellyOn && (eyeSide === 'L' || eyeSide === 'R') ? this.jelly[eyeSide] : null
      // Fade happy squint to 0 as the lid closes so rapid double-blinks always shut 100% tight;
      // upper-lid reopen bounce (lashOff / jEye.lo) applies strictly above the lid pivot (`y < py`) so lower lashes stay anchored!
      // (on an open_shut model the smile's squint leaves the open eye open: snapped again)
      const openEff = role.startsWith('eye_')
        ? this.drawnOpen(Math.min(1.06, Math.max(0, open - talkC.eyeHappySquint * smooth(0.25, 0.75, open))))
        : open
      const squash = 0.12 + 0.88 * openEff
      const iris = role.startsWith('iris_')
      const shine = role.startsWith('shine_')
      let ix = 0, iy = 0
      if (iris && d.range) {
        ix = P.eyeBallX * d.range[0] * gz + (jEye ? jEye.ix : 0)
        iy = -P.eyeBallY * d.range[1] * gz + (jEye ? jEye.iy : 0)
      }
      // highlights follow the gaze on a model with chains (as always), and on any model that turns on eye_shine,
      // with the eyes' jelly bounce on top when that is on
      if (shine && d.range && (shineLive || this.chained)) {
        ix = P.eyeBallX * d.range[0] * gz + (jEye ? jEye.sx : 0)
        iy = -P.eyeBallY * d.range[1] * gz + (jEye ? jEye.sy : 0)
      }
      // irisNasal: past its room toward the nose the inner edge stays put and the far edge travels on (at a
      // vertex the shift is nx + nk * its rest x); the eye's highlights go with it
      let nx = ix, nk = 0
      const nz = this.irisNasal && ix !== 0 ? this.nasal[eyeSide] : undefined
      if (nz && ix * nz.sign > nz.room) {
        const far = Math.min(ix * nz.sign, nz.room + (1 - this.irisNasalNarrow) * nz.w)
        nk = -(far - nz.room) / nz.w; nx = nz.sign * nz.room - nk * nz.inner
      }
      // irisLid: an iris with gaze travel drops a little (irisDrop of the way the squash moves its centre) and
      // squashes only below the line its patch squashes toward; above it the closing lid, the squashed whites, covers it.
      // shine_* layers on the same eye inherit the sibling iris's exact drop & lid-clip tracking so highlights stay locked
      // to the iris during half-blinks (at open = 1, 1 - squash = 0 -> Rest frame is bit-for-bit identical)
      const lidIris = iris && this.irisLid && !!d.pivot && !!d.range && (d.range[0] > 0 || d.range[1] > 0)
      const sib = shine ? L.irisRef : undefined, sibD = sib?.def
      const lidShine = shine && shineLive && this.irisLid && !!d.pivot && !!sibD && !!sibD.pivot && !!sibD.range && (sibD.range[0] > 0 || sibD.range[1] > 0)
      const lidTrack = lidIris || lidShine
      if (lidIris) iy += this.irisDrop * (1 - squash) * ((L.pivC ?? d.pivot![1]) - (d.y + d.h / 2))
      else if (lidShine) iy += this.irisDrop * (1 - squash) * ((sib!.pivC ?? sibD!.pivot![1]) - (sibD!.y + sibD!.h / 2))
      // how far it sits off its eye patch: a glance, jelly bounce, and the lid's travel over it
      const jSq = iris && jEye && d.range && (d.range[0] > 0 || d.range[1] > 0) ? jEye.sq : 0
      if (iris) L.soft = Math.min(1, Math.hypot(ix, iy) + Math.abs(jSq) * 12 + (lidIris ? (1 - squash) * d.h / 2 : 0))
      else if (shine && sib && shineLive) L.soft = Math.max(sib.soft, jEye ? Math.min(1, Math.hypot(jEye.sx, jEye.sy)) : 0)
      // eyelash end-of-blink damped overshoot on upper lid (y < py); LashSpring owns lidCurve eyes, jEye.lo covers classic eyes
      const lashOff = !this.kfOff && role.startsWith('eye_')
        ? (L.pivY
          ? (eyeSide === 'L' ? this.lashSpring.l : eyeSide === 'R' ? this.lashSpring.r : 0)
          : (jEye ? 0.88 * jEye.lo * smooth(0.15, 0.55, open) : 0))
        : 0
      // highlights breathe and now and then sparkle, each eye on its own phase: with eye_shine (strictly 1 at rest,
      // time 0), else on a model with chains as always; and they pulse with the eyes' jelly when that is on
      const twBase = !shine ? 1
        : shineLive ? (this.time > 0 ? twinkle(this.time + (eyeSide === 'R' ? 1.3 : 0)) : 1)
        : this.chained ? twinkle(this.time + (eyeSide === 'R' ? 1.3 : 0)) : 1
      const tw = shine && jEye ? twBase * (1 + jEye.sp) : twBase
      const tcx = d.x + d.w / 2, tcy = d.y + d.h / 2
      // a layer hanging from one point: where the head puts that point, turned with the head's roll
      let rgx = 0, rgy = 0
      if (d.rigid) { this.headXform(d.rigid[0], d.rigid[1], d.depth, P, hp); rgx = hp[0] + neckBody[0]; rgy = hp[1] + neckBody[1] }
      const rc = Math.cos(roll), rs = Math.sin(roll)
      const irEmo = iris && d.range && (d.range[0] > 0 || d.range[1] > 0) ? talkC.irisEmotionScale : 1
      const irSx = (1 - 0.55 * jSq) * irEmo, irSy = (1 + jSq) * irEmo
      const cheekOn = d.id === 'face' && talkC.cheekLiftPx > 0
      const glassesGain = d.id === 'glasses' || d.role === 'glasses' ? fx.relief : 0
      const glassesOn = glassesGain > 0
      for (let i = 0; i < n; i++) {
        let x = r[2 * i], y = r[2 * i + 1]
        if (tw !== 1) { x = tcx + (x - tcx) * tw; y = tcy + (y - tcy) * tw }
        if (jSq !== 0 || irEmo !== 1) { x = tcx + (x - tcx) * irSx; y = tcy + (y - tcy) * irSy }
        if (cheekOn) {
          const cu = (Math.abs((x - A.head.cx) / Math.max(1, A.head.rx)) - 0.50) / 0.28
          const cv = ((y - A.head.cy) / Math.max(1, A.head.ry) - 0.26) / 0.22
          const cw = Math.exp(-(cu * cu + cv * cv))
          if (cw > 0.01) y -= talkC.cheekLiftPx * cw
        }
        if (isEye && d.pivot) {
          const py = L.pivY ? L.pivY[i] : d.pivot[1]
          x += nx + nk * r[2 * i]; y += iy
          if (!lidTrack || y > py) {
            const sq = lashOff !== 0 && y < py ? squash + lashOff : squash
            y = py + (y - py) * sq
          }
        }
        if (L.browSide[i] >= 0) {  // at most the cap where the brow lies under opaque bangs
          let v = browLift[L.browSide[i]]
          if (hasBrowCurve) v += browCurveDelta(L.browU[i], browCurve!, liftUp, liftDown)
          y -= Math.sign(v) * Math.min(Math.abs(v), L.browCap[i]) * L.wBrow[i]
        }
        if (jawDrop > 0 && L.wJaw[i] > 0) y += jawDrop * L.wJaw[i]
        if (d.rigid) {
          const vx = x - d.rigid[0], vy = y - d.rigid[1]
          pt[0] = rgx + vx * rc - vy * rs; pt[1] = rgy + vx * rs + vy * rc
        } else {
          const gz = glassesOn ? glassesReliefZ((x - A.head.cx) / Math.max(1, A.head.rx), glassesGain) : 0
          place(x, y, L.wHold && holdK > 0 ? L.wHead[i] * (1 - holdK * L.wHold[i]) : L.wHead[i],
            (fringeL === 1 ? L.dep[i] : L.dep[i] * fringeL) + gz,
            L.wPhys1[i], L.wPhys2[i], L.wFront[i])
          if (swayX !== 0 && L.wSway[i] > 0) pt[0] += swayX * L.wSway[i]
        }
        if (L.skin) { this.skinOffset(L.skin, i, so); pt[0] += so[0]; pt[1] += so[1] }
        let X = pt[0], Y = pt[1]
        if (L.wTwist && L.wTwist[i] > 0) X += chinDx * L.wTwist[i]
        if (L.wNeck && L.wNeck[i] > 0) {  // neckFollow: the head's roll about the neck, as headXform turns it
          const a = roll * L.wNeck[i], c = Math.cos(a), s = Math.sin(a)
          const nx = A.head.cx + neckBody[0], ny = A.neck_y + neckBody[1], dx = X - nx, dy = Y - ny
          X = nx + dx * c - dy * s; Y = ny + dx * s + dy * c
        }
        const c = L.fol ? L.fol[i] : 0, cB = L.folB ? L.folB[i] : 0
        if (c > 0 || cB > 0) {  // over the bangs: as the front hair moves at this point, lifted brow and all
          const k = 5 * i, al = L.alt!
          const X0 = X, Y0 = Y
          place(x, y, al[k + 1], fringeB === 1 ? al[k] : al[k] * fringeB, al[k + 2], al[k + 3], al[k + 4])
          if (L.altSkin) { this.skinOffset(L.altSkin, i, so); pt[0] += so[0]; pt[1] += so[1] }
          X += (pt[0] - X0) * c; Y += (pt[1] - Y0) * c
          if (L.outB) { L.outB[2 * i] = X0 + (pt[0] - X0) * cB; L.outB[2 * i + 1] = Y0 + (pt[1] - Y0) * cB }
        } else if (L.outB) { L.outB[2 * i] = X; L.outB[2 * i + 1] = Y }
        if (L.kf) {  // the measured pose's offsets, turned with the head's roll
          let dx = 0, dy = 0
          for (let k = 0; k < kw.length; k++) {
            const f = L.kf[k]
            if (f && kw[k] !== 0) { dx += kw[k] * f[2 * i]; dy += kw[k] * f[2 * i + 1] }
          }
          if (dx !== 0 || dy !== 0) {
            const a = roll * (L.wHold && holdK > 0 ? L.wHead[i] * (1 - holdK * L.wHold[i]) : L.wHead[i]), c = Math.cos(a), s = Math.sin(a)
            const ox = dx * c - dy * s, oy = dx * s + dy * c
            X += ox; Y += oy
            if (L.outB) { L.outB[2 * i] += ox; L.outB[2 * i + 1] += oy }
          }
        }
        o[2 * i] = X; o[2 * i + 1] = Y
      }
      if (L.inParts && softOn) this.applySoft(L, softC, softS)
    }
  }

  /** the ears' springs, one physics sub-step: each root where the head puts it (and the torso under the head) */
  private stepSoft(dt: number, time: number, gain: number) {
    const P = this.params, A = this.model.anchors, hp: [number, number] = [0, 0], nb: [number, number] = [0, 0], S = this.soft!
    this.bodyOffset(A.head.cx, A.neck_y, P, nb)
    const roll = (P.angleZ * Math.PI) / 180 * this.rig.roll * this.tuning.turn
    for (const R of S.turns) {
      this.headXform(R.root[0], R.root[1], 0, P, hp)
      S.step(R, { dt, time, gain, root: [hp[0] + nb[0], hp[1] + nb[1]], roll })
    }
    S.settle()
  }

  /** the cheeks' and the masses' springs, one physics sub-step. A mass's middle is where the torso's rigid motion puts it
   *  (breathing, the turn it follows, a full-body pose), plus on a half-body model the picture's own move (a hop, the
   *  talking bob), plus the head's turn, nod and roll times its `head` (+ turn and + roll: + x; + nod: up) */
  private stepShift(dt: number, time: number, cheek: number, mass: number) {
    const P = this.params, S = this.soft!, w: [number, number] = [0, 0]
    const breath = P.breath * this.tuning.breath * this.rig.breath * this.rig.body.breath
    for (const R of S.shifts) {
      if (R.def.kind === 'mass') {
        const c = R.anchor, hd = R.def.head
        this.bodyOffset(c[0], c[1], P, w, false)
        w[0] += c[0]; w[1] += c[1]
        if (!this.fb) {
          // (a canvas of no size has a view that is no number: the picture's move is left out then)
          const [sx, sy] = this.lastView
          if (this.move.x && Number.isFinite(sx) && sx) w[0] += (this.move.x * 2) / Math.abs(sx)
          if (this.move.y && Number.isFinite(sy) && sy) w[1] -= (this.move.y * 2) / Math.abs(sy)
        }
        w[0] += hd[0] * P.angleX + hd[2] * P.angleZ; w[1] -= hd[1] * P.angleY
      } else { w[0] = R.anchor[0]; w[1] = R.anchor[1] }
      S.stepShift(R, { dt, time, gain: R.kind === 'mass' ? mass : cheek, root: w, roll: 0, mouth: P.mouthOpen, breath })
    }
  }

  /** Soft parts: each vertex in a part's field moves by the part's motion, worked out from its place AT REST, so every
   *  layer at one place moves by exactly the same amount (parts.ts moveVertices); a layer that draws from outB (brows
   *  over the bangs) moves it alike */
  private applySoft(L: GLLayer, rc: number, rs: number) {
    const runs = this.soft!.runs, { moveVertices } = partsCode!
    for (const s of L.inParts!) moveVertices(runs[s.k], s.i, s.d, L.out, L.outB, rc, rs)
  }

  /** the touch reaction as this model plays it (reactionIds), looked up again only when one of its fields changes */
  private touchIds(): ReactionIds | null {
    const r = this.touchReaction as unknown as Record<string, unknown> | null
    if (!r || typeof r !== 'object' || !this.model) return null
    const { REACT_POOL_MAX, reactionIds } = partsCode!
    const c = (this.reactIds ??= { key: [], ids: null }), K = c.key
    const p = r.poke as Record<string, unknown> | undefined
    const m = r.many as Record<string, unknown> | undefined
    const h = r.hold as Record<string, unknown> | undefined
    const pool = Array.isArray(r.expressions) ? r.expressions : null, n = pool ? Math.min(pool.length, REACT_POOL_MAX) : 0
    const len = 13 + n
    let i = 0, same = K.length === len
    const eq = (v: unknown) => { if (!Object.is(K[i], v)) { same = false; K[i] = v }; i++ }
    eq(this.model.expressions); eq(r); eq(r.expression); eq(r.gap)
    eq(p); eq(p?.expression); eq(p?.from)
    eq(m); eq(m?.expression); eq(m?.from)
    eq(h); eq(h?.expression); eq(h?.after)
    for (let j = 0; j < n; j++) eq(pool![j])
    K.length = len
    return same ? c.ids : (c.ids = reactionIds(this.model.expressions, r))
  }
  /** the touch reaction, a frame: the expression the run of presses picks (reactionPick, the run's drawn one in place of
   *  the tap's), and the faces eased toward it (stepReactions): a new one comes in full over the last before that one
   *  goes */
  private stepReaction(dt: number, cheekGain = partsGains(this.tuning).cheek) {
    const S = this.soft
    this.reactSmile = 0
    if (!(S?.hasCheeks ?? S?.shifts.some((R) => R.kind === 'cheek'))) { this.reactFaces = []; return }
    const ids = this.touchIds()
    // the cheeks off, or a reaction with nothing this model shows: none at once (a frame as without them)
    if (!(cheekGain > 0) || (ids && !ids.tap && !ids.pool.length && this.runFace === null && !ids.poke && !ids.many && !ids.hold)) { this.reactFaces = []; return }
    const { reactionPick, reactionOn, stepReactions } = partsCode!
    const held = !!S!.held, t = S!.touchT
    const id = ids ? reactionPick(ids, this.pressN, t, held, this.time, this.runFace) : null
    const other = (this.smileChosen && id !== 'smile') || Object.entries(this.expr).some(([k, v]) => k !== id && v > 0.01)
    const keep = Math.max(0, Math.min(1, 1 - (this.away || 0)))
    const on = id !== null ? reactionOn(this.time, t, held, this.touchReaction, other) * keep : 0
    this.reactFaces = stepReactions(this.reactFaces, id, on, dt)
    this.reactSmile = id === 'smile' ? on : 0
  }
  /** the touch reaction's face on top and its weight as shown now; null when none shows */
  get touchReactionShown(): { expression: string; weight: number } | null {
    const f = this.reactFaces[this.reactFaces.length - 1]
    return f ? { expression: f.id, weight: f.shown } : null
  }

  /** A pointer on a soft part that takes one: a cheek, which a press dents and pushes a little in, a drag pulls (softly,
   *  within its reach) and letting go springs back; while held the touch reaction shows. (x, y): model px as the last
   *  frame drew them (canvasToModel), as poke takes them. 'down' returns whether a cheek took the pointer: the place at
   *  rest under it (through the face's mesh as drawn) is where a cheek's weight is past TAKE, the heaviest one there; the
   *  page then keeps the gesture from its other uses, and a pointer not taken is the page's (a poke). 'move' and 'up'
   *  return whether one was held; 'cancel' lets go as 'up' does and the reaction fades at once (the system took the
   *  pointer: a second finger, the page hidden). Nothing takes it while the cheeks' strength is 0 */
  touch(phase: 'down' | 'move' | 'up' | 'cancel', x: number, y: number): boolean {
    const S = this.soft
    if (!S || !this.model) return false
    if (phase === 'down') {
      const { TAKE, REACT_GAP, DENT_R, reactionGoesOn, reactionDraw, reactionRun, softRandom, dentNorm } = partsCode!
      if (!(S.hasCheeks ?? S.shifts.some((R) => R.kind === 'cheek')) || !Number.isFinite(x) || !Number.isFinite(y) || !(partsGains(this.tuning).cheek > 0)) return false
      const face = this.byId.get('face') ?? this.layers.find((L) => L.def.group === 'head' && L.inParts?.some((s) => S.runs[s.k].kind === 'cheek') && this.shown(L))
      const rest = (face && restOn({ id: face.def.id, group: face.def.group, rest: face.rest, out: face.out, tri: face.tri }, x, y)) || [x, y]
      let best: (typeof S.shifts)[number] | null = null, most = TAKE
      for (const R of S.shifts) {
        if (R.kind !== 'cheek') continue
        const w = R.part.field.at(rest[0], rest[1])
        if (w > most) { most = w; best = R }
      }
      if (!best) return false
      const ids = this.touchIds(), gap = ids?.gap ?? REACT_GAP
      // a new run draws its own expression from the pool, never the one the run before showed (no pool: the tap's). A
      // run is told by the presses' times, not the count (a retune counts again from 1 and the run goes on)
      if (!reactionGoesOn(S.touchT, this.time, gap)) {
        this.runFace = ids?.pool.length ? reactionDraw(ids.pool, this.ownFace, this.reactRandom ??= softRandom()) : null
        this.ownFace = this.runFace ?? ids?.tap ?? null
      }
      this.pressN = reactionRun(this.pressN, S.touchT, this.time, gap)
      S.touchDown(best, [x, y], rest, this.time)
      // how steeply the dent there bends the meshes drawn: the dent is held within what the pull leaves (BEND_MAX)
      const k = S.runs.indexOf(best), D = best.def as { radius: [number, number] }, rp = DENT_R * Math.min(D.radius[0], D.radius[1])
      let bend = 0
      for (const L of this.layers) for (const s of L.inParts ?? []) {
        if (s.k !== k) continue
        const env = new Float32Array(L.rest.length / 2)
        for (let j = 0; j < s.i.length; j++) env[s.i[j]] = s.d[4 * j + 1]
        bend = Math.max(bend, dentNorm(L.rest, L.tri, env, best.pressAt, rp))
      }
      if (bend > 0) best.dentNorm = bend
      return true
    }
    const R = S.held
    if (!R) return false
    if (phase === 'move') {
      const dx = x - R.hold.at[0], dy = y - R.hold.at[1], [c, s] = this.softRoll
      S.touchMove(dx * c + dy * s, -dx * s + dy * c, this.time)
    } else S.touchUp(this.time, phase === 'cancel')
    return true
  }
  /** whether a pointer holds a soft part (touch) */
  get touching(): boolean { return !!this.soft?.held }
  /** where the pointer holding a soft part went down (model px as drawn), null when none does */
  get touchAt(): [number, number] | null { const R = this.soft?.held; return R ? [R.hold.at[0], R.hold.at[1]] : null }

  // ---------------------------------------------------------------- draw
  private drawLayer(L: GLLayer, tex: WebGLTexture, alpha: number, verts?: Float32Array, cut = 0) {
    const gl = this.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, L.pos)
    if (verts) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts); L.uploaded = false }
    else if (!L.uploaded) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, L.out); L.uploaded = true }
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1f(this.uAlpha, alpha)
    gl.uniform1f(this.uCut, cut)
    gl.bindVertexArray(L.vao)
    gl.drawElements(gl.TRIANGLES, L.count, gl.UNSIGNED_INT, 0)
  }

  /** The model's first frame draws everything it may draw later once first, out of sight. A browser may put off a
   *  texture's upload (and the GPU's setup for a way of drawing) until its first use: the first blink could stall on the
   *  closed lashes, the first glance on the eyes' masks, a first expression on its picture. Here: the irises' masks into their
   *  framebuffer (as a glance draws them), then every texture of every layer into one pixel of the canvas, as it is drawn
   *  plainly, and an eye's whites into the stencil with the colour off and an iris through it (as an eye at rest is drawn).
   *  The frame's own masks and its clear (the scissor off again) come after: nothing of this shows */
  private warm(w: number, h: number, sx: number, sy: number, ox: number, oy: number) {
    const gl = this.gl
    this.cold = false
    const irises = this.layers.filter((L) => (L.def.role || '').startsWith('iris_'))
    const soft = irises.map((L) => L.soft)
    for (const L of irises) L.soft = 1
    this.drawMasks(w, h, sx, sy, ox, oy)
    irises.forEach((L, i) => { L.soft = soft[i] })
    for (const L of this.layers) L.maskCh = -1
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(0, 0, 1, 1)
    for (const L of this.layers) {
      for (const t of [L.tex, ...L.frames, L.mask, L.talk, L.browTex]) if (t) this.drawLayer(L, t, 1)
    }
    const eye = this.layers.find((L) => (L.def.role || '').startsWith('eye_') && L.mask), iris = irises[0] ?? eye
    if (eye && iris) {
      gl.enable(gl.STENCIL_TEST)
      gl.stencilFunc(gl.ALWAYS, 1, 0xff)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
      gl.colorMask(false, false, false, false)
      this.drawLayer(eye, eye.mask!, 1, undefined, 0.5)
      gl.colorMask(true, true, true, true)
      gl.stencilFunc(gl.EQUAL, 1, 0xff)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
      this.drawLayer(iris, iris.tex, 1)
      gl.disable(gl.STENCIL_TEST)
    }
    gl.disable(gl.SCISSOR_TEST)
    gl.uniform1f(this.uCut, 0)
  }

  /** softIris: the whites of each eye whose iris sits off it (a glance, a blink), as they show this frame, into a
   *  channel each (maskCh) of a texture over their box in drawing-buffer pixels; the iris is then drawn times them
   *  (uMode 2) instead of through the stencil, whose 1-bit cut at alpha 0.5 is a staircase wherever the iris crosses
   *  it. First thing in the frame: switching framebuffers half way through costs a tiled GPU a store and a
   *  reload of the canvas */
  private drawMasks(w: number, h: number, sx: number, sy: number, ox: number, oy: number) {
    const gl = this.gl
    const eyes: GLLayer[] = []
    for (const L of this.layers) L.maskCh = -1
    for (const L of this.softIris ? this.layers : []) {
      const parent = L.def.clip ? this.byId.get(L.def.clip) : undefined
      if (!(L.def.role || '').startsWith('iris_') || !parent?.mask || !(L.soft > 0) || parent.maskCh >= 0 || eyes.length >= 4) continue
      if (this.hidden.has(L.def.id) || this.hidden.has(parent.def.id)) continue
      parent.maskCh = eyes.length
      eyes.push(parent)
    }
    if (!eyes.length) return
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const E of eyes) {
      for (let i = 0; i < E.out.length; i += 2) {  // as the vertex shader places them, y up
        const X = (E.out[i] * sx + ox + 1) * w / 2, Y = (1 - (E.out[i + 1] * sy + oy)) * h / 2
        x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y)
      }
    }
    x0 = Math.max(0, Math.floor(x0) - 2); y0 = Math.max(0, Math.floor(y0) - 2)
    x1 = Math.min(w, Math.ceil(x1) + 2); y1 = Math.min(h, Math.ceil(y1) + 2)
    if (!(x1 > x0 && y1 > y0)) { for (const E of eyes) E.maskCh = -1; return }  // (a box of NaN is nothing to draw too)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null)  // not read while it is drawn into
    gl.activeTexture(gl.TEXTURE0)
    if (!this.maskFb || !(x1 - x0 <= this.maskSize[0] && y1 - y0 <= this.maskSize[1])) {
      const W = Math.max(this.maskSize[0], Math.ceil((x1 - x0) / 64) * 64), H = Math.max(this.maskSize[1], Math.ceil((y1 - y0) / 64) * 64)
      this.maskTex ||= gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      this.maskFb ||= gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.maskTex, 0)
      this.maskSize = [W, H]
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.maskFb)
    gl.viewport(-x0, -y0, w, h)  // the canvas's pixel grid, shifted: texel (i, j) is pixel (x0 + i, y0 + j)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.disable(gl.BLEND)
    gl.uniform1i(this.uMode, 1)
    eyes.forEach((E, k) => {
      gl.colorMask(k === 0, k === 1, k === 2, k === 3)
      this.drawLayer(E, E.mask!, 1)
    })
    gl.colorMask(true, true, true, true)
    gl.uniform1i(this.uMode, 0)
    gl.enable(gl.BLEND)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.maskTex)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform2i(this.uMaskOff, x0, y0)
  }

  render() {
    const gl = this.gl, cv = this.canvas
    const dpr = Math.min(this.maxDpr, window.devicePixelRatio || 1)
    const [w, h] = this.size ?? [Math.round(cv.clientWidth * dpr), Math.round(cv.clientHeight * dpr)]
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h }
    gl.viewport(0, 0, w, h)
    // a canvas with no size (in a hidden container, or not laid out yet) has nothing to draw into. Drawn on, the view was
    // NaN, and the irises' masks were made at no size and kept so: once shown, an iris off the middle of its eye was gone
    // until the next load. The first frame with a size warms up and draws as usual
    if (!(w >= 1 && h >= 1)) return
    const clear = () => {
      gl.clearColor(...this.background)
      gl.clearStencil(0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    }
    if (!this.model) { clear(); return }
    gl.useProgram(this.prog)
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.activeTexture(gl.TEXTURE0); gl.uniform1i(this.uTex, 0)
    gl.uniform1i(this.uMode, 0)
    const [MW, MH] = this.model.canvas
    const V = this.view, M = this.move, A = this.model.anchors, hd = A.head
    // what the camera fits (model px): the canvas, or on a full-body model its head-chest frame (a close-up's size too),
    // the whole figure or down to the knees (fit). cx2 / cy2: twice its centre
    const F = A.frame ? fitBox(this.focusHead ? 'frame' : this.fit, A, this.model.canvas, this.fb) : null
    const BW = F ? F[2] - F[0] : MW, BH = F ? F[3] - F[1] : MH, cx2 = F ? F[0] + F[2] : MW, cy2 = F ? F[1] + F[3] : MH
    // vertical offset for scale k (the y of uView; larger moves the picture down) and the clip-space y of the drawing's
    // bottom edge under it
    const offY = (k: number, y: number) => (this.focusHead ? -(hd.cy + hd.ry * 0.15) * (2 * k) / h : -cy2 * k / h) + this.panY - 2 * y
    const bottom = (k: number, oy: number) => -(MH * (2 * k) / h + oy)
    const base = Math.min(w / BW, h / BH) * this.zoom
    const allowed = this.cutBottom ? Math.max(bottom(base * V.s, offY(base * V.s, V.y)), -1) : 0
    const feet = !!this.fb && !F && !this.focusHead
    const place = (k: number) => {
      let o = offY(k, V.y + M.y)
      // automatic movement shows no more of the cut edge than the user's placement does
      if (this.cutBottom) o += Math.max(0, bottom(k, o) - allowed)
      // the whole figure scales with the webcam's distance about the ground line, where it stands (other shots about
      // their centre, as a half-body picture)
      if (feet) o += (MH - 2 * this.fb!.groundY) * (k - base * V.s) / h
      return o
    }
    let s = base * V.s * M.s, oy = place(s)
    // an action's growth (approach) keeps the top of the figure in view, TOP_ROOM below the edge, or no higher than
    // where it was without it when it is closer than that; a shot that already cuts the top off (a close-up) is left as it is.
    // With its feet in view the figure grows only as far as that; cut at the bottom (half-body, or a shot down to the
    // knees or the chest), it moves down instead and the move keeps its size
    if (this.actS > 1) {
      const top = (k: number, o: number) => -(A.top_y * 2 * k / h + o)
      const k0 = s / this.actS, t0 = top(k0, place(k0)), lim = Math.max(t0, 1 - 2 * TOP_ROOM)
      if (t0 < 1 && top(s, oy) > lim) {
        if (feet) {
          let lo = k0, hi = s
          for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (top(m, place(m)) > lim) hi = m; else lo = m }
          s = lo; oy = place(s)
        } else oy += top(s, oy) - lim
      }
    }
    const sx = (2 * s) / w, sy = (2 * s) / h
    // a full-body model takes the sideways move as a sway from the ankles (fbPose): sliding it would slide the feet
    const ox = (this.focusHead ? -hd.cx * sx : -cx2 * s / w) + 2 * (V.x + (this.fb ? 0 : M.x))
    gl.uniform4f(this.uView, sx, sy, ox, oy)
    if (this.cold && this.prewarm) this.warm(w, h, sx, sy, ox, oy)
    this.drawMasks(w, h, sx, sy, ox, oy)
    clear()
    this.lastView = [sx, sy, ox, oy, w, h]
    this.anchorModel = this.model
    const P = this.params
    const drawMouth = (L: GLLayer, a: number) => {
      // one frame, opaque (stepMouth switches them); within a frame the opening keeps moving a little:
      // every open frame stretches down from the mouth's top edge as mouthOpen grows
      const m = Math.min(1, Math.max(0, P.mouthOpen)), f = this.mouthFrame
      const py = L.def.pivot ? L.def.pivot[1] : L.def.y
      const k = this.frameKind[f] === 'half' ? 0.88 + 0.12 * this.frameEase(f, m) : 0.9 + 0.1 * this.frameEase(f, m)
      let verts: Float32Array | undefined
      if (f > 0 && f !== this.vis.shut) {  // the closed mouth is drawn as it is, like frame 0
        verts = L.out.slice()
        // the squeeze is the drawn mouth's: toward the chin it fades as the jaw takes over (chinFollow), so a frame's
        // copy of the chin stays on the face's chin
        const fade = this.chinFollow ? L.wJaw : undefined
        for (let i = 1; i < verts.length; i += 2) verts[i] += (L.rest[i] - py) * (k - 1) * (fade ? 1 - fade[i >> 1] : 1)
      }
      this.drawLayer(L, L.frames[f], a, verts)
    }
    // while talking the mouth frames are drawn above the expression layers: every expression patch holds its own still
    // mouth (a smile, a pout), and chat keeps the reply's expression on while the voice plays, so the character talked
    // with a frozen mouth; with only the open frames on top, the smile's wide grin came back between syllables, the
    // biggest mouth where the voice is quietest. Once the voice stops, the expression's own mouth shows
    const lastExpr = this.talkLeft > 0 ? this.layers.findLastIndex((l) => l.def.role === 'expr') : -1
    const exprShown = (d: LayerDef) => this.exprAlpha(d)
    let deferred: [GLLayer, number] | null = null
    // the brows an expression drew, once, right after the last brows layer: above the bangs, over the neutral
    // brows fading out and the expression's own brow zone (expr_brows) fading in
    const lastBrow = this.layers.findLastIndex((l) => l.def.id === 'brows' || l.def.role === 'expr_brows')
    let newBrows = lastBrow < 0
    const drawNewBrows = () => {
      newBrows = true
      if (this.headHidden) return
      for (const E of this.layers) {
        if (E.browTex && E.def.role === 'expr' && !this.hidden.has(E.def.id) && !(this.only && !this.only(E.def))) {
          const a = exprShown(E.def) * this.moodAlpha(E.def)
          if (a > 0.01) this.drawLayer(E, E.browTex, a, E.outB)
        }
      }
    }
    let ref = 0
    const fx = this.fx, bs = fx.shadow, gs = fx.shading
    const shadowOn = bs > 0 && !this.headHidden && !this.only && !!this.bangs && this.bangs.def.depth > 0
    const glossOn = gs > 0 && !this.headHidden && !this.only
    let headCtrX = hd.cx, headCtrY = hd.cy
    if (glossOn) {
      const nb: [number, number] = [0, 0], hp: [number, number] = [0, 0]
      this.bodyOffset(hd.cx, A.neck_y, P, nb)
      this.headXform(hd.cx, hd.cy, 0, P, hp)
      headCtrX = hp[0] + nb[0]; headCtrY = hp[1] + nb[1]
    }
    let faceStencil = false
    for (let li = 0; li < this.layers.length; li++) {
      const L = this.layers[li]
      const d = L.def, role = d.role || ''
      if (deferred && li > lastExpr) { drawMouth(...deferred); deferred = null }
      if (!newBrows && li > lastBrow) drawNewBrows()
      if (this.hidden.has(d.id) || (d.group === 'body' ? this.bodyHidden : this.headHidden) || (this.only && !this.only(d))) continue
      const ma = this.moodAlpha(d)
      // off: not drawn (an eye's whites left out of the stencil this frame, so its iris is not drawn in another's)
      if (ma <= 0.01) { L.stencilRef = 0; continue }
      // the bangs' shadow: softly multiplied onto the face silhouette right behind the bangs
      if (L === this.bangs && shadowOn && faceStencil) {
        const fh = Math.max(40, A.face[3] - A.face[1])
        const angX = P.angleX / 30, angY = P.angleY / 30
        const dh = this.hairField
        const flAvg = dh ? 0.5 * (dh.frontL[0].x + dh.frontL[1].x + dh.frontR[0].x + dh.frontR[1].x) : 0
        const bangX = (this.chains.front[0].x + this.chains.front[1].x + flAvg) * 0.5
        const sdx = (-angX * 0.032 * fh + bangX * 0.36) * bs
        const sdy = (0.025 * fh + angY * 0.020 * fh) * bs
        if (!this.shadowVerts || this.shadowVerts.length < L.out.length) this.shadowVerts = new Float32Array(L.out.length)
        const sv = this.shadowVerts.subarray(0, L.out.length)
        gl.enable(gl.STENCIL_TEST)
        gl.stencilFunc(gl.EQUAL, 251, 0xff)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
        gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE)
        gl.uniform1i(this.uMode, 3)
        for (const [kOff, aTap] of [[0.48, 0.088 * bs], [1.0, 0.062 * bs]] as const) {
          const oxS = sdx * kOff, oyS = sdy * kOff
          for (let i = 0; i < L.out.length; i += 2) { sv[i] = L.out[i] + oxS; sv[i + 1] = L.out[i + 1] + oyS }
          this.drawLayer(L, L.tex, Math.min(0.18, aTap), sv)
        }
        gl.uniform1i(this.uMode, 0)
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        gl.disable(gl.STENCIL_TEST)
      }
      // a mask the player asks for (role hole: where the face hides the back hair; edge / edge_wide: where a drawn view's
      // face layer was cut straight under its hair), moved like any layer, never drawn otherwise
      if ((role === 'hole' || role === 'edge' || role === 'edge_wide') && !this.masks) continue
      if (role === 'mouth' && L.frames.length >= 3) {
        if (li < lastExpr) deferred = [L, ma]
        else drawMouth(L, ma)
        continue
      }
      if (role === 'expr') {
        const a = exprShown(d), e = this.eyesAlpha(L, a)
        // while talking, the patch without its own mouth: the face's neutral skin under the talking mouth, never the
        // expression's grin round it. Builds before it keep the whole patch, with the mouth drawn over it
        const tex = this.talkLeft > 0 && L.talk ? L.talk : L.tex
        if (e === a) { if (a > 0.01) this.drawLayer(L, tex, a * ma) } else if (Math.max(a, e) > 0.01) {
          // a smile patch between hidden and whole: its eyes as switched (SMILE_EYES), the rest of it as weighed
          gl.uniform1i(this.uMode, 7)
          gl.uniform4fv(this.uEyes, L.eyeZone!)
          gl.uniform1f(this.uZone, e * ma)
          this.drawLayer(L, tex, (a > 0.01 ? a : 0) * ma)
          gl.uniform1i(this.uMode, 0)
        }
        continue
      }
      if (role === 'expr_brows') {
        // that expression's own brow zone, over the bangs like the neutral brows it replaces: the brows layer also
        // carries the strand outlines crossing a brow, and with it faded out each crossing showed as a soft blob
        const a = exprShown(d)
        if (a > 0.01) this.drawLayer(L, L.tex, a * ma)
        continue
      }
      if (d.id === 'brows') {
        // an expression patch that redrew the brows (or carries its own brow_tex) shows its own: a frown and the neutral
        // brows were both drawn, two pairs of brows on angry / shy. The neutral layer fades out with that expression, and
        // browStyle.over_bangs_alpha optionally softens neutral brows drawn over the bangs without dimming expr_brows/brow_tex
        let fade = 0
        for (const E of this.layers) {
          if (E.def.role === 'expr' && (E.def.brows === 'redrawn' || !!E.browTex) && !this.hidden.has(E.def.id)) fade = Math.max(fade, exprShown(E.def))
        }
        const a = (1 - fade) * (this._browStyle?.over_bangs_alpha ?? 1)
        if (a > 0.01) this.drawLayer(L, L.tex, a * ma)
        continue
      }
      if (role.startsWith('lid_')) {
        // closed lashes only appear in the last part of the blink
        const open = this.drawnOpen(role === 'lid_L' ? P.eyeLOpen : P.eyeROpen)
        const a = 1 - smooth(0.05, 0.35, open)
        if (a > 0.01) this.drawLayer(L, L.tex, a * ma)
        continue
      }
      if (role.startsWith('eye_')) {
        const open = this.drawnOpen(role === 'eye_L' ? P.eyeLOpen : P.eyeROpen)
        this.drawLayer(L, L.tex, eyeFade(open, this.blinkHandover) * ma) // squash, don't fade: fading ghosts the lashes
        L.stencilRef = 0
        if (L.mask && L.maskCh < 0) {  // its iris at rest (or softIris off): the stencil, as built
          // write the (squashed) sclera into the stencil so the iris stays inside the whites
          ref = (ref % 250) + 1
          L.stencilRef = ref
          gl.enable(gl.STENCIL_TEST)
          gl.stencilFunc(gl.ALWAYS, ref, 0xff)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
          gl.colorMask(false, false, false, false)
          this.drawLayer(L, L.mask, 1, undefined, 0.5)
          gl.colorMask(true, true, true, true)
          gl.disable(gl.STENCIL_TEST)
        }
        continue
      }
      if (role === 'blush') {
        let a = 0
        for (const [k, v] of Object.entries(d.blush || {})) a += v * this.exprOf(k)
        if (a > 0.01) this.drawLayer(L, L.tex, Math.min(1, a) * ma)
        continue
      }
      if (role.startsWith('iris_') || role.startsWith('shine_')) {
        const parent = d.clip ? this.byId.get(d.clip) : undefined
        const open = this.drawnOpen(role.endsWith('_L') ? P.eyeLOpen : P.eyeROpen)
        const alpha = eyeFade(open, this.blinkHandover) * ma
        if (parent && parent.maskCh >= 0) {  // off its patch: times the whites drawn for it this frame (drawMasks)
          const c = parent.maskCh
          gl.uniform1i(this.uMode, 2)
          gl.uniform4f(this.uMaskSel, +(c === 0), +(c === 1), +(c === 2), +(c === 3))
          gl.uniform1f(this.uSoft, L.soft)
          this.drawLayer(L, L.tex, alpha)
          gl.uniform1i(this.uMode, 0)
        } else if (parent && parent.stencilRef) {
          gl.enable(gl.STENCIL_TEST)
          gl.stencilFunc(gl.EQUAL, parent.stencilRef, 0xff)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
          this.drawLayer(L, L.tex, alpha)
          gl.disable(gl.STENCIL_TEST)
        }
        // the upper lid's eye-socket shadow (after the iris, before shine_* so the highlights stay bright)
        if (glossOn && role.startsWith('iris_') && parent && parent.mask && open > 0.12) {
          let yMin = Infinity, yMax = -Infinity
          for (let i = 1; i < parent.out.length; i += 2) {
            const yv = parent.out[i]
            if (yv < yMin) yMin = yv
            if (yv > yMax) yMax = yv
          }
          if (yMax > yMin + 4) {
            gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE)
            gl.uniform1i(this.uMode, 6)
            gl.uniform4f(this.uLight, 0, yMin, 0, yMax - yMin)
            this.drawLayer(parent, parent.mask, Math.min(0.065, 0.045 * eyeFade(open, this.blinkHandover) * gs))
            gl.uniform1i(this.uMode, 0)
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
          }
        }
        continue
      }
      this.drawLayer(L, L.tex, ma)
      if (d.group === 'body' && glossOn && Math.abs(this.body.yaw) > 0.5) {
        // Subtle 2.5D far-side torso & skirt turn shading (strictly 0 at rest yaw === 0, zero alpha leak on OBS!)
        const bodyTurn = Math.min(1, Math.abs(this.body.yaw) / 22)
        const bodySpan = Math.max(120, (A.face[2] - A.face[0]) * (this.fb ? 1.75 : 1.45))
        const bodyCy = this.fb ? (A.neck_y + (A.body?.hem_y ?? this.fb.hy)) * 0.52 : (A.neck_y + A.bottom_y) * 0.5
        gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE)
        gl.uniform1i(this.uMode, 5)
        gl.uniform4f(this.uLight, headCtrX, bodyCy, bodySpan, this.body.yaw < 0 ? -1 : 1)
        this.drawLayer(L, L.tex, Math.min(0.095, 0.068 * bodyTurn * gs) * ma)
        gl.uniform1i(this.uMode, 0)
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      }
      if (d.id === 'face') {
        // shading on the far cheek of a turned face (none when angleX is 0)
        if (glossOn && Math.abs(P.angleX) > 0.5) {
          const turnFrac = Math.min(1, Math.abs(P.angleX) / 30)
          gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_COLOR, gl.ZERO, gl.ONE)
          gl.uniform1i(this.uMode, 5)
          gl.uniform4f(this.uLight, headCtrX, headCtrY, hd.rx, P.angleX < 0 ? -1 : 1)
          this.drawLayer(L, L.tex, Math.min(0.10, 0.072 * turnFrac * gs) * ma)
          gl.uniform1i(this.uMode, 0)
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        }
        if (shadowOn) {
          gl.enable(gl.STENCIL_TEST)
          gl.stencilFunc(gl.ALWAYS, 251, 0xff)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
          gl.colorMask(false, false, false, false)
          this.drawLayer(L, L.tex, 1, undefined, 0.45)
          gl.colorMask(true, true, true, true)
          gl.disable(gl.STENCIL_TEST)
          faceStencil = true
        }
      }
      // the hair's ring of light, gliding across the bangs as the head turns and nods
      if (L === this.bangs && glossOn) {
        const angX = P.angleX / 30, angY = P.angleY / 30
        const dh = this.hairField
        const flAvg = dh ? 0.5 * (dh.frontL[0].x + dh.frontR[0].x) : 0
        const gx = headCtrX + angX * 0.34 * hd.rx + (this.chains.front[0].x + flAvg) * 0.40
        const gy = headCtrY - 0.47 * hd.ry - angY * 0.22 * hd.ry
        gl.blendFuncSeparate(gl.DST_ALPHA, gl.ONE, gl.ZERO, gl.ONE)
        gl.uniform1i(this.uMode, 4)
        gl.uniform4f(this.uLight, gx, gy, hd.rx * 1.00, hd.ry * 0.76)
        this.drawLayer(L, L.tex, Math.min(0.21, 0.155 * gs) * ma)
        gl.uniform1i(this.uMode, 0)
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      }
    }
    if (deferred) drawMouth(...deferred)
    if (!newBrows) drawNewBrows()
    gl.bindVertexArray(null)
  }

  /** An attachment follows the same deformations and projection as the last rendered frame. */
  anchor(name: AnchorName): AttachmentAnchor | null {
    if (!this.model || this.anchorModel !== this.model) return null
    const A = this.model.anchors, P = this.params, h = A.head
    const isBody = name === 'body'
    const neck: [number, number] = [0, 0]
    if (!isBody) this.bodyOffset(h.cx, A.neck_y, P, neck)
    const point = (px: number, py: number): [number, number] => {
      const out: [number, number] = [0, 0]
      if (!isBody) { this.headXform(px, py, 0, P, out); out[0] += neck[0]; out[1] += neck[1] }
      else { this.bodyOffset(px, py, P, out); out[0] += px; out[1] += py }
      const [sx, sy, ox, oy] = this.lastView
      return [(out[0] * sx + ox + 1) / 2, (out[1] * sy + oy + 1) / 2]
    }
    const [, , , , w, height] = this.lastView
    if (name === 'eyes') {
      const eyes = A.eyes
      if (!eyes?.length) return null
      if (eyes.length >= 2) {
        const sorted = eyes.slice(0, 2).sort((a, b) => (a[0] + a[2]) - (b[0] + b[2]))
        const lx = (sorted[0][0] + sorted[0][2]) / 2, ly = (sorted[0][1] + sorted[0][3]) / 2
        const rx = (sorted[1][0] + sorted[1][2]) / 2, ry = (sorted[1][1] + sorted[1][3]) / 2
        return projectedAnchor(point((lx + rx) / 2, (ly + ry) / 2), point(rx, ry), height / w)
      }
      const e = eyes[0], cx = (e[0] + e[2]) / 2, cy = (e[1] + e[3]) / 2
      return projectedAnchor(point(cx, cy), point(e[2], cy), height / w)
    }
    if (name === 'crown') {
      const cy = Math.max(A.top_y, Math.min(h.cy - h.ry, A.hair_root_y))
      return projectedAnchor(point(h.cx, cy), point(h.cx + h.rx, cy), height / w)
    }
    const x = name === 'head' ? h.cx : A.chest?.cx ?? h.cx
    const y = name === 'head' ? h.cy : A.chest?.cy ?? (A.neck_y + (this.fb ? this.fb.hy : A.bottom_y)) / 2
    const radius = name === 'head' ? h.rx : h.rx * 1.5
    return projectedAnchor(point(x, y), point(x + radius, y), height / w)
  }

  /** a point on the canvas (CSS px from its top-left) in model px, as the last frame drew it */
  canvasToModel(px: number, py: number): [number, number] {
    const [sx, sy, ox, oy, w, h] = this.lastView, cv = this.canvas
    const cx = (2 * px * (w / Math.max(1, cv.clientWidth))) / w - 1, cy = (2 * py * (h / Math.max(1, cv.clientHeight))) / h - 1
    return [(cx - ox) / sx, (cy - oy) / sy]
  }

  /** a flick at model point (x, y): every chain passing near it is thrown, the nearest joint hardest (a tap on a twin
   *  tail, the ahoge, a cord). Returns how many chains it moved */
  poke(x: number, y: number, strength = 1) {
    let hit = 0
    for (const C of this.chainRuns) {
      const R = C.R, m = R.length / 2, reach = 1.5 * (C.def.sigma ?? 40) + 20
      let near = Infinity
      for (let j = 0; j < m; j++) near = Math.min(near, Math.hypot(R[2 * j] - x, R[2 * j + 1] - y))
      if (near > reach) continue
      hit++
      const side = x < R[0] ? 1 : -1  // pushed away from the tap
      for (let j = 1; j < m; j++) {
        const k = (1 - near / reach) * C.s[j] * 9 * strength
        C.q[2 * j] -= side * k; C.q[2 * j + 1] += k * 0.3  // verlet: moving the previous position is a velocity kick
      }
    }
    return hit
  }

  /** The keyforms measured again, after the feel settings' turn, nod or fringe changed since the model was built: each
   *  key's field is the clip's pose less the rig's own at that key, which turns by turn and nod, its bangs as far off the
   *  face as fringe has them. Measured from rest as a load
   *  measures them, so the character draws as it would built with these settings; the motion going on is kept (every
   *  field resetPhysics resets is put back). Nothing to do for a model without keyforms */
  retune() {
    const K = this.kfFile
    if (!K || !this.model) return
    const runs = this.chainRuns.map((C) => ({ p: C.p.slice(), q: C.q.slice(), disp: C.disp.slice(), beta: C.beta.slice(), started: C.started, moving: C.moving }))
    const chains = Object.values(this.chains).map((c) => c.map((q) => ({ ...q })))
    const hfCopy = cloneHairField(this.hairField)
    const jellyCopy = { L: { ...this.jelly.L }, R: { ...this.jelly.R } }
    const keep = { lastHead: { ...this.lastHead }, drive: { ...this.drive }, body: { ...this.body }, bust: { ...this.bust }, fbm: { ...this.fbm },
      sway: { ...this.sway }, crouch: this.crouch, dip: this.dip, kfOff: this.kfOff, react: this.reactFaces }
    const soft = this.soft  // the soft parts go on as they are: the keyforms are measured without them
    this.soft = null
    this.resetPhysics()
    this.keys = []; this.kfPair = null
    for (const L of this.layers) L.kf = undefined
    this.prepareKeyforms(K)
    this.chainRuns.forEach((C, i) => { const r = runs[i]; C.p.set(r.p); C.q.set(r.q); C.disp.set(r.disp); C.beta.set(r.beta); C.started = r.started; C.moving = r.moving })
    Object.values(this.chains).forEach((c, i) => c.forEach((q, j) => Object.assign(q, chains[i][j])))
    this.hairField = hfCopy
    this.jelly = jellyCopy
    Object.assign(this, { lastHead: keep.lastHead, drive: keep.drive, body: keep.body, bust: keep.bust, fbm: keep.fbm, sway: keep.sway, crouch: keep.crouch, dip: keep.dip })
    this.kfOff = keep.kfOff; this.reactFaces = keep.react
    this.soft = soft
    this.pv.roll = NaN  // the full-body pose's memo holds the measuring pose: worked out again next frame
  }

  /** springs back to rest (eval / screenshots must not inherit wind sway) */
  resetPhysics() {
    for (const C of this.chainRuns) { C.p.set(C.R); C.q.set(C.R); C.disp.fill(0); C.beta.fill(0); C.started = false; C.moving = false }
    for (const c of Object.values(this.chains)) for (const q of c) Object.assign(q, makeSpring2())
    this.hairField = createHairField()
    this.jelly = { L: createEyeJelly(), R: createEyeJelly() }
    this.lastHead = { x: 0, y: 0, roll: 0 }
    this.drive.started = false
    this.sway = swayState()
    this.body = { yaw: 0, roll: 0 }
    this.bust = { x: 0, y: 0, vx: 0, vy: 0, px: 0, py: 0 }
    this.fbm = { hs: 0, hv: 0, tilt: 0, tanTilt: 0, hem: 0, hemV: 0, breath: 0 }
    this.crouch = 0; this.dip = 0; this.pv.roll = NaN
    this.soft?.reset()
    this.reactFaces = []; this.pressN = 0; this.reactSmile = 0
    this.lashSpring.reset(this.drawnOpen(this.params.eyeLOpen), this.drawnOpen(this.params.eyeROpen))
  }

  snapshot(): string { return this.canvas.toDataURL('image/png') }

  /** For tools (an editor, QA): every layer drawn in the last frame, bottom first, with its mesh as that frame deformed
   *  it: the vertices at rest and as drawn (model px, x y pairs) and the triangles (vertex index triples). A view of the
   *  puppet's own arrays, good until the next frame: read it, never write to it */
  meshes(): readonly MeshView[] {
    return this.layers.filter((L) => this.shown(L)).map((L) => ({ id: L.def.id, group: L.def.group, role: L.def.role, clip: L.def.clip, rest: L.rest, out: L.out, tri: L.tri }))
  }

  /** A layer's own picture at (X, Y) of its place at rest (model px): straight RGBA, 0-255. Null outside its box, or for a
   *  layer the model does not have. Read back from the GPU: one pixel at a time, for a click, not for every frame */
  rgbaAt(id: string, X: number, Y: number): [number, number, number, number] | null {
    const L = this.byId.get(id)
    if (!L) return null
    const c = this.texelOf(L, X, Y)
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
    return c
  }

  /** What is under the drawing-buffer pixel (px, py) (from the top left) in the frame last drawn, whatever the pose: the
   *  layers drawn there, top first, each looked up through its own mesh, so a turned head still names the hair it shows
   *  and `rest` is the place in the layer's picture, which does not move with the pose. A layer counts where its picture's
   *  alpha there is at least `faint`, an iris only inside its eye's whites (at least half opaque there, as the stencil
   *  cuts it); the walk stops after `solid` layers at least half opaque. `at` is the point in model px. Each layer's
   *  picture is its main one (a mouth's frames and an expression's talking copy are not read) */
  layersAt(px: number, py: number, { faint = 8, solid = 2 }: { faint?: number; solid?: number } = {}): { at: [number, number]; layers: LayerHit[] } {
    const [sx, sy, ox, oy, w, h] = this.lastView
    const X = ((2 * px) / w - 1 - ox) / sx, Y = ((2 * py) / h - 1 - oy) / sy
    const layers: LayerHit[] = []
    if (!this.model) return { at: [X, Y], layers }
    const M = this.meshes(), byId = new Map(M.map((m) => [m.id, m]))
    let n = 0
    for (let i = M.length - 1; i >= 0 && n < solid; i--) {
      const m = M[i], rest = restOn(m, X, Y)
      const c = rest && this.rgbaAt(m.id, rest[0], rest[1])
      if (!rest || !c || c[3] < faint) continue
      const clip = m.clip ? byId.get(m.clip) : undefined
      if (clip) {
        const rc = restOn(clip, X, Y), a = rc && this.rgbaAt(clip.id, rc[0], rc[1])
        if (!a || a[3] < 128) continue
      }
      layers.push({ id: m.id, role: m.role, group: m.group, rgba: c, rest })
      if (c[3] >= 128) n++
    }
    return { at: [X, Y], layers }
  }

  private pickFb: WebGLFramebuffer | null = null

  /** straight RGBA (0-255) of a layer's texture at (X, Y) of its rest place (model px), null outside it. Leaves the
   *  picking framebuffer bound */
  private texelOf(L: GLLayer, X: number, Y: number): [number, number, number, number] | null {
    const gl = this.gl, d = L.def, u = (X - d.x) / d.w, v = (Y - d.y) / d.h
    if (!(u >= 0 && v >= 0 && u < 1 && v < 1)) return null
    this.pickFb ??= gl.createFramebuffer()
    const c = new Uint8Array(4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFb)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, L.tex, 0)
    gl.readPixels(Math.floor(u * L.tw), Math.floor(v * L.th), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, c)  // premultiplied
    return c[3] ? [c[0] * 255 / c[3], c[1] * 255 / c[3], c[2] * 255 / c[3], c[3]] : [0, 0, 0, 0]
  }
}

/** a layer's mesh as the last frame drew it (Puppet.meshes): a view of the puppet's own arrays, good until the next frame */
export interface MeshView {
  readonly id: string; readonly group: string; readonly role?: string; readonly clip?: string
  /** the vertices at rest and as drawn, model px, x y pairs */
  readonly rest: ArrayLike<number>; readonly out: ArrayLike<number>
  /** the triangles, vertex index triples */
  readonly tri: ArrayLike<number>
}

/** a layer under a point (Puppet.layersAt): its picture's colour there (straight RGBA 0-255) and the place in it, at rest */
export interface LayerHit { id: string; role?: string; group: string; rgba: [number, number, number, number]; rest: [number, number] }

/** where (X, Y) of the frame is at rest on this mesh (model px), null off it */
function restOn(m: MeshView, X: number, Y: number): [number, number] | null {
  const o = m.out, r = m.rest, t = m.tri
  for (let i = 0; i < t.length; i += 3) {
    const a = 2 * t[i], b = 2 * t[i + 1], c = 2 * t[i + 2]
    const ax = o[a], ay = o[a + 1], bx = o[b], by = o[b + 1], cx = o[c], cy = o[c + 1]
    if ((X < ax && X < bx && X < cx) || (X > ax && X > bx && X > cx) || (Y < ay && Y < by && Y < cy) || (Y > ay && Y > by && Y > cy)) continue
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (Math.abs(d) < 1e-6) continue
    const u = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / d, v = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / d, w = 1 - u - v
    if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue
    return [u * r[a] + v * r[b] + w * r[c], u * r[a + 1] + v * r[b + 1] + w * r[c + 1]]
  }
  return null
}

/** a chain from its definition, at rest */
function chainRun(def: ChainDef): ChainRun {
  const m = def.points.length, R = new Float32Array(def.points.flat())
  const len = new Float32Array(m), s = new Float32Array(m)
  for (let j = 1; j < m; j++) { len[j] = Math.hypot(R[2 * j] - R[2 * j - 2], R[2 * j + 1] - R[2 * j - 1]); s[j] = s[j - 1] + len[j] }
  const total = s[m - 1] || 1
  for (let j = 1; j < m; j++) s[j] /= total
  let h = 0
  for (const ch of def.id) h = (h * 31 + ch.charCodeAt(0)) % 997
  return { def, R, p: R.slice(), q: R.slice(), len, s, disp: new Float32Array(2 * m), beta: new Float32Array(m),
    W: [0, 0], V: [0, 0], acc: [0, 0], rho: 0, started: false, phase: (h / 997) * 2 * Math.PI, moving: false }
}

/** an eye highlight's scale at time t: a slow 3 % breath and, about every 5 s, a 0.35 s sparkle up to 12 % */
function twinkle(t: number) {
  const k = Math.floor(t / 5.3), u = t - k * 5.3 - ((k * 7919) % 13) / 13 * 3.5
  const spark = u > 0 && u < 0.35 ? Math.sin((u / 0.35) * Math.PI) : 0
  return 1 + 0.03 * Math.sin(t * 2.1) + 0.12 * spark
}
