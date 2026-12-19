// @livliv-dev/player/import: intermediate representation (RigIR) and public types for compiling layered part packages
// made by other tools into standard LivLiv format 4.3 models.
import type { ModelDef, ModelMeta } from '../runtime/model'

/** Package format families the importer reads; `detectFormat()` says which one a package is. */
export type ExternalFormatId =
  | 'livliv'
  | 'langcore'
  | 'komarig'
  | 'mixel'
  | 'k2d'
  | 'fanhhh'
  | 'lobehub'
  | 'sayaka'
  | 'return7'
  | 'kumi'
  | 'vitasid'
  | 'zerosdk'
  | 'mabataki'
  | 'kirie'
  | 'jeff'
  | 'psd'
  | 'loose'

/** Canonical anatomical / functional role of an imported layer prior to LivLiv lowering. */
export type SemanticRole =
  | 'background'
  | 'back_prop'
  | 'back_hair'
  | 'twintail_l'
  | 'twintail_r'
  | 'tail'
  | 'wing_l'
  | 'wing_r'
  | 'cape_back'
  | 'body'
  | 'legs'
  | 'neck'
  | 'neck_shadow'
  | 'skirt'
  | 'arm_l'
  | 'arm_r'
  | 'clothes'
  | 'cape_front'
  | 'ribbon'
  | 'ear_l'
  | 'ear_r'
  | 'face'
  | 'blush'
  | 'nose'
  | 'eye_both'
  | 'eye_l'
  | 'eye_r'
  | 'eye_l_sclera'
  | 'eye_r_sclera'
  | 'eye_l_iris'
  | 'eye_r_iris'
  | 'eye_l_shine'
  | 'eye_r_shine'
  | 'eye_l_lashes'
  | 'eye_r_lashes'
  | 'eye_l_crease'
  | 'eye_r_crease'
  | 'eye_closed_both'
  | 'eye_l_closed'
  | 'eye_r_closed'
  | 'eye_l_smile'
  | 'eye_r_smile'
  | 'eye_l_starry'
  | 'eye_r_starry'
  | 'brows'
  | 'brow_l'
  | 'brow_r'
  | 'mouth_closed'
  | 'mouth_half'
  | 'mouth_open'
  | 'mouth_round'
  | 'mouth_wide'
  | 'mouth_smile'
  | 'mouth_pout'
  | 'mouth_cavity'
  | 'mouth_tongue'
  | 'mouth_teeth'
  | 'mouth_lip'
  | 'glasses'
  | 'side_hair_l'
  | 'side_hair_r'
  | 'front_hair'
  | 'ahoge'
  | 'headwear'
  | 'accessory'
  | 'front_prop'
  | 'expression_overlay'
  | 'unknown'

export type SideHint = 'L' | 'R'
export type LeftRightConvention = 'image' | 'character' | 'unknown'

export interface RectPx {
  x: number
  y: number
  w: number
  h: number
}

export interface PointPx {
  x: number
  y: number
}

/** Optional normalized crop inside a shared texture (e.g., a normalized `cropRegion` or a `model.js` pixel crop). */
export interface SourceCrop {
  /** Normalized [0..1] or pixel coordinates depending on `unit`. */
  unit: 'norm' | 'px'
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Optional 2D affine placement from layer pixel space to canvas pixel space:
 *  canvas = translate + rotate(rotation) * scale * (srcPx - anchor). */
export interface AffinePlacement {
  scale: number
  /** Radians, clockwise in screen space (y down). */
  rotation: number
  anchor: PointPx
  position: PointPx
}

/** One layer in the format-independent intermediate representation. */
export interface RigIRLayer {
  id: string
  name: string
  role: SemanticRole
  /** Optional explicit group hint from the source format ('body', 'head', 'face', 'hair', 'accessory', ...). */
  sourceGroup?: string
  /** Optional raw file key / relative path for diagnostics. */
  sourcePath?: string
  /** Decoded image source: either a Blob (PNG/WebP/JPEG) or raw RGBA pixel buffer (from PSD). */
  blob?: Blob
  rgba?: DecodedImage
  /** Drawing order (lower drawn first / farther back). */
  zIndex: number
  /** Placement box in canvas pixels if already cropped, or undefined when full-canvas / needs auto-crop. */
  rect?: RectPx
  /** True if the image buffer is known to be full-canvas (`canvas[0] x canvas[1]`) even when `rect` gives tight bounds. */
  fullCanvas?: boolean
  /** Optional sub-crop to extract from `blob` before placement. */
  crop?: SourceCrop
  /** Optional affine transform to bake into canvas coordinates (used by `model.js` descriptors and transform-placed manifests). */
  affine?: AffinePlacement
  /** Optional pivot in canvas pixels. */
  pivot?: PointPx
  /** Optional parallax depth hint from source (-1..1). */
  depthHint?: number
  /** Optional clip target layer id from source (e.g., `clipBy` or `maskRole`). */
  clipBy?: string
  /** Optional expression id for overlay layers. */
  expression?: string
  /** Optional toggle slot id (e.g., wardrobe / glasses / hat). */
  toggle?: string
  /** Optional toggle exclusive group id. */
  toggleGroup?: string
  /** Whether toggle is enabled by default. */
  toggleDefault?: boolean
  /** Visibility flag in source manifest. */
  visible?: boolean
  /** Opacity 0..1 in source manifest. */
  opacity?: number
  /** Blend mode hint (e.g., 'multiply' | 'add' | 'screen' from a PSD or a project ZIP). */
  blendMode?: string
  /** Whether this layer should swing as an independent physics chain. */
  swingHint?: {
    root?: PointPx
    tip?: PointPx
    strength?: number
  }
}

/** Optional facial and body landmarks in canvas pixels (all fields optional; missing ones are inferred from alpha boxes). */
export interface RigIRLandmarks {
  headPivot?: PointPx
  neckPivot?: PointPx
  headCenter?: PointPx
  faceRadius?: { rx: number; ry: number }
  faceBox?: RectPx
  /** Left/right eye boxes or centers in *image* space (x0 < x1). */
  eyeL?: RectPx
  eyeR?: RectPx
  browL?: RectPx
  browR?: RectPx
  mouth?: RectPx
  cheekL?: PointPx
  cheekR?: PointPx
  earL?: PointPx
  earR?: PointPx
  chest?: { cx: number; cy: number; rx: number; ry: number }
  hairRootY?: number
  hairBottomY?: number
  hipY?: number
  groundY?: number
  eyeSplitX?: number
}

/** Format-independent intermediate representation emitted by every parser. */
export interface RigIR {
  format: ExternalFormatId
  sourceLabel: string
  name: string
  canvas: [number, number]
  /** Whether L/R labels in the source file mean image-left or character-left (resolved geometrically later). */
  lrConvention: LeftRightConvention
  meta?: Partial<ModelMeta>
  landmarks: RigIRLandmarks
  layers: RigIRLayer[]
  /** Optional custom expressions declared by the source format. */
  expressions?: { id: string; label?: string }[]
  /** Optional parser-applied adjustments (e.g. downscaling an 8K PSD) reported under `fixesApplied`. */
  fixes?: string[]
  /** Optional warnings collected during parsing. */
  warnings: string[]
}

/** Raw RGBA image pixel buffer (straight alpha, 4 bytes per pixel). */
export interface DecodedImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** Pluggable image pixel backend: Browser uses Canvas/OffscreenCanvas; Node CLI can pass a pure-JS/sharp backend. */
export interface ImageOps {
  decode(blob: Blob): Promise<DecodedImage>
  /** Optional resized decode used when a high-resolution multi-layer package would otherwise exceed the decode pixel
   *  budget at native size. */
  decodeSized?(blob: Blob, width: number, height: number): Promise<DecodedImage>
  encodePng(image: DecodedImage): Promise<Blob>
}

export interface FormatDetection {
  format: ExternalFormatId
  /** Path of the primary manifest/container file inside the normalized file map (if any). */
  entryFile?: string
  /** Directory prefix (ending in `/` or empty string) where the model resides. */
  baseDir: string
  /** Human-readable name hint derived from folder/file name. */
  nameHint: string
  /** Confidence 0..1. */
  confidence: number
}

export interface ImportDiagnostic {
  level: 'info' | 'warn' | 'error'
  code: string
  message: string
}

export interface ImportReport {
  format: ExternalFormatId
  sourceLabel: string
  name: string
  canvas: [number, number]
  inputLayers: number
  outputLayers: number
  mappedRoles: Record<string, string>
  unmappedLayers: string[]
  fixesApplied: string[]
  diagnostics: ImportDiagnostic[]
  /** Overall compatibility & rig completeness score (0..100). */
  score: number
}

export interface ImportOptions {
  /** Abort cancellation signal. */
  signal?: AbortSignal
  /** Optional progress callback. */
  onProgress?: (info: { step: 'unpack' | 'parse' | 'compile'; progress: number }) => void
  /** Include background layers (default: false, keeps transparent VTuber canvas for OBS/Stage). */
  includeBackground?: boolean
  /** Auto-enable LivLiv Format 4.3 effects (`shading`, `bangs_shadow`, `relief`, `lash_bounce`, `eye_jelly`, `eye_shine`, `hair_wave`, `talk_coupling`). Default: true. */
  enableEffects?: boolean
  /** Auto-generate pinchable SoftParts cheeks (and upright ears when present). Default: true. */
  enableSoftParts?: boolean
  /** Auto-generate toggles for glasses/headwear/wardrobe accessories. Default: true. */
  enableToggles?: boolean
  /** Auto-generate swinging `rig.chains` for twintails, ribbons, straps, tails, ahoge. Default: true. */
  enableChains?: boolean
  /** Custom pixel backend (defaults to browser Canvas2D; Node CLI supplies its own PNG codec). */
  imageOps?: ImageOps
  /** Optional explicit character name override. */
  name?: string
}

/** Compiled LivLiv v4.3 package ready to feed straight into `player.load(result.files)` or `packLivLiv(result)`. */
export interface ImportedModel {
  format: ExternalFormatId
  /** Standard LivLiv v4 JSON object (validated through `readModel()`). */
  modelJson: Record<string, unknown>
  /** Validated runtime ModelDef. */
  model: ModelDef
  /** Complete in-memory package files (`model.json`, `textures/*.png`, optional `cover.png`), ready for `player.load(files)`. */
  files: Map<string, Blob>
  /** Detailed diagnostic and compatibility QA report. */
  report: ImportReport
}

/** Any source `importModel()` can ingest: URL, File/Blob (ZIP/.livliv/.mbtk/.k2d/.psd), FileList, or path->Blob map. */
export type ImportSource =
  | string
  | URL
  | Blob
  | FileList
  | Iterable<File>
  | Map<string, Blob>
  | Record<string, Blob>
