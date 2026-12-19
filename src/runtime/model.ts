// What a model says, as the runtime reads it: model.json v3 as it is, or v4 lowered to it (format.ts readModel). Types,
// and the few rules on its fields the whole runtime shares: the default rig, how far the bangs and long hair go
import type { BrowStyle } from './facial'
import type { BodyAnchors } from './fullbody'
import type { Tuning } from './params'

export type Labels = Record<string, string>
/** center (kind livliv only): false draws the logo in the corner alone, without the light one over the character (the
 *  featured characters); missing or true, both (the free plan's) */
export interface Watermark { kind: 'livliv' | 'text' | 'none'; text?: string; center?: boolean }
/** v4's `meta`: who and what made the package, under what terms, and the mark it asks the player to draw */
export interface ModelMeta {
  generator: { name: string; build?: string }
  created?: string
  author?: { name: string; url?: string }
  license?: { id: string; url?: string; text?: string }
  watermark?: Watermark
}
/** v4's `files`: the optional files in the package, by what they are for */
export interface ModelFiles { keyforms?: string; avatar?: string; cover?: string; preview?: string }

/** a slot as the model declares it (`toggles[]`, beside `expressions[]`) */
export interface ToggleDef {
  id: string
  group?: string
  default?: boolean
  label?: Labels
  hotkey?: string
}

/** the shared building blocks any part may carry (FORMAT.md Appendix E.4): cuts across an axis, lines that keep still,
 *  a grid of how much each place may move, layer groups left where they are, and the fields the part needs a reader to
 *  know (a reader that does not know one skips the part) */
export interface SharedDef {
  cuts?: { axis: 'x' | 'y'; from: number; to: number }[]
  pins?: { line: [number, number][]; near: number; far: number }[]
  mask?: { origin: [number, number]; step: number; size: [number, number]; data: string }
  avoid?: string[]
  needs?: string[]
}
/** an upright animal ear as model.json gives it (FORMAT.md, Appendix E). Model px; a missing field takes EAR's default */
export interface EarDef extends SharedDef {
  kind: 'ear'
  id: string
  /** root first (where the ear meets the head), then toward the tip: the field is 0 at the root and rises to 1 along it */
  spine: [number, number][]
  /** half the band's width across the spine, at the root and at the tip (linear between): all of the ear inside it */
  width: [number, number]
  /** the soft edge past the width, a share of width[0] */
  feather?: number
  /** the share of the spine over which the weight rises to 1: less turns the upper ear stiffly and bends only its base */
  bend?: number
  /** the spring: its frequency (Hz) and damping ratio */
  hz?: number; damp?: number
  /** how far the root's acceleration throws it (1: a free pendulum of the ear's length) */
  drive?: number
  /** the most it turns either way (degrees) */
  max_angle?: number
  /** 0..1: how much it keeps hanging as the head rolls */
  hang?: number
  /** a twitch's peak (degrees, outward); 0: it never twitches */
  twitch?: number
  /** seconds between twitches, drawn evenly from this range */
  twitch_every?: [number, number]
}
/** a cheek (FORMAT.md, Appendix E.2): a soft ellipse a pointer presses and pulls */
export interface CheekDef extends SharedDef {
  kind: 'cheek'
  id: string
  center: [number, number]
  radius: [number, number]
  /** the share of the radii at full weight */
  core?: number
  /** the spring it comes back on, let go */
  hz?: number; damp?: number
  /** how far a drag pulls it (model px, a soft limit; CHEEK_REACH x radius[0] when missing) */
  reach?: number
  /** the share of `reach` it may be pushed toward the face's middle */
  inward?: number
  /** a press: the dent's depth, and how far the whole is pushed in (a share of reach) */
  press?: number; squish?: number
}
/** a soft mass (FORMAT.md, Appendix E.3): one or two lobes, each moving whole as the body moves, the give in a band round
 *  them */
export interface MassDef extends SharedDef {
  kind: 'mass'
  id: string
  lobes: { center: [number, number]; radius: [number, number] }[]
  /** the band past a lobe, up, to the sides and down, in its radii */
  band?: [number, number, number]
  hz?: number; damp?: number
  /** the second lobe's spring: its frequency, a share of the first's, and its travel shown */
  pair?: { hz?: number; gain?: number }
  /** how much more the lower part of a lobe travels than its top */
  swing?: number
  /** how much it narrows as it drops and widens as it lifts */
  squash?: number
  /** how far the body's acceleration throws it, the share of that sideways, and how far it trails the body (s) */
  drive?: number; side?: number; lag?: number
  /** the head's turn, nod and roll as the body's motion at the mass (model px per degree) */
  head?: [number, number, number]
  /** how far it rises at a full breath (model px), and a push down as the mouth opens (model px per opening per second) */
  breath?: number; talk?: number
  /** the most it moves (model px, a soft limit) */
  max: number
}
/** an entry of rig.parts as a writer gives it: a kind this player knows, or any other (skipped) */
export type PartDef = EarDef | CheekDef | MassDef | { kind: string; id: string; [field: string]: unknown }



export interface LayerDef {
  id: string; name: string; texture: string
  frames?: string[]; mask?: string
  /** the mouth's frames by name: closed, half, open (and round, wide in newer builds); older builds have no list */
  visemes?: string[]
  /** an expression patch as drawn while the character talks: without its own mouth; older builds have none */
  talk?: string
  x: number; y: number; w: number; h: number
  group: 'head' | 'body' | 'hair_back' | 'hair_side' | 'hair_front' | 'hair_inner'
  depth: number; role?: string; pivot?: [number, number]
  clip?: string; range?: [number, number]; param?: string
  /** an expression patch that changed the brows ("redrawn"): the neutral `brows` layer fades out under it, and the
   *  layer of role `expr_brows` with the same param (that expression's brow zone) fades in over the bangs */
  brows?: string
  /** the brows that expression drew, matted, drawn above the bangs after the brows layers while it shows:
   *  where a frown or raised brows moved them, outside the `expr_brows` zone, the patch under the bangs showed them in
   *  pieces between the strands */
  brow_tex?: string
  /** a .webp copy exists next to each of this layer's PNGs (much smaller) */
  webp?: boolean
  /** chains (rig.chains ids) that bend this layer: each vertex takes them by its distance to their lines (a strand,
   *  a twin tail, a cord). Its hair springs are off: the chains replace them */
  bones?: string[]
  /** the whole layer hangs from this point and moves as the head does there (turned with its roll), instead of
   *  following the head's surface vertex by vertex: a twin tail tied at its ribbon, a lock hanging from behind the jaw */
  rigid?: [number, number]
  /** role blush: its opacity by expression (smile, or an expression layer's param), summed */
  blush?: Record<string, number>
  /** shown only with these expressions (opacity: weight x the expression, summed, at most 1) / faded out by them: a
   *  drooping ahoge drawn for sad in place of the upright one */
  show?: Record<string, number>; hide?: Record<string, number>
  /** the slot of the model's `toggles` it belongs to (format 4.3): `"<id>"` shown while it is on, `"!<id>"` while it
   *  is off. Shown by `show` and `hide` as well; its `show` also carries the x_toggle sentinel (toggles.ts) */
  toggle?: string
  /** a toggle layer's expressions, as `show` (kept out of it: a player before 0.7 would show the layer with them) */
  toggle_show?: Record<string, number>
  /** front hair: how far out from the head's centre (share of the head ellipse) its depth stays whole before fading to
   *  none at the outline; 0.55 when missing. Deep bangs need it smaller, or their side edge slides over the hair behind */
  fall?: number
  /** a hair layer: where (share of the head ellipse) its depth has faded to none (1 when missing: the head's outline).
   *  Past 1 the hair round the head turns with it, not only the hair over it; side / back hair use
   *  `fall` for where the fade starts too (0.7 when missing) */
  fall_end?: number
}
export type Box = [number, number, number, number]
/** a model as the runtime draws it: model.json v3 as it is, or v4 lowered to it (format.ts readModel) */
export interface ModelDef {
  format: string; version: number; name: string; canvas: [number, number]
  anchors: {
    head: { cx: number; cy: number; rx: number; ry: number }
    face: Box; neck_y: number; top_y: number; bottom_y: number
    /** full-body models: the body's points and ground line. With it the upper body turns about the hips, the
     *  figure sways from the ankles with the feet on the ground, the hips and a hem follow (fullbody.ts) */
    body?: BodyAnchors
    /** full-body models: the head-chest window the camera fits by default (Puppet.fit), as a half-body picture fills
     *  its canvas */
    frame?: Box
    /** full-body models: the lowest hair pixel, where long hair swings with its full weight */
    hair_bottom_y?: number
    /** the top of the choker or collar (drawn views of a multi-view character) */
    collar_y?: number
    hair_root_y: number; eyes?: Box[]
    /** per eye; null: no brow found (under the bangs, or not told from the hair). Only builds with brow_lines move them */
    brows?: (Box | null)[]; brow_lines?: (BrowLine | null)[]
    jaw?: { top: number; chin: number; half: number; open: number; round?: number; wide?: number }
    chest?: { cx: number; cy: number; rx: number; ry: number }
  }
  layers: LayerDef[]
  tuning?: Partial<Tuning>
  /** optional brow transparency over bangs & 3-point curved brow shaping (format 4.3; players before 0.7 ignore it) */
  brow_style?: BrowStyle
  /** optional model-level toggle slots (format 4.3): each a slot its layers name in `toggle` */
  toggles?: ToggleDef[]
  /** labels: every language's name (v4), label the one picked for this page */
  expressions?: { id: string; label: string; labels?: Labels; key?: string }[]
  /** class.input: what the build saw in the picture, read by lidCurveFits */
  profile?: { id: string; label: string; class?: { input?: { facing?: string; glasses?: boolean } }; eyelids?: 'open_shut' }
  rig?: Partial<Rig>
  /** the version of the layer images, added by the server: a hash of their names and bytes */
  tex?: string
  /** head-turn keyforms measured from a generated video: a file next to model.json. Optional, an
   *  older player ignores it */
  keyforms?: string
  /** the corner mark an exported package carries: "LivLiv" on the free plan, the owner's own text,
   *  or null. The SDK draws it; livliv.ai draws its own over the live window. A v4 package's is meta.watermark */
  watermark?: string | null
  /** v4 only: the package's meta (author, license, generator, the mark it asks for) and its optional files */
  meta?: ModelMeta
  files?: ModelFiles
}
/** keyforms.json: for each key pose (angleX or angleY at `value`, at the model's turn / nod tuning of the time) one
 *  displacement field per layer group on a `cell` px grid, int16 dx, dy in `units` px, rows x cols, base64: "head" for
 *  every head layer, "hair" for every hair layer (one field, like the hair weights: no seam between two hair layers can
 *  open), or a layer's own id */
export interface KeyformFile {
  version: number; cell: number; cols: number; rows: number; units: number; turn: number; nod: number
  /** param 'diag': a key only a caller weights (keyWeights), not an angle (the multi-view player's corners) */
  keys: { param: 'angleX' | 'angleY' | 'diag'; value: number; fields: Record<string, string>
    /** groups whose field is the head's, stored once (a field written three times tripled the file) */
    same?: string[] }[]
  /** per group, on the same grid (uint8, 255 = all of it, base64): how much of the measured pose a vertex takes, the
   *  rest staying as the rig puts it ("face only": the features move as measured, the face's outline as the rig) */
  mask?: Record<string, string>
  /** 'hermite': each angle's two keys (-v, +v) blend so the motion's speed is the same on both sides of 0: linearly, a turn whose left and right keys differ changed speed as it crossed the front. Missing: linear */
  interp?: 'hermite'
}
/** per-category rig recipe written by the pipeline */
export type Rig = {
  yaw: number; pitch: number; roll: number; bulge: number
  /** spring chains [k1, c1, gain, k2, c2]: the bangs', long hair's, and (optional) the side hair's: hair beside
   *  the face at head height takes it instead of the bangs' by how far out it lies (SIDE_AT); without it, the bangs' */
  hair: { front: number[]; back: number[]; side?: number[] }; hair_limit: number
  /** how much each chain [front, back, side] is thrown by the head's own acceleration: the face's centre on the
   *  head is the pivot, so a turn or nod leaves the hair behind and lets it swing back when the head stops, as a Cubism
   *  pendulum does. Missing: the chains only take the hair root's speed (gain) and the wind */
  hair_drive?: number[]
  wind: number; breath: number; sway: number; brow: number
  /** torso: share of the head turn / tilt it follows, breathing amount, chest spring (0 = none) */
  body: { yaw: number; roll: number; breath: number; bust: number }
  /** pieces that swing on their own (hand-rigged builds); optional */
  chains?: ChainDef[]
  /** how much a nod eases off toward the ends of its range (0.25 when missing); 0 keeps it linear, which a player
   *  blending puppets of several drawn views needs (they meet half way only if each moves in proportion) */
  pitch_ease?: number
  /** the bulge's profile, 1 - r^(2 * bulge_shape) (1 when missing: a paraboloid). Above 1 the middle of the face is
   *  flatter and the cheeks steeper: the eyes keep their width on a turn while the face's sides foreshorten (per character) */
  bulge_shape?: number
  /** how far the whole head drifts toward a turn / a nod, in head radii at a full one ([0.12, 0.08] when missing) */
  drift?: [number, number]
  /** the bulge's reach, in head radii sideways, up and down ([1, 1, 1] when missing: the skull ellipse). Past 1 the
   *  hair round the skull (crown, temples, ears, a hat) lies on the same rounded volume and turns with the face, and the
   *  face keeps its shape on a turn: the foreshortening is spread over the whole head instead of piling up at the face's
   *  edge (the rig template). A 4th value is the reach sideways low on the head: from the skull's middle down
   *  the sideways reach eases to it, reached at the 5th value (a share of the reach down; 1 when missing: at the chin),
   *  so what hangs beside the jaw and the neck stays with the body (v3) */
  bulge_extent?: [number, number, number] | [number, number, number, number] | [number, number, number, number, number]
  /** the neck twists with the head: under what chinFollow moves with the head, the neck's column takes
   *  `twist` of the head's sideways shift at the chin, fading to none `reach` face heights below the chin (0.45 when
   *  missing). Missing: the neck stays with the body, as before */
  neck?: { twist: number; reach?: number }
  /** the jaw drop for builds whose edits measured none, as a share of the face height at the open frame (procJaw,
   *  0.015, when missing) */
  jaw?: number
  /** the mesh lattice's cell (model px), pinned: a full-body model keeps the head-chest density (12) on its tall
   *  canvas. Missing: from the canvas (format.ts latticeCell) */
  lattice?: number
  /** soft parts (format 4.3, parts.ts): regions that move on their own, an upright animal ear the first kind. Read
   *  by readParts, which skips the kinds this player does not know and drops what is not valid */
  parts?: PartDef[]
}
/** one swinging piece: a rope of points (root first, model px) pulled toward its drawn shape in the frame of what it
 *  hangs from, thrown by that root's acceleration, kept hanging down by gravity as far as `hang` says. Cubism's
 *  physics does the same with pendulums driving parameters; here the rope bends the layers' meshes directly */
export interface ChainDef {
  id: string
  /** what the root moves with: the head (at `depth`, like a head layer) or the torso */
  attach?: 'head' | 'body'; depth?: number
  points: [number, number][]
  /** pull toward the drawn shape at the root end and at the tip (1/s²): stiff roots, loose tips */
  k: [number, number]
  /** velocity damping (1/s) */
  damp: number
  /** how far the root's acceleration throws it (1: like a free pendulum) */
  drive: number
  /** 0: the shape turns with the head / torso; 1: it keeps hanging straight down when they tilt */
  hang: number
  /** idle sway at the tip (model px) and its rate (Hz) */
  wind: number; freq?: number
  /** how far a joint may leave its rest place (model px) */
  limit?: number
  /** skinning falloff (model px): between two chains a vertex takes the nearer one */
  sigma?: number
  /** how far from its line (model px) the chain still bends the layer, fading out to 1.6x that; none: the whole layer
   *  (a strand, a tail). With it a chain bends one part of a big layer (a side volume of the back hair) and the rest
   *  keeps the layer's hair springs */
  reach?: number
  /** degrees the chain bends (around its root) at a full expression, by expression param: an ahoge drooping when sad */
  bias?: Record<string, number>
}
export const defaultRig = (): Rig => ({
  yaw: 0.27, pitch: 0.22, roll: 0.5, bulge: 0.6,
  hair: { front: [140, 11, 0.022, 70, 7], back: [48, 5.5, 0.06, 24, 3.5] }, hair_limit: 0.25,
  wind: 1, breath: 1, sway: 1, brow: 0.06,
  body: { yaw: 0.35, roll: 0.3, breath: 1, bust: 0 },
})
/** the deepest the bangs go when tuning.fringe pulls them out: the usual 0.15 bangs reach 2x; at 0.45 (3x) strands
 *  crossed the eyes on a turn. A layer drawn deeper keeps its own depth */
export const FRINGE_MAX = 0.3
/** Long hair lying on the shoulders and chest goes with the body, not the head. Moved with the head alone, on a large move of
 *  the head and the torso together it slid tens of pixels over the clothes, and what it had covered showed between the strands
 *  (light clothes in fragments through dark hair, a hard edge along a collar). Where the hair lies over the body (its coverage
 *  field, as the long hair's swing reads it) it takes this share of the head's motion less, from the neck down; beside the body
 *  and above the neck nothing changes. A model without tuning.hairRest gets the default; a still frame is the same either way */
export const HAIR_REST_DEFAULT = 1
export function hairRestOf(t: Partial<Tuning> | undefined): number {
  const v = t?.hairRest
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, 1) : HAIR_REST_DEFAULT
}
/** what tuning.fringe at `k` does to a layer of depth `d`: a factor on its depth, 1 at k = 1 exactly (nothing else read), so a
 *  character nobody moved it on draws as before bit for bit. Per layer, not per vertex: the fall-off at the skull's edge stays */
export function fringeScale(d: number, k: number | undefined): number {
  const f = typeof k === 'number' && Number.isFinite(k) && k >= 0 ? k : 1
  if (f === 1 || !(d > 0)) return 1
  return Math.min(Math.max(d, FRINGE_MAX), d * f) / d
}
/** how far tuning.fringe can go on a character whose bangs have depth `d` (2 at most; 0 when it has no bangs depth to scale) */
export const fringeTop = (d: number) => (d > 0 ? Math.min(2, Math.max(d, FRINGE_MAX) / d) : 0)


/** cap (optional): per sample the most the brow may move there (model px), where it lies under opaque bangs */
export type BrowLine = { x: number[]; bottom: number[]; lid: number[]; cap?: number[] }
