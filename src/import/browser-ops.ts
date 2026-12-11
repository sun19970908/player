// The browser's image backend (Canvas2D): decodes a package's images and encodes the made ones as PNG. It is reached
// only through PixelBudget.decode / encode, which charge the pixels before calling it.
import type { DecodedImage, ImageOps } from './types'

/** Default browser pixel backend using Canvas2D (zero external dependencies). */
export function browserImageOps(): ImageOps {
  return {
    async decode(blob: Blob): Promise<DecodedImage> {
      if (typeof createImageBitmap === 'function') {
        const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch(() => createImageBitmap(blob))
        try {
          const w = bmp.width, h = bmp.height
          const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
          const ctx = cv.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
          if (!ctx) throw new Error('LivLiv import: could not create 2D canvas context')
          ctx.clearRect(0, 0, w, h)
          ctx.drawImage(bmp, 0, 0)
          const id = ctx.getImageData(0, 0, w, h)
          return { width: w, height: h, data: id.data }
        } finally {
          bmp.close()
        }
      }
      // Fallback via HTMLImageElement
      const url = URL.createObjectURL(blob)
      try {
        const img = await new Promise<HTMLImageElement>((res, rej) => {
          const el = new Image()
          el.onload = () => res(el)
          el.onerror = () => rej(new Error('LivLiv import: failed to decode image'))
          el.src = url
        })
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h
        const ctx = cv.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(img, 0, 0)
        return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data }
      } finally {
        URL.revokeObjectURL(url)
      }
    },
    async encodePng(image: DecodedImage): Promise<Blob> {
      const { width: w, height: h, data } = image
      if (typeof OffscreenCanvas !== 'undefined') {
        const cv = new OffscreenCanvas(w, h)
        const ctx = cv.getContext('2d')!
        const id = ctx.createImageData(w, h)
        id.data.set(data)
        ctx.putImageData(id, 0, 0)
        return cv.convertToBlob({ type: 'image/png' })
      }
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h
      const ctx = cv.getContext('2d')!
      const id = ctx.createImageData(w, h)
      id.data.set(data)
      ctx.putImageData(id, 0, 0)
      return new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('LivLiv import: PNG encode failed'))), 'image/png'))
    },
  }
}
