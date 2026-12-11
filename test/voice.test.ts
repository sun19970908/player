// Lip sync from a voice, without a browser: the mouth shut on a nasal murmur, a streamed sentence measured against the
// voice's usual loudness, and an element's sound shown when it is heard. Sounds are made here (harmonics at set
// frequencies), so what each part should find is known.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Murmur, nasalFrames } from '../src/runtime/nasal'
import { envelope, lipEnvelope } from '../src/runtime/speech'
import { VoiceMeter } from '../src/runtime/voice'

const sr = 24000
/** a voice at 200 Hz: [from, to) seconds -> partials { Hz: amplitude } */
function voice(secs: number, parts: [number, number, Record<number, number>][]) {
  return Float32Array.from({ length: secs * sr }, (_, i) => {
    const t = i / sr, p = parts.find(([a, b]) => t >= a && t < b)
    return p ? Object.entries(p[2]).reduce((s, [hz, a]) => s + a * Math.sin(2 * Math.PI * Number(hz) * t), 0) : 0
  })
}
// an open vowel: its energy at 600-1200 Hz; a murmur (m): the pitch alone, with a whisper above
const VOWEL = { 200: 0.05, 600: 0.1, 800: 0.1, 1000: 0.1, 1200: 0.1, 2000: 0.03, 2400: 0.03 }
const HUM = { 200: 0.1, 400: 0.01, 1600: 0.0005 }

describe('nasal murmur', () => {
  const x = voice(1, [[0.05, 0.3, VOWEL], [0.3, 0.4, HUM], [0.4, 0.65, VOWEL]])

  it('finds the murmur between two vowels, and nothing in the vowels or the silence', () => {
    const k = nasalFrames(x, sr)
    assert.ok(k.length >= 6, `frames ${k}`)
    for (const f of [32, 33, 34, 35, 36]) assert.ok(k.includes(f), `frame ${f} (in the murmur) in ${k}`)
    assert.ok(k.every((f) => f >= 28 && f <= 42), `every frame near the murmur: ${k}`)
  })

  it('decides the same frames when the clip streams in, in order', () => {
    const m = new Murmur(), got: number[] = []
    for (let n = 2400; ; n += 2400) { const end = Math.min(n, x.length); got.push(...m.update(x.subarray(0, end), sr, end >= x.length)); if (end >= x.length) break }
    assert.deepEqual(got, nasalFrames(x, sr))
  })

  it('a vowel alone, or a hum alone, is no murmur', () => {
    assert.deepEqual(nasalFrames(voice(1, [[0.1, 0.8, VOWEL]]), sr), [])
    assert.deepEqual(nasalFrames(voice(1, [[0.1, 0.8, HUM]]), sr), [])  // nothing louder near it
    assert.deepEqual(nasalFrames(new Float32Array(sr), sr), [])
  })
})

describe('a streamed sentence and the voice\'s usual loudness', () => {
  // soft for its first 0.4 s, then three times as loud
  const x = voice(2, [[0.05, 0.4, { 200: 0.03, 700: 0.03 }], [0.4, 1.9, { 200: 0.09, 700: 0.09 }]])
  const diff = (a: Float32Array, b: Float32Array, n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]); return s / n }

  it('without one, it is envelope() as before', () => {
    assert.deepEqual(lipEnvelope(x, sr).env, envelope(x, sr))
  })

  it('the first part alone opens the mouth less wrongly against the voice\'s usual loudness', () => {
    // what has come in so far is the soft start: alone, it opens the mouth as wide as the loud rest will
    const whole = lipEnvelope(x, sr), part = x.subarray(0, Math.round(0.4 * sr))
    const alone = lipEnvelope(part, sr).env, usual = lipEnvelope(part, sr, whole.own).env
    const before = diff(alone, whole.env, 30), after = diff(usual, whole.env, 30)
    assert.ok(before > 0.1 && after < before * 0.6, `first 0.3 s against the whole sentence: ${before.toFixed(3)} alone, ${after.toFixed(3)} with the usual level`)
  })

  it('a sentence at the voice\'s usual loudness comes out the same', () => {
    const own = lipEnvelope(x, sr).own, a = lipEnvelope(x, sr).env, b = lipEnvelope(x, sr, own).env
    for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-6, `frame ${i}`)
  })
})

describe('an element\'s sound is shown when it is heard', () => {
  /** levels read every 1/60 s for 2 s; the voice starts at 1 s; the output is `lag` s behind */
  function run(t: Parameters<typeof it>[1] extends (t: infer T) => unknown ? T : never, played: boolean, lag: number) {
    let now = 0
    t.mock.method(performance, 'now', () => now)
    const m = new VoiceMeter() as unknown as Record<string, unknown> & VoiceMeter
    let amp = 0
    m.an = { getFloatTimeDomainData: (b: Float32Array) => b.fill(amp) } as unknown as AnalyserNode
    m.ctx = { currentTime: 5, getOutputTimestamp: () => ({ contextTime: 5 - lag, performanceTime: now }) } as unknown as AudioContext
    m.played = played
    const out: [number, number][] = []
    for (let i = 0; i <= 120; i++) { now = (i * 1000) / 60; amp = now >= 1000 ? 0.2 : 0; out.push([now, m.read()]) }
    t.mock.restoreAll()
    return out
  }

  it('the microphone (not played here) is read as it comes, whatever the output latency', (t) => {
    const mic = run(t, false, 0.2)
    assert.equal(mic.find(([, l]) => l > 0.1)?.[0], 1000)
  })

  it('an element waits for its output latency, and is otherwise the same', (t) => {
    const now = run(t, false, 0.25), heard = run(t, true, 0.25), none = run(t, true, 0)
    assert.deepEqual(none, now, 'no latency: as before')
    for (const [ms, level] of heard) {
      const then = [...now].reverse().find(([t0]) => t0 <= ms - 250)
      assert.equal(level, then ? then[1] : 0, `at ${ms.toFixed(0)} ms`)
    }
    assert.ok(heard.find(([, l]) => l > 0.1)![0] >= 1250)
  })
})
