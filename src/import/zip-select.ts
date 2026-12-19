// An oversized project ZIP, opened in part: its central directory listed, then a package made of the same bytes with
// a directory naming only the chosen entries. Reading and every check stay with unzip() in ../zip (sizes, ZIP bombs,
// encryption, methods, paths); this file only chooses. Import-only: the player's own loading never comes here.

import { LivLivError } from '../errors'
import { leavesPackage, ZIP_LIMITS } from '../zip'
import { readBytes } from './budget'

/** a central directory past this is not a character's (2048 entries of a few hundred bytes each come to under 1 MiB) */
const CD_MAX_BYTES = 16 * 2 ** 20

/** one file entry of a ZIP's central directory: its name as unzip() keys it, its claimed size, where its record is */
export interface ZipListing { name: string; usize: number; rec: [number, number] }

const fail = (why: string, code: 'invalid' | 'too-large' | 'not-a-model' = 'invalid') => new LivLivError(code, `LivLiv: ${why}`)

/** the file entries of a ZIP's central directory, nothing inflated; refused as unzip() would refuse the whole package
 *  (ZIP64, too many entries, a damaged directory, a path outside the package, a name twice) */
export async function listZip(zip: Blob, signal?: AbortSignal): Promise<{ entries: ZipListing[]; cdOff: number }> {
  signal?.throwIfAborted()
  const tailLen = Math.min(zip.size, 22 + 0xffff)
  const tailBytes = await readBytes(zip.slice(zip.size - tailLen), tailLen, 'the ZIP end record')
  const tail = new DataView(tailBytes.buffer, tailBytes.byteOffset, tailBytes.byteLength)
  let e = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break }
  if (e < 0) throw fail('this is not a ZIP (no end record)', 'not-a-model')
  const count = tail.getUint16(e + 10, true), cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true)
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw fail('ZIP64 packages are not supported', 'too-large')
  if (count > ZIP_LIMITS.entries) throw fail(`the package has ${count} entries, more than ${ZIP_LIMITS.entries}`, 'too-large')
  if (cdOff + cdSize > zip.size) throw fail('the package is damaged (central directory)')
  const cdBytes = await readBytes(zip.slice(cdOff, cdOff + cdSize), CD_MAX_BYTES, 'the ZIP central directory')
  const cd = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength)
  const utf8 = new TextDecoder()
  const entries: ZipListing[] = [], seen = new Set<string>()
  for (let o = 0, n = 0; n < count; n++) {
    signal?.throwIfAborted()
    if (o + 46 > cd.byteLength || cd.getUint32(o, true) !== 0x02014b50) throw fail('the package is damaged (central directory)')
    const usize = cd.getUint32(o + 24, true)
    const nlen = cd.getUint16(o + 28, true), elen = cd.getUint16(o + 30, true), clen = cd.getUint16(o + 32, true)
    const end = o + 46 + nlen + elen + clen
    if (end > cd.byteLength) throw fail('the package is damaged (central directory)')
    const raw = utf8.decode(new Uint8Array(cd.buffer, cd.byteOffset + o + 46, nlen))
    const rec: [number, number] = [cdOff + o, cdOff + end]
    o = end
    const name = raw.replace(/\\/g, '/')
    const base = name.slice(name.lastIndexOf('/') + 1)
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || base.startsWith('._') || base === '.DS_Store' || base === 'Thumbs.db') continue
    if (leavesPackage(name)) throw fail(`the package holds a path outside itself: ${raw}`)
    if (seen.has(name)) throw fail(`${name} is in the package twice`)
    seen.add(name)
    entries.push({ name, usize, rec })
  }
  return { entries, cdOff }
}

/** the same package with a central directory naming only `keep`: the entries' bytes are the original's (Blob slices,
 *  nothing copied), so unzip() reads and checks each one exactly as it would in the whole package */
export function zipOf(zip: Blob, listing: { entries: ZipListing[]; cdOff: number }, keep: Set<string>): Blob {
  const recs = listing.entries.filter((e) => keep.has(e.name))
  const cdSize = recs.reduce((s, e) => s + e.rec[1] - e.rec[0], 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, recs.length, true); end.setUint16(10, recs.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, listing.cdOff, true)
  return new Blob([zip.slice(0, listing.cdOff), ...recs.map((e) => zip.slice(e.rec[0], e.rec[1])), end.buffer])
}
