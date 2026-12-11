// Fetching a model's files: where model.json and its images are, the packed textures, the images themselves


/** a layer's images, as they came in */
export interface LayerImages { main: HTMLImageElement; frames: HTMLImageElement[]; mask?: HTMLImageElement; talk?: HTMLImageElement; brows?: HTMLImageElement }

/** where load() finds a model: its model.json, the folder its images are read from, and the query every file carries
 *  (a token, where there is no login) */
export function locate(baseUrl: string) {
  const [path, query = ''] = baseUrl.split('?')
  const file = path.endsWith('.json') ? path : (path.endsWith('/') ? path : path + '/') + 'model.json'
  return { file, base: file.slice(0, file.lastIndexOf('/') + 1), query }
}

/** textures.bin of the model at baseUrl at its images' version (tex), as load() asks for it: a page that knows the
 *  version beforehand can start fetching it before the player loads */
export function packUrl(baseUrl: string, tag: string) {
  const { base, query } = locate(baseUrl)
  return base + 'textures.bin' + `?v=${tag}${query ? `&${query}` : ''}`
}

/** textures.bin: the header's length (4 bytes, little-endian), the header (JSON {path: [offset,
 *  length]}, and tex: the images' version), the files. null when it is not there or unreadable: the files are then
 *  fetched one by one */
export async function loadPack(url: string, signal?: AbortSignal): Promise<Map<string, Blob> | null> {
  try {
    const r = await fetch(url, { signal })
    if (!r.ok) return null
    const buf = await r.arrayBuffer()
    const n = new DataView(buf).getUint32(0, true)
    const head: Record<string, [number, number] | string> = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)))
    return new Map(Object.entries(head).filter((e): e is [string, [number, number]] => Array.isArray(e[1])).map(([k, [o, len]]) =>
      [k, new Blob([new Uint8Array(buf, 4 + n + o, len)], { type: k.endsWith('.png') ? 'image/png' : 'image/webp' })]))
  } catch (e) {
    if (signal?.aborted) throw e
    return null
  }
}

/** an image from the pack (or a file the user picked), decoded like any other (the same Image path, so the textures come
 *  out the same) */
export function loadBlob(b: Blob): Promise<HTMLImageElement> {
  const u = URL.createObjectURL(b)
  return loadImage(u).finally(() => URL.revokeObjectURL(u))
}

/** an image that can be called off: fetched, then decoded like any other */
export async function fetchImage(src: string, signal: AbortSignal): Promise<HTMLImageElement> {
  let b: Blob
  try {
    const r = await fetch(src, { signal })
    if (!r.ok) throw new Error()
    b = await r.blob()
  } catch (e) {
    if (signal.aborted) throw e
    throw new Error('image ' + src)
  }
  return loadBlob(b)
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image(); i.crossOrigin = 'anonymous'
    i.onload = () => res(i); i.onerror = () => rej(new Error('image ' + src)); i.src = src
  })
}
