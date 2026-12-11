#!/usr/bin/env node
// CLI converter: turn a layered part package (a folder, or a .zip, .k2d, .psd or .mbtk file) into a standard LivLiv
// Format 4.3 `.livliv` package + QA diagnostic report.
// Usage:
//   node --import ./test/ts.mjs scripts/import-to-livliv.mjs <inputPath> [output.livliv] [--name "Name"] [--json]
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'

async function loadImporter() {
  const distUrl = new URL('../dist/import.js', import.meta.url)
  if (existsSync(distUrl)) return import(distUrl.href)
  return import('../src/import.ts')
}

// ---------------- Pure-Node PNG codec (zero npm deps; WebP/JPEG fallback via Python PIL / sips) ----------------
const CRC_T = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    t[i] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** a PNG whose chunks disagree with its header: refused, never handed to another decoder */
class BadPng extends Error {}

export function decodePngBytes(bytes) {
  if (bytes.length < 24 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) {
    throw new Error('Not a PNG')
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0, height = 0, bitDepth = 8, colorType = 6, seen = false
  const idats = []
  let palette = null, trns = null
  let off = 8
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off)
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7])
    const data = bytes.subarray(off + 8, off + 8 + len)
    off += 12 + len
    if (type === 'IHDR') {
      if (seen) throw new BadPng('PNG has a second IHDR chunk')
      seen = true
      width = dv.getUint32(off - len - 4)
      height = dv.getUint32(off - len)
      bitDepth = data[8]
      colorType = data[9]
      if (data[12] !== 0) throw new Error('Interlaced PNG requires fallback decoder')
    } else if (type === 'IDAT') idats.push(data)
    else if (type === 'PLTE') palette = data
    else if (type === 'tRNS') trns = data
    else if (type === 'IEND') break
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1
  const bpc = bitDepth === 16 ? 2 : 1
  if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`Unsupported PNG bitDepth ${bitDepth}`)
  const bpp = channels * bpc
  const stride = width * bpp
  if (!seen) throw new BadPng('PNG has no IHDR chunk')
  let raw
  try {
    raw = inflateSync(Buffer.concat(idats), { maxOutputLength: Math.max(1, height * (stride + 1)) })
  } catch (e) {
    throw e?.code === 'ERR_BUFFER_TOO_LARGE' ? new BadPng('PNG image data is larger than its IHDR says') : e
  }
  const recon = new Uint8Array(height * stride)
  let src = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[src++]
    const rowOff = y * stride
    for (let x = 0; x < stride; x++) {
      const v = raw[src++]
      const a = x >= bpp ? recon[rowOff + x - bpp] : 0
      const b = y > 0 ? recon[rowOff - stride + x] : 0
      const c = (x >= bpp && y > 0) ? recon[rowOff - stride + x - bpp] : 0
      let r = v
      if (filter === 1) r = (v + a) & 0xff
      else if (filter === 2) r = (v + b) & 0xff
      else if (filter === 3) r = (v + ((a + b) >> 1)) & 0xff
      else if (filter === 4) r = (v + paeth(a, b, c)) & 0xff
      recon[rowOff + x] = r
    }
  }
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4
      const p = rowOff + x * bpp
      if (colorType === 6) {
        rgba[dst] = recon[p]; rgba[dst + 1] = recon[p + bpc]; rgba[dst + 2] = recon[p + 2 * bpc]; rgba[dst + 3] = recon[p + 3 * bpc]
      } else if (colorType === 2) {
        rgba[dst] = recon[p]; rgba[dst + 1] = recon[p + bpc]; rgba[dst + 2] = recon[p + 2 * bpc]; rgba[dst + 3] = 255
      } else if (colorType === 4) {
        const g = recon[p]; rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = recon[p + bpc]
      } else if (colorType === 0) {
        const g = recon[p]; rgba[dst] = g; rgba[dst + 1] = g; rgba[dst + 2] = g; rgba[dst + 3] = 255
      } else if (colorType === 3 && palette) {
        const idx = recon[p]
        rgba[dst] = palette[idx * 3] ?? 0
        rgba[dst + 1] = palette[idx * 3 + 1] ?? 0
        rgba[dst + 2] = palette[idx * 3 + 2] ?? 0
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255
      }
    }
  }
  return { width, height, data: rgba }
}

export function encodePngBytes({ width, height, data }) {
  const chunk = (type, payload) => {
    const out = new Uint8Array(12 + payload.length)
    const dv = new DataView(out.buffer)
    dv.setUint32(0, payload.length)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(payload, 8)
    dv.setUint32(8 + payload.length, crc32(out.subarray(4, 8 + payload.length)))
    return out
  }
  const ihdr = new Uint8Array(13)
  const idv = new DataView(ihdr.buffer)
  idv.setUint32(0, width); idv.setUint32(4, height)
  ihdr[8] = 8; ihdr[9] = 6 // 8-bit RGBA
  const raw = new Uint8Array(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    const ro = y * (1 + width * 4)
    raw[ro] = 0 // filter None
    raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), ro + 1)
  }
  const idat = deflateSync(raw, { level: 6 })
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))])
}

function decodeViaExternal(bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'livliv-import-'))
  try {
    const isWebp = bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    const isJpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8
    const ext = isWebp ? '.webp' : isJpeg ? '.jpg' : '.png'
    const inp = join(dir, `in${ext}`), outp = join(dir, 'out.png')
    writeFileSync(inp, bytes)
    let ok = false
    for (const [bin, args] of [
      ['sips', ['-s', 'format', 'png', inp, '--out', outp]],
      ['ffmpeg', ['-y', '-loglevel', 'error', '-i', inp, '-pix_fmt', 'rgba', outp]],
      ['python3', ['-c', 'from PIL import Image; import sys; Image.open(sys.argv[1]).convert("RGBA").save(sys.argv[2], "PNG")', inp, outp]],
    ]) {
      try {
        execFileSync(bin, args, { stdio: 'pipe' })
        ok = true
        break
      } catch { /* try next decoder */ }
    }
    if (!ok) throw new Error(`Could not decode non-PNG image (${ext}, ${bytes.length} B): install ffmpeg, sips, or Python Pillow`)
    return decodePngBytes(new Uint8Array(readFileSync(outp)))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function nodeImageOps() {
  return {
    async decode(blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (bytes.length >= 8 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) {
        try { return decodePngBytes(bytes) } catch (e) { if (e instanceof BadPng) throw e /* interlaced / exotic PNG -> fallback */ }
      }
      return decodeViaExternal(bytes)
    },
    async encodePng(image) {
      return new Blob([encodePngBytes(image)], { type: 'image/png' })
    },
  }
}

function walkDir(root) {
  const out = new Map()
  const visit = (cur) => {
    for (const ent of readdirSync(cur, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.DS_Store' || ent.name.startsWith('._')) continue
      const full = join(cur, ent.name)
      if (ent.isDirectory()) visit(full)
      else if (ent.isFile()) {
        const rel = relative(root, full).replace(/\\/g, '/')
        out.set(rel, new Blob([readFileSync(full)]))
      }
    }
  }
  visit(root)
  return out
}

const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino

/** The command line: input, output (never the input itself), name, and whether to print the report as JSON. */
export function cliArgs(args) {
  const inputPath = resolve(args[0])
  const jsonFlag = args.includes('--json') || args.includes('--report')
  const nameIdx = args.indexOf('--name')
  const customName = nameIdx >= 0 ? args[nameIdx + 1] : undefined
  const outIdx = args.indexOf('-o')
  const flagOut = outIdx >= 0 ? args[outIdx + 1] : undefined
  // only the flags that are there, and their values, are not positional
  const skipIdx = new Set([...(nameIdx >= 0 ? [nameIdx, nameIdx + 1] : []), ...(outIdx >= 0 ? [outIdx, outIdx + 1] : [])])
  const positional = args.filter((a, i) => !a.startsWith('-') && !skipIdx.has(i))
  const outPath = resolve(flagOut || positional[1] || `${basename(inputPath).replace(/\.[^.]+$/, '')}.livliv`)
  // the same file by another name (a case variant on a case-insensitive disk, a symbolic or hard link) counts too
  const same = outPath === inputPath || (existsSync(outPath) && existsSync(inputPath) && sameFile(statSync(outPath), statSync(inputPath)))
  if (same) throw new Error(`the output would replace the input ${inputPath}: give another output path`)
  return { inputPath, outPath, customName, jsonFlag }
}

async function main() {
  const args = process.argv.slice(2)
  if (!args.length || args.includes('-h') || args.includes('--help')) {
    console.log('Usage: node scripts/import-to-livliv.mjs <inputDir|file> [-o out.livliv | out.livliv] [--name Name] [--json|--report]')
    process.exit(0)
  }
  const { inputPath, outPath, customName, jsonFlag } = cliArgs(args)

  const st = statSync(inputPath)
  const source = st.isDirectory()
    ? walkDir(inputPath)
    : new Map([[basename(inputPath), new Blob([readFileSync(inputPath)])]])

  const { importModel, packLivLiv } = await loadImporter()
  const imported = await importModel(source, { name: customName, imageOps: nodeImageOps() })
  const zipBlob = await packLivLiv(imported)
  writeFileSync(outPath, Buffer.from(await zipBlob.arrayBuffer()))

  if (jsonFlag) {
    console.log(JSON.stringify({ outPath, bytes: zipBlob.size, ...imported.report }, null, 2))
  } else {
    const r = imported.report
    console.log(`Converted [${r.format}] "${r.name}" (${r.canvas[0]}x${r.canvas[1]}) -> ${outPath} (${(zipBlob.size / 1024).toFixed(1)} KB)`)
    console.log(`  Layers: ${r.inputLayers} in -> ${r.outputLayers} out | Score: ${r.score}/100 | Expressions: ${imported.model.expressions?.map((e) => e.id).join(', ') || 'none'} | Toggles: ${imported.model.toggles?.map((t) => t.id).join(', ') || 'none'}`)
    if (r.fixesApplied.length) console.log(`  Auto-fixes: ${r.fixesApplied.join('; ')}`)
    if (r.unmappedLayers.length) console.log(`  Plain layers: ${r.unmappedLayers.join(', ')}`)
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(err); process.exit(1) })
}
