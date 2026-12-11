// Zero-dependency PKWARE ZIP writer producing valid `.livliv` v4.3 packages (FORMAT.md §1):
// `model.json` first, all entries stored (method 0), UTF-8 filenames (flag 0x0800), IEEE CRC32.
import { readBytes } from './budget'
import type { ImportedModel } from './types'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    t[i] = c >>> 0
  }
  return t
})()

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Pack a `Map<string, Blob>` (or an `ImportedModel`) into a standard `.livliv` ZIP Blob. */
export async function packLivLiv(source: ImportedModel | Map<string, Blob>): Promise<Blob> {
  const files = source instanceof Map ? source : source.files
  const utf8 = new TextEncoder()

  // Put model.json first (FORMAT.md §1), then sorted remaining paths
  const entries = [...files.entries()].sort(([a], [b]) => {
    if (a === 'model.json') return -1
    if (b === 'model.json') return 1
    return a.localeCompare(b)
  })

  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const [name, blob] of entries) {
    const clean = name.replace(/\\/g, '/').replace(/^\/+/, '')
    const nameBytes = utf8.encode(clean)
    const data = await readBytes(blob, undefined, clean)
    const crc = crc32(data)
    const size = data.byteLength

    // Local file header (30 bytes + name)
    const lh = new Uint8Array(30 + nameBytes.length)
    const ldv = new DataView(lh.buffer)
    ldv.setUint32(0, 0x04034b50, true) // signature
    ldv.setUint16(4, 20, true)         // version needed (2.0)
    ldv.setUint16(6, 0x0800, true)     // UTF-8 flag
    ldv.setUint16(8, 0, true)          // method 0 (stored)
    ldv.setUint16(10, 0, true)         // mod time
    ldv.setUint16(12, 0x5421, true)    // mod date
    ldv.setUint32(14, crc, true)
    ldv.setUint32(18, size, true)
    ldv.setUint32(22, size, true)
    ldv.setUint16(26, nameBytes.length, true)
    ldv.setUint16(28, 0, true)
    lh.set(nameBytes, 30)

    // Central directory entry (46 bytes + name)
    const ch = new Uint8Array(46 + nameBytes.length)
    const cdv = new DataView(ch.buffer)
    cdv.setUint32(0, 0x02014b50, true)
    cdv.setUint16(4, 20, true)
    cdv.setUint16(6, 20, true)
    cdv.setUint16(8, 0x0800, true)
    cdv.setUint16(10, 0, true)
    cdv.setUint16(12, 0, true)
    cdv.setUint16(14, 0x5421, true)
    cdv.setUint32(16, crc, true)
    cdv.setUint32(20, size, true)
    cdv.setUint32(24, size, true)
    cdv.setUint16(28, nameBytes.length, true)
    cdv.setUint16(30, 0, true)
    cdv.setUint16(32, 0, true)
    cdv.setUint16(34, 0, true)
    cdv.setUint16(36, 0, true)
    cdv.setUint32(38, 0, true)
    cdv.setUint32(42, offset, true)
    ch.set(nameBytes, 46)

    localParts.push(lh, data)
    centralParts.push(ch)
    offset += lh.byteLength + data.byteLength
  }

  const cdStart = offset
  let cdSize = 0
  for (const p of centralParts) cdSize += p.byteLength

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22)
  const edv = new DataView(eocd.buffer)
  edv.setUint32(0, 0x06054b50, true)
  edv.setUint16(4, 0, true)
  edv.setUint16(6, 0, true)
  edv.setUint16(8, entries.length, true)
  edv.setUint16(10, entries.length, true)
  edv.setUint32(12, cdSize, true)
  edv.setUint32(16, cdStart, true)
  edv.setUint16(20, 0, true)

  return new Blob([...localParts, ...centralParts, eocd] as BlobPart[], {
    type: 'application/vnd.livliv.model+zip',
  })
}
