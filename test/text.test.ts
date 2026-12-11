// Lip sync from the text, without a browser: a line's syllables (Chinese characters, numbers), laid onto a voice made
// here (harmonics shaped by each vowel's formants, a quiet gap for a consonant, a hum for m / n / l), so where each
// syllable is is known; a text that does not fit is refused; and SpeechPlayer uses it only for a clip decoded whole.
// mouthTrack, the same worked out ahead of time, gives what say() plays.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { syllablesOf, zhSyllables, isChinese, type Syllable } from '../src/runtime/syllables'
import * as zh from '../src/runtime/zh-table'
import { Sound, segment, textTrack, mouth } from '../src/runtime/align'
import { envelope, lipEnvelope, SpeechPlayer } from '../src/runtime/speech'
import { VowelCue, vowelTrack } from '../src/runtime/vowel'
import { nasalFrames } from '../src/runtime/nasal'
import { createSpeech, mouthTrack } from '../src/voice'

const sr = 24000
const code = (s: Syllable[]) => s.map((q) => q.v + (q.close === 'lips' ? '*' : q.close === 'teeth' ? '^' : '') + (q.pause ? '|' : '')).join(' ')

describe('a line\'s syllables', () => {
  it('reads Chinese: each character\'s vowel, b p m f, and a pause at punctuation', async () => {
    assert.equal(code((await syllablesOf('你好呀，今天过得怎么样？'))!), 'i| a a i| e o ə ə ə* a')
    assert.equal(code(zhSyllables('不要熬夜了，早点睡觉吧。', zh)!), 'u*| a a e ə a| e e e a*')
    assert.deepEqual((await syllablesOf('明天'))![0], { v: 'i', onset: 'soft', close: 'lips', pause: true })
  })

  it('reads numbers and clock times out in Chinese, 两 where it is said', () => {
    const same = (a: string, b: string) => assert.deepEqual(zhSyllables(a, zh), zhSyllables(b, zh), `${a} = ${b}`)
    same('2026年', '二零二六年'); same('50%', '百分之五十'); same('10005', '一万零五'); same('12', '十二')
    same('3.14', '三点一四'); same('1050', '一千零五十'); same('110', '一百一十'); same('007', '零零七')
    same('2万步', '两万步'); same('2个', '两个'); same('第2个', '第二个'); same('2月2号', '二月二号'); same('200', '两百')
    same('22000', '两万二千'); same('12000', '一万二千'); same('2年', '两年')
    same('10:30开始', '十点三十开始'); same('2:05', '两点零五'); same('8:00', '八点'); same('1,500', '一千五百')
    same('１２％', '百分之十二')
  })

  it('erhua, a hum, and a line with a word in Latin letters (left to the sound)', () => {
    assert.equal(code(zhSyllables('等一会儿，嗯。', zh)!), 'ə| i e ə*|')
    assert.equal(code(zhSyllables('女儿', zh)!), 'ü| ə')
    assert.equal(zhSyllables('欢迎来到LivLiv！', zh), null)
    assert.equal(zhSyllables('我用ＡＩ画画', zh), null)
  })

  it('passes over what is not said, and is Chinese only', async () => {
    assert.equal(code(zhSyllables('“好”😀 ……吧', zh)!), 'a| a*|')
    assert.equal(await syllablesOf('こんにちは、今日も'), null)
    assert.equal(await syllablesOf('hello there', 'en'), null)
    assert.equal(await syllablesOf('。。。'), null)
    assert.ok(isChinese('今天', 'zh-TW') && isChinese('今天') && !isChinese('今日は'))
    assert.equal(zh.TABLE.length, 0x9fff - 0x4e00 + 1)
  })
})

// formants (Hz) of each vowel; a voice at 200 Hz
const F: Record<Syllable['v'], number[]> = { a: [800, 1200, 2500], ə: [550, 1400, 2500], o: [500, 900, 2400], u: [320, 800, 2300], i: [300, 2300, 3000], e: [450, 2000, 2700], ü: [300, 1900, 2500] }
/** a line spoken: per syllable a 60 ms gap (a consonant) or hum (m n l r), then its vowel, 160 ms; 300 ms at a pause.
 *  Returns the sound and each vowel's middle frame */
function speak(syl: Syllable[]) {
  const parts: [number, number, Syllable['v'] | 'hum'][] = []
  let t = 0.15
  for (const s of syl) {
    if (s.pause === true && parts.length) t += 0.3
    if ((s.onset ?? 'consonant') === 'consonant') t += 0.06
    else if (s.onset === 'soft') { parts.push([t, t + 0.06, 'hum']); t += 0.06 }
    parts.push([t, t + 0.16, s.v]); t += 0.16
  }
  const x = new Float32Array(Math.ceil((t + 0.25) * sr))
  const amp = (f: number, v: Syllable['v']) => F[v].reduce((a, f0, i) => a + [1, 0.6, 0.3][i] / (1 + ((f - f0) / 90) ** 2), 0)
  for (const [a, b, kind] of parts) {
    const i0 = Math.round(a * sr), i1 = Math.round(b * sr)
    for (let i = i0; i < i1; i++) {
      const tt = i / sr
      if (kind === 'hum') { x[i] = 0.08 * Math.sin(2 * Math.PI * 200 * tt) + 0.01 * Math.sin(2 * Math.PI * 400 * tt); continue }
      let q = 0
      for (let h = 1; h * 200 < 4000; h++) q += 0.05 * amp(h * 200, kind) * Math.sin(2 * Math.PI * h * 200 * tt + h)
      x[i] = q * Math.sin((Math.PI * (i - i0)) / (i1 - i0)) ** 0.5
    }
  }
  return { x, middles: parts.filter((p) => p[2] !== 'hum').map(([a, b]) => Math.round(((a + b) / 2) * 100)) }
}
const S = (v: Syllable['v'], more: Partial<Syllable> = {}): Syllable => ({ v, ...more })
// 你好呀，今天过得怎么样
const LINE = [S('i', { onset: 'soft', pause: true }), S('a'), S('a', { onset: 'vowel' }), S('i', { pause: true }), S('e'), S('o'), S('ə'), S('ə', { onset: 'soft' }),
  S('ə', { onset: 'soft', close: 'lips' }), S('a', { onset: 'vowel' })]
const tracks = (x: Float32Array) => { const { env } = lipEnvelope(x, sr); return { env, vowel: vowelTrack(x, sr, env, 100, 3, new VowelCue()) } }

describe('the syllables laid onto the sound', () => {
  const { x, middles } = speak(LINE), { env, vowel } = tracks(x)

  it('finds each syllable\'s vowel', () => {
    assert.deepEqual(segment(new Sound(x, sr), LINE).nuclei, middles)
  })

  it('redraws the vowels from the text, spreads the lips only briefly and once in two, shuts them before m', () => {
    const t = textTrack(x, sr, LINE, env, vowel)!
    assert.ok(t, 'the text fits')
    const shown = (k: number) => k - 3 // the track leads the sound by 3 frames
    assert.equal(t.vowel[shown(middles[5])], -1, 'o round')
    assert.equal(t.vowel[shown(middles[0])], 1, 'i spread')
    const spread0 = Array.from(t.vowel).filter((q, i) => q === 1 && Math.abs(i - shown(middles[0])) <= 12).length
    assert.ok(spread0 >= 4 && spread0 <= 8, `spread for ${spread0} frames`)
    assert.equal(t.vowel[shown(middles[4])], 0, 'e right after i: not spread again')
    assert.ok(t.env[shown(middles[4])] <= 0.42 + 1e-6, 'half open instead')
    for (const k of [1, 2, 6, 7, 9]) assert.equal(t.vowel[shown(middles[k])], 0, `a / ə: as the loudness gives (${k})`)
    // 么 (m): shut for 70 ms just before its vowel
    const m = shown(middles[8]), shut = Array.from(t.env.subarray(m - 20, m)).map((q, i) => (q === 0 ? i : -1)).filter((i) => i >= 0)
    assert.equal(shut.length, 7, `shut ${shut}`)
    assert.ok(Array.from(t.env.subarray(0, shown(middles[7]))).every((q, i) => q === env[i] || q <= 0.42 + 1e-6 || t.vowel[i] !== 0), 'loudness otherwise as it was')
  })

  it('refuses a text that does not fit: twice the syllables, half of them, another line', () => {
    const other = [S('u', { pause: true }), S('o'), S('u', { close: 'lips' }), S('a'), S('o', { pause: true }), S('u'), S('i'), S('o')]
    for (const wrong of [[...LINE, ...LINE], LINE.slice(0, 5), other]) assert.equal(textTrack(x, sr, wrong, env, vowel), null, code(wrong))
    assert.equal(textTrack(new Float32Array(sr), sr, LINE, new Float32Array(100), new Float32Array(100)), null, 'silence')
    assert.equal(textTrack(x, sr, [], env, vowel), null, 'no syllables')
  })

  it('two spread vowels in a row: the second only half open; no closing at a line\'s start or after a pause', () => {
    const n = 100, env = new Float32Array(n).fill(0.8), D = new Float64Array(n + 3).fill(-20)
    const t = mouth([S('i', { close: 'lips' }), S('i'), S('i', { close: 'lips', pause: true })], [20, 40, 60], D, env)
    assert.equal(Array.from(t.vowel).filter((q) => q === 1).length, 8 + 8, 'the first and the third spread')
    assert.ok(t.env.subarray(37 - 9, 37 + 9).every((q) => q <= 0.42 + 1e-6), 'the second half open')
    assert.ok(!t.env.includes(0), 'no b p m f where the lips are shut already')
  })
})

describe('SpeechPlayer with the text', () => {
  // a stand-in audio context: clips are decoded into the line spoken above
  const { x } = speak(LINE)
  const ctx = {
    currentTime: 0, state: 'running', destination: {}, sampleRate: sr,
    createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => ({ connect() {}, start() {}, stop() {}, onended: null }),
    decodeAudioData: async () => ({ sampleRate: sr, duration: x.length / sr, getChannelData: () => x }),
  }
  ;(globalThis as { window?: unknown }).window ??= { setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, clearInterval() {} }
  type Player = { ctx: unknown; enqueue: SpeechPlayer['enqueue']; order: Promise<void>; clips: { env: Float32Array; vowel: Float32Array; text?: boolean }[] }
  const play = async (text?: unknown, body: BodyInit = new Uint8Array(8), type = 'audio/mpeg') => {
    const sp = new SpeechPlayer() as unknown as Player
    sp.ctx = ctx
    sp.enqueue(new Response(body, { headers: { 'content-type': type } }), undefined, text as Syllable[])
    await sp.order
    await new Promise((r) => setTimeout(r, 5))
    return sp.clips[0]
  }

  it('uses the text when all of the sound is in before it is heard', async () => {
    const plain = await play(), told = await play(LINE)
    const { env, vowel } = tracks(x)
    assert.ok(!plain.text && told.text)
    assert.deepEqual(told.env, textTrack(x, sr, LINE, env, vowel)!.env)
    const later = await play(new Promise((r) => setTimeout(() => r(LINE), 1)))
    assert.ok(later.text, 'syllables that come after the sound')
    const wrong = await play(LINE.slice(0, 4))
    assert.ok(!wrong.text)
    assert.deepEqual(wrong.env, plain.env, 'a text that does not fit: as without one')
    assert.ok((await play(LINE, wav(x), 'audio/wav')).text, 'a WAV read in pieces, all in before it is heard')
    // a WAV still coming in once it is heard keeps the sound's track
    const bytes = wav(x), half = bytes.length >> 1
    const slow = new ReadableStream<Uint8Array>({
      async start(c) { c.enqueue(bytes.slice(0, half)); await new Promise((r) => setTimeout(r, 5)); ctx.currentTime = 9; c.enqueue(bytes.slice(half)); c.close() },
    })
    try { assert.ok(!(await play(LINE, slow, 'audio/wav')).text, 'streamed in while heard') } finally { ctx.currentTime = 0 }
  })

  it('a text it cannot use leaves the sound\'s track, and the queue goes on', async () => {
    const plain = await play()
    const bad = [() => [null], () => 'text', () => [{ v: 'x' }], () => [{ ...LINE[0], w: NaN }, ...LINE.slice(1)], () => Array(400).fill(LINE[1]),
      () => Promise.reject(new Error('no'))]
    for (const make of bad) {
      const c = await play(make())
      assert.ok(c && !c.text, make.toString())
      assert.deepEqual(c.env, plain.env)
    }
    // one after the other on one player: the second plays, with its text
    const sp = new SpeechPlayer() as unknown as Player & { pending: number }
    sp.ctx = ctx
    for (const t of [[null], 'text', LINE]) sp.enqueue(new Response(new Uint8Array(8), { headers: { 'content-type': 'audio/mpeg' } }), undefined, t as Syllable[])
    await sp.order
    await new Promise((r) => setTimeout(r, 5))
    assert.deepEqual([sp.pending, sp.clips.length, sp.clips.map((c) => !!c.text)], [0, 3, [false, false, true]])
    assert.equal(textTrack(x, sr, Array(400).fill(LINE[1]), ...Object.values(tracks(x)) as [Float32Array, Float32Array]), null, 'more syllables than the sound can hold')
    const long = new Float32Array(21 * sr).fill(0)
    long.set(x)
    assert.equal(textTrack(long, sr, LINE, ...Object.values(tracks(long)) as [Float32Array, Float32Array]), null, 'longer than 20 s')
  })
})

describe('mouthTrack: the mouth say() gives a clip with its text, worked out ahead of time', () => {
  const TEXT = '你好呀，今天过得怎么样？', OTHER = '不要熬夜了，早点睡觉吧。'
  const { x } = speak(LINE)
  // a stand-in audio context for createSpeech, its clock set by hand; a clip's one byte says which sound it decodes into
  const ctx = {
    currentTime: 0, state: 'running', destination: {}, sampleRate: sr,
    createGain: () => ({ gain: { value: 1 }, connect() {} }),
    createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => ({ connect() {}, start() {}, stop() {}, onended: null }),
    decodeAudioData: async () => ({ sampleRate: sr, duration: x.length / sr, getChannelData: () => x }),
  }
  const clip = () => new Response(new Uint8Array(8), { headers: { 'content-type': 'audio/mpeg' } })
  /** what the speech plays over a clip scheduled at `at`, frame by frame: [level, vowel] */
  const heard = (speech: { level: number; vowel: number }, at: number, n: number) => Array.from({ length: n }, (_, i) => {
    ctx.currentTime = at + i / 100
    return [speech.level, speech.vowel]
  })
  const near = (got: number[][], open: Float32Array, vowel: Float32Array, what: string) => {
    assert.equal(got.length, open.length, what)
    got.forEach(([l, v], i) => assert.ok(Math.abs(l - open[i]) < 1e-6 && Math.abs(v - vowel[i]) < 1e-6, `${what}: frame ${i}: ${l}, ${v} against ${open[i]}, ${vowel[i]}`))
  }

  it('equals what say() plays, clip after clip; null where say() follows the sound', async () => {
    const first = (await mouthTrack(x, sr, { text: TEXT }))!
    assert.ok(first && first.fps === 100 && first.open.length === envelope(x, sr).length)
    assert.deepEqual(first, (await mouthTrack(x, sr, { syllables: LINE }))!, 'its syllables instead of its text')
    // the second: the voice's balance carried over the first, as a take's own vowelTrack carries it from line to line
    const cue = new VowelCue()
    vowelTrack(x, sr, envelope(x, sr), 100, 3, cue)
    const before = { ...cue }
    const second = (await mouthTrack(x, sr, { text: TEXT, cue }))!
    assert.deepEqual({ ...cue }, before, 'the cue read, not changed')
    vowelTrack(x, sr, envelope(x, sr), 100, 3, cue)
    // the third, a text that does not fit: null, and say() follows the sound (shut on the hum of m, n, ng)
    assert.equal(await mouthTrack(x, sr, { text: OTHER, cue }), null)
    const open = envelope(x, sr), vowel = vowelTrack(x, sr, open, 100, 3, cue)
    for (const k of nasalFrames(x, sr)) if (k >= 3) open[k - 3] = vowel[k - 3] = 0
    const want = [first, second, { open, vowel }], n = open.length, len = x.length / sr

    const w = globalThis.window as unknown as { AudioContext?: unknown }
    w.AudioContext = function () { return ctx }
    try {
      const speech = createSpeech({ use: () => () => {}, blink() {} })
      speech.say(clip(), { text: TEXT }); speech.say(clip(), { text: TEXT }); speech.say(clip(), { text: OTHER })
      // read at their times, then the clock back to 0: nothing is heard before it has all been worked out
      const got = () => { const g = want.map((_, k) => heard(speech, 0.04 + k * len, n)); ctx.currentTime = 0; return g }
      const same = () => got().every((g, k) => g.every(([l, v], i) => Math.abs(l - want[k].open[i]) < 1e-6 && Math.abs(v - want[k].vowel[i]) < 1e-6))
      for (let t = 0; t < 400 && !same(); t++) await new Promise((r) => setTimeout(r, 5)) // the clips decoded, their syllables read
      got().forEach((g, k) => near(g, want[k].open, want[k].vowel, `clip ${k + 1}`))
      speech.dispose()
    } finally { delete w.AudioContext; ctx.currentTime = 0 }
  })

  it('null for what say() does not read: another language, nothing, no sound', async () => {
    for (const o of [{ text: 'hello there', lang: 'en' }, { text: 'こんにちは' }, { text: '' }, {}, { syllables: [] }])
      assert.equal(await mouthTrack(x, sr, o), null, JSON.stringify(o))
    assert.equal(await mouthTrack(new Float32Array(0), sr, { text: TEXT }), null)
    assert.equal(await mouthTrack(x, NaN, { text: TEXT }), null)
    assert.equal(await mouthTrack(x, sr, { syllables: [{ v: 'x' }] as unknown as Syllable[] }), null)
  })
})

/** 16-bit mono WAV bytes */
function wav(x: Float32Array) {
  const b = new DataView(new ArrayBuffer(44 + 2 * x.length)), s = (o: number, t: string) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)))
  s(0, 'RIFF'); b.setUint32(4, 36 + 2 * x.length, true); s(8, 'WAVE'); s(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true)
  b.setUint32(24, sr, true); b.setUint32(28, 2 * sr, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, 2 * x.length, true)
  x.forEach((q, i) => b.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, q)) * 32767, true))
  return new Uint8Array(b.buffer)
}
