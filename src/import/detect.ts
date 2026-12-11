// Format sniffer and path resolver for layered part packages: part-list manifests, .k2d / .psd files, loose RGBA part folders.
import { LivLivError } from '../errors'
import { FORMAT, LEGACY_FORMAT, LIMITS } from '../runtime/format'
import { readBytes, readText } from './budget'
import type { ExternalFormatId, FormatDetection } from './types'

/** Normalize a file path inside a package: forward slashes, strip leading `./` or `/`, strip query/hash. */
export function normPath(path: string): string {
  return path.split(/[?#]/)[0].replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '')
}

/** Directory prefix of a path (with trailing `/` if nested, else `''`). */
export function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i >= 0 ? path.slice(0, i + 1) : ''
}

/** Base file name (after the last `/`). */
export function baseOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i >= 0 ? path.slice(i + 1) : path
}

/** A manifest's part lists (`layers`, `parts`, and `model.parts` in an envelope) hold at most LIMITS.layers entries:
 *  each entry is looked up among all the files. */
export function checkPartLists(raw: Record<string, unknown> | null | undefined): void {
  const model = raw?.model as Record<string, unknown> | null | undefined
  for (const list of [raw?.layers, raw?.parts, model?.parts]) {
    if (Array.isArray(list) && list.length > LIMITS.layers) {
      throw new LivLivError('too-large', `LivLiv import: the manifest lists ${list.length} parts, more than ${LIMITS.layers}`)
    }
  }
}

/** Resolve a relative asset reference against a base directory with progressive fallbacks. */
export function resolveAsset(files: Map<string, Blob>, ref: string, baseDir: string): { path: string; blob: Blob } | null {
  const clean = normPath(ref)
  if (!clean) return null
  const candidates = [
    baseDir + clean,
    clean,
  ]
  // Strip common web public prefixes like "public/", "assets/", "model/", "presets/xxx/"
  const stripped = clean.replace(/^(?:public\/|assets\/|model\/)/, '')
  if (stripped !== clean) {
    candidates.push(baseDir + stripped, stripped)
  }
  // Try relative to parent if ref starts with "../"
  if (ref.startsWith('../') && baseDir) {
    const parts = baseDir.replace(/\/$/, '').split('/')
    let rel = ref
    while (rel.startsWith('../') && parts.length) { parts.pop(); rel = rel.slice(3) }
    candidates.push((parts.length ? parts.join('/') + '/' : '') + normPath(rel))
  }
  for (const c of candidates) {
    const hit = files.get(c)
    if (hit) return { path: c, blob: hit }
  }
  // Suffix match (e.g., ref = "/presets/sample/parts/body.png" vs file = "sample/parts/body.png")
  const lc = clean.toLowerCase()
  const base = baseOf(lc)
  let suffixHit: { path: string; blob: Blob } | null = null
  let baseHit: { path: string; blob: Blob } | null = null
  for (const [k, b] of files) {
    const kl = k.toLowerCase()
    if (kl === lc || kl.endsWith('/' + lc)) return { path: k, blob: b }
    if (!suffixHit && stripped && kl.endsWith('/' + stripped.toLowerCase())) suffixHit = { path: k, blob: b }
    if (!baseHit && baseOf(kl) === base) baseHit = { path: k, blob: b }
  }
  return suffixHit ?? baseHit
}

/** Check whether a Blob starts with Adobe PSD magic bytes (`8BPS`). */
export async function isPsd(blob: Blob): Promise<boolean> {
  if (blob.size < 26) return false
  const h = await readBytes(blob.slice(0, 4), 4)
  return h[0] === 0x38 && h[1] === 0x42 && h[2] === 0x50 && h[3] === 0x53 // '8BPS'
}

/** Check whether a Blob starts with `.k2d` bundle magic bytes (`K2D1`). */
export async function isK2d(blob: Blob): Promise<boolean> {
  if (blob.size < 16) return false
  const h = await readBytes(blob.slice(0, 4), 4)
  return h[0] === 0x4b && h[1] === 0x32 && h[2] === 0x44 && h[3] === 0x31 // 'K2D1'
}

/** True for supported raster layer extensions. */
export function isImageFile(path: string): boolean {
  return /\.(?:png|webp|jpe?g)$/i.test(path)
}

/** Pick shallowest file matching predicate. */
function pickShallowest(paths: Iterable<string>, pred: (path: string, base: string) => boolean): string | undefined {
  let best: string | undefined
  for (const p of paths) {
    const b = baseOf(p).toLowerCase()
    if (!pred(p, b)) continue
    if (best === undefined || p.length < best.length) best = p
  }
  return best
}

function safeJson(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function guessNameFromPaths(paths: Iterable<string>, entryFile?: string): string {
  if (entryFile) {
    const dir = dirOf(entryFile).replace(/\/$/, '')
    const seg = baseOf(dir)
    if (seg && !/^(?:public|model|assets|parts|layers|stage|presets|js|src)$/i.test(seg)) return seg
    const stem = baseOf(entryFile).replace(/\.(?:json|psd|k2d|js|zip|mbtk|livliv)$/i, '')
    if (stem && !/^(?:model|rig|rig\.model|rig_manifest|rig_config|manifest|project|layers)$/i.test(stem)) return stem
  }
  for (const p of paths) {
    const seg = p.split('/')[0]
    if (seg && !isImageFile(seg) && !/\.(?:json|js|ts|txt|md|py)$/i.test(seg) && !/^(?:parts|layers|textures|img|assets|public|model|js|src)$/i.test(seg)) return seg
  }
  return 'Imported Character'
}

/** Inspect a map of unpacked package files and determine which format family it belongs to. */
export async function detectFormat(files: Map<string, Blob>): Promise<FormatDetection> {
  const keys = [...files.keys()]
  if (!keys.length) {
    return { format: 'loose', baseDir: '', nameHint: 'Empty', confidence: 0 }
  }

  // 1. Binary single-file containers (.k2d, .psd)
  for (const k of keys) {
    const b = files.get(k)!
    if (k.toLowerCase().endsWith('.k2d') || (await isK2d(b))) {
      return { format: 'k2d', entryFile: k, baseDir: dirOf(k), nameHint: guessNameFromPaths(keys, k), confidence: 1 }
    }
  }
  for (const k of keys) {
    const b = files.get(k)!
    if (k.toLowerCase().endsWith('.psd') || (await isPsd(b))) {
      return { format: 'psd', entryFile: k, baseDir: dirOf(k), nameHint: guessNameFromPaths(keys, k), confidence: 1 }
    }
  }

  // 2. Inspect JSON manifests in shallowest-first order
  const jsonPaths = keys
    .filter((k) => k.toLowerCase().endsWith('.json') && !/(?:^|\/)(?:package(?:-lock)?|tsconfig|wrangler|voice_.*|characters|index)\.json$/i.test(k))
    .sort((a, b) => a.length - b.length)

  // Prefer known manifest filenames first
  const priorityRe = /(?:^|\/)(?:model|rig\.model|rig|rig_manifest|rig_config|manifest|project|layers|history\.manifest)\.json$/i
  jsonPaths.sort((a, b) => {
    const pa = priorityRe.test(a) ? 0 : 1
    const pb = priorityRe.test(b) ? 0 : 1
    return pa !== pb ? pa - pb : a.length - b.length
  })

  for (const jp of jsonPaths) {
    const blob = files.get(jp)!
    if (blob.size > LIMITS.modelJson) continue
    const obj = safeJson(await readText(blob, LIMITS.modelJson, jp))
    if (!obj) continue
    const fmt = classifyManifestJson(obj, baseOf(jp).toLowerCase())
    if (fmt) {
      return {
        format: fmt,
        entryFile: jp,
        baseDir: dirOf(jp),
        nameHint: typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : typeof obj.modelName === 'string' && obj.modelName.trim()
            ? obj.modelName.trim()
            : typeof obj.project_name === 'string' && obj.project_name.trim()
              ? obj.project_name.trim()
              : guessNameFromPaths(keys, jp),
        confidence: 1,
      }
    }
  }

  // 3. JavaScript descriptor files (`model.js` with `DEFAULT_MODEL = { layers: [...] }`)
  const kumiJs = pickShallowest(keys, (_p, b) => b === 'model.js')
  if (kumiJs && files.get(kumiJs)!.size <= LIMITS.modelJson) {
    const txt = await readText(files.get(kumiJs)!, LIMITS.modelJson, kumiJs)
    if (/DEFAULT_MODEL\s*=/.test(txt) && /layers\s*:/.test(txt)) {
      return { format: 'kumi', entryFile: kumiJs, baseDir: dirOf(kumiJs), nameHint: guessNameFromPaths(keys, kumiJs), confidence: 0.95 }
    }
  }

  // 4. Fallback: loose RGBA PNG/WebP directory
  const images = keys.filter(isImageFile)
  if (images.length >= 2) {
    // Common directory of images
    const firstImg = images.sort((a, b) => a.length - b.length)[0]
    return { format: 'loose', baseDir: dirOf(firstImg), nameHint: guessNameFromPaths(keys), confidence: 0.65 }
  }

  return { format: 'loose', baseDir: '', nameHint: guessNameFromPaths(keys), confidence: 0.2 }
}

/** Classify a parsed JSON manifest into its exact ExternalFormatId. */
export function classifyManifestJson(obj: Record<string, unknown>, baseName: string): ExternalFormatId | null {
  const format = typeof obj.format === 'string' ? obj.format : ''
  const schema = typeof obj.schema === 'string' ? obj.schema : ''

  // Native LivLiv
  if (format === FORMAT || format === LEGACY_FORMAT || (Array.isArray(obj.canvas) && obj.anchors && Array.isArray(obj.layers) && baseName === 'model.json')) {
    return 'livliv'
  }
  // Dotted rig schema `mixel.<kind>.rig.v1` (parts, optional wardrobe slots)
  if (/^mixel\.\w+\.rig\b/.test(schema)) return 'mixel'
  // `komarig/v1` rig (single model or history backup)
  if (schema === 'komarig/v1' || schema === 'komarig-history/v1') return 'komarig'
  // `<tool>/parts@1` manifest: cropped part PNGs placed at (x, y) in `parts[]`
  if (/^[\w.-]+\/parts@\d+$/.test(format) && Array.isArray(obj.parts)) return 'lobehub'
  // `zero-sdk-<kind>-rig/v1` schema: parts with crop regions and masks
  if (/^zero-sdk-[\w-]+-rig\//.test(schema)) return 'zerosdk'
  // `.mbtk` package (`format: 'mabataki'`)
  if (format === 'mabataki') return 'mabataki'
  // `format: 'kirie-model'`
  if (format === 'kirie-model') return 'kirie'

  // Project ZIP: `project.json` (`project_id` / `recommended_crops` / layers[].name_jp) + `parts/*.png`
  if (
    Array.isArray(obj.layers) &&
    (typeof obj.project_id === 'string' || typeof obj.recommended_crops === 'object' ||
      (obj.layers.length > 0 && typeof (obj.layers[0] as Record<string, unknown>)?.name_jp === 'string'))
  ) {
    return 'sayaka'
  }

  // `rig.json` part list (`canvasWidth` & `canvasHeight` & `parts[]`)
  if (typeof obj.canvasWidth === 'number' && typeof obj.canvasHeight === 'number' && Array.isArray(obj.parts)) {
    return 'langcore'
  }

  // `rig.json` with landmarks (`width` & `height` & `landmarks` & `parts[]` with `imageUrl` or `role`);
  // leftEye / rightEye landmarks are a `komarig/v1` model without its envelope
  if (typeof obj.width === 'number' && typeof obj.height === 'number' && Array.isArray(obj.parts) && obj.landmarks && typeof obj.landmarks === 'object') {
    const lm = obj.landmarks as Record<string, unknown>
    if (lm.eyeR || lm.eyeL || lm.neckPivot) return 'return7'
    if (lm.leftEye || lm.rightEye) return 'komarig'
    return 'return7'
  }

  // `rig_manifest.json` (`canvasW` & `canvasH` & `anchors` & `layers[]`)
  if (typeof obj.canvasW === 'number' && typeof obj.canvasH === 'number' && Array.isArray(obj.layers)) {
    return 'fanhhh'
  }
  // Transform-placed `rig_manifest.json` (`canvasSize` & `parts[]` with `naturalSize`)
  if (obj.canvasSize && typeof obj.canvasSize === 'object' && Array.isArray(obj.parts)) {
    return 'fanhhh'
  }

  // `rig_config.json` (`width` & `height` & string[] `layers`, or eyeLeft / eyeRight)
  if (
    typeof obj.width === 'number' &&
    typeof obj.height === 'number' &&
    Array.isArray(obj.layers) &&
    (typeof obj.layers[0] === 'string' || obj.eyeLeft || obj.eyeRight)
  ) {
    return 'vitasid'
  }

  // `project.json` layer list (`width` & `height` & `layers[]` with `image`)
  if (
    typeof obj.width === 'number' &&
    typeof obj.height === 'number' &&
    Array.isArray(obj.layers) &&
    obj.layers.length > 0 &&
    typeof (obj.layers[0] as Record<string, unknown>)?.image === 'string'
  ) {
    return 'jeff'
  }

  // `model.js` descriptor saved as JSON (`reference` & `layers[]` with `s`/`r`/`a`/`p` & `rig`)
  if (obj.reference && Array.isArray(obj.layers) && obj.rig) {
    return 'kumi'
  }

  // Generic `layers[]` / `parts[]` list
  if (Array.isArray(obj.layers) && obj.layers.length > 0 && typeof obj.layers[0] === 'object') {
    return 'loose'
  }
  if (Array.isArray(obj.parts) && obj.parts.length > 0 && typeof obj.parts[0] === 'object') {
    return 'loose'
  }
  return null
}
