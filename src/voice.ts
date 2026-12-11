// @livliv-dev/player/voice: lip sync. The mouth follows a voice (loudness, and the vowel's shape where the model has round /
// wide mouths), and without face tracking the voice also moves the head, brows and eyes a little, the way people move
// while they talk. Two ways in:
//  - startLipSync: live audio (the microphone, a call's MediaStream, or an <audio> / <video> element the page plays)
//  - createSpeech: speech clips (TTS) the player plays itself, back to back; the mouth follows each one exactly, from
//    its loudness worked out when it is decoded and read at the moment the sound leaves the speakers, and from its text
//    when it comes with one (Chinese for now)
// and mouthTrack: the mouth a clip with its text gets from say(), worked out ahead of time (a video made frame by frame)
import { VoiceMeter } from './runtime/voice'
import { SpeechPlayer, envelope, type ClipHooks } from './runtime/speech'
import { VowelCue, vowelTrack } from './runtime/vowel'
import type { Syllable, Vowel } from './runtime/syllables'
import { syllablesOf } from './runtime/read'
import { TalkMotion } from './runtime/talk'
import type { Driver, Host } from './base'
import { factor } from './feel'

export type { ClipHooks, Syllable, Vowel }
export { syllablesOf }

/** say()'s options: the hooks, and the clip's text */
export interface SayOptions extends ClipHooks {
  /** what the clip says. Chinese for now: the mouth makes each syllable's vowel and shuts before b, p, m, f, where the
   *  text fits the sound (a clip decoded whole, not one that streams in); otherwise, and for other languages, the mouth
   *  follows the sound alone, as without it */
  text?: string
  /** the text's language (BCP 47, like 'zh-CN'). Without it, text with Chinese characters and no kana counts as Chinese */
  lang?: string
  /** the clip's syllables, instead of text: for a language the player does not read yet, or a reading of your own */
  syllables?: Syllable[]
}

/** mouthTrack()'s options: the clip's text, as for say(), and the voice's balance so far */
export interface MouthTrackOptions extends Pick<SayOptions, 'text' | 'lang' | 'syllables'> {
  /** the voice's balance so far, for the clips of one voice in order, as say() carries it from one clip to the next: a
   *  `VowelCue` (from `@livliv-dev/player/runtime`) as it stands before this clip. Read, not changed. Without it, the
   *  clip is the voice's first */
  cue?: VowelCue
}

/** the mouth for a clip, frame by frame from its first sample */
export interface MouthTrack {
  /** frames per second: 100 */
  fps: number
  /** how open the mouth is, 0..1, per frame: frame i is shown at i / fps seconds into the clip (it leads the sound by
   *  30 ms, as say()'s does). Between two frames, say() eases linearly */
  open: Float32Array
  /** the vowel's shape per frame: -1 round (o, u) .. 1 wide (i, e), 0 neither */
  vowel: Float32Array
}

export interface LipSyncOptions {
  /** how much the voice also moves the head, brows and eyes: 0 (off) .. 2, default 1. Not while a face is tracked */
  motion?: number
  /** hop a little on syllables, like a PNGTuber (default false) */
  bounce?: boolean
}

export interface LipSync {
  /** the mouth openness the voice gives now, 0..1 */
  readonly level: number
  /** mouth sensitivity (default 1), times the character's own (its tuning's `mouth`) */
  gain: number
  /** stops listening (a stream or element you passed in stays yours, and keeps playing) */
  stop(): void
}

export interface Speech {
  /** queues a clip (a URL, audio bytes, or a fetch Response, which starts playing before it has all come); it plays
   *  right after the ones before it. options: its text (see SayOptions), and hooks told when it starts being heard, then
   *  once when it ends or fails */
  say(clip: string | Blob | ArrayBuffer | Response, options?: SayOptions): void
  /** playback volume, 0..1 (default 1); 0 still plays on time, so lip sync and hooks go on */
  volume: number
  /** the mouth openness the voice gives now, 0..1 (a level meter) */
  readonly level: number
  /** the vowel's shape now: -1 round (o, u) .. 1 wide (i, e), 0 neither */
  readonly vowel: number
  /** the voice as it plays, after the volume, for a call or a recording: null before unlock(), then the same stream
   *  until dispose(), which ends its tracks. Only this speech's voice */
  readonly stream: MediaStream | null
  /** silence now: what plays stops, what is still loading is dropped */
  stop(): void
  /** call inside a user gesture (a click, a key press) before the first say(), or browsers keep the sound blocked */
  unlock(): void
  /** something is playing or still loading */
  readonly busy: boolean
  /** called when the last clip has played */
  onIdle?: () => void
  /** stops, and removes the lip sync from the player */
  dispose(): void
}

function mouth(read: () => number, vowel: () => number, o: LipSyncOptions): Driver {
  const talk = new TalkMotion()
  return {
    order: 10,
    update(f, player) {
      const level = read(), P = f.params
      P.mouthOpen = Math.max(P.mouthOpen, level)
      P.vowel = vowel()
      const amount = o.motion ?? 1
      if (!f.tracked && amount > 0) {
        talk.amount = amount; talk.bounce = !!o.bounce; talk.grounded = f.grounded
        f.add(talk.update(level, f.dt, P))
        if (talk.pauseBlink) player.blink()
        f.talk += talk.hop
      } else if (talk.act || talk.hop) talk.reset()
    },
  }
}

/** Lip sync to live audio: the microphone (no source; asks for permission), a MediaStream, or an <audio> / <video>
 *  element. An element is routed through Web Audio for good once passed here (browsers allow it once per element): it
 *  keeps playing through the speakers after stop() */
export async function startLipSync(player: Host, source?: MediaStream | HTMLMediaElement, options: LipSyncOptions = {}): Promise<LipSync> {
  const m = new VoiceMeter()
  await m.start(source)
  // the page's sensitivity, and the character's own over it (read each frame: a setTuning() shows at once)
  let gain = m.gain
  const read = () => { m.gain = gain * factor(player.tuning?.mouth); return m.read() }
  const remove = player.use({ ...mouth(read, () => m.vowel, options), dispose: () => m.stop() })
  return {
    get level() { return m.level },
    get gain() { return gain },
    set gain(g: number) { gain = g },
    stop: remove,
  }
}

/** Speech clips with lip sync (TTS replies): say() queues each one */
export function createSpeech(player: Host, options: LipSyncOptions = {}): Speech {
  const s = new SpeechPlayer()
  let volume = 1
  const remove = player.use({ ...mouth(() => s.read(), () => s.vowel(), options), dispose: () => s.dispose() })
  const speech: Speech = {
    say(clip, options) {
      const { onStart, onEnd, onFail } = options ?? {}, hooks = onStart || onEnd || onFail ? { onStart, onEnd, onFail } : undefined
      const text = options?.syllables ?? (options?.text ? syllablesOf(options.text, options.lang) : undefined)
      if (clip instanceof Response) { s.enqueue(clip, hooks, text); return }
      if (typeof clip === 'string') { s.enqueue(new URL(clip, document.baseURI).href, hooks, text); return }
      const u = URL.createObjectURL(clip instanceof Blob ? clip : new Blob([clip]))
      const revoke = () => URL.revokeObjectURL(u)
      s.enqueue(u, { onStart, onEnd: () => { revoke(); onEnd?.() }, onFail: () => { revoke(); onFail?.() } }, text)
    },
    get volume() { return volume },
    set volume(v: number) { if (Number.isFinite(v)) { volume = Math.max(0, Math.min(1, v)); s.setVolume(volume) } },
    get level() { return s.read() },
    get vowel() { return s.vowel() },
    get stream() { return s.stream },
    stop: () => s.stop(),
    unlock: () => s.unlock(),
    get busy() { return s.busy },
    dispose: remove,
  }
  s.onIdle = () => speech.onIdle?.()
  return speech
}

/** The mouth that say() gives a clip with its text (see SayOptions), worked out ahead of time: for a video made frame by
 *  frame from a voice the page has as samples (one channel at `sampleRate`, as decoded). null where say() would follow
 *  the sound alone: the text is not one it reads, its syllables do not fit the sound, or the clip is silent or longer
 *  than 20 s. From the sound alone the runtime's `envelope` and `vowelTrack` make it (say() also shuts the mouth on the
 *  hum of m, n and ng) */
export async function mouthTrack(samples: Float32Array, sampleRate: number, options: MouthTrackOptions): Promise<MouthTrack | null> {
  try {
    const syl = options.syllables ?? (options.text ? await syllablesOf(options.text, options.lang) : null)
    if (!Array.isArray(syl) || !syl.length || !(samples.length > 0) || !(sampleRate > 0)) return null
    const { textTrack } = await import('./runtime/align')
    // the sound's track as say() makes it for a clip decoded whole (speech.ts), then the text's over it
    const open = envelope(samples, sampleRate), cue = Object.assign(new VowelCue(), options.cue)
    const t = textTrack(samples, sampleRate, syl, open, vowelTrack(samples, sampleRate, open, FPS, LEAD, cue))
    return t && { fps: FPS, open: t.env, vowel: t.vowel }
  } catch {
    return null // say() follows the sound
  }
}

const FPS = 100, LEAD = 3 // the mouth track's frames per second, and the frames it leads the sound by (speech.ts)
