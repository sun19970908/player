import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { existsSync, linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { deflateSync } from 'node:zlib'
import { LIMITS, readModel } from '../src/runtime/format.ts'
import { unzip, ZIP_LIMITS } from '../src/zip.ts'
import { detectFormat, importModel, packLivLiv } from '../src/import.ts'
import { imageSize, PixelBudget } from '../src/import/budget.ts'
import { normalizeLayers, pairSplitX } from '../src/import/geometry.ts'
import { parseK2d } from '../src/import/parsers/k2d.ts'
import { parsePsd } from '../src/import/parsers/psd.ts'
import { cliArgs, decodePngBytes, encodePngBytes, nodeImageOps } from '../scripts/import-to-livliv.mjs'

/** Pure-Node ImageOps for deterministic offline tests (no DOM / Canvas required). */
const testOps = {
  async decode(blob: Blob) {
    return decodePngBytes(new Uint8Array(await blob.arrayBuffer()))
  },
  async encodePng(image: { width: number; height: number; data: Uint8ClampedArray }) {
    return new Blob([encodePngBytes(image)], { type: 'image/png' })
  },
}

/** Paint a solid colored rectangle inside a transparent RGBA PNG Blob. */
function makePng(
  w: number,
  h: number,
  rects: [number, number, number, number, [number, number, number, number]][],
): Blob {
  const data = new Uint8ClampedArray(w * h * 4)
  for (const [rx, ry, rw, rh, [r, g, b, a]] of rects) {
    const x0 = Math.max(0, Math.floor(rx)), y0 = Math.max(0, Math.floor(ry))
    const x1 = Math.min(w, Math.ceil(rx + rw)), y1 = Math.min(h, Math.ceil(ry + rh))
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const k = (y * w + x) * 4
        data[k] = r; data[k + 1] = g; data[k + 2] = b; data[k + 3] = a
      }
    }
  }
  return new Blob([encodePngBytes({ width: w, height: h, data })], { type: 'image/png' })
}

/** The first bytes of a PNG whose header says `w × h` (not decodable: only its size can be read). */
function pngHeader(w: number, h: number): Blob {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(b.buffer).setUint32(16, w)
  new DataView(b.buffer).setUint32(20, h)
  b.set([8, 6], 24)
  return new Blob([b], { type: 'image/png' })
}

function makeJson(obj: unknown): Blob {
  return new Blob([JSON.stringify(obj)], { type: 'application/json' })
}

/** Build a minimal valid `.k2d` bundle (`K2D1` header + JSON + layer slices). */
async function makeK2dBundle(size: [number, number], layers: { name: string; path?: string; x: number; y: number; w: number; h: number; blob: Blob }[]): Promise<Blob> {
  const payloads: Uint8Array[] = []
  const metaLayers = []
  let off = 0
  for (const l of layers) {
    const bytes = new Uint8Array(await l.blob.arrayBuffer())
    metaLayers.push({ name: l.name, path: l.path ?? '', x: l.x, y: l.y, w: l.w, h: l.h, off, len: bytes.length, mime: 'image/png' })
    payloads.push(bytes)
    off += bytes.length
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify({ name: 'Sample K2D', size, layers: metaLayers }))
  const header = new Uint8Array(8)
  header.set([0x4b, 0x32, 0x44, 0x31], 0) // K2D1
  new DataView(header.buffer).setUint32(4, jsonBytes.length, true)
  return new Blob([header, jsonBytes, ...payloads] as BlobPart[], { type: 'application/octet-stream' })
}

/** Build a minimal valid Adobe PSD v1 buffer with Raw or PackBits RLE layers and UTF-16BE `luni` names. */
/** a ZIP of stored entries; `usize` may claim more than `data` holds (what the central directory says, never read) */
function storedZip(entries: { name: string; data: Uint8Array; usize?: number }[]): Blob {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = [], cd: Uint8Array[] = []
  let off = 0
  for (const e of entries) {
    const nb = enc.encode(e.name)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(6, 0x800, true); lh.setUint16(8, 0, true)
    lh.setUint32(18, e.data.length, true); lh.setUint32(22, e.usize ?? e.data.length, true); lh.setUint16(26, nb.length, true)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(8, 0x800, true); ch.setUint16(10, 0, true)
    ch.setUint32(20, e.data.length, true); ch.setUint32(24, e.usize ?? e.data.length, true); ch.setUint16(28, nb.length, true)
    ch.setUint32(42, off, true)
    parts.push(new Uint8Array(lh.buffer), nb, e.data)
    cd.push(new Uint8Array(ch.buffer), nb)
    off += 30 + nb.length + e.data.length
  }
  const cdSize = cd.reduce((s, a) => s + a.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, off, true)
  return new Blob([...parts, ...cd, new Uint8Array(end.buffer)] as BlobPart[])
}

function makePsd(
  width: number,
  height: number,
  layers: { name: string; left: number; top: number; w: number; h: number; rgba: [number, number, number, number]; rle?: boolean; channels?: [number, number][]; alpha?: (x: number, y: number) => number }[],
): Blob {
  const chunks: Uint8Array[] = []
  const pushU16 = (v: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v); chunks.push(b) }
  const pushI16 = (v: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setInt16(0, v); chunks.push(b) }
  const pushU32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v); chunks.push(b) }
  const pushI32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v); chunks.push(b) }
  const pushAscii = (s: string) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); chunks.push(b) }
  const concat = (arr: Uint8Array[]) => {
    const total = arr.reduce((s, a) => s + a.length, 0)
    const out = new Uint8Array(total)
    let o = 0
    for (const a of arr) { out.set(a, o); o += a.length }
    return out
  }

  // Encode channel data per layer
  const chDataList: { id: number; bytes: Uint8Array }[][] = []
  for (const l of layers) {
    const chs: { id: number; bytes: Uint8Array }[] = []
    const chMap: [number, number][] = l.channels ?? [[-1, l.rgba[3]], [0, l.rgba[0]], [1, l.rgba[1]], [2, l.rgba[2]]]
    for (const [id, val] of chMap) {
      if (l.rle) {
        // PackBits RLE: each row of width `l.w` filled with `val`
        const rows: Uint8Array[] = []
        for (let y = 0; y < l.h; y++) {
          const rowOut: number[] = []
          let rem = l.w
          while (rem > 0) {
            const run = Math.min(128, rem)
            if (run === 1) { rowOut.push(0, val) }
            else { rowOut.push(257 - run, val) }
            rem -= run
          }
          rows.push(new Uint8Array(rowOut))
        }
        const comp = new Uint8Array(2 + l.h * 2 + rows.reduce((s, r) => s + r.length, 0))
        const dv = new DataView(comp.buffer)
        dv.setUint16(0, 1) // PackBits RLE
        let ro = 2 + l.h * 2
        for (let y = 0; y < l.h; y++) {
          dv.setUint16(2 + y * 2, rows[y].length)
          comp.set(rows[y], ro)
          ro += rows[y].length
        }
        chs.push({ id, bytes: comp })
      } else {
        const raw = new Uint8Array(2 + l.w * l.h)
        new DataView(raw.buffer).setUint16(0, 0) // Raw
        raw.fill(val, 2)
        if (id === -1 && l.alpha) for (let y = 0; y < l.h; y++) for (let x = 0; x < l.w; x++) raw[2 + y * l.w + x] = l.alpha(x, y)
        chs.push({ id, bytes: raw })
      }
    }
    chDataList.push(chs)
  }

  // Build Layer Info payload
  const layerBody: Uint8Array[] = []
  const lbPush = (fn: () => void) => { const prev = chunks.length; fn(); layerBody.push(...chunks.splice(prev)) }
  lbPush(() => pushI16(layers.length))
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i], chs = chDataList[i]
    lbPush(() => {
      pushI32(l.top); pushI32(l.left); pushI32(l.top + l.h); pushI32(l.left + l.w)
      pushU16(chs.length)
      for (const ch of chs) { pushI16(ch.id); pushU32(ch.bytes.length) }
      pushAscii('8BIM'); pushAscii('norm')
      chunks.push(new Uint8Array([255, 0, 0, 0])) // opacity, clip, flags(visible), filler
      // Extra data: mask(0) + blendRanges(0) + pascalName("l") + luni block (UTF-16BE)
      const uniLen = l.name.length
      const uniBytes = new Uint8Array(4 + uniLen * 2)
      new DataView(uniBytes.buffer).setUint32(0, uniLen)
      for (let k = 0; k < uniLen; k++) new DataView(uniBytes.buffer).setUint16(4 + k * 2, l.name.charCodeAt(k))
      const luniPad = uniBytes.length % 2
      const extraLen = 4 + 4 + 4 + (12 + uniBytes.length + luniPad)
      pushU32(extraLen)
      pushU32(0) // mask data
      pushU32(0) // blending ranges
      chunks.push(new Uint8Array([1, 0x6c, 0, 0])) // pascal name "l" padded to 4
      pushAscii('8BIM'); pushAscii('luni'); pushU32(uniBytes.length)
      chunks.push(uniBytes)
      if (luniPad) chunks.push(new Uint8Array([0]))
    })
  }
  for (const chs of chDataList) for (const ch of chs) layerBody.push(ch.bytes)
  const layerInfoBytes = concat(layerBody)
  const layerInfoPad = layerInfoBytes.length % 2

  // File Header (26 bytes)
  pushAscii('8BPS'); pushU16(1); chunks.push(new Uint8Array(6))
  pushU16(4); pushU32(height); pushU32(width); pushU16(8); pushU16(3)
  pushU32(0) // Color mode data
  pushU32(0) // Image resources
  // Layer & Mask Info section
  pushU32(4 + layerInfoBytes.length + layerInfoPad)
  pushU32(layerInfoBytes.length)
  chunks.push(layerInfoBytes)
  if (layerInfoPad) chunks.push(new Uint8Array([0]))
  // Minimal composite Image Data (raw 0s)
  pushU16(0)
  chunks.push(new Uint8Array(width * height * 4))

  return new Blob([concat(chunks)], { type: 'image/vnd.adobe.photoshop' })
}

describe('Layered part package importer (@livliv-dev/player/import)', () => {
  it('1. rig.json part list (canvasWidth / parts): flips character-left to image-left, composites 6-layer mouth, adds glasses toggle & starry eyes', async () => {
    const W = 512, H = 640
    // Character-left: eye_L is on viewer RIGHT (x=290), eye_R is on viewer LEFT (x=180)!
    const files = new Map<string, Blob>([
      ['public/model/rig.json', makeJson({
        modelName: 'Part List Test',
        canvasWidth: W,
        canvasHeight: H,
        headPivot: [0.5, 0.35],
        eyeLCenter: [0.6, 0.25],
        eyeRCenter: [0.4, 0.25],
        mouthCenter: [0.5, 0.31],
        parts: [
          { id: 'back_hair', group: 'hair', zIndex: 0, src: './model/parts/back_hair.png', bounds: { x: 120, y: 40, w: 272, h: 260 } },
          { id: 'body_inner', group: 'body', zIndex: 1, src: './model/parts/body_inner.png', bounds: { x: 160, y: 230, w: 192, h: 400 } },
          { id: 'face_base', group: 'head', zIndex: 2, src: './model/parts/face_base.png', bounds: { x: 170, y: 100, w: 172, h: 150 } },
          { id: 'eye_R_sclera', group: 'face', zIndex: 3, src: './model/parts/eye_R_sclera.png', bounds: { x: 185.4, y: 145.2, w: 40.3, h: 24.6 } },
          { id: 'eye_L_sclera', group: 'face', zIndex: 4, src: './model/parts/eye_L_sclera.png', bounds: { x: 285.2, y: 145.1, w: 40.2, h: 24.4 } },
          { id: 'eye_R_iris', group: 'face', zIndex: 5, clipBy: 'eye_R_sclera', src: './model/parts/eye_R_iris.png', bounds: { x: 196, y: 148, w: 18, h: 18 } },
          { id: 'eye_L_iris', group: 'face', zIndex: 6, clipBy: 'eye_L_sclera', src: './model/parts/eye_L_iris.png', bounds: { x: 296, y: 148, w: 18, h: 18 } },
          { id: 'eye_R_highlight_main', group: 'face', zIndex: 7, clipBy: 'eye_R_sclera', src: './model/parts/eye_R_hi.png', bounds: { x: 200, y: 150, w: 8, h: 8 } },
          { id: 'eye_L_highlight_main', group: 'face', zIndex: 8, clipBy: 'eye_L_sclera', src: './model/parts/eye_L_hi.png', bounds: { x: 300, y: 150, w: 8, h: 8 } },
          { id: 'eye_R_starry', group: 'face', zIndex: 9, src: './model/parts/eye_R_starry.png', bounds: { x: 196, y: 148, w: 18, h: 18 } },
          { id: 'eye_L_starry', group: 'face', zIndex: 10, src: './model/parts/eye_L_starry.png', bounds: { x: 296, y: 148, w: 18, h: 18 } },
          { id: 'eye_R_lashes_upper', group: 'face', zIndex: 11, src: './model/parts/eye_R_lash.png', bounds: { x: 183, y: 142, w: 44, h: 10 } },
          { id: 'eye_L_lashes_upper', group: 'face', zIndex: 12, src: './model/parts/eye_L_lash.png', bounds: { x: 283, y: 142, w: 44, h: 10 } },
          { id: 'eye_R_closed', group: 'face', zIndex: 13, src: './model/parts/eye_R_closed.png', bounds: { x: 185, y: 154, w: 40, h: 8 } },
          { id: 'eye_L_closed', group: 'face', zIndex: 14, src: './model/parts/eye_L_closed.png', bounds: { x: 285, y: 154, w: 40, h: 8 } },
          { id: 'mouth_cavity', group: 'face', zIndex: 15, src: './model/parts/mouth_cavity.png', bounds: { x: 236, y: 196, w: 40, h: 24 } },
          { id: 'mouth_tongue', group: 'face', zIndex: 16, src: './model/parts/mouth_tongue.png', bounds: { x: 244, y: 206, w: 24, h: 12 } },
          { id: 'mouth_closed', group: 'face', zIndex: 17, src: './model/parts/mouth_closed.png', bounds: { x: 238, y: 204, w: 36, h: 8 } },
          { id: 'mouth_pout', group: 'face', zIndex: 18, src: './model/parts/mouth_pout.png', bounds: { x: 242, y: 202, w: 28, h: 14 } },
          { id: 'brow_R', group: 'face', zIndex: 19, src: './model/parts/brow_R.png', bounds: { x: 186, y: 128, w: 38, h: 8 } },
          { id: 'brow_L', group: 'face', zIndex: 20, src: './model/parts/brow_L.png', bounds: { x: 286, y: 128, w: 38, h: 8 } },
          { id: 'glasses_frame', group: 'accessory', zIndex: 21, src: './model/parts/glasses.png', bounds: { x: 176, y: 140, w: 160, h: 36 } },
          { id: 'hair_bangs', group: 'hair', zIndex: 22, src: './model/parts/hair_bangs.png', bounds: { x: 165, y: 60, w: 182, h: 95 } },
          { id: 'ribbon_R', group: 'accessory', zIndex: 23, src: './model/parts/ribbon_R.png', bounds: { x: 150, y: 260, w: 40, h: 140 } },
        ],
      })],
      ['public/model/parts/back_hair.png', makePng(272, 260, [[4, 4, 264, 252, [60, 70, 120, 255]]])],
      ['public/model/parts/body_inner.png', makePng(192, 400, [[10, 10, 172, 380, [220, 200, 190, 255]]])],
      ['public/model/parts/face_base.png', makePng(172, 150, [[8, 8, 156, 134, [255, 224, 205, 255]]])],
      ['public/model/parts/eye_R_sclera.png', makePng(40, 25, [[2, 2, 36, 21, [255, 255, 255, 255]]])],
      ['public/model/parts/eye_L_sclera.png', makePng(40, 24, [[2, 2, 36, 20, [255, 255, 255, 255]]])],
      ['public/model/parts/eye_R_iris.png', makePng(18, 18, [[2, 2, 14, 14, [40, 120, 220, 255]]])],
      ['public/model/parts/eye_L_iris.png', makePng(18, 18, [[2, 2, 14, 14, [40, 120, 220, 255]]])],
      ['public/model/parts/eye_R_hi.png', makePng(8, 8, [[1, 1, 6, 6, [255, 255, 255, 255]]])],
      ['public/model/parts/eye_L_hi.png', makePng(8, 8, [[1, 1, 6, 6, [255, 255, 255, 255]]])],
      ['public/model/parts/eye_R_starry.png', makePng(18, 18, [[2, 2, 14, 14, [255, 230, 60, 255]]])],
      ['public/model/parts/eye_L_starry.png', makePng(18, 18, [[2, 2, 14, 14, [255, 230, 60, 255]]])],
      ['public/model/parts/eye_R_lash.png', makePng(44, 10, [[1, 1, 42, 8, [30, 25, 35, 255]]])],
      ['public/model/parts/eye_L_lash.png', makePng(44, 10, [[1, 1, 42, 8, [30, 25, 35, 255]]])],
      ['public/model/parts/eye_R_closed.png', makePng(40, 8, [[1, 2, 38, 4, [30, 25, 35, 255]]])],
      ['public/model/parts/eye_L_closed.png', makePng(40, 8, [[1, 2, 38, 4, [30, 25, 35, 255]]])],
      ['public/model/parts/mouth_cavity.png', makePng(40, 24, [[4, 4, 32, 16, [120, 40, 50, 255]]])],
      ['public/model/parts/mouth_tongue.png', makePng(24, 12, [[2, 2, 20, 8, [230, 120, 130, 255]]])],
      ['public/model/parts/mouth_closed.png', makePng(36, 8, [[2, 2, 32, 4, [150, 70, 70, 255]]])],
      ['public/model/parts/mouth_pout.png', makePng(28, 14, [[2, 2, 24, 10, [200, 90, 90, 255]]])],
      ['public/model/parts/brow_R.png', makePng(38, 8, [[2, 2, 34, 4, [50, 40, 60, 255]]])],
      ['public/model/parts/brow_L.png', makePng(38, 8, [[2, 2, 34, 4, [50, 40, 60, 255]]])],
      ['public/model/parts/glasses.png', makePng(160, 36, [[4, 4, 152, 28, [40, 40, 45, 255]]])],
      ['public/model/parts/hair_bangs.png', makePng(182, 95, [[4, 4, 174, 87, [80, 90, 160, 255]]])],
      ['public/model/parts/ribbon_R.png', makePng(40, 140, [[6, 4, 28, 132, [220, 60, 110, 255]]])],
    ])

    const res = await importModel(files, { imageOps: testOps })
    assert.equal(res.format, 'langcore')
    assert.ok(res.report.score >= 85, `Expected score >= 85, got ${res.report.score}`)

    // Verify image-left eye_L is at x ~ 185 (smaller x!), NOT x ~ 285!
    const eyeL = res.model.layers.find((l) => l.id === 'eye_L')!
    const eyeR = res.model.layers.find((l) => l.id === 'eye_R')!
    assert.ok(eyeL && eyeR && eyeL.x < eyeR.x, `eye_L (${eyeL?.x}) must be left of eye_R (${eyeR?.x})`)
    assert.ok(eyeL.mask && eyeR.mask, 'sclera layers must attach mask for iris clipping')

    const irisL = res.model.layers.find((l) => l.role === 'iris_L')!
    const irisR = res.model.layers.find((l) => l.role === 'iris_R')!
    assert.equal(irisL.clip, eyeL.id)
    assert.equal(irisR.clip, eyeR.id)

    // Separate lashes must remain role eye_L/eye_R AFTER iris_L/iris_R without overwriting mask
    const lashesL = res.model.layers.filter((l) => l.role === 'eye_L' && l.id !== eyeL.id)
    assert.equal(lashesL.length, 1)
    assert.equal(lashesL[0].mask, undefined)

    // Mouth synthesized >= 3 viseme frames, starry_eyes + puffed expressions registered, glasses toggle present
    const mouth = res.model.layers.find((l) => l.role === 'mouth')!
    assert.ok((mouth.frames?.length ?? 0) >= 3)
    assert.ok(res.model.expressions?.some((e) => e.id === 'starry_eyes'))
    assert.ok(res.model.expressions?.some((e) => e.id === 'puffed'))
    assert.ok(res.model.toggles?.some((t) => t.id === 'glasses'))
    assert.ok((res.model.rig?.chains?.length ?? 0) >= 1)
    assert.ok((res.model.rig?.parts?.length ?? 0) >= 2, 'SoftParts cheeks auto-generated')

    // Roundtrip packLivLiv -> unzip -> readModel
    const zipBlob = await packLivLiv(res)
    const unpacked = await unzip(zipBlob)
    assert.ok(unpacked.has('model.json'))
    const reparsed = readModel(JSON.parse(await unpacked.get('model.json')!.text()))
    assert.equal(reparsed.layers.length, res.model.layers.length)
  })

  it('2. komarig/v1 rig: tight-crops full-canvas PNGs and splits combined eye_closed into lid_L & lid_R', async () => {
    const W = 256, H = 320
    const files = new Map<string, Blob>([
      ['rig.model.json', makeJson({
        schema: 'komarig/v1',
        name: 'Rig Sample',
        width: W,
        height: H,
        landmarks: {
          headPivot: { x: 0.5, y: 0.36 },
          headCenter: { x: 0.5, y: 0.25 },
          faceRadius: { rx: 0.16, ry: 0.12 },
          leftEye: { x: 0.42, y: 0.24, w: 0.08, h: 0.04 },
          rightEye: { x: 0.58, y: 0.24, w: 0.08, h: 0.04 },
          mouth: { x: 0.5, y: 0.32, w: 0.08, h: 0.03 },
        },
        parts: [
          { id: 'back_hair', role: 'back_hair', file: 'parts/01_back_hair.png', zIndex: 1, depth: -0.4 },
          { id: 'body', role: 'body', file: 'parts/02_body.png', zIndex: 2, depth: 0 },
          { id: 'head_base', role: 'head_base', file: 'parts/03_head_base.png', zIndex: 3, depth: 0.05 },
          { id: 'eye_l', role: 'eye_l', file: 'parts/04_eye_l.png', zIndex: 4, depth: 0.2 },
          { id: 'eye_r', role: 'eye_r', file: 'parts/05_eye_r.png', zIndex: 5, depth: 0.2 },
          { id: 'eye_closed', role: 'eye_closed', file: 'parts/06_eye_closed.png', zIndex: 6, depth: 0.2 },
          { id: 'mouth', role: 'mouth', file: 'parts/07_mouth.png', zIndex: 7, depth: 0.2 },
          { id: 'mouth_open', role: 'mouth_open', file: 'parts/08_mouth_open.png', zIndex: 8, depth: 0.2 },
          { id: 'front_hair', role: 'front_hair', file: 'parts/09_front_hair.png', zIndex: 9, depth: 0.4 },
        ],
      })],
      ['parts/01_back_hair.png', makePng(W, H, [[60, 20, 136, 180, [40, 50, 90, 255]]])],
      ['parts/02_body.png', makePng(W, H, [[70, 120, 116, 190, [200, 190, 210, 255]]])],
      ['parts/03_head_base.png', makePng(W, H, [[84, 48, 88, 76, [255, 224, 204, 255]]])],
      ['parts/04_eye_l.png', makePng(W, H, [[96, 70, 22, 14, [60, 120, 240, 255]]])],
      ['parts/05_eye_r.png', makePng(W, H, [[138, 70, 22, 14, [60, 120, 240, 255]]])],
      ['parts/06_eye_closed.png', makePng(W, H, [[96, 76, 22, 4, [20, 20, 30, 255]], [138, 76, 22, 4, [20, 20, 30, 255]]])],
      ['parts/07_mouth.png', makePng(W, H, [[118, 100, 20, 5, [150, 70, 70, 255]]])],
      ['parts/08_mouth_open.png', makePng(W, H, [[116, 98, 24, 14, [180, 60, 80, 255]]])],
      ['parts/09_front_hair.png', makePng(W, H, [[80, 30, 96, 48, [60, 70, 130, 255]]])],
    ])

    const res = await importModel(files, { imageOps: testOps })
    assert.equal(res.format, 'komarig')
    assert.ok(res.model.layers.some((l) => l.role === 'lid_L'))
    assert.ok(res.model.layers.some((l) => l.role === 'lid_R'))
    const eyeL = res.model.layers.find((l) => l.id === 'eye_L')!
    assert.ok(eyeL.w < 40, `Expected full-canvas eye_L to be tight-cropped, got w=${eyeL.w}`)
  })

  it('3. .k2d bundle (K2D1 binary): unpacks binary payload & maps Japanese character-left layers accurately', async () => {
    const k2d = await makeK2dBundle([512, 512], [
      { name: '後髪底座', path: '髪', x: 120, y: 40, w: 272, h: 280, blob: makePng(272, 280, [[4, 4, 264, 272, [50, 80, 70, 255]]]) },
      { name: '上衣', path: '上半身', x: 140, y: 240, w: 232, h: 260, blob: makePng(232, 260, [[4, 4, 224, 252, [40, 100, 90, 255]]]) },
      { name: '顔', path: '顔', x: 170, y: 90, w: 172, h: 150, blob: makePng(172, 150, [[4, 4, 164, 142, [255, 226, 208, 255]]]) },
      // 右白目 = character right = viewer LEFT (x=190); 左白目 = character left = viewer RIGHT (x=282)
      { name: '右白目', path: '顔', x: 190, y: 145, w: 40, h: 22, blob: makePng(40, 22, [[2, 2, 36, 18, [255, 255, 255, 255]]]) },
      { name: '右瞳', path: '顔', x: 201, y: 147, w: 18, h: 18, blob: makePng(18, 18, [[2, 2, 14, 14, [30, 150, 120, 255]]]) },
      { name: '左白目', path: '顔', x: 282, y: 145, w: 40, h: 22, blob: makePng(40, 22, [[2, 2, 36, 18, [255, 255, 255, 255]]]) },
      { name: '左瞳', path: '顔', x: 293, y: 147, w: 18, h: 18, blob: makePng(18, 18, [[2, 2, 14, 14, [30, 150, 120, 255]]]) },
      { name: '閉口', path: '顔', x: 238, y: 198, w: 36, h: 8, blob: makePng(36, 8, [[2, 2, 32, 4, [150, 70, 70, 255]]]) },
      { name: '口腔', path: '顔', x: 236, y: 196, w: 40, h: 20, blob: makePng(40, 20, [[4, 4, 32, 12, [130, 40, 50, 255]]]) },
      { name: '前髪', path: '髪', x: 160, y: 55, w: 192, h: 100, blob: makePng(192, 100, [[4, 4, 184, 92, [45, 95, 82, 255]]]) },
    ])
    const res = await importModel(k2d, { imageOps: testOps })
    assert.equal(res.format, 'k2d')
    assert.equal(res.report.name, 'Sample K2D')
    const eyeL = res.model.layers.find((l) => l.id === 'eye_L')!
    const eyeR = res.model.layers.find((l) => l.id === 'eye_R')!
    assert.ok(eyeL.x < eyeR.x, 'Japanese 右白目 must map to image-left eye_L')
    assert.ok(res.model.layers.some((l) => l.role === 'iris_L'))
    assert.ok(res.model.layers.some((l) => l.role === 'iris_R'))
  })

  it('4. rig_manifest.json: supports normalized anchors, upright animal ears SoftParts, and whale_tail chain', async () => {
    const W = 256, H = 320
    const files = new Map<string, Blob>([
      ['assets/parts/rig_manifest.json', makeJson({
        canvasW: W,
        canvasH: H,
        anchors: {
          neck: [0.5, 0.36],
          headCenter: [0.5, 0.24],
          faceRadius: [0.16, 0.12],
          eyeL: [0.42, 0.24],
          eyeR: [0.58, 0.24],
          mouth: [0.5, 0.31],
          earL: [0.34, 0.12],
          earR: [0.66, 0.12],
          tailRoot: [0.62, 0.72],
        },
        layers: [
          { id: 'whale_tail', label: 'Whale Tail', file: 'whale_tail.png', bbox: [0.58, 0.55, 0.92, 0.88] },
          { id: 'body', label: 'Body', file: 'body.png', bbox: [0.25, 0.35, 0.75, 0.98] },
          { id: 'ear_left', label: 'Left Ear', file: 'ear_left.png', bbox: [0.24, 0.04, 0.38, 0.18] },
          { id: 'ear_right', label: 'Right Ear', file: 'ear_right.png', bbox: [0.62, 0.04, 0.76, 0.18] },
          { id: 'face_base', label: 'Face', file: 'face_base.png', bbox: [0.34, 0.14, 0.66, 0.36] },
          { id: 'front_hair', label: 'Front Hair', file: 'front_hair.png', bbox: [0.32, 0.08, 0.68, 0.24] },
        ],
      })],
      ['assets/parts/whale_tail.png', makePng(W, H, [[150, 176, 84, 100, [80, 160, 240, 255]]])],
      ['assets/parts/body.png', makePng(W, H, [[64, 112, 128, 200, [210, 220, 240, 255]]])],
      ['assets/parts/ear_left.png', makePng(W, H, [[62, 14, 34, 42, [70, 150, 230, 255]]])],
      ['assets/parts/ear_right.png', makePng(W, H, [[160, 14, 34, 42, [70, 150, 230, 255]]])],
      ['assets/parts/face_base.png', makePng(W, H, [[88, 45, 80, 70, [255, 224, 205, 255]]])],
      ['assets/parts/front_hair.png', makePng(W, H, [[82, 26, 92, 50, [60, 110, 190, 255]]])],
    ])
    const res = await importModel(files, { imageOps: testOps })
    assert.equal(res.format, 'fanhhh')
    assert.ok(res.model.rig?.chains?.some((c) => c.id.includes('whale_tail')))
    assert.ok(res.model.rig?.parts?.some((p) => p.kind === 'ear'), 'Upright ears compiled to SoftParts ear')
  })

  it('5. parts@1 manifest: handles position-only cropped PNGs, 5-vowel mouth, and laugh/starry expressions', async () => {
    const files = new Map<string, Blob>([
      ['manifest.json', makeJson({
        format: 'sample-studio/parts@1',
        canvas: { width: 400, height: 500 },
        layout: {
          face: { x: 130, y: 80, w: 140, h: 120 },
          eyeL: { x: 148, y: 120, w: 36, h: 24 },
          eyeR: { x: 216, y: 120, w: 36, h: 24 },
          mouth: { x: 184, y: 168, w: 32, h: 12 },
          neckY: 205,
        },
        parts: [
          { id: 'body', file: 'body.png', x: 110, y: 195, z: 1, group: 'body' },
          { id: 'face', file: 'face.png', x: 130, y: 80, z: 2, group: 'head' },
          { id: 'eye_l_sclera', file: 'eye_l_sclera.png', x: 148, y: 120, z: 3, group: 'face' },
          { id: 'eye_r_sclera', file: 'eye_r_sclera.png', x: 216, y: 120, z: 3, group: 'face' },
          { id: 'eye_l_iris', file: 'eye_l_iris.png', x: 158, y: 123, z: 4, group: 'face' },
          { id: 'eye_r_iris', file: 'eye_r_iris.png', x: 226, y: 123, z: 4, group: 'face' },
          { id: 'eye_l_smile', file: 'eye_l_smile.png', x: 148, y: 122, z: 5, group: 'face' },
          { id: 'eye_r_smile', file: 'eye_r_smile.png', x: 216, y: 122, z: 5, group: 'face' },
          { id: 'mouth', file: 'mouth.png', x: 184, y: 168, z: 6, group: 'face' },
          { id: 'mouth_a', file: 'mouth_a.png', x: 182, y: 164, z: 6, group: 'face' },
          { id: 'mouth_i', file: 'mouth_i.png', x: 180, y: 166, z: 6, group: 'face' },
          { id: 'mouth_o', file: 'mouth_o.png', x: 186, y: 165, z: 6, group: 'face' },
          { id: 'front_hair', file: 'front_hair.png', x: 120, y: 30, z: 8, group: 'hair' },
        ],
      })],
      ['body.png', makePng(180, 290, [[4, 4, 172, 282, [190, 180, 210, 255]]])],
      ['face.png', makePng(140, 120, [[4, 4, 132, 112, [255, 224, 205, 255]]])],
      ['eye_l_sclera.png', makePng(36, 24, [[2, 2, 32, 20, [255, 255, 255, 255]]])],
      ['eye_r_sclera.png', makePng(36, 24, [[2, 2, 32, 20, [255, 255, 255, 255]]])],
      ['eye_l_iris.png', makePng(16, 16, [[2, 2, 12, 12, [90, 60, 200, 255]]])],
      ['eye_r_iris.png', makePng(16, 16, [[2, 2, 12, 12, [90, 60, 200, 255]]])],
      ['eye_l_smile.png', makePng(36, 16, [[2, 4, 32, 8, [30, 30, 40, 255]]])],
      ['eye_r_smile.png', makePng(36, 16, [[2, 4, 32, 8, [30, 30, 40, 255]]])],
      ['mouth.png', makePng(32, 12, [[2, 4, 28, 4, [150, 70, 70, 255]]])],
      ['mouth_a.png', makePng(36, 22, [[4, 4, 28, 14, [190, 70, 80, 255]]])],
      ['mouth_i.png', makePng(40, 14, [[4, 4, 32, 6, [210, 90, 100, 255]]])],
      ['mouth_o.png', makePng(28, 20, [[4, 4, 20, 12, [170, 60, 70, 255]]])],
      ['front_hair.png', makePng(160, 90, [[4, 4, 152, 82, [100, 80, 160, 255]]])],
    ])
    const res = await importModel(files, { imageOps: testOps })
    assert.equal(res.format, 'lobehub')
    const mouth = res.model.layers.find((l) => l.role === 'mouth')!
    assert.deepEqual(mouth.visemes, ['closed', 'half', 'open', 'round', 'wide'])
    assert.ok(res.model.expressions?.some((e) => e.id === 'laugh'))
  })

  it('6. Layered Adobe PSD v1 (Raw + PackBits RLE + UTF-16BE JP names) & project ZIP (project.json + parts/)', async () => {
    const psd = makePsd(300, 400, [
      { name: '後髪底座', left: 60, top: 20, w: 180, h: 200, rgba: [50, 60, 110, 255], rle: true },
      { name: '身体', left: 80, top: 170, w: 140, h: 220, rgba: [200, 200, 220, 255], rle: false },
      { name: '顔', left: 95, top: 60, w: 110, h: 110, rgba: [255, 225, 206, 255], rle: true },
      { name: '右瞳', left: 112, top: 100, w: 20, h: 20, rgba: [40, 140, 230, 255], rle: true },
      { name: '左瞳', left: 168, top: 100, w: 20, h: 20, rgba: [40, 140, 230, 255], rle: false },
      { name: '前髪', left: 90, top: 30, w: 120, h: 70, rgba: [70, 80, 140, 255], rle: true },
    ])
    const resPsd = await importModel(psd, { imageOps: testOps, name: 'Layered PSD' })
    assert.equal(resPsd.format, 'psd')
    assert.equal(resPsd.model.layers.length, 6)
    const irisL = resPsd.model.layers.find((l) => l.role === 'iris_L')!
    const irisR = resPsd.model.layers.find((l) => l.role === 'iris_R')!
    assert.ok(irisL && irisR && irisL.x < irisR.x)

    // Also test the project ZIP (project.json + parts/*.png)
    const projFiles = new Map<string, Blob>([
      ['project.json', makeJson({
        project_id: 'test1',
        project_name: 'Sample Project',
        width: 200,
        height: 260,
        layers: [
          { id: '001_front_hair', name_jp: '前髪', visible: true, opacity: 1, offset_x: 0, offset_y: 0, scale: 1 },
          { id: '002_face', name_jp: '顔', visible: true, opacity: 1, offset_x: 0, offset_y: 0, scale: 1 },
          { id: '003_body', name_jp: '体', visible: true, opacity: 1, offset_x: 0, offset_y: 0, scale: 1 },
        ],
      })],
      ['parts/001_front_hair.png', makePng(200, 260, [[60, 20, 80, 45, [60, 70, 120, 255]]])],
      ['parts/002_face.png', makePng(200, 260, [[65, 45, 70, 65, [255, 224, 205, 255]]])],
      ['parts/003_body.png', makePng(200, 260, [[55, 110, 90, 140, [190, 200, 220, 255]]])],
    ])
    const resProj = await importModel(projFiles, { imageOps: testOps })
    assert.equal(resProj.format, 'sayaka')
    // Top-to-bottom reversed -> body first, front_hair last!
    assert.equal(resProj.model.layers[0].group, 'body')
    assert.equal(resProj.model.layers[resProj.model.layers.length - 1].group, 'hair_front')
  })

  it('7. rig.json with landmarks, model.js (affine bake), rig_config.json, and loose folder', async () => {
    // rig.json with landmarks
    const r7Files = new Map<string, Blob>([
      ['rig.json', makeJson({
        name: 'Landmark Sample',
        width: 200,
        height: 260,
        landmarks: { headPivot: { x: 0.5, y: 0.35 }, eyeR: { x: 0.42, y: 0.24, w: 0.08, h: 0.04 }, eyeL: { x: 0.58, y: 0.24, w: 0.08, h: 0.04 } },
        parts: [
          { id: 'body', role: 'body', imageUrl: '/presets/sample/parts/body.png', zIndex: 1, fullCanvas: true },
          { id: 'face', role: 'head_base', imageUrl: '/presets/sample/parts/face.png', zIndex: 2, fullCanvas: true },
        ],
      })],
      ['parts/body.png', makePng(200, 260, [[50, 100, 100, 150, [200, 190, 210, 255]]])],
      ['parts/face.png', makePng(200, 260, [[65, 35, 70, 68, [255, 224, 205, 255]]])],
    ])
    const r7 = await importModel(r7Files, { imageOps: testOps })
    assert.equal(r7.format, 'return7')

    // model.js with crop + affine scale/rotation
    const kumiFiles = new Map<string, Blob>([
      ['js/model.js', new Blob([`
        // descriptor test
        window.DEFAULT_MODEL = {
          version: 2,
          reference: { src: 'all.png', w: 200, h: 260 },
          layers: [
            { id: 'body', name: '胴体', src: 'img/03.png', s: 1.0, r: 0, a: [50, 60], p: [100, 170], bone: 'body' },
            { id: 'head', name: '顔', src: 'img/04.png', crop: [10, 10, 90, 90], s: 0.9, r: 0.05, a: [50, 50], p: [100, 75], bone: 'head' },
          ],
          rig: { neck: { layer: 'head', pt: [50, 82] }, head: { sphere: { c: [50, 50], r: [35, 35] } } },
        };
      `], { type: 'text/javascript' })],
      ['img/03.png', makePng(100, 120, [[10, 10, 80, 100, [180, 190, 220, 255]]])],
      ['img/04.png', makePng(100, 100, [[15, 15, 70, 70, [255, 224, 205, 255]]])],
    ])
    const kumi = await importModel(kumiFiles, { imageOps: testOps })
    assert.equal(kumi.format, 'kumi')
    assert.equal(kumi.model.layers.length, 2)

    // rig_config.json (bg excluded by default)
    const vitaFiles = new Map<string, Blob>([
      ['assets/rig_config.json', makeJson({
        width: 200, height: 260, headPivot: [100, 95], neckBase: [100, 110],
        eyeLeft: { cx: 84, cy: 68, rx: 10, ry: 5 }, eyeRight: { cx: 116, cy: 68, rx: 10, ry: 5 },
        layers: ['bg', 'body', 'face_blank', 'hair_front'],
      })],
      ['assets/parts/bg.png', makePng(200, 260, [[0, 0, 200, 260, [20, 30, 40, 255]]])],
      ['assets/parts/body.png', makePng(200, 260, [[55, 105, 90, 150, [200, 200, 220, 255]]])],
      ['assets/parts/face_blank.png', makePng(200, 260, [[68, 42, 64, 62, [255, 224, 205, 255]]])],
      ['assets/parts/hair_front.png', makePng(200, 260, [[64, 24, 72, 40, [80, 90, 150, 255]]])],
    ])
    const vita = await importModel(vitaFiles, { imageOps: testOps })
    assert.equal(vita.format, 'vitasid')
    assert.equal(vita.model.layers.length, 3, 'bg layer excluded by default')
    const vitaBg = await importModel(vitaFiles, { imageOps: testOps, includeBackground: true })
    assert.equal(vitaBg.model.layers.length, 4, 'bg layer included when opted in')

    // Loose RGBA folder
    const looseFiles = new Map<string, Blob>([
      ['sample/full.png', makePng(200, 260, [[0, 0, 200, 260, [255, 255, 255, 255]]])],
      ['sample/body.png', makePng(200, 260, [[55, 105, 90, 150, [190, 190, 210, 255]]])],
      ['sample/head_base.png', makePng(200, 260, [[68, 42, 64, 62, [255, 224, 205, 255]]])],
      ['sample/front_hair.png', makePng(200, 260, [[64, 24, 72, 40, [70, 80, 140, 255]]])],
    ])
    const det = await detectFormat(looseFiles)
    assert.equal(det.format, 'loose')
    const loose = await importModel(looseFiles, { imageOps: testOps })
    assert.equal(loose.model.layers.length, 3, 'full.png reference sheet skipped automatically')
  })

  it('8. Rejects corrupted K2D1 and malformed PSD inputs cleanly without crashing', async () => {
    const badK2d = new Blob([new Uint8Array([0x4b, 0x32, 0x44, 0x31, 0xff, 0xff, 0xff, 0x7f, 0, 0, 0, 0, 0, 0, 0, 0])])
    await assert.rejects(() => importModel(badK2d, { imageOps: testOps }), /K2D1/)

    const badPsd = new Blob([new Uint8Array(32).fill(0)])
    const hdr = new Uint8Array(32)
    hdr.set([0x38, 0x42, 0x50, 0x53, 0, 1], 0)
    new DataView(hdr.buffer).setUint32(14, 99999) // oversized canvas
    new DataView(hdr.buffer).setUint32(18, 99999)
    await assert.rejects(() => importModel(new Blob([hdr]), { imageOps: testOps }), /out of range/)
    void badPsd
  })

  it('9. Real-world regressions: komarig/v1 model envelope, .k2d JP folders + p2lMouth rasterizer, rig_config.json closed-eye sidecars, headdress role', async () => {
    // 9a. `{ schema: 'komarig/v1', model: { width, height, parts } }` envelope
    const komaWrapped = new Map<string, Blob>([
      ['rig.model.json', makeJson({
        schema: 'komarig/v1',
        model: {
          name: 'Wrapped Gothic',
          width: 200,
          height: 260,
          parts: [
            { id: 'body', role: 'body', file: 'parts/body.png', zIndex: 1 },
            { id: 'head_base', role: 'head_base', file: 'parts/head.png', zIndex: 2 },
            { id: 'maid_headdress', name: 'maid_headdress', file: 'parts/head.png', zIndex: 3 },
          ],
        },
      })],
      ['parts/body.png', makePng(200, 260, [[55, 110, 90, 140, [180, 180, 210, 255]]])],
      ['parts/head.png', makePng(200, 260, [[68, 40, 64, 64, [255, 224, 205, 255]]])],
    ])
    const kw = await importModel(komaWrapped, { imageOps: testOps })
    assert.equal(kw.format, 'komarig')
    assert.equal(kw.model.name, 'Wrapped Gothic')
    assert.ok(kw.model.toggles?.some((t) => t.id === 'headwear'), 'maid_headdress must map to headwear toggle, not clothes')

    // 9b. .k2d JP folder `頭/顔/瞳R` does not override `白目R`/`上まつ毛R`, `後ろ髪` maps to hair_back, and p2lMouth rasterizes cleanly
    const backBlob = makePng(120, 140, [[10, 10, 100, 120, [50, 50, 90, 255]]])
    const faceBlob = makePng(80, 80, [[6, 6, 68, 68, [255, 224, 205, 255]]])
    const scRBlob = makePng(20, 14, [[2, 2, 16, 10, [255, 255, 255, 255]]])
    const irRBlob = makePng(12, 12, [[2, 2, 8, 8, [60, 120, 220, 255]]])
    const laRBlob = makePng(22, 8, [[1, 1, 20, 6, [30, 20, 30, 255]]])
    const scLBlob = makePng(20, 14, [[2, 2, 16, 10, [255, 255, 255, 255]]])
    const irLBlob = makePng(12, 12, [[2, 2, 8, 8, [60, 120, 220, 255]]])
    const mouthTex = makePng(32, 32, [[2, 2, 28, 28, [200, 70, 90, 255]]])
    const slices = await Promise.all([backBlob, faceBlob, scRBlob, irRBlob, laRBlob, scLBlob, irLBlob, mouthTex].map(async (b) => new Uint8Array(await b.arrayBuffer())))
    const offs: number[] = []
    let cur = 0
    for (const s of slices) { offs.push(cur); cur += s.length }
    const restF32 = new Float32Array([90, 120, 110, 120, 110, 132, 90, 132])
    const uvF32 = new Float32Array([0.1, 0.1, 0.9, 0.1, 0.9, 0.9, 0.1, 0.9])
    const idxU16 = new Uint16Array([0, 1, 2, 0, 2, 3])
    const b64 = (arr: ArrayBufferView) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64')
    const k2dManifest = {
      name: 'JP K2D',
      size: [200, 260],
      layers: [
        { name: '後ろ髪', path: '後ろ髪', x: 40, y: 20, w: 120, h: 140, off: offs[0], len: slices[0].length, mime: 'image/png' },
        { name: '輪郭ベース', path: '頭/顔/輪郭', x: 60, y: 40, w: 80, h: 80, off: offs[1], len: slices[1].length, mime: 'image/png' },
        { name: '白目R', path: '頭/顔/瞳R', x: 70, y: 74, w: 20, h: 14, off: offs[2], len: slices[2].length, mime: 'image/png' },
        { name: '瞳ベースR', path: '頭/顔/瞳R', x: 74, y: 75, w: 12, h: 12, off: offs[3], len: slices[3].length, mime: 'image/png' },
        { name: '上まつ毛R', path: '頭/顔/瞳R', x: 69, y: 70, w: 22, h: 8, off: offs[4], len: slices[4].length, mime: 'image/png' },
        { name: '白目L', path: '頭/顔/瞳L', x: 110, y: 74, w: 20, h: 14, off: offs[5], len: slices[5].length, mime: 'image/png' },
        { name: '瞳ベースL', path: '頭/顔/瞳L', x: 114, y: 75, w: 12, h: 12, off: offs[6], len: slices[6].length, mime: 'image/png' },
        { name: '口P2L_0', path: '頭/顔/口P2L', x: 0, y: 0, w: 32, h: 32, off: offs[7], len: slices[7].length, mime: 'image/png' },
      ],
      p2lMouth: {
        qScale: 0.05,
        meshes: [{
          id: 'ArtMeshMouthClose', tex: '口P2L_0', nv: 4,
          rest: b64(restF32), uv: b64(uvF32), idx: b64(idxU16),
          opacity: 1,
          grid: { axes: [{ p: 'ParamMouthOpenY', k: [0, 1] }], cells: [{ c: [0], d: b64(new Int16Array(8)) }, { c: [1], d: b64(new Int16Array([0, 0, 0, 0, 0, 100, 0, 100])) }] },
        }],
      },
    }
    const mj = new TextEncoder().encode(JSON.stringify(k2dManifest))
    const k2dBytes = new Uint8Array(8 + mj.length + cur)
    k2dBytes.set([0x4b, 0x32, 0x44, 0x31], 0)
    new DataView(k2dBytes.buffer).setUint32(4, mj.length, true)
    k2dBytes.set(mj, 8)
    slices.forEach((s, i) => k2dBytes.set(s, 8 + mj.length + offs[i]))
    const k2dRes = await importModel(new Blob([k2dBytes]), { imageOps: testOps })
    assert.ok(k2dRes.model.layers.some((l) => l.group === 'hair_back'), '後ろ髪 must map to hair_back')
    assert.ok(k2dRes.model.layers.some((l) => l.role === 'eye_L' && l.mask), '白目R must map to masked eye_L')
    assert.ok(k2dRes.model.layers.some((l) => l.role === 'eye_R' && l.mask), '白目L must map to masked eye_R')
    const k2dMouth = k2dRes.model.layers.find((l) => l.role === 'mouth')!
    assert.ok(k2dMouth && k2dMouth.x >= 80 && k2dMouth.y >= 110, 'p2lMouth must rasterize at face mouth rect, not (0,0)')
    assert.equal(k2dMouth.frames?.length, 5)

    // 9c. rig_config.json: implicit eye_closed_left / eye_closed_right sidecars outside layers[]
    const vitaSide = new Map<string, Blob>([
      ['rig_config.json', makeJson({
        width: 200, height: 260,
        layers: ['body', 'face_blank', 'sclera_left', 'iris_left', 'sclera_right', 'iris_right'],
      })],
      ['parts/body.png', makePng(200, 260, [[55, 110, 90, 140, [180, 180, 210, 255]]])],
      ['parts/face_blank.png', makePng(200, 260, [[68, 40, 64, 64, [255, 224, 205, 255]]])],
      ['parts/sclera_left.png', makePng(200, 260, [[74, 64, 18, 12, [255, 255, 255, 255]]])],
      ['parts/iris_left.png', makePng(200, 260, [[78, 66, 10, 10, [60, 110, 220, 255]]])],
      ['parts/sclera_right.png', makePng(200, 260, [[108, 64, 18, 12, [255, 255, 255, 255]]])],
      ['parts/iris_right.png', makePng(200, 260, [[112, 66, 10, 10, [60, 110, 220, 255]]])],
      ['parts/eye_closed_left.png', makePng(200, 260, [[74, 70, 18, 4, [25, 20, 30, 255]]])],
      ['parts/eye_closed_right.png', makePng(200, 260, [[108, 70, 18, 4, [25, 20, 30, 255]]])],
    ])
    const vs = await importModel(vitaSide, { imageOps: testOps })
    assert.ok(vs.model.layers.some((l) => l.role === 'lid_L'), 'implicit eye_closed_left sidecar loaded as lid_L')
    assert.ok(vs.model.layers.some((l) => l.role === 'lid_R'), 'implicit eye_closed_right sidecar loaded as lid_R')
  })

  it('11. A PSD named by what each layer holds, both eyes, brows and ears on one layer each (#32)', async () => {
    const two = (gapFrom: number, gapTo: number) => (x: number) => (x < gapFrom || x >= gapTo ? 255 : 0)
    // bottom to top, the irises under the whites, as a package stacked by depth may have them
    const layers = (mouth: { top: number; h: number }) => makePsd(400, 500, [
      { name: 'back hair', left: 80, top: 30, w: 240, h: 300, rgba: [40, 40, 60, 255] },
      { name: 'neck', left: 170, top: 250, w: 60, h: 60, rgba: [240, 210, 200, 255] },
      { name: 'topwear', left: 110, top: 290, w: 180, h: 170, rgba: [90, 90, 160, 255] },
      { name: 'bottomwear', left: 120, top: 460, w: 160, h: 40, rgba: [60, 60, 90, 255] },
      { name: 'ears', left: 105, top: 150, w: 190, h: 40, rgba: [245, 205, 195, 255], alpha: two(15, 175) },
      { name: 'face', left: 120, top: 80, w: 160, h: 190, rgba: [255, 228, 215, 255] },
      { name: 'nose', left: 196, top: 185, w: 8, h: 10, rgba: [235, 200, 190, 255] },
      { name: 'mouth', left: 180, top: mouth.top, w: 40, h: mouth.h, rgba: [200, 90, 100, 255] },
      { name: 'irides', left: 145, top: 138, w: 110, h: 30, rgba: [60, 90, 200, 255], alpha: two(28, 82) },
      { name: 'eyewhite', left: 135, top: 135, w: 130, h: 34, rgba: [250, 250, 250, 255], alpha: two(45, 85) },
      { name: 'eyelash', left: 130, top: 128, w: 140, h: 12, rgba: [40, 20, 30, 255], alpha: two(52, 88) },
      { name: 'eyebrow', left: 135, top: 112, w: 130, h: 6, rgba: [60, 40, 40, 255], alpha: two(45, 85) },
      { name: 'front hair', left: 110, top: 60, w: 180, h: 60, rgba: [50, 50, 80, 255] },
      { name: 'objects', left: 300, top: 400, w: 40, h: 40, rgba: [200, 180, 60, 255] },
    ])
    const res = await importModel(layers({ top: 220, h: 6 }), { imageOps: testOps, name: 'Layer names' })
    const L = res.model.layers, at = (pred: (l: (typeof L)[number]) => boolean) => L.findIndex(pred)
    assert.deepEqual(res.report.unmappedLayers, [])
    assert.equal(res.report.score, 96)  // all but drawn closed eyes: the lids made from the lashes count half
    for (const word of ['ears', 'eyebrow', 'irides', 'eyewhite', 'eyelash']) assert.ok(res.report.fixesApplied.some((f) => f.startsWith(`Split "${word}"`)), word)
    // each eye: whites (the mask the iris is clipped by), then the iris, then the lashes; a closed lid under it
    for (const s of ['L', 'R']) {
      const eye = at((l) => l.id === `eye_${s}`), iris = at((l) => l.role === `iris_${s}`), lash = L.findLastIndex((l) => l.role === `eye_${s}`)
      const lid = at((l) => l.role === `lid_${s}`)
      assert.ok(lid >= 0 && lid < eye && eye < iris && iris < lash, `${s}: lid ${lid} eye ${eye} iris ${iris} lash ${lash}`)
      assert.equal(L[iris].clip, `eye_${s}`)
      assert.ok(L[eye].mask && L[iris].range![0] > 0)
    }
    const { eyes, brows, brow_lines: lines } = res.model.anchors
    assert.equal(eyes!.length, 2)
    assert.ok(eyes![0][2] < eyes![1][0] && eyes![1][0] < 200 + 20 && eyes![0][2] > 200 - 20)
    assert.ok(brows && brows[0] && brows[1] && brows[0][2] < brows[1][0] && lines)
    const roles = Object.values(res.report.mappedRoles)
    assert.ok(roles.includes('head:ear_l') && roles.includes('head:ear_r') && roles.includes('body:clothes') && roles.includes('body:front_prop'))
    assert.ok(res.report.diagnostics.some((d) => d.code === 'made-lids'))
    // the lid lies on the line the open eye closes onto
    const lidL = L.find((l) => l.role === 'lid_L')!, eyeL = L.find((l) => l.id === 'eye_L')!
    assert.ok(Math.abs(lidL.y + lidL.h - eyeL.pivot![1]) <= 4, `${lidL.y + lidL.h} vs ${eyeL.pivot![1]}`)

    // one shut mouth: the open frames are made below it, in a box grown to hold them; closed is the line itself
    const decode = async (path: string) => testOps.decode(res.files.get(path)!)
    const opaque = (img: { data: Uint8ClampedArray }) => { let n = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] > 0) n++; return n }
    const mouth = L.find((l) => l.role === 'mouth')!
    assert.deepEqual(mouth.visemes, ['closed', 'half', 'open'])
    assert.equal(new Set(mouth.frames).size, 3)
    assert.ok(mouth.y <= 220 && mouth.y + mouth.h > 226 + 10)
    const [closed, half, open] = await Promise.all(mouth.frames!.map(decode))
    assert.ok(opaque(closed) < opaque(half) && opaque(half) < opaque(open))

    // one open mouth: closed and half-open are made from it
    const res2 = await importModel(layers({ top: 212, h: 24 }), { imageOps: testOps })
    const mouth2 = res2.model.layers.find((l) => l.role === 'mouth')!
    assert.equal(new Set(mouth2.frames).size, 3)
    assert.ok(res2.report.fixesApplied.includes('Made the closed and half-open mouth from the one open mouth drawn'))
    const [c2, , o2] = await Promise.all(mouth2.frames!.map((p) => testOps.decode(res2.files.get(p)!)))
    assert.ok(opaque(c2) < opaque(o2) / 3)

    // every texture keeps a clear 2 px ring (the player samples past a layer's box from its edge), the solid face too
    const face = L.find((l) => l.id === 'face')!, img = await decode(face.texture)
    assert.deepEqual([face.w, face.h], [164, 194])
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const ring = x < 2 || y < 2 || x >= img.width - 2 || y >= img.height - 2
      assert.equal(img.data[(y * img.width + x) * 4 + 3], ring ? 0 : 255)
    }
  })

  it('pairSplitX: the widest empty band near the middle, else the midline for one joined piece; one eye stays whole', () => {
    const img = (w: number, on: (x: number) => boolean) => {
      const data = new Uint8ClampedArray(w * 4 * 4)
      for (let y = 0; y < 4; y++) for (let x = 0; x < w; x++) if (on(x)) data[(y * w + x) * 4 + 3] = 255
      return { width: w, height: 4, data }
    }
    const rect = (w: number) => ({ x: 100, y: 0, w, h: 4 })
    // two eyes with a lower lash piece beside one: the wide band between the eyes, not the narrow one in an eye
    const eyes = img(100, (x) => x < 30 || (x >= 33 && x < 40) || x >= 70)
    assert.equal(pairSplitX(eyes, rect(100), 120, 180, 150), 155)
    // the band must sit in the face's middle
    assert.equal(pairSplitX(eyes, rect(100), 170, 180, -1), null)
    // one piece across the middle: cut at the midline when each side holds a fifth
    const joined = img(100, () => true)
    assert.equal(pairSplitX(joined, rect(100), 120, 180, 150), 150)
    assert.equal(pairSplitX(joined, rect(100), 120, 180, 110), null)
    // one eye with no band wide enough on both sides: whole
    assert.equal(pairSplitX(img(40, (x) => x < 34 || x >= 36), rect(40), 100, 140, -1), null)
  })

  it('10. detectFormat: every family by its manifest shape', async () => {
    const png = makePng(4, 4, [[0, 0, 4, 4, [255, 255, 255, 255]]])
    const cases: [string, Record<string, Blob>][] = [
      ['mixel', { 'rig.json': makeJson({ schema: 'mixel.sample.rig.v1', width: 10, height: 10, parts: [] }) }],
      ['komarig', { 'history.manifest.json': makeJson({ schema: 'komarig-history/v1', models: [] }) }],
      ['lobehub', { 'manifest.json': makeJson({ format: 'sample-studio/parts@1', canvas: { width: 10, height: 10 }, parts: [] }) }],
      ['zerosdk', { 'rig.json': makeJson({ schema: 'zero-sdk-sample-rig/v1', width: 10, height: 10, parts: [] }) }],
      ['mabataki', { 'model.json': makeJson({ format: 'mabataki', images: {} }) }],
      ['kirie', { 'model.json': makeJson({ format: 'kirie-model', parts: [] }) }],
      ['sayaka', { 'project.json': makeJson({ project_id: 'p', width: 10, height: 10, layers: [] }) }],
      ['komarig', { 'rig.json': makeJson({ width: 10, height: 10, parts: [], landmarks: { leftEye: {} } }) }],
      ['fanhhh', { 'rig_manifest.json': makeJson({ canvasSize: { width: 10, height: 10 }, parts: [] }) }],
      ['jeff', { 'project.json': makeJson({ width: 10, height: 10, layers: [{ id: 'a', image: 'a.png' }] }) }],
      ['kumi', { 'model.json': makeJson({ reference: { w: 10, h: 10 }, layers: [], rig: {} }) }],
      ['loose', { 'layers.json': makeJson({ layers: [{ id: 'a' }] }), 'a.png': png }],
      // a parts@1 format without a parts list is not that manifest
      ['loose', { 'manifest.json': makeJson({ format: 'sample-studio/parts@1', layers: [{ id: 'a' }] }), 'a.png': png }],
    ]
    for (const [want, files] of cases) {
      assert.equal((await detectFormat(new Map(Object.entries(files)))).format, want, JSON.stringify(Object.keys(files)))
    }
  })
  it('11. oversized 4K/8K RLE PSD streams layer-by-layer and auto-downscales to <= 2048px with fringe-free alpha', async () => {
    // 4096 × 6144 (portrait 4K/6K) PackBits RLE PSD: would be 60+ Mpx across layers at native resolution,
    // automatically downscales uniformly (1/3× -> 1365 × 2048) row-by-row without dark edge fringes.
    const psd = makePsd(4096, 6144, [
      { name: '体', left: 1024, top: 2400, w: 2048, h: 3600, rgba: [230, 210, 200, 255], rle: true },
      { name: '顔', left: 1280, top: 800, w: 1536, h: 1700, rgba: [255, 224, 205, 255], rle: true },
      { name: '左目', left: 2150, top: 1400, w: 320, h: 200, rgba: [40, 120, 220, 255], rle: true },
      { name: '右目', left: 1620, top: 1400, w: 320, h: 200, rgba: [40, 120, 220, 255], rle: true },
      { name: '口', left: 1900, top: 2020, w: 280, h: 140, rgba: [210, 90, 100, 255], rle: true },
      { name: '前髪', left: 1200, top: 500, w: 1700, h: 1000, rgba: [80, 95, 165, 255], rle: true },
    ])
    const res = await importModel(psd, { imageOps: testOps })
    assert.ok(readModel(res.modelJson))
    assert.deepEqual(res.model.canvas, [1365, 2048])
    assert.ok(res.report.fixesApplied.some((f) => /Downscaled 4096 × 6144 PSD to 1365 × 2048/.test(f)))
    // Premultiplied box downsampler preserves pure layer color on interior pixels
    const faceLayer = res.model.layers.find((l) => l.id === 'face')!
    const faceImg = await testOps.decode(res.files.get(faceLayer.texture)!)
    const mid = ((Math.floor(faceImg.height / 2) * faceImg.width) + Math.floor(faceImg.width / 2)) * 4
    assert.deepEqual([...faceImg.data.slice(mid, mid + 4)], [255, 224, 205, 255])
  })

  it('12. an oversized studio project ZIP selectively skips huge raw/ and reference directories before inflating', async () => {
    const enc = new TextEncoder()
    const faceBytes = new Uint8Array(await makePng(256, 256, [[60, 40, 136, 140, [255, 220, 200, 255]]]).arrayBuffer())
    const bodyBytes = new Uint8Array(await makePng(256, 256, [[70, 150, 116, 100, [200, 180, 170, 255]]]).arrayBuffer())
    const projJson = enc.encode(JSON.stringify({
      project_id: 'big_sayaka',
      project_name: 'Big Sayaka',
      width: 256,
      height: 256,
      layers: [
        { id: 'face', name_jp: '顔', visible: true },
        { id: 'body', name_jp: '体', visible: true },
        { id: 'hidden_draft', name_jp: '下書き', visible: false },
      ],
    }))
    // Simulate a 940 MiB studio project ZIP: raw/ and head_refs/ declare 300 MiB each in central directory
    const bigZip = storedZip([
      { name: 'project.json', data: projJson },
      { name: 'parts/face.png', data: faceBytes },
      { name: 'parts/body.png', data: bodyBytes },
      { name: 'raw/face.png', data: new Uint8Array(4), usize: 300 * 2 ** 20 },
      { name: 'raw/body.png', data: new Uint8Array(4), usize: 300 * 2 ** 20 },
      { name: 'head_refs/sheet.png', data: new Uint8Array(4), usize: 200 * 2 ** 20 },
      { name: 'source.png', data: new Uint8Array(4), usize: 100 * 2 ** 20 },
    ])
    const res = await importModel(bigZip, { imageOps: testOps })
    assert.equal(res.format, 'sayaka')
    assert.ok(readModel(res.modelJson))
    assert.ok(res.model.layers.some((l) => l.id === 'face'))
  })

  it('13. high-res multi-layer PNG packages uniformly downscale via decodeSized instead of exhausting decode budget', async () => {
    // 6 full-canvas 8192 × 8192 PNGs = 402.6 Mpx > 4 × LIMITS.texels (268.4 Mpx); with decodeSized they scale down cleanly
    const requested: [number, number][] = []
    const sizedOps = {
      ...testOps,
      async decodeSized(_blob: Blob, width: number, height: number) {
        requested.push([width, height])
        const data = new Uint8ClampedArray(width * height * 4)
        // Paint a centered opaque patch so tight-crop keeps the layer
        const x0 = Math.floor(width * 0.4), x1 = Math.floor(width * 0.6)
        const y0 = Math.floor(height * 0.4), y1 = Math.floor(height * 0.6)
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const k = (y * width + x) * 4
            data[k] = 255; data[k + 1] = 200; data[k + 2] = 180; data[k + 3] = 255
          }
        }
        return { width, height, data }
      },
    }
    const header = pngHeader(8192, 8192)
    const ir = {
      format: 'sayaka' as const,
      sourceLabel: 'Project ZIP',
      name: 'HiRes',
      canvas: [8192, 8192] as [number, number],
      lrConvention: 'unknown' as const,
      landmarks: { headCenter: { x: 4096, y: 2048 } },
      layers: Array.from({ length: 6 }, (_, i) => ({
        id: `l${i}`, name: `l${i}`, role: 'body' as const, blob: header, zIndex: i, fullCanvas: true,
      })),
      warnings: [],
    }
    const norm = await normalizeLayers(ir, new PixelBudget(sizedOps))
    assert.equal(requested.length, 6)
    assert.ok(requested[0][0] < 8192 && requested[0][0] > 4000)
    assert.equal(norm.layers.length, 6)
    assert.ok(norm.canvas[0] < 8192 && norm.fixes.some((f) => /Scaled high-res layers/.test(f)))
    assert.ok(ir.landmarks.headCenter!.x < 4096)
  })

  it('14. opening a lone manifest JSON without part PNGs gives an actionable folder/ZIP hint', async () => {
    const lone = new Map<string, Blob>([
      ['rig.json', makeJson({ canvasWidth: 512, canvasHeight: 512, parts: [{ id: 'face', src: 'parts/face.png' }] })],
    ])
    await assert.rejects(
      () => importModel(lone, { imageOps: testOps }),
      (e: unknown) => (e as { code?: string; message?: string }).code === 'missing-file'
        && /without its part PNGs/i.test(String((e as Error).message))
        && /folder/i.test(String((e as Error).message)),
    )
  })
})

describe('Untrusted packages: work and memory stay bounded', () => {
  const k2dOf = (manifest: unknown, payload: Uint8Array) => {
    const mj = new TextEncoder().encode(JSON.stringify(manifest))
    const bytes = new Uint8Array(8 + mj.length + payload.length)
    bytes.set([0x4b, 0x32, 0x44, 0x31], 0)
    new DataView(bytes.buffer).setUint32(4, mj.length, true)
    bytes.set(mj, 8)
    bytes.set(payload, 8 + mj.length)
    return new Blob([bytes])
  }

  it('PSD: a channel id listed again is read once (the first)', async () => {
    const psd = makePsd(8, 8, [{ name: 'a', left: 0, top: 0, w: 8, h: 8, rgba: [0, 0, 0, 0], channels: [[-1, 255], [0, 10], [1, 20], [2, 30], [0, 200], [0, 220]] }])
    const ir = await parsePsd(psd, 'x', new PixelBudget(testOps))
    assert.deepEqual([...ir.layers[0].rgba!.data.slice(0, 4)], [10, 20, 30, 255])
  })

  it('PSD: a layer wider or taller than a PSD may be is refused before anything is decoded', async () => {
    const psd = makePsd(4096, 4096, [{ name: 'wide', left: 0, top: 0, w: 40000, h: 1, rgba: [1, 2, 3, 255] }])
    await assert.rejects(parsePsd(psd, 'x', new PixelBudget(testOps)),
      (e: unknown) => (e as { code?: string }).code === 'too-large' && /past what a PSD can hold/.test((e as Error).message))
  })

  it('PSD: a downsampled layer is summed one output row at a time, not in arrays the size of the layer', async () => {
    // 3000 × 3000 on its own canvas comes out 2048 × 2048: summing the whole output at once wanted five arrays of
    // 4 Mi entries (32 bytes a pixel past the charged RGBA); one row needs 2048 each
    const psd = makePsd(3000, 3000, [{ name: 'body', left: 0, top: 0, w: 3000, h: 3000, rgba: [200, 100, 50, 255], rle: true }])
    const sizes: number[] = []
    const track = <C extends object>(C: C) => new Proxy(C, { construct(t, args, nt) { if (typeof args[0] === 'number') sizes.push(args[0]); return Reflect.construct(t as never, args, nt) } })
    const F64 = globalThis.Float64Array, U32 = globalThis.Uint32Array
    globalThis.Float64Array = track(F64); globalThis.Uint32Array = track(U32)
    let ir
    try { ir = await parsePsd(psd, 'x', new PixelBudget(testOps)) } finally { globalThis.Float64Array = F64; globalThis.Uint32Array = U32 }
    assert.equal(ir.layers[0].rgba!.width, 2048)
    assert.ok(Math.max(...sizes) <= 3000, `largest scratch array ${Math.max(...sizes)} entries`)
    const d = ir.layers[0].rgba!.data, mid = (1024 * 2048 + 1024) * 4
    assert.deepEqual([...d.slice(mid, mid + 4)], [200, 100, 50, 255])
  })

  it('PSD: a cancelled import stops between layers', async () => {
    const psd = makePsd(64, 64, [
      { name: 'a', left: 0, top: 0, w: 64, h: 64, rgba: [1, 2, 3, 255] },
      { name: 'b', left: 0, top: 0, w: 64, h: 64, rgba: [4, 5, 6, 255] },
    ])
    const stop = new AbortController(); stop.abort()
    await assert.rejects(parsePsd(psd, 'x', new PixelBudget(testOps), stop.signal), (e: unknown) => (e as Error).name === 'AbortError')
  })

  it('ZIP: an oversized package\'s manifests and the parts read after them share one ZIP_LIMITS.bytes', async () => {
    // one entry claims more than a package may hold, so only what the character uses is read: eight decoy JSONs
    // (read first, as manifests) and the part pictures each fit, together they do not
    const was = ZIP_LIMITS.bytes
    ZIP_LIMITS.bytes = 2 ** 20
    try {
      const enc = new TextEncoder(), filler = (n: number) => enc.encode(JSON.stringify({ pad: 'x'.repeat(n) }))
      const layers = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}`, visible: true }))
      const zip = storedZip([
        { name: 'project.json', data: enc.encode(JSON.stringify({ project_id: 'p', width: 64, height: 64, layers })) },
        ...Array.from({ length: 8 }, (_, i) => ({ name: `notes/n${i}.json`, data: filler(80 * 1024) })),
        ...layers.map((l) => ({ name: `parts/${l.id}.png`, data: new Uint8Array(100 * 1024) })),
        { name: 'raw/big.png', data: new Uint8Array(4), usize: 4 * 2 ** 20 },
      ])
      await assert.rejects(importModel(zip, { imageOps: testOps }), (e: unknown) => (e as { code?: string }).code === 'too-large')
    } finally { ZIP_LIMITS.bytes = was }
  })

  it('ZIP: an oversized package with a path outside itself is refused, read in part or not', async () => {
    const zip = storedZip([
      { name: 'project.json', data: new TextEncoder().encode(JSON.stringify({ project_id: 'p', width: 64, height: 64, layers: [] })) },
      { name: 'raw/big.png', data: new Uint8Array(4), usize: 300 * 2 ** 20 },
      { name: 'notes/../../escape.json', data: new Uint8Array(2) },
    ])
    await assert.rejects(importModel(zip, { imageOps: testOps }), /a path outside itself/)
  })

  it('ZIP: an oversized package read in part leaves the player\'s own unzip as it was', async () => {
    // the part chosen goes through unzip() with its own checks: a stored entry whose sizes disagree is still damaged
    const enc = new TextEncoder()
    const zip = storedZip([
      { name: 'project.json', data: enc.encode(JSON.stringify({ project_id: 'p', width: 64, height: 64, layers: [{ id: 'face', visible: true }] })) },
      { name: 'parts/face.png', data: new Uint8Array(16), usize: 32 },
      { name: 'raw/big.png', data: new Uint8Array(4), usize: 300 * 2 ** 20 },
    ])
    await assert.rejects(importModel(zip, { imageOps: testOps }), /damaged \(parts\/face\.png\)/)
  })

  it('PSD: a layer name is cut to 255 characters', async () => {
    const ir = await parsePsd(makePsd(8, 8, [{ name: 'あ'.repeat(1000), left: 0, top: 0, w: 8, h: 8, rgba: [9, 9, 9, 255] }]), 'x', new PixelBudget(testOps))
    assert.equal(ir.layers[0].name.length, 255)
  })

  it('.k2d: mouth meshes past 2^26 pixel tests give one warning and no mouth frames', async () => {
    const tex = new Uint8Array(await makePng(4, 4, [[0, 0, 4, 4, [200, 70, 90, 255]]]).arrayBuffer())
    const b64 = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
    // a thin triangle whose box is about 500 × 500, listed 300 times
    const mesh = { id: 'm', tex: 'mouth', nv: 3, rest: b64(new Float32Array([100, 100, 600, 600, 601, 600])), uv: b64(new Float32Array([0, 0, 1, 1, 1, 1])), idx: b64(new Uint16Array(900).map((_, i) => i % 3)), opacity: 1 }
    const k2d = k2dOf({ size: [700, 700], layers: [{ name: 'mouth', path: '口P2L', x: 0, y: 0, w: 4, h: 4, off: 0, len: tex.length, mime: 'image/png' }], p2lMouth: { meshes: [mesh] } }, tex)
    const ir = await parseK2d(k2d, 'x', new PixelBudget(testOps))
    assert.equal(ir.warnings.filter((w) => /2\^26/.test(w)).length, 1)
    assert.ok(!ir.layers.some((l) => /mouth/.test(l.role)), 'no mouth frames')
  })

  it('.k2d: more layers than LIMITS.layers are refused before any is read', async () => {
    const layers = Array.from({ length: LIMITS.layers + 1 }, (_, i) => ({ name: `l${i}`, off: 0, len: 1, mime: 'image/png' }))
    await assert.rejects(() => parseK2d(k2dOf({ size: [64, 64], layers }, new Uint8Array(1)), 'x', new PixelBudget(testOps)), /more than 512/)
  })

  it('normalizeLayers: a canvas past LIMITS.canvas, and the decode / make budgets', async () => {
    const png = makePng(1, 1, [[0, 0, 1, 1, [255, 0, 0, 255]]])
    const layer = (i: number, blob: Blob = png) => ({ id: `l${i}`, name: `l${i}`, role: 'body' as const, blob, zIndex: i, fullCanvas: true })
    const ir = (canvas: [number, number], n: number, blob?: Blob) => ({ format: 'loose' as const, sourceLabel: '', name: 'x', canvas, layers: Array.from({ length: n }, (_, i) => layer(i, blob)), warnings: [] })
    await assert.rejects(() => normalizeLayers(ir([LIMITS.canvas + 1, 16], 1), new PixelBudget(testOps)), /canvas is 8193 × 16/)
    // the canvas taken from the first image is checked too
    const wide = { ...testOps, decode: async () => ({ width: LIMITS.canvas + 1, height: 1, data: new Uint8ClampedArray(0) }) }
    await assert.rejects(() => normalizeLayers(ir([0, 0], 1), new PixelBudget(wide)), /canvas is 8193 × 1/)
    // decode: five images whose headers say 8192 × 8192 pass 4 × LIMITS.texels, and the fifth is never decoded
    let decodes = 0
    const big = { ...testOps, decode: async () => (decodes++, { width: 8192, height: 8192, data: new Uint8ClampedArray(0) }) }
    await assert.rejects(() => normalizeLayers(ir([8192, 8192], 5, pngHeader(8192, 8192)), new PixelBudget(big)), /decode to more than/)
    assert.equal(decodes, 4)
    // make: a 1 × 1 image stretched over the canvas is charged before the stretch exists
    await assert.rejects(() => normalizeLayers(ir([200, 200], 1), new PixelBudget(testOps, { make: 10_000 })), /make more than/)
  })

  it('decode: an image is held to LIMITS.texture a side and charged from its header (PNG, WebP, JPEG) before it is decoded; other files are refused', async () => {
    assert.deepEqual(imageSize(new Uint8Array(await pngHeader(300, 70000).arrayBuffer())), { width: 300, height: 70000 })
    const riff = (chunk: string, body: number[]) => new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0)), [...chunk].map((c) => c.charCodeAt(0)), [0, 0, 0, 0], body, Array(16).fill(0)))
    assert.deepEqual(imageSize(riff('VP8X', [0, 0, 0, 0, 0xff, 0x0f, 0, 0xff, 0x07, 0])), { width: 4096, height: 2048 })
    assert.deepEqual(imageSize(riff('VP8L', [0x2f, 0xff, 0xff, 0xff, 0x0f])), { width: 16384, height: 16384 })
    assert.deepEqual(imageSize(riff('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x00, 0x04, 0x00, 0x03])), { width: 1024, height: 768 })
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x01, 0x2c, 0x02, 0x58, 1, 0, 0])
    assert.deepEqual(imageSize(jpeg), { width: 600, height: 300 })
    let decodes = 0
    const px = new PixelBudget({ ...testOps, decode: async () => (decodes++, { width: 1, height: 1, data: new Uint8ClampedArray(4) }) })
    await assert.rejects(() => px.decode(new Blob(['GIF89a not one of them'])), /not a PNG, JPEG or WebP image/)
    await assert.rejects(() => px.decode(pngHeader(70000, 70000)), /70000 × 70000, larger than 8192 on a side/)
    await assert.rejects(() => px.decode(pngHeader(LIMITS.texture + 1, 1)), /8193 × 1, larger than 8192 on a side/)
    await assert.rejects(() => px.decode(pngHeader(1, LIMITS.texture + 1)), /1 × 8193, larger than 8192 on a side/)
    assert.equal(decodes, 0)
    await px.decode(pngHeader(LIMITS.texture, 1))
    assert.equal(decodes, 1)
  })

  it('affine placements: the placed box is charged before it is baked, even when it comes out empty', async () => {
    const clear = makePng(1, 1, [])
    const ir = { format: 'kumi' as const, sourceLabel: '', name: 'x', canvas: [1024, 1024] as [number, number], warnings: [], layers: [{ id: 'a', name: 'a', role: 'body' as const, blob: clear, zIndex: 0, affine: { scale: 1024, rotation: 0, anchor: { x: 0.5, y: 0.5 }, position: { x: 512, y: 512 } } }] }
    await assert.rejects(() => normalizeLayers(ir, new PixelBudget(testOps, { make: 100_000 })), /make more than/)
  })

  it('.k2d: a part box far larger than its image is refused before it is resized', async () => {
    const tex = new Uint8Array(await makePng(1, 1, [[0, 0, 1, 1, [255, 255, 255, 255]]]).arrayBuffer())
    const k2d = k2dOf({ size: [64, 40], layers: [{ name: 'body', x: 0, y: 0, w: 30000, h: 30000, off: 0, len: tex.length, mime: 'image/png' }] }, tex)
    const t = performance.now()
    await assert.rejects(() => importModel(k2d, { imageOps: testOps }), /make more than/)
    assert.ok(performance.now() - t < 2000)
  })

  it('.k2d: mouth textures are decoded only when a mesh names them, each charged to the decode budget', async () => {
    const head = new Uint8Array(await pngHeader(8192, 8192).arrayBuffer())
    const b64 = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')
    const names = ['t0', 't1', 't2', 't3', 't4']
    const layers = [...names, 'unused'].map((name) => ({ name, path: '口P2L', x: 0, y: 0, w: 4, h: 4, off: 0, len: head.length, mime: 'image/png' }))
    const meshes = names.map((tex) => ({ tex, nv: 3, rest: b64(new Float32Array([10, 10, 20, 10, 10, 20])), uv: b64(new Float32Array([0, 0, 1, 0, 0, 1])), idx: b64(new Uint16Array([0, 1, 2])) }))
    let decodes = 0
    const ops = { ...testOps, decode: async () => (decodes++, { width: 8192, height: 8192, data: new Uint8ClampedArray(0) }) }
    const ir = await parseK2d(k2dOf({ size: [64, 64], layers, p2lMouth: { meshes } }, head), 'x', new PixelBudget(ops))
    assert.equal(decodes, 4)
    assert.ok(ir.warnings.some((w) => /decode to more than/.test(w)))
  })

  it('a history backup whose model file is larger than LIMITS.modelJson is refused before it is read', async () => {
    const files = new Map([
      ['rig.model.json', makeJson({ schema: 'komarig-history/v1', models: [{ folder: 'a' }] })],
      ['a/rig.model.json', new Blob(['[', ' '.repeat(LIMITS.modelJson), ']'])],
    ])
    await assert.rejects(() => importModel(files, { imageOps: testOps }), /larger than 4194304 bytes/)
  })

  it('a manifest listing more parts than LIMITS.layers is refused (layers, parts, model.parts)', async () => {
    const parts = Array.from({ length: LIMITS.layers + 1 }, (_, i) => ({ id: `p${i}`, src: `parts/p${i}.png` }))
    const png = makePng(4, 4, [[0, 0, 4, 4, [255, 255, 255, 255]]])
    await assert.rejects(() => importModel(new Map([['rig.json', makeJson({ canvasWidth: 64, canvasHeight: 64, parts })], ['parts/a.png', png]]), { imageOps: testOps }), /lists 513 parts/)
    await assert.rejects(() => importModel(new Map([['rig.model.json', makeJson({ schema: 'komarig/v1', model: { width: 64, height: 64, parts } })], ['parts/a.png', png]]), { imageOps: testOps }), /lists 513 parts/)
  })

  it('a model.js larger than LIMITS.modelJson is not read as a descriptor', async () => {
    const png = makePng(4, 4, [[0, 0, 4, 4, [255, 255, 255, 255]]])
    const js = new Blob(['const DEFAULT_MODEL = { layers: [', ' '.repeat(LIMITS.modelJson), '] }'])
    const det = await detectFormat(new Map([['js/model.js', js], ['img/a.png', png], ['img/b.png', png]]))
    assert.notEqual(det.format, 'kumi')
  })

  it('a history backup that points at itself is refused', { timeout: 10_000 }, async () => {
    const files = new Map([['rig.model.json', makeJson({ schema: 'komarig-history/v1', models: [{ folder: '' }] })]])
    await assert.rejects(() => importModel(files, { imageOps: testOps }), /history backup/)
  })

  it('URL import: only files under the manifest folder are fetched, ZIP_LIMITS.bytes in all', async () => {
    const realFetch = globalThis.fetch
    const asked: string[] = []
    try {
      const png = new Uint8Array(await makePng(4, 4, [[0, 0, 4, 4, [255, 255, 255, 255]]]).arrayBuffer())
      const srcs = ['https://other.example/x.png', '//other.example/y.png', '../../account/delete?confirm=1', 'x/../../../admin/export.csv', '/presets/a/parts/body.png', 'parts/%2e%2e%2fsecret.png']
      globalThis.fetch = (async (u: URL | string) => {
        const url = String(u)
        asked.push(url)
        if (url.endsWith('/rig.json')) return new Response(JSON.stringify({ canvasWidth: 4, canvasHeight: 4, parts: srcs.map((src, i) => ({ id: `p${i}`, src })) }))
        return url.endsWith('/parts/body.png') ? new Response(png) : new Response('', { status: 404 })
      }) as typeof fetch
      await importModel('https://pkg.example/models/a/rig.json', { imageOps: testOps }).catch(() => {})
      assert.ok(asked.length > 1)
      assert.deepEqual(asked.filter((u) => !u.startsWith('https://pkg.example/models/a/') || /%2f/i.test(u)), [])
      assert.ok(asked.includes('https://pkg.example/models/a/parts/body.png'), 'a site-absolute part is looked for under the folder')

      // three parts that never end: the reads stop once ZIP_LIMITS.bytes have come in all
      const chunk = new Uint8Array(2 ** 20)
      let served = 0
      globalThis.fetch = (async (u: URL | string) => {
        if (String(u).endsWith('/rig.json')) return new Response(JSON.stringify({ canvasWidth: 4, canvasHeight: 4, parts: [{ src: 'a.png' }, { src: 'b.png' }, { src: 'c.png' }] }))
        return new Response(new ReadableStream({ pull(c) { served += chunk.length; c.enqueue(chunk) } }))
      }) as typeof fetch
      await assert.rejects(() => importModel('https://pkg.example/models/a/rig.json', { imageOps: testOps }), /larger than/)
      assert.ok(served <= 256 * 2 ** 20 + 16 * chunk.length, `${served} bytes served`)

      // more files than ZIP_LIMITS.entries are refused before any is fetched
      asked.length = 0
      globalThis.fetch = (async (u: URL | string) => {
        asked.push(String(u))
        return new Response(JSON.stringify({ canvasWidth: 4, canvasHeight: 4, parts: Array.from({ length: 2048 }, (_, i) => ({ src: `p${i}.png` })) }))
      }) as typeof fetch
      await assert.rejects(() => importModel('https://pkg.example/models/a/rig.json', { imageOps: testOps }), /more than 2047 files/)
      assert.equal(asked.length, 1)
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('example/import.html sets what comes from the files as text, never as HTML', () => {
    const html = readFileSync(new URL('../example/import.html', import.meta.url), 'utf8')
    assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/)
  })

  it('CLI PNG decoder: a second IHDR is refused, and the image data is held to the size its IHDR gives', async () => {
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length)
      new DataView(out.buffer).setUint32(0, data.length)
      out.set([...type].map((c) => c.charCodeAt(0)), 4)
      out.set(data, 8)
      return out
    }
    const ihdr = (w: number, h: number) => {
      const d = new Uint8Array(13)
      new DataView(d.buffer).setUint32(0, w)
      new DataView(d.buffer).setUint32(4, h)
      d[8] = 8
      d[9] = 6
      return chunk('IHDR', d)
    }
    const png = (...chunks: Uint8Array[]) => new Uint8Array(Buffer.concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks, chunk('IEND', new Uint8Array(0))]))
    const pixel = deflateSync(new Uint8Array([0, 255, 0, 0, 255]))
    assert.deepEqual([...decodePngBytes(png(ihdr(1, 1), chunk('IDAT', pixel))).data], [255, 0, 0, 255])
    // a second IHDR (the header says 1 × 1, the next one 16384 × 16384): refused, and not passed to another decoder
    const two = png(ihdr(1, 1), ihdr(16384, 16384), chunk('IDAT', pixel))
    assert.throws(() => decodePngBytes(two), /second IHDR/)
    await assert.rejects(() => nodeImageOps().decode(new Blob([two])), /second IHDR/)
    // image data that inflates far past height × (stride + 1): stopped there
    const bomb = png(ihdr(1, 1), chunk('IDAT', deflateSync(new Uint8Array(16 * 2 ** 20))))
    const t = performance.now()
    assert.throws(() => decodePngBytes(bomb), /larger than its IHDR says/)
    await assert.rejects(() => nodeImageOps().decode(new Blob([bomb])), /larger than its IHDR says/)
    assert.ok(performance.now() - t < 2000)
  })

  it('CLI: a second positional argument is the output, and the output is never the input', () => {
    assert.equal(cliArgs(['in/aoi.livliv', 'converted.livliv']).outPath, resolve('converted.livliv'))
    assert.equal(cliArgs(['in', '--name', 'N', 'out.livliv']).outPath, resolve('out.livliv'))
    assert.equal(cliArgs(['in', '-o', 'o.livliv', '--name', 'N']).customName, 'N')
    assert.throws(() => cliArgs(['aoi.livliv']), /replace the input/)
    assert.throws(() => cliArgs(['aoi.livliv', '-o', './aoi.livliv']), /replace the input/)
    // the same file under another name: a symbolic link, a hard link, a case variant where the disk ignores case
    const dir = mkdtempSync(join(tmpdir(), 'livliv-cli-'))
    try {
      const input = join(dir, 'Aoi.LIVLIV')
      writeFileSync(input, 'x')
      symlinkSync(input, join(dir, 'link.livliv'))
      linkSync(input, join(dir, 'hard.livliv'))
      assert.throws(() => cliArgs([input, join(dir, 'link.livliv')]), /replace the input/)
      assert.throws(() => cliArgs([input, '-o', join(dir, 'hard.livliv')]), /replace the input/)
      const variant = join(dir, 'Aoi.livliv')
      if (existsSync(variant)) assert.throws(() => cliArgs([input, variant]), /replace the input/)
      else assert.equal(cliArgs([input, variant]).outPath, variant)
      assert.equal(cliArgs([input, join(dir, 'other.livliv')]).outPath, join(dir, 'other.livliv'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('every pixel buffer comes from the budget, and every package entry is read by the size-checked readers', () => {
    const root = new URL('../src/', import.meta.url)
    const walk = (dir: string): string[] => readdirSync(new URL(dir, root), { withFileTypes: true })
      .flatMap((d) => (d.isDirectory() ? walk(`${dir}${d.name}/`) : [`${dir}${d.name}`]))
    const files = ['import.ts', ...walk('import/')].filter((f) => f.endsWith('.ts'))
    const rules: [RegExp, string[]][] = [
      [/new Uint8ClampedArray\(|\.arrayBuffer\(\)|\.text\(\)|\bops\.(?:decode|decodeSized|encodePng)\(/, ['import/budget.ts']],
      [/new ImageData|createImageData|getImageData|createImageBitmap|OffscreenCanvas\(|createElement\('canvas'\)/, ['import/browser-ops.ts']],
    ]
    const found: string[] = []
    for (const f of files) {
      const text = readFileSync(new URL(f, root), 'utf8')
      for (const [re, allowed] of rules) if (!allowed.includes(f) && re.test(text)) found.push(`${f}: ${re.source}`)
    }
    assert.ok(files.includes('import/budget.ts') && files.length > 10)
    assert.deepEqual(found, [])
  })
})
