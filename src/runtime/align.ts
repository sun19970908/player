// Lip sync from the text: a clip's syllables (syllables.ts) laid onto its sound, then the mouth track redrawn from them.
//  - the sound is cut into the line's syllables, one after another (no model of speech: a syllable's length against the
//    line's pace, a dip in loudness where a consonant starts it, a loud voiced frame inside it, pauses cheap at
//    punctuation); each syllable's loudest voiced frame is its vowel
//  - how well that fits (the cut's cost, the count of loudness peaks, the pauses, the sound's own vowels against the
//    text's, how even the syllables are) decides whether to trust it: a line that does not fit its sound (the wrong
//    text, a different reading) keeps the mouth from the sound alone. On held-out sentences of zh / ja / en voices: 89 %
//    of right lines used, 90 % of wrong ones refused
//  - the track: the loudness envelope as it was, its vowel from the text (o / u round over the syllable's vowel; i / e
//    spread only briefly in its middle, 40-80 ms, and not twice in a row, the mouth half open around it), and the lips
//    shut for 70 ms before b, p, m, f (not after a pause, where they are shut already)
//  - clips of up to 20 s: the search grows with the clip's length times its syllables
import { hann, levelAt, power, spectrum, voicing as voicingAt } from './nasal'
import type { Syllable } from './syllables'

const FPS = 100
const LEAD = 3            // frames the mouth leads the sound (speech.ts)
const VOICED = 0.45       // normalised autocorrelation at the pitch
const QUIET = 35          // dB under the loudest: silence
const DMIN = 3, DMAX = 60 // a syllable's length, frames
const LONGEST = 2000      // frames: a longer clip keeps the mouth from its sound
const HALF = 0.42         // mouth open at most this around a spread vowel: the half-open frame (the open one needs 0.54)
// the loudness peaks counted for the fit: smoothing, the dip between two, how far under the loudest, the gap between two
const PEAKS = { dip: 1.5, under: 20, gap: 6 }
// the fit: logistic regression on cost, peak count error, pause mismatch, vowel agreement (kappa), length unevenness,
// standardised (mean, sd); fit on half the held-out set's voices' sentences; below THRESHOLD the text is not used
const FIT = {
  mean: [-0.360517643461488, 0.16743399604510728, 0.5604938271604939, 0.11113173757603223, 0.32430057366582354],
  sd: [0.10594506137517527, 0.16778637621917156, 0.4854285831808498, 0.27988964454312476, 0.13958853053181466],
  weights: [-0.5810272082029224, -0.6016364363709664, -0.6215677296400837, 1.2206098224574382, -0.048122221042796565],
  bias: -2.3871392026880582,
  threshold: -1.8976507986451399,
}

type Shape = 'a' | 'round' | 'wide'
const SHAPE: Record<Syllable['v'], Shape> = { a: 'a', ə: 'a', o: 'round', u: 'round', i: 'wide', e: 'wide', ü: 'wide' }

/** the sound per 10 ms frame (audio time): loudness of 300-2500 Hz in dB, smoothed; voicing worked out when asked */
export class Sound {
  readonly D: Float64Array
  readonly n: number
  private voi: Float64Array
  private v: { win: Float64Array; y: Float64Array; hop: number }
  private x: Float32Array
  private sr: number

  /** `band`: each frame's 300-2500 Hz energy, as nasal.ts's Murmur works it out; used where its FFT is as long as this
   *  one's (1024 at least here: sample rates over 20 kHz) */
  constructor(x: Float32Array, sr: number, band?: ArrayLike<number>) {
    this.x = x; this.sr = sr
    const hop = Math.max(1, Math.round(sr / FPS)), n = this.n = Math.ceil(x.length / hop)
    const w = Math.floor(0.025 * sr), size = Math.max(1024, 1 << Math.ceil(Math.log2(w)))
    let e: ArrayLike<number> | undefined = band?.length === n && size === 1 << Math.ceil(Math.log2(w)) ? band : undefined
    if (!e) {
      const win = hann(w), re = new Float64Array(size), im = new Float64Array(size), own = new Float64Array(n)
      for (let k = 0; k < n; k++) { spectrum(x, k * hop - (w >> 1), win, re, im); own[k] = power(re, im, sr / size, 300, 2500) }
      e = own
    }
    const E = e
    this.D = Float64Array.from({ length: n }, (_, k) => levelAt(E, k))
    this.voi = new Float64Array(n).fill(NaN)
    const vw = Math.floor(0.04 * sr)
    this.v = { win: hann(vw), y: new Float64Array(vw), hop }
  }

  /** the normalised autocorrelation at a 75-500 Hz pitch of the 40 ms around frame k (0 outside the clip) */
  voicing(k: number): number {
    if (k < 0 || k >= this.n) return 0
    let q = this.voi[k]
    if (Number.isNaN(q)) { const { win, y, hop } = this.v; q = this.voi[k] = voicingAt(this.x, k * hop - (win.length >> 1), this.sr, win, y) }
    return q
  }

  /** frame k or one next to it is voiced (within `r` frames) */
  voicedNear(k: number, r: number): boolean {
    for (let j = k - r; j <= k + r; j++) if (j >= 0 && j < this.n && this.voicing(j) > VOICED) return true
    return false
  }

  /** loudness peaks that look like syllables: voiced, not far under the loudest, a dip between two */
  peaks(): number[] {
    const D = this.D, n = this.n, thr = max(D) - PEAKS.under
    const c: number[] = []
    for (let k = 1; k < n - 1; k++) if (D[k] >= D[k - 1] && D[k] > D[k + 1] && D[k] > thr && this.voicedNear(k, 2)) c.push(k)
    for (;;) {
      let lose = -1
      for (let q = 0; q + 1 < c.length; q++) {
        const a = c[q], b = c[q + 1]
        let low = Infinity
        for (let k = a; k <= b; k++) low = Math.min(low, D[k])
        if (Math.min(D[a], D[b]) - low < PEAKS.dip || b - a < PEAKS.gap) {
          const l = D[a] < D[b] ? a : b
          if (lose < 0 || D[l] < D[lose]) lose = l
        }
      }
      if (lose < 0 || c.length < 2) return c
      c.splice(c.indexOf(lose), 1)
    }
  }
}

export interface Alignment {
  /** per syllable: the frame (audio time, 100 per second) of its vowel */
  nuclei: number[]
  /** per syllable: its first frame */
  starts: number[]
  /** the cut's mean cost per syllable */
  cost: number
}

/** cut the sound into the syllables: a Viterbi search over each one's first and last frame */
export function segment(s: Sound, syl: Syllable[]): Alignment {
  const D = s.D, T = s.n, N = syl.length, top = max(D)
  const loud = new Uint8Array(T), silC = new Float64Array(T)
  for (let k = 0; k < T; k++) { loud[k] = D[k] > top - QUIET ? 1 : 0; silC[k] = clip01((D[k] - (top - 30)) / 15) * 0.6 }
  // relative lengths: longer before a pause
  const w = syl.map((u, i) => (u.w ?? 1) * (i === N - 1 || syl[i + 1].pause ? 1.3 : 1))
  // speech frames, long silences counted as 10
  let k0 = 0, k1 = T
  while (k0 < T && !loud[k0]) k0++
  while (k1 > 0 && !loud[k1 - 1]) k1--
  if (k0 >= T) { k0 = 0; k1 = T }
  let speech = 0
  for (let k = k0; k < k1;) {
    if (!loud[k]) { let j = k; while (j < k1 && !loud[j]) j++; speech += Math.min(j - k, 10); k = j } else { speech++; k++ }
  }
  const mu = speech / w.reduce((a, b) => a + b, 0)
  const ND = DMAX - DMIN + 1
  // M[s * (DMAX + 1) + d]: the loudest of [s, s + d)
  const M = new Float64Array((T + 1) * (DMAX + 1)).fill(-1e9)
  for (let a = 0; a < T; a++) {
    let m = -1e9
    for (let d = 1; d <= DMAX; d++) { if (a + d - 1 < T) m = Math.max(m, D[a + d - 1]); M[a * (DMAX + 1) + d] = m }
  }
  const nl = new Float64Array(T + 1), sl = new Float64Array(T + 1)
  for (let k = 0; k < T; k++) { nl[k + 1] = nl[k] + (loud[k] ? 0 : 1); sl[k + 1] = sl[k] + silC[k] }
  // per end frame e and length d (= DMIN + q), what does not depend on the syllable: a peak too quiet, too much silence
  const quiet = new Float64Array((T + 1) * ND), still = new Float64Array((T + 1) * ND)
  for (let e = 0; e <= T; e++) {
    for (let q = 0; q < ND; q++) {
      const a = e - DMIN - q
      if (a < 0) break
      quiet[e * ND + q] = 1.5 * clip01((top - 18 - M[a * (DMAX + 1) + DMIN + q]) / 12)
      still[e * ND + q] = 0.15 * Math.max(0, nl[e] - nl[a] - 6)
    }
  }
  // the rise from a dip at frame a: the loudest of the next 8 frames over the quietest around a
  const dd = new Float64Array(T + 1)
  for (let a = 0; a < T; a++) {
    let hi = -1e9, lo = Infinity
    for (let k = a; k < Math.min(T, a + 8); k++) hi = Math.max(hi, D[k])
    for (let k = Math.max(0, a - 2); k < Math.min(T, a + 2); k++) lo = Math.min(lo, D[k])
    dd[a] = Math.max(hi, -1e9) - lo
  }
  const INF = 1e18
  let prev = new Float64Array(T + 1).fill(INF); prev[0] = 0
  const backD: Int32Array[] = [], backG: Int32Array[] = []
  const cDur = new Float64Array(ND), cOn = new Float64Array(T + 1)
  for (let i = 0; i < N; i++) {
    const u = syl[i]
    // G[e]: the best cost of the syllables before, ending at or before e, plus the silence up to e
    const entry = i === 0 || u.pause ? 0 : 1
    const G = new Float64Array(T + 1), Gfrom = new Int32Array(T + 1)
    let H = INF, Hfrom = -1
    for (let a = 0; a <= T; a++) {
      if (a > 0) { if (prev[a - 1] < H) { H = prev[a - 1]; Hfrom = a - 1 } H += silC[a - 1] }
      const cand = H + entry
      if (prev[a] <= cand) { G[a] = prev[a]; Gfrom[a] = a } else { G[a] = cand; Gfrom[a] = Hfrom }
    }
    const mi = mu * w[i]
    for (let q = 0; q < ND; q++) cDur[q] = 0.5 * ((Math.log(DMIN + q) - Math.log(mi)) / 0.45) ** 2
    const on = u.onset ?? 'consonant'
    for (let a = 0; a <= T; a++) {
      const r = clip01(dd[a] / (on === 'consonant' ? 15 : 10))
      cOn[a] = on === 'consonant' ? -0.8 * r : on === 'soft' ? -0.4 * r : 0.3 * clip01((dd[a] - 6) / 10)
    }
    const best = new Float64Array(T + 1), bd = new Int32Array(T + 1)
    for (let e = 0; e <= T; e++) {
      let b = INF, arg = 0
      for (let q = 0, a = e - DMIN, o = e * ND; q < ND && a >= 0; q++, a--) {
        const t = G[a] + cDur[q] + cOn[a] + quiet[o + q] + still[o + q]
        if (t < b) { b = t; arg = q }
      }
      best[e] = b; bd[e] = arg
    }
    backD.push(bd); backG.push(Gfrom)
    prev = best
  }
  // trailing silence
  let e = 0, total = INF
  for (let a = 0; a <= T; a++) { const t = prev[a] + sl[T] - sl[a]; if (t < total) { total = t; e = a } }
  const starts = new Array<number>(N), ends = new Array<number>(N)
  for (let i = N - 1; i >= 0; i--) {
    const d = DMIN + backD[i][e], a = e - d
    starts[i] = a; ends[i] = e
    e = backG[i][a]
  }
  // each syllable's vowel: its loudest voiced frame (its loudest, if none is voiced)
  const nuclei = starts.map((a, i) => {
    const b = Math.min(ends[i], T)
    if (b <= a) return a
    // loudest first (the earlier of two as loud): the first voiced one is it (voicing is the dear part: asked of few)
    const order = Array.from({ length: b - a }, (_, j) => a + j).sort((p, q) => D[q] - D[p] || p - q)
    return order.find((f) => s.voicedNear(f, 1)) ?? order[0]
  })
  return { nuclei, starts, cost: total / Math.max(N, 1) }
}

/** how well the cut fits the sound, from the five features (higher is better); the text is used at FIT.threshold and up */
export function fitScore(s: Sound, syl: Syllable[], al: Alignment, vowel: ArrayLike<number>): number {
  const f = fitFeatures(s, syl, al, vowel)
  let z = FIT.bias
  for (let i = 0; i < f.length; i++) z += FIT.weights[i] * (f[i] - FIT.mean[i]) / FIT.sd[i]
  return z
}

/** cost, peak count error, pause mismatch, vowel agreement (Cohen's kappa), length unevenness */
export function fitFeatures(s: Sound, syl: Syllable[], al: Alignment, vowel: ArrayLike<number>): number[] {
  const D = s.D, T = s.n, top = max(D), { nuclei: nuc, starts } = al
  const N = syl.length
  const countErr = Math.abs(s.peaks().length - N) / Math.max(1, N)
  // pauses: silences of 150 ms or more inside the speech against the text's pauses
  let k0 = 0, k1 = T
  while (k0 < T && !(D[k0] > top - QUIET)) k0++
  while (k1 > 0 && !(D[k1 - 1] > top - QUIET)) k1--
  if (k0 >= T) { k0 = 0; k1 = T }
  const sil: number[] = []
  for (let k = k0; k < k1;) {
    if (!(D[k] > top - QUIET)) { let j = k; while (j < k1 && !(D[j] > top - QUIET)) j++; if (j - k >= 15) sil.push((k + j) / 2); k = j } else k++
  }
  const tp: number[] = []
  for (let i = 1; i < N; i++) if (syl[i].pause) tp.push(i)
  const at = (c: number, i: number) => nuc[i - 1] < c && c < nuc[i]
  const mt = tp.filter((i) => sil.some((c) => at(c, i))).length
  const ma = sil.filter((c) => tp.some((i) => at(c, i))).length
  const pauseMis = ((tp.length - mt) + (sil.length - ma)) / Math.max(1, tp.length + sil.length)
  // the sound's vowel at each syllable's vowel against the text's
  const lab = new Map<Shape, number>(), got = new Map<Shape, number>()
  let agree = 0
  for (let i = 0; i < N; i++) {
    const k = nuc[i] - LEAD, q = k >= 0 && k < vowel.length ? vowel[k] : 0
    const heard: Shape = q > 0.3 ? 'wide' : q < -0.3 ? 'round' : 'a', want = SHAPE[syl[i].v]
    if (heard === want) agree++
    lab.set(want, (lab.get(want) ?? 0) + 1); got.set(heard, (got.get(heard) ?? 0) + 1)
  }
  const pa = N ? agree / N : 0
  let pe = 0
  for (const [k, c] of lab) pe += c * (got.get(k) ?? 0)
  pe /= Math.max(1, N) ** 2
  const kappa = (pa - pe) / Math.max(1e-6, 1 - pe)
  // how uneven the syllables' lengths are
  const lens = starts.map((a, i) => Math.log(Math.max((i + 1 < N ? starts[i + 1] : T) - a, 1)))
  const mean = lens.reduce((a, b) => a + b, 0) / Math.max(1, N)
  const irr = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, N))
  return [al.cost, countErr, pauseMis, kappa, irr]
}

/** the mouth track from the text: env (the loudness envelope, 100 per second, leading the sound by LEAD frames) and the
 *  sound's vowel as speech.ts makes them, redrawn from the syllables. Null when they do not fit the sound (or there are
 *  none): keep the track from the sound alone */
export function textTrack(x: Float32Array, sr: number, syl: Syllable[], env: Float32Array, vowel: Float32Array): { env: Float32Array; vowel: Float32Array } | null {
  return trackOf(x, sr, syl, env, vowel)
}

/** textTrack, given each frame's band energy when it has been worked out already (speech.ts: the clip's Murmur's) */
export function trackOf(x: Float32Array, sr: number, syl: Syllable[], env: Float32Array, vowel: Float32Array, band?: ArrayLike<number>) {
  if (!Array.isArray(syl) || !syl.length || !x.length || !(sr > 0)) return null
  if (!syl.every((u) => u && SHAPE[u.v] && (u.w === undefined || (u.w > 0 && u.w < Infinity)))) return null
  const frames = Math.ceil(x.length / Math.max(1, Math.round(sr / FPS)))
  if (frames > LONGEST || syl.length * DMIN > frames) return null // too long to search; more syllables than it can hold
  const s = new Sound(x, sr, band)
  if (max(s.D) <= -99) return null // silence
  const al = segment(s, syl)
  if (!(fitScore(s, syl, al, vowel) >= FIT.threshold)) return null // NaN too
  return mouth(syl, al.nuclei, s.D, env)
}

/** the track itself: vowel shapes over each syllable's vowel, the spread ones brief, the lips shut before b p m f */
export function mouth(syl: Syllable[], nuc: number[], D: ArrayLike<number>, env: Float32Array): { env: Float32Array; vowel: Float32Array } {
  const n = env.length, N = syl.length
  const e = env.slice(), v = new Float32Array(n)
  const put = (arr: Float32Array, a: number, b: number, f: (q: number) => number) => {
    const p = Math.max(0, a - LEAD), q = Math.max(0, Math.min(n, b - LEAD))
    for (let i = p; i < q; i++) arr[i] = f(arr[i])
  }
  const half = (q: number) => Math.min(q, HALF)
  let wide = false // the syllable before spread the lips
  for (let i = 0; i < N; i++) {
    const k = nuc[i], prev = i > 0 ? nuc[i - 1] : k - 24, next = i + 1 < N ? nuc[i + 1] : k + 24
    const a = Math.max(k - 12, Math.floor((prev + k) / 2) + 1), b = Math.min(k + 12, Math.floor((k + next) / 2)) + 1
    const shape = SHAPE[syl[i].v]
    if (shape === 'round') { put(v, a, b, () => -1); wide = false }
    else if (shape === 'a') wide = false
    else if (!wide) { // spread only in the middle: 40 % of its vowel, 40-80 ms, half open around it
      const width = Math.min(8, Math.max(4, roundEven(0.4 * (b - a)))), wa = Math.max(a, k - (width >> 1)), wb = Math.min(b, wa + width)
      put(e, a, wa, half); put(e, wb, b, half); put(v, wa, wb, () => 1)
      wide = true
    } else { put(e, a, b, half); wide = false }
  }
  // the lips shut for 70 ms before b p m f, ending a third of the way from the loudness dip to the vowel
  for (let i = 0; i < N; i++) {
    const u = syl[i], k = nuc[i]
    if (!u.close || u.pause || i === 0) continue // a line starts with the lips shut, and they are after a pause
    let lo = Math.max(nuc[i - 1] + 3, k - 25)
    if (lo >= k - 2) lo = k - 6
    let valley = k - 6
    if (lo >= 0) { valley = lo; for (let f = lo; f < k; f++) if (D[f] < D[valley]) valley = f }
    const end = Math.min(roundEven(valley + 0.35 * (k - valley)), k - 3)
    put(e, end - 7, end, () => 0)
  }
  return { env: e, vowel: v }
}

function clip01(q: number) { return Math.min(1, Math.max(0, q)) }
function max(a: ArrayLike<number>) { let m = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m }
/** Python's round(): halves to even */
function roundEven(q: number) { const f = Math.floor(q), d = q - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1 }
