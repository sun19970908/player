// @livliv-dev/player/import: zero-dependency importer that compiles layered part packages made by other tools (part-list
// manifests such as `rig.json` / `rig_manifest.json` / `rig_config.json` / `manifest.json` / `project.json`, `model.js`
// descriptors, `.k2d` and `.mbtk` packs, layered `.psd`, ZIPs or folders of part PNGs) into standard LivLiv Format 4.3
// models playable directly by `Player` with zero changes to the core runtime.
import type { LoadOptions } from './base'
import { LivLivError } from './errors'
import type { ModelInfo, Player } from './index'
import { LIMITS, readModel } from './runtime/format'
import { isZip, unzip, ZIP_LIMITS } from './zip'
import { listZip, zipOf } from './import/zip-select'
import { PixelBudget, readJson, readText } from './import/budget'
import { browserImageOps } from './import/browser-ops'
import { compileWithBudget } from './import/compile'
import { baseOf, checkPartLists, classifyManifestJson, detectFormat, dirOf, isImageFile, isK2d, isPsd, normPath } from './import/detect'
import { extractJsObjectLiteral, parseFanhhh, parseJeff, parseKumi, parseVitasid } from './import/parsers/fanhhh'
import { parseK2d } from './import/parsers/k2d'
import { parseKomaMixelOrZeroSdk } from './import/parsers/komarig'
import { parseLangCoreOrReturn7 } from './import/parsers/langcore'
import { parseKirie, parseLobeHub, parseMabataki } from './import/parsers/lobehub'
import { parseLooseFolder, parsePsd, parseSayakaProject } from './import/parsers/psd'
import type {
  DecodedImage,
  ExternalFormatId,
  FormatDetection,
  ImageOps,
  ImportDiagnostic,
  ImportedModel,
  ImportOptions,
  ImportReport,
  ImportSource,
  RigIR,
} from './import/types'

export { detectFormat, isK2d, isPsd } from './import/detect'
export { packLivLiv } from './import/pack'
export { compileRigIR } from './import/compile'
export { browserImageOps } from './import/browser-ops'
export { classifySemanticRole } from './import/semantics'
export type {
  DecodedImage,
  ExternalFormatId,
  FormatDetection,
  ImageOps,
  ImportDiagnostic,
  ImportedModel,
  ImportOptions,
  ImportReport,
  ImportSource,
  RigIR,
}

/** A reader for one package on the web, as Player's `modelFiles()` reads one: each file read as it streams, at most
 *  `limit` bytes for one file and ZIP_LIMITS.bytes for all of them together. */
function webReader(signal?: AbortSignal) {
  let total = 0
  const tooLarge = (url: URL, limit: number) => new LivLivError('too-large', limit
    ? `LivLiv import: ${url.pathname} is larger than ${limit} bytes`
    : `LivLiv import: the package's files are larger than ${ZIP_LIMITS.bytes} bytes in all`)
  return async (url: URL, limit: number = ZIP_LIMITS.bytes): Promise<Blob> => {
    const r = await fetch(url, { signal }).catch((e) => {
      if (signal?.aborted || (e as Error)?.name === 'AbortError') throw e
      throw new LivLivError('unreachable', `LivLiv import: could not load ${url.pathname}: unreachable or missing CORS header`, { cause: e })
    })
    if (!r.ok) throw new LivLivError('http', `LivLiv import: could not load ${url.pathname} (HTTP ${r.status})`, { status: r.status })
    const reader = r.body?.getReader(), chunks: Uint8Array<ArrayBuffer>[] = []
    if (!reader) {
      const blob = await r.blob()
      total += blob.size
      if (blob.size > limit || total > ZIP_LIMITS.bytes) throw tooLarge(url, blob.size > limit ? limit : 0)
      return blob
    }
    let size = 0
    try {
      for (;;) {
        signal?.throwIfAborted()
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength; total += value.byteLength
        if (size > limit || total > ZIP_LIMITS.bytes) throw tooLarge(url, size > limit ? limit : 0)
        chunks.push(value)
      }
    } catch (error) { await reader.cancel(error); throw error }
    return new Blob(chunks, { type: r.headers.get('content-type') ?? '' })
  }
}

/** Collect all image URLs referenced by a remote manifest JSON/JS so URL-based external models load cleanly. */
function collectAssetRefs(raw: Record<string, unknown>, format: ExternalFormatId): string[] {
  const refs = new Set<string>()
  const add = (v: unknown) => { if (typeof v === 'string' && v.trim() && !/^data:/i.test(v)) refs.add(v.trim()) }
  const walkList = (arr: unknown, keys: string[], fallbackPrefix = '') => {
    if (!Array.isArray(arr)) return
    for (const item of arr) {
      if (typeof item === 'string') {
        add(`${fallbackPrefix}${item}.png`)
      } else if (item && typeof item === 'object') {
        const o = item as Record<string, unknown>
        let found = false
        for (const k of keys) {
          if (typeof o[k] === 'string' && (o[k] as string).trim()) { add(o[k]); found = true }
        }
        if (!found && typeof o.id === 'string' && fallbackPrefix) add(`${fallbackPrefix}${o.id}.png`)
      }
    }
  }
  if (format === 'livliv') {
    walkList(raw.layers, ['texture', 'mask', 'talk', 'brow_tex'])
    if (Array.isArray(raw.layers)) {
      for (const l of raw.layers as Record<string, unknown>[]) {
        if (Array.isArray(l?.frames)) for (const f of l.frames) add(f)
      }
    }
    if (raw.files && typeof raw.files === 'object') {
      for (const v of Object.values(raw.files as Record<string, unknown>)) add(v)
    }
  } else if (format === 'langcore' || format === 'return7' || format === 'komarig' || format === 'mixel' || format === 'zerosdk' || format === 'lobehub' || format === 'kirie') {
    walkList(raw.parts, ['src', 'imageUrl', 'file'], 'parts/')
  } else if (format === 'fanhhh') {
    walkList(raw.layers, ['file', 'src'], '')
    walkList(raw.parts, ['file', 'src'], 'parts/')
  } else if (format === 'vitasid') {
    walkList(raw.layers, ['file'], 'parts/')
    add('parts/eye_closed_left.png')
    add('parts/eye_closed_right.png')
    add('parts/mouth_open.png')
  } else if (format === 'kumi' || format === 'jeff') {
    walkList(raw.layers, ['src', 'image', 'file'])
  } else if (format === 'mabataki' && raw.images && typeof raw.images === 'object') {
    for (const v of Object.values(raw.images as Record<string, unknown>)) add(v)
  } else if (format === 'sayaka') {
    walkList(raw.layers, ['file'], 'parts/')
  }
  return [...refs]
}

async function unpackUrl(urlStr: string, options: ImportOptions): Promise<Map<string, Blob>> {
  const baseUri = typeof document !== 'undefined' ? document.baseURI : undefined
  const url = new URL(urlStr, baseUri)
  const lower = url.pathname.toLowerCase()
  const read = webReader(options.signal)

  // Single binary containers (.zip, .livliv, .mbtk, .k2d, .psd)
  if (/\.(?:livliv|zip|mbtk|k2d|psd)$/i.test(lower)) {
    const b = await read(url)
    if (await isZip(b)) return unzip(b, options.signal)
    const name = decodeURIComponent(url.pathname.split('/').pop() || 'model.bin')
    return new Map([[name, b]])
  }

  // Remote manifest file (.json or model.js) or folder URL
  let manifestUrl = url
  let manifestText = ''
  if (/\.(?:json|js)$/i.test(lower)) {
    manifestText = await readText(await read(url, ZIP_LIMITS.modelJson), ZIP_LIMITS.modelJson, url.pathname)
  } else {
    const folder = url.href.replace(/\/?$/, '/')
    const probes = ['model.json', 'rig.json', 'rig.model.json', 'manifest.json', 'rig_manifest.json', 'rig_config.json', 'project.json']
    let found = false
    for (const p of probes) {
      const blob = await read(new URL(folder + p), ZIP_LIMITS.modelJson).catch((e) => {
        if ((e as LivLivError).code === 'http' || (e as LivLivError).code === 'unreachable') return null
        throw e
      })
      if (blob) {
        manifestUrl = new URL(folder + p)
        manifestText = await readText(blob, ZIP_LIMITS.modelJson, p)
        found = true
        break
      }
    }
    if (!found) throw new LivLivError('missing-file', `LivLiv import: no recognized model manifest found under ${url.href}`)
  }

  const fileName = decodeURIComponent(manifestUrl.pathname.split('/').pop() || 'manifest.json')
  const files = new Map<string, Blob>([[fileName, new Blob([manifestText], { type: 'application/json' })]])

  let parsed: Record<string, unknown> | null = null
  let fmt: ExternalFormatId = 'loose'
  if (fileName.toLowerCase().endsWith('.js')) {
    parsed = extractJsObjectLiteral(manifestText)
    fmt = 'kumi'
  } else {
    parsed = JSON.parse(manifestText) as Record<string, unknown>
    fmt = classifyManifestJson(parsed, fileName.toLowerCase()) ?? 'loose'
  }
  if (!parsed) throw new LivLivError('not-a-model', `LivLiv import: could not parse ${manifestUrl.href}`)

  const refs = collectAssetRefs(parsed, fmt)
  if (refs.length >= ZIP_LIMITS.entries) throw new LivLivError('too-large', `LivLiv import: the manifest names more than ${ZIP_LIMITS.entries - 1} files`)
  const baseUrl = new URL('.', manifestUrl)
  // Player's rule for a model's files on the web: the same origin, under the manifest's folder, no encoded slashes
  const inFolder = (u: URL) => u.origin === baseUrl.origin && u.pathname.startsWith(baseUrl.pathname) && !/%(?:2f|5c)/i.test(u.pathname)
  let done = 0
  await Promise.all(refs.map(async (ref) => {
    // Handle site-absolute paths like "/presets/sample/parts/body.png" by looking for them under the manifest's folder
    const tryUrls = [new URL(ref.replace(/^\//, ''), baseUrl)]
    if (ref.includes('/parts/')) tryUrls.unshift(new URL('parts/' + ref.split('/parts/').pop()!, baseUrl))
    for (const u of tryUrls) {
      if (!inFolder(u)) continue
      try {
        const b = await read(u)
        files.set(normPath(ref), b)
        break
      } catch (e) {
        if (options.signal?.aborted || (e as LivLivError).code === 'too-large') throw e
      }
    }
    done++
    options.onProgress?.({ step: 'unpack', progress: refs.length ? done / refs.length : 1 })
  }))
  return files
}

const STUDIO_AUX_DIR_RE = /(?:^|\/)(?:raw|crops|head_refs|expr_refs|refs|reference|references|thumbs|thumbnails|preview|previews|history|backups?|docs)\//i
const LOOSE_SKIP_STEM_RE = /^(?:full|source|original|master|master_front|composite|preview|thumb|thumbnail|cover|avatar|all|input|reference|ref|sheet)/i

/** Unpack a ZIP archive for import. Normal archives within ZIP_LIMITS.bytes unpack in one pass; oversized studio
 *  archives (e.g. a studio project's ZIP carrying hundreds of MiB of `raw/` or reference sheets) inspect only their
 *  manifests first and selectively inflate just the active model layers so ZIP_LIMITS.bytes still bounds extraction. */
async function unzipForImport(blob: Blob, signal?: AbortSignal): Promise<Map<string, Blob>> {
  const listing = await listZip(blob, signal)
  const entries = listing.entries
  let totalUsize = 0
  for (const e of entries) totalUsize += e.usize
  if (totalUsize <= ZIP_LIMITS.bytes) return unzip(blob, signal)

  // Pass 1: inflate only small manifest files (JSON / model.js) outside auxiliary studio directories
  const manifestNames = new Set(entries
    .filter((e) => /\.(?:json|js)$/i.test(e.name) && e.usize <= LIMITS.modelJson && !STUDIO_AUX_DIR_RE.test(normPath(e.name)))
    .map((e) => e.name))
  const rawManifests = await unzip(zipOf(blob, listing, manifestNames), signal)
  const manifests = new Map<string, Blob>()
  rawManifests.forEach((b, k) => manifests.set(normPath(k), b))
  const det = await detectFormat(manifests)

  // Map normalized paths back to raw ZIP entry names for exact selection
  const normEntries = entries.map((e) => ({ raw: e.name, norm: normPath(e.name), lc: normPath(e.name).toLowerCase() }))
  const byNorm = new Map<string, string>(normEntries.map((e) => [e.norm, e.raw]))
  const keepRaw = new Set<string>()
  const pickRef = (ref: string, baseDir: string): string | null => {
    const clean = normPath(ref)
    if (!clean) return null
    const stripped = clean.replace(/^(?:public\/|assets\/|model\/)/, '')
    for (const c of [baseDir + clean, clean, ...(stripped !== clean ? [baseDir + stripped, stripped] : [])]) {
      const hit = byNorm.get(c)
      if (hit) return hit
    }
    const lc = clean.toLowerCase(), slc = stripped.toLowerCase(), base = baseOf(lc)
    let suffixHit: string | null = null, baseHit: string | null = null
    for (const e of normEntries) {
      if (e.lc === lc || e.lc.endsWith('/' + lc)) return e.raw
      if (!suffixHit && slc && e.lc.endsWith('/' + slc)) suffixHit = e.raw
      if (!baseHit && baseOf(e.lc) === base && !STUDIO_AUX_DIR_RE.test(e.norm)) baseHit = e.raw
    }
    return suffixHit ?? baseHit
  }

  if (det.entryFile) {
    const entryRaw = byNorm.get(det.entryFile)
    if (entryRaw) keepRaw.add(entryRaw)
    const entryBlob = manifests.get(det.entryFile)
    if (entryBlob) {
      let parsed: Record<string, unknown> | null = null
      if (det.format === 'kumi' && det.entryFile.toLowerCase().endsWith('.js')) {
        parsed = extractJsObjectLiteral(await readText(entryBlob, LIMITS.modelJson, det.entryFile))
      } else if (det.entryFile.toLowerCase().endsWith('.json')) {
        try { parsed = await readJson(entryBlob, LIMITS.modelJson, det.entryFile) } catch { /* ignore */ }
      }
      if (parsed) {
        checkPartLists(parsed)
        if (det.format === 'sayaka') {
          const rawLayers = Array.isArray(parsed.layers) ? parsed.layers : []
          for (let i = 0; i < rawLayers.length; i++) {
            const l = rawLayers[i] as Record<string, unknown>
            if (!l || typeof l !== 'object' || l.visible === false || l.hidden === true) continue
            const id = typeof l.id === 'string' ? l.id : `sayaka_${i}`
            const hit = pickRef(`parts/${id}.png`, det.baseDir)
              ?? pickRef(`raw/${id}.png`, det.baseDir)
              ?? pickRef(`${id}.png`, det.baseDir)
            if (hit) keepRaw.add(hit)
          }
        } else if (det.format !== 'loose' && det.format !== 'psd' && det.format !== 'k2d') {
          for (const ref of collectAssetRefs(parsed, det.format)) {
            const hit = pickRef(ref, det.baseDir)
            if (hit) keepRaw.add(hit)
          }
        }
      }
    }
  } else {
    // No manifest: keep non-auxiliary part images only
    for (const e of normEntries) {
      if (!isImageFile(e.norm) || STUDIO_AUX_DIR_RE.test(e.norm)) continue
      if (LOOSE_SKIP_STEM_RE.test(baseOf(e.norm).replace(/\.[^.]+$/, ''))) continue
      keepRaw.add(e.raw)
    }
  }

  if (keepRaw.size === 0) return unzip(blob, signal)
  // the manifests inflated above count toward the same ZIP_LIMITS.bytes as the parts: the two passes together never
  // inflate more than one package may (unzip() stops an entry at its listed size); a kept manifest is reused
  const partNames = new Set([...keepRaw].filter((name) => !rawManifests.has(name)))
  let total = 0
  rawManifests.forEach((b) => { total += b.size })
  for (const e of entries) if (partNames.has(e.name)) total += e.usize
  if (total > ZIP_LIMITS.bytes) throw new LivLivError('too-large', `LivLiv: the package's chosen files come to ${total} bytes, more than ${ZIP_LIMITS.bytes}`)
  const parts = await unzip(zipOf(blob, listing, partNames), signal)
  rawManifests.forEach((b, name) => { if (keepRaw.has(name)) parts.set(name, b) })
  return parts
}

async function unpackSource(source: ImportSource, options: ImportOptions): Promise<Map<string, Blob>> {
  if (typeof source === 'string' || source instanceof URL) {
    return unpackUrl(String(source), options)
  }
  if (source instanceof Blob) {
    if (await isZip(source)) return unzipForImport(source, options.signal)
    const name = ((source as File).name || ((await isK2d(source)) ? 'model.k2d' : (await isPsd(source)) ? 'model.psd' : 'model.bin'))
    return new Map([[normPath(name), source]])
  }
  const files = new Map<string, Blob>()
  if (source instanceof Map) {
    source.forEach((b, k) => files.set(normPath(k), b))
  } else if (Symbol.iterator in source) {
    for (const f of source as Iterable<File>) files.set(normPath(f.webkitRelativePath || f.name), f)
  } else {
    for (const [k, b] of Object.entries(source)) files.set(normPath(k), b)
  }
  // If user dropped/picked a single container archive inside a FileList, unpack it automatically
  if (files.size === 1) {
    const [[, only]] = [...files.entries()]
    if (await isZip(only)) return unzipForImport(only, options.signal)
  }
  return files
}

/**
 * Import and compile any supported layered part package (or native `.livliv`) into a validated LivLiv v4.3
 * package (`ImportedModel`) with its file map ready for `player.load(imported.files)` or `packLivLiv(imported)`.
 */
export async function importModel(source: ImportSource, options: ImportOptions = {}): Promise<ImportedModel> {
  options.signal?.throwIfAborted()
  options.onProgress?.({ step: 'unpack', progress: 0 })
  const files = await unpackSource(source, options)
  options.signal?.throwIfAborted()
  options.onProgress?.({ step: 'parse', progress: 0 })

  const det = await detectFormat(files)
  const nameHint = options.name?.trim() || det.nameHint
  // every pixel this import allocates is spent from one budget
  const px = new PixelBudget(options.imageOps ?? browserImageOps())

  // Fast passthrough for native LivLiv models (zero re-encoding!)
  if (det.format === 'livliv' && det.entryFile) {
    const rawJson = await readJson(files.get(det.entryFile)!, undefined, det.entryFile)
    const model = readModel(rawJson)
    const base = det.baseDir
    const normalizedFiles = new Map<string, Blob>()
    for (const [k, b] of files) {
      const rel = base && k.startsWith(base) ? k.slice(base.length) : k
      normalizedFiles.set(rel, b)
    }
    return {
      format: 'livliv',
      modelJson: rawJson,
      model,
      files: normalizedFiles,
      report: {
        format: 'livliv',
        sourceLabel: 'Native LivLiv Model',
        name: model.name,
        canvas: model.canvas,
        inputLayers: model.layers.length,
        outputLayers: model.layers.length,
        mappedRoles: Object.fromEntries(model.layers.map((l) => [l.id, l.role || l.group])),
        unmappedLayers: [],
        fixesApplied: [],
        diagnostics: [],
        score: 100,
      },
    }
  }

  let ir: RigIR
  if (det.format === 'k2d' && det.entryFile) {
    ir = await parseK2d(files.get(det.entryFile)!, nameHint, px)
  } else if (det.format === 'psd' && det.entryFile) {
    ir = await parsePsd(files.get(det.entryFile)!, nameHint, px, options.signal)
  } else if (det.format === 'kumi' && det.entryFile) {
    const txt = await readText(files.get(det.entryFile)!, undefined, det.entryFile)
    const raw = det.entryFile.toLowerCase().endsWith('.js')
      ? extractJsObjectLiteral(txt)
      : (JSON.parse(txt) as Record<string, unknown>)
    if (!raw) throw new LivLivError('not-a-model', `LivLiv import: could not parse the model descriptor in ${det.entryFile}`)
    checkPartLists(raw)
    // a `model.js` often lives in `js/model.js`, with `img/*.png` one directory above `js/`
    const parentDir = det.baseDir.endsWith('js/') ? det.baseDir.slice(0, -3) : det.baseDir
    ir = await parseKumi(raw, files, parentDir, nameHint)
  } else if (det.entryFile && det.format !== 'loose') {
    const raw = await readJson(files.get(det.entryFile)!, undefined, det.entryFile)
    checkPartLists(raw)
    const base = det.baseDir
    switch (det.format) {
      case 'langcore':
      case 'return7':
        ir = await parseLangCoreOrReturn7(raw, files, base, nameHint, det.format)
        break
      case 'komarig':
      case 'mixel':
      case 'zerosdk':
        ir = await parseKomaMixelOrZeroSdk(raw, files, base, nameHint, det.format)
        break
      case 'lobehub':
        ir = await parseLobeHub(raw, files, base, nameHint)
        break
      case 'mabataki':
        ir = await parseMabataki(raw, files, base, nameHint)
        break
      case 'kirie':
        ir = await parseKirie(raw, files, base, nameHint)
        break
      case 'fanhhh':
        ir = await parseFanhhh(raw, files, base, nameHint)
        break
      case 'vitasid':
        ir = await parseVitasid(raw, files, base, nameHint)
        break
      case 'jeff':
        ir = await parseJeff(raw, files, base, nameHint)
        break
      case 'sayaka':
        ir = await parseSayakaProject(raw, files, base, nameHint)
        break
      default:
        ir = await parseLooseFolder(files, base, nameHint, raw)
    }
  } else {
    let optJson: Record<string, unknown> | undefined
    if (det.entryFile && det.entryFile.toLowerCase().endsWith('.json')) {
      try { optJson = await readJson(files.get(det.entryFile)!, undefined, det.entryFile) } catch { /* ignore */ }
    }
    checkPartLists(optJson)
    ir = await parseLooseFolder(files, det.baseDir, nameHint, optJson)
  }

  if (ir.layers.length === 0 && det.entryFile && det.format !== 'psd' && det.format !== 'k2d' && ![...files.keys()].some(isImageFile)) {
    throw new LivLivError(
      'missing-file',
      `LivLiv import: "${det.entryFile}" was opened without its part PNGs. Drop or pick the whole folder (including parts/ or img/), or zip the folder and open the .zip.`,
    )
  }

  options.onProgress?.({ step: 'compile', progress: 0.5 })
  const compiled = await compileWithBudget(ir, options, px)
  options.onProgress?.({ step: 'compile', progress: 1 })
  return compiled
}

/**
 * Drop-in loader for any `Player` instance: plays native `.livliv` models directly and compiles any supported layered
 * part package (part-list manifests, `model.js` descriptors, `.k2d`, `.mbtk`, layered `.psd`, or loose RGBA folders).
 */
export async function loadAny(
  player: Player,
  source: ImportSource,
  options: ImportOptions & LoadOptions = {},
): Promise<{ info: ModelInfo; imported: ImportedModel; report: ImportReport }> {
  const imported = await importModel(source, options)
  const info = await player.load(imported.files, options)
  return { info, imported, report: imported.report }
}

export { dirOf }
