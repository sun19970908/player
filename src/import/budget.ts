// What one import may spend, and the only ways it spends it. A package comes from a stranger, so every pixel buffer the
// importer allocates is charged here before it exists, and every file of the package is read here after its size is
// checked:
// - `PixelBudget`: one per `importModel()` call, three accounts. `decode`: the pixels of the package's images
//   (4 × LIMITS.texels); `make`: the pixels of every image the importer makes from them, by cropping, resizing,
//   baking, compositing, drawing or encoding (LIMITS.texels); `draw`: the pixel tests of drawing mouth meshes (2^26,
//   about a second). Past one, a LivLivError `too-large`.
// - `readBytes` / `readText` / `readJson`: a package entry is refused before it is read when it is larger than its cap.
import { LivLivError } from '../errors'
import { LIMITS } from '../runtime/format'
import { ZIP_LIMITS } from '../zip'
import type { DecodedImage, ImageOps } from './types'

export type PixelAccount = 'decode' | 'make' | 'draw'

const SPENT: Record<PixelAccount, (limit: number) => string> = {
  decode: (limit) => `the package's images decode to more than ${limit} pixels`,
  make: (limit) => `the layers make more than ${limit} pixels`,
  draw: (limit) => `the mouth meshes take more than ${limit === 2 ** 26 ? '2^26' : limit} pixel tests`,
}

export class PixelBudget {
  readonly ops: ImageOps
  private readonly limit: Record<PixelAccount, number>
  private readonly spent: Record<PixelAccount, number> = { decode: 0, make: 0, draw: 0 }

  constructor(ops: ImageOps, limits: Partial<Record<PixelAccount, number>> = {}) {
    this.ops = ops
    this.limit = { decode: 4 * LIMITS.texels, make: LIMITS.texels, draw: 2 ** 26, ...limits }
  }

  /** Spend `n` from an account, or throw `too-large` and spend nothing. */
  charge(account: PixelAccount, n: number): void {
    const next = this.spent[account] + n
    if (!(n >= 0) || next > this.limit[account]) throw new LivLivError('too-large', `LivLiv import: ${SPENT[account](this.limit[account])}`)
    this.spent[account] = next
  }

  /** A new transparent `w × h` RGBA buffer, charged to `account` first. */
  rgba(account: 'decode' | 'make', w: number, h: number): Uint8ClampedArray {
    this.charge(account, w * h)
    return new Uint8ClampedArray(w * h * 4)
  }

  /** Remaining pixels in an account. */
  remaining(account: PixelAccount): number {
    return Math.max(0, this.limit[account] - this.spent[account])
  }

  /** Whether the underlying image backend can decode straight to a smaller target size. */
  get canDecodeSized(): boolean {
    return typeof this.ops.decodeSized === 'function'
  }

  /** Read an image's dimensions from its header (PNG, JPEG or WebP) and hold it to LIMITS.texture on a side. */
  async peekSize(blob: Blob, name = 'an image'): Promise<{ width: number; height: number }> {
    let head = await readBytes(blob.slice(0, 32), 32)
    if (head[0] === 0xff && head[1] === 0xd8) head = await readBytes(blob.slice(0, JPEG_HEAD), JPEG_HEAD)
    const size = imageSize(head)
    if (!size) throw new LivLivError('invalid', `LivLiv import: ${name} is not a PNG, JPEG or WebP image`)
    if (size.width > LIMITS.texture || size.height > LIMITS.texture) {
      throw new LivLivError('too-large', `LivLiv import: ${name} is ${size.width} × ${size.height}, larger than ${LIMITS.texture} on a side`)
    }
    return size
  }

  /** Decode one of the package's images: its size is read from its header (PNG, JPEG or WebP), held to LIMITS.texture
   *  a side, and charged first. When `target` is smaller than the source and `ops.decodeSized` is available, decodes
   *  directly at the smaller size and charges the decoded target pixels. */
  async decode(blob: Blob, name = 'an image', target?: { width: number; height: number }): Promise<DecodedImage> {
    const size = await this.peekSize(blob, name)
    if (target && this.ops.decodeSized && (target.width < size.width || target.height < size.height)) {
      const tw = Math.max(1, Math.min(size.width, Math.round(target.width)))
      const th = Math.max(1, Math.min(size.height, Math.round(target.height)))
      this.charge('decode', tw * th)
      const img = await this.ops.decodeSized(blob, tw, th)
      const more = img.width * img.height - tw * th
      if (more > 0) this.charge('decode', more)
      return img
    }
    this.charge('decode', size.width * size.height)
    const img = await this.ops.decode(blob)
    const more = img.width * img.height - size.width * size.height
    if (more > 0) this.charge('decode', more)
    return img
  }

  /** Encode an image the importer made as PNG: the canvas this takes is charged first. */
  async encode(img: DecodedImage): Promise<Blob> {
    this.charge('make', img.width * img.height)
    return this.ops.encodePng(img)
  }
}

/** how far into a JPEG its size is looked for (its header segments come first) */
const JPEG_HEAD = 2 ** 20

/** An image's size from the first bytes of its file: PNG (IHDR), WebP (VP8, VP8L, VP8X) or JPEG (the first frame). */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3])
  const be16 = (o: number) => (b[o] << 8) | b[o + 1]
  const le16 = (o: number) => b[o] | (b[o + 1] << 8)
  const le24 = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)
  if (b.length >= 24 && b[0] === 0x89 && tag(1) === 'PNG\r' && tag(12) === 'IHDR') {
    return { width: be16(16) * 65536 + be16(18), height: be16(20) * 65536 + be16(22) }
  }
  if (b.length >= 30 && tag(0) === 'RIFF' && tag(8) === 'WEBP') {
    const chunk = tag(12)
    if (chunk === 'VP8 ') return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff }
    if (chunk === 'VP8L') {
      const v = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0
      return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 }
    }
    if (chunk === 'VP8X') return { width: le24(24) + 1, height: le24(27) + 1 }
    return null
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let o = 2; o + 9 <= b.length;) {
      if (b[o] !== 0xff) return null
      const m = b[o + 1]
      if (m === 0xff) { o++; continue }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: be16(o + 7), height: be16(o + 5) }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { o += 2; continue }
      o += 2 + be16(o + 2)
    }
  }
  return null
}

const tooBig = (name: string, cap: number) => new LivLivError('too-large', `LivLiv import: ${name} is larger than ${cap} bytes`)

/** A package entry's bytes; refused before it is read when larger than `cap`. */
export async function readBytes(blob: Blob, cap: number = ZIP_LIMITS.bytes, name = 'a file'): Promise<Uint8Array> {
  if (blob.size > cap) throw tooBig(name, cap)
  return new Uint8Array(await blob.arrayBuffer())
}

/** A package entry as text (a part list, a `model.js`); refused before it is read when larger than `cap`. */
export async function readText(blob: Blob, cap: number = LIMITS.modelJson, name = 'a file'): Promise<string> {
  if (blob.size > cap) throw tooBig(name, cap)
  return blob.text()
}

/** A package entry parsed as JSON; refused before it is read when larger than `cap`. */
export async function readJson(blob: Blob, cap: number = LIMITS.modelJson, name = 'a file'): Promise<Record<string, unknown>> {
  return JSON.parse(await readText(blob, cap, name)) as Record<string, unknown>
}
