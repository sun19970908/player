// Nasal murmur (m, n, ng) in a speech clip: the frames where the lips are shut, or nearly, while the voice hums through
// the nose. The mouth closes on them (speech.ts sets their mouth envelope and vowel to 0). Sound only, no text: a voiced
// frame whose 100-400 Hz band is over 25 dB above its 1-4 kHz band, 12 dB or more under the loudest sound within
// ±150 ms, and not silence, in runs of two frames or more. Fit on held-out sentences of zh / ja / en voices: a mouth shut
// before m 17 -> 46 % of the time (ja 25 -> 50 %, en 20 -> 60 %; zh m mostly comes before a vowel with no murmur), other
// consonants as before (45 -> 46 %), vowels untouched. It needs 150 ms of sound after a frame, so it is for clips (also
// streamed ones, decided as their sound comes in), not live audio.
import { fft64 } from './vowel'

const FPS = 100
const LOW = [100, 400], HIGH = [1000, 4000], BAND = [300, 2500] // Hz
const OVER = 25     // dB: low band over high band
const UNDER = 12    // dB: under the loudest within ±NEAR frames
const NEAR = 15     // frames (150 ms)
const QUIET = 35    // dB under the clip's loudest: silence
const VOICED = 0.45 // normalised autocorrelation at the pitch (75-500 Hz)
const RUN = 2       // frames

/** Frame k is the sound at k / 100 s, which the mouth envelope (leading the sound) shows at its frame k - lead. Feed it the clip's samples as they come
 *  (the same growing array each time); it returns the murmur frames decided since the last call, in order */
export class Murmur {
  /** per frame: the energy of 300-2500 Hz (align.ts's Sound reads it rather than work it out again, where their FFTs
   *  are as long) */
  readonly band: number[] = []
  private low: number[] = []; private high: number[] = []
  private level: number[] = [] // dB of the band, smoothed
  private top = -Infinity
  private seen = 0             // frames decided
  private runFrom = -1         // the murmur run still open
  private hann?: ReturnType<typeof windows>

  update(x: Float32Array, sr: number, complete: boolean): number[] {
    const hop = Math.max(1, Math.round(sr / FPS)), n = Math.ceil(x.length / hop)
    const h = this.hann ??= windows(sr)
    // the bands of every frame whose window has all come in (all of them once the clip is complete)
    for (let k = this.band.length; k < n && (complete || k * hop - (h.w >> 1) + h.w <= x.length); k++) this.bands(x, k * hop - (h.w >> 1), sr, h)
    const got = this.band.length
    // the band's level needs two frames on either side (none past the end of a complete clip)
    for (let k = this.level.length; k < (complete ? n : got - 2); k++) {
      const d = levelAt(this.band, k)
      this.level.push(d)
      if (d > this.top) this.top = d
    }
    const out: number[] = []
    const last = complete ? n : this.level.length - NEAR
    for (let k = this.seen; k < last; k++) {
      if (this.murmur(x, k * hop, k, sr, h)) { if (this.runFrom < 0) this.runFrom = k }
      else this.close(k, out)
    }
    this.seen = Math.max(this.seen, last)
    if (complete) this.close(n, out)
    return out
  }

  /** a run ending at `end`: out if it is long enough */
  private close(end: number, out: number[]) {
    if (this.runFrom >= 0 && end - this.runFrom >= RUN) for (let k = this.runFrom; k < end; k++) out.push(k)
    this.runFrom = -1
  }

  private murmur(x: Float32Array, at: number, k: number, sr: number, h: ReturnType<typeof windows>): boolean {
    const d = this.level[k]
    if (!(this.low[k] - this.high[k] > OVER) || !(d > this.top - QUIET)) return false
    let near = -Infinity
    for (let j = Math.max(0, k - NEAR); j <= Math.min(this.level.length - 1, k + NEAR); j++) near = Math.max(near, this.level[j])
    if (!(d < near - UNDER)) return false
    return voicing(x, at - (h.v >> 1), sr, h.vwin, h.y) > VOICED // the dearest test last, on the few frames still in
  }

  private bands(x: Float32Array, from: number, sr: number, h: ReturnType<typeof windows>) {
    const { re, im } = h, hz = sr / h.size
    spectrum(x, from, h.win, re, im)
    this.band.push(power(re, im, hz, BAND[0], BAND[1]))
    this.low.push(10 * Math.log10(power(re, im, hz, LOW[0], LOW[1]) + 1e-10))
    this.high.push(10 * Math.log10(power(re, im, hz, HIGH[0], HIGH[1]) + 1e-10))
  }
}

/** the nasal murmur frames of a whole clip (see Murmur): set the mouth envelope's frame k - lead, and its vowel, to 0 */
export function nasalFrames(x: Float32Array, sr: number): number[] { return new Murmur().update(x, sr, true) }

/** a 25 ms Hann window for the bands (its FFT the next power of two) and a 40 ms one for the voicing */
function windows(sr: number) {
  const w = Math.floor(0.025 * sr), v = Math.floor(0.04 * sr)
  const size = 1 << Math.ceil(Math.log2(w))
  return { w, v, win: hann(w), vwin: hann(v), size, re: new Float64Array(size), im: new Float64Array(size), y: new Float64Array(v) }
}

// What align.ts's Sound reads the same way: the window, a frame's spectrum and the power of a band in it, the band's
// level smoothed over 5 frames, and the voicing

/** a Hann window of `m` samples */
export function hann(m: number) { return Float64Array.from({ length: m }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (m - 1))) }

/** the spectrum of x's `win.length` samples from `from` (0 outside the clip), windowed, in `re` and `im` */
export function spectrum(x: Float32Array, from: number, win: Float64Array, re: Float64Array, im: Float64Array) {
  re.fill(0); im.fill(0)
  for (let i = 0; i < win.length; i++) { const j = from + i; re[i] = (j >= 0 && j < x.length ? x[j] : 0) * win[i] }
  fft64(re, im)
}

/** the power of the bins from `a` up to `b` Hz of a spectrum whose bins are `hz` apart */
export function power(re: Float64Array, im: Float64Array, hz: number, a: number, b: number): number {
  let s = 0
  for (let k = Math.ceil(a / hz); k * hz < b && k <= re.length / 2; k++) s += re[k] * re[k] + im[k] * im[k]
  return s
}

const SMOOTH = [0.25, 0.75, 1, 0.75, 0.25].map((w) => w / 3)
/** frame k's level in dB: the energies `e` around it, smoothed over 5 frames (0 past either end) */
export function levelAt(e: ArrayLike<number>, k: number): number {
  let s = 0
  for (let j = -2; j <= 2; j++) s += (e[k + j] ?? 0) * SMOOTH[j + 2]
  return 10 * Math.log10(s + 1e-10)
}

/** the highest normalised autocorrelation at a 75-500 Hz pitch of the 40 ms from `from` (its mean taken out) */
export function voicing(x: Float32Array, from: number, sr: number, win: Float64Array, y: Float64Array): number {
  const m = win.length
  let mean = 0
  for (let i = 0; i < m; i++) { const j = from + i; y[i] = j >= 0 && j < x.length ? x[j] : 0; mean += y[i] }
  mean /= m
  for (let i = 0; i < m; i++) y[i] = (y[i] - mean) * win[i]
  let e = 0
  for (let i = 0; i < m; i++) e += y[i] * y[i]
  let best = -Infinity
  for (let lag = Math.floor(sr / 500); lag < Math.floor(sr / 75); lag++) {
    let s = 0
    for (let i = 0; i + lag < m; i++) s += y[i] * y[i + lag]
    if (s > best) best = s
  }
  return best / Math.max(e, 1e-12)
}
