// The motion that needs no GPU: actions, the idle motion, talking, the lip-sync envelope, the filters, the face trace
// the tracking tests play, and the mark's timing and place.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ActionPlayer, KEYED, type KeyedId } from '../src/runtime/actions'
import { IdleDriver } from '../src/runtime/idle'
import { PARAM_RANGES, defaultParams, type Params } from '../src/runtime/params'
import { TalkMotion } from '../src/runtime/talk'
import { envelope } from '../src/runtime/speech'
import { VowelCue } from '../src/runtime/vowel'
import { OneEuro } from '../src/runtime/filters'
import { BS, synthTrace } from '../src/runtime/trace'
import { cornerSpot, eyeOpen } from '../src/runtime/brand'
import { Idle, type Seen } from '../src/follow'

const outOfRange = (P: Params) => {
  for (const [k, [lo, hi]] of Object.entries(PARAM_RANGES)) {
    const v = P[k as keyof Params]
    if (!(v >= lo - 1e-9 && v <= hi + 1e-9)) return `${k} = ${v}`
  }
  return null
}
const max = (xs: ArrayLike<number>) => Math.max(...Array.from(xs))

describe('actions', () => {
  it('scales head, body and picture movement without changing the action timing', () => {
    for (const grounded of [false, true]) for (const id of ['nod', 'shake', 'tilt', 'hop', 'shy'] as const) {
      const full = new ActionPlayer(), soft = new ActionPlayer()
      full.grounded = soft.grounded = grounded
      full.play(id); soft.play(id, 0.4)
      for (let i = 0; i < 180; i++) {
        const a = { ...full.update(1 / 60) }, b = soft.update(1 / 60)
        for (const [key, value] of Object.entries(a)) assert.ok(Math.abs((b[key as keyof Params] ?? 0) - value * 0.4) < 1e-9)
        assert.ok(Math.abs(soft.y - full.y * 0.4) < 1e-9)
        assert.equal(soft.busy, full.busy)
      }
    }
  })

  for (const id of ['nod', 'shake', 'tilt', 'hop', 'shy'] as const) {
    it(`${id} moves, then ends with nothing left`, () => {
      const a = new ActionPlayer()
      a.play(id)
      let most = 0
      for (let i = 0; i < 180; i++) {
        const o = a.update(1 / 60)
        most = Math.max(most, ...Object.values(o).map((v) => Math.abs(v ?? 0)), Math.abs(a.y))
      }
      assert.ok(most > 0)
      assert.equal(a.busy, false)
      assert.ok(Object.values(a.update(1 / 60)).every((v) => !v))
    })
  }

  const keyedIds = Object.keys(KEYED) as KeyedId[]
  /** plays one move to its end at 60 fps on the side `side` (Math.random below 0.5: -1), the offsets of every frame */
  const run = (id: KeyedId, strength = 1, grounded = false, side = 1) => {
    const random = Math.random
    Math.random = () => (side < 0 ? 0.25 : 0.75)
    const a = new ActionPlayer()
    try { a.grounded = grounded; a.play(id, strength) } finally { Math.random = random }
    const frames: { o: Partial<Params>; y: number; busy: boolean }[] = []
    for (let i = 0; i < 240; i++) { const o = { ...a.update(1 / 60) }; frames.push({ o, y: a.y, busy: a.busy }) }
    return frames
  }

  for (const id of keyedIds) {
    it(`keyed ${id} moves, then ends with nothing left`, () => {
      const f = run(id)
      assert.ok(f.some((x) => Object.values(x.o).some((v) => Math.abs(v ?? 0) > 0.01) || Math.abs(x.y) > 0))
      const end = f[f.length - 1]
      assert.equal(end.busy, false)
      assert.ok(Object.values(end.o).every((v) => !v) && end.y === 0)
    })
  }

  it('a name no move has plays nothing, even one every object has (toString, constructor)', () => {
    for (const id of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'nope']) {
      const a = new ActionPlayer()
      a.play(id as KeyedId)
      assert.equal(a.busy, false, id)
      for (let i = 0; i < 3; i++) assert.deepEqual({ ...a.update(1 / 60) }, {}, id)
    }
  })

  it('keyed moves stay within the idle moves\' reach: the head 16 degrees, the body 4, the gaze aside 0.78', () => {
    for (const id of keyedIds) for (const side of [-1, 1]) for (const { o } of run(id, 1, false, side)) {
      for (const k of ['angleX', 'angleY', 'angleZ'] as const) assert.ok(Math.abs(o[k] ?? 0) <= 16 + 1e-9, `${id} ${k} ${o[k]}`)
      for (const k of ['bodyX', 'bodyZ'] as const) assert.ok(Math.abs(o[k] ?? 0) <= 4 + 1e-9, `${id} ${k} ${o[k]}`)
      assert.ok(Math.abs(o.eyeBallX ?? 0) <= 0.78, `${id} eyeBallX ${o.eyeBallX}`)
      for (const k of ['eyeBallY', 'browLY', 'browRY', 'eyeLOpen', 'eyeROpen', 'vowel', 'breath'] as const) assert.ok(Math.abs(o[k] ?? 0) <= 1 + 1e-9, `${id} ${k}`)
      assert.ok((o.mouthOpen ?? 0) >= -1e-9 && (o.mouthOpen ?? 0) <= 1 + 1e-9, `${id} mouthOpen ${o.mouthOpen}`)
    }
  })

  it('approach and stepBack scale the picture at most 6 % and give it back; on the ground no keyed move lifts it', () => {
    for (const id of keyedIds) for (const grounded of [false, true]) for (const side of [-1, 1]) {
      const random = Math.random
      Math.random = () => (side < 0 ? 0.1 : 0.9)
      const a = new ActionPlayer()
      try { a.grounded = grounded; a.play(id) } finally { Math.random = random }
      let most = 0
      for (let i = 0; i < 300; i++) {
        a.update(1 / 60)
        most = Math.max(most, Math.abs(a.s - 1))
        if (grounded) assert.ok(a.y <= 1e-9, `${id} lifts a full-body character: ${a.y}`)
      }
      assert.ok(most <= 0.06 + 1e-9, `${id} scales ${most}`)
      assert.equal(a.s, 1)
      if (id === 'approach' || id === 'stepBack') assert.ok(most > 0.03, `${id} hardly scales: ${most}`)
    }
  })

  it('a keyed move scales with its strength, its blinks stay whole, and it plays on either side', () => {
    const swap: Partial<Record<keyof Params, keyof Params>> = { eyeLOpen: 'eyeROpen', eyeROpen: 'eyeLOpen', browLY: 'browRY', browRY: 'browLY' }
    for (const id of keyedIds) {
      const full = run(id), soft = run(id, 0.55), other = run(id, 1, false, -1)
      const whole = !!KEYED[id].wholeEye
      full.forEach((a, i) => {
        const b = soft[i], c = other[i]
        for (const [k, v] of Object.entries(a.o) as [keyof Params, number][]) {
          const eye = k === 'eyeLOpen' || k === 'eyeROpen'
          assert.ok(Math.abs((b.o[k] ?? 0) - v * (eye && whole ? 1 : 0.55)) < 1e-9, `${id} ${k}`)
          const mirrored = k === 'angleX' || k === 'angleZ' || k === 'bodyX' || k === 'bodyZ' || k === 'eyeBallX'
          const ck = swap[k] ?? k
          assert.ok(Math.abs((c.o[ck] ?? 0) - (mirrored ? -v : v)) < 1e-9, `${id} ${k} side`)
        }
        assert.ok(Math.abs(b.y - a.y * 0.55) < 1e-9)
        assert.equal(b.busy, a.busy)
      })
    }
  })

  it('asymmetric moves (wink, smug, skeptical) split eyes/brows cleanly and mouth moves yield while speaking', () => {
    const winkFrames = run('wink', 0.6, false, 1)
    assert.ok(winkFrames.some((f) => (f.o.eyeLOpen ?? 0) <= -0.95 && f.o.eyeROpen === undefined), 'wink shuts one eye fully even at soft strength')
    const winkMirror = run('wink', 0.6, false, -1)
    assert.ok(winkMirror.some((f) => (f.o.eyeROpen ?? 0) <= -0.95 && f.o.eyeLOpen === undefined), 'mirrored wink shuts the other eye')
    for (const id of ['smug', 'skeptical'] as const) {
      const frames = run(id, 1, false, 1)
      assert.ok(frames.some((f) => Math.abs((f.o.browLY ?? 0) - (f.o.browRY ?? 0)) > 0.5), `${id} asymmetric brows`)
      assert.ok(frames.some((f) => Math.abs((f.o.eyeLOpen ?? 0) - (f.o.eyeROpen ?? 0)) > 0.08), `${id} asymmetric eyelids`)
    }
    const quiet = new ActionPlayer(), talking = new ActionPlayer()
    talking.speaking = true
    quiet.play('gasp'); talking.play('gasp')
    let quietMouth = 0, talkMouth = 0
    for (let i = 0; i < 90; i++) {
      quietMouth = Math.max(quietMouth, quiet.update(1 / 60).mouthOpen ?? 0)
      talkMouth = Math.max(talkMouth, talking.update(1 / 60).mouthOpen ?? 0)
    }
    assert.ok(quietMouth > 0.3, 'gasp opens a small round mouth when quiet')
    assert.equal(talkMouth, 0, 'gasp leaves mouthOpen untouched while speaking')
    const face = new ActionPlayer(), plain = new ActionPlayer()
    face.play('flinch'); plain.play('perk')
    let maxFaceW = 0, maxPlainW = 0
    for (let i = 0; i < 120; i++) {
      face.update(1 / 60); plain.update(1 / 60)
      maxFaceW = Math.max(maxFaceW, face.faceW)
      maxPlainW = Math.max(maxPlainW, plain.faceW)
    }
    assert.ok(maxFaceW > 0.85, 'usesFace moves raise faceW to duck overlay patches')
    assert.equal(face.faceW, 0, 'faceW returns to 0 after the move ends')
    assert.equal(maxPlainW, 0, 'existing moves never change faceW')
    // wink and flinch must cross lid fade zone eyeOpen in (0.05, 0.35) crisply (<= 45 ms per edge) and reach exact 0.0
    for (const id of ['wink', 'flinch'] as const) {
      const a = new ActionPlayer()
      const random = Math.random; Math.random = () => 0.75
      try { a.play(id) } finally { Math.random = random }
      let runLen = 0, maxEdgeMs = 0, minOpen = 1
      for (let i = 0; i < 240; i++) {
        const o = a.update(1 / 240)
        const open = Math.max(0, Math.min(1, 1 + (o.eyeLOpen ?? 0)))
        minOpen = Math.min(minOpen, open)
        if (open > 0.05 && open < 0.35) { runLen++; maxEdgeMs = Math.max(maxEdgeMs, (runLen / 240) * 1000) }
        else runLen = 0
      }
      assert.equal(minOpen, 0, `${id} reaches exact 0.0 shut`)
      assert.ok(maxEdgeMs <= 45, `${id} lid crossfade zone duration ${maxEdgeMs.toFixed(1)} ms exceeds 45 ms`)
    }
  })

  it("a move's mouth gives way to talking, between syllables too, and comes back after a moment of quiet", () => {
    for (const id of ['gasp', 'flinch'] as const) {
      // talking: the mouth open every other frame (the closed frames between syllables), for the whole move
      const a = new ActionPlayer()
      a.play(id)
      let most = 0
      for (let i = 0; i < 60; i++) { a.speaking = i % 3 !== 2; const o = a.update(1 / 60); most = Math.max(most, Math.abs(o.mouthOpen ?? 0), Math.abs(o.vowel ?? 0)) }
      assert.equal(most, 0, `${id}: no mouth between syllables`)
      // quiet from 0.1 s into it: none for 0.15 s more, then it comes in
      const b = new ActionPlayer()
      b.speaking = true; b.update(1 / 60)
      b.play(id)
      const mouth: number[] = []
      for (let i = 0; i < 40; i++) { b.speaking = i < 6; mouth.push(b.update(1 / 60).mouthOpen ?? 0) }
      assert.ok(mouth.slice(0, 6 + 8).every((m) => m === 0), `${id}: none in the first 0.15 s of quiet`)
      assert.ok(Math.max(...mouth) > 0.05, `${id}: then it opens`)
    }
  })

  it('on the ground a keyed move only dips (a crouch), never lifts the feet', () => {
    for (const id of keyedIds) for (const { y } of run(id, 1, true)) assert.ok(y <= 0, `${id} ${y}`)
    assert.ok(run('perk').some((x) => x.y > 0) && run('perk', 1, true).some((x) => x.y < 0))
  })

  it('away eases in, and out when pressed again', () => {
    const a = new ActionPlayer()
    a.play('away')
    for (let i = 0; i < 180; i++) a.update(1 / 60)
    assert.ok(a.awayW > 0.95)
    a.play('away')
    for (let i = 0; i < 180; i++) a.update(1 / 60)
    assert.equal(a.awayW, 0)
  })
})

describe('idle motion', () => {
  it('blinks, turns toward the pointer and stays in range', () => {
    const idle = new IdleDriver(), P = defaultParams()
    idle.look = { x: 1, y: 0 }
    let closed = false
    for (let t = 0; t < 30; t += 1 / 60) {
      idle.apply(P, t, 1 / 60)
      closed ||= P.eyeLOpen < 0.1
      assert.equal(outOfRange(P), null)
    }
    assert.ok(closed, 'blinked')
    assert.ok(P.angleX > 10, `turned: ${P.angleX}`)
  })
})

describe('the players\' idle (attend: follows the pointer with the eyes and the face)', () => {
  // a face in the upper middle of a 400 x 500 canvas, as pointAt reads a drawn puppet
  const seen = { model: { anchors: { head: { cx: 0, cy: -0.4, rx: 0.3, ry: 0.3 } } }, lastView: [1, 1, 0, 0, 2, 2] } as unknown as Seen
  const run = (idle: Idle, secs: number, each: (t: number) => void = () => {}, hold = (_t: number) => false) => {
    const P = defaultParams(), seenP: Params[] = []
    for (let i = 0; i < secs * 60; i++) {
      each(i / 60)
      idle.apply(P, i / 60, 1 / 60, { busy: false, tracked: false, faceFree: true, hold: hold(i / 60) })
      idle.shown(P)
      assert.equal(outOfRange(P), null)
      seenP.push({ ...P })
    }
    return seenP
  }

  for (const side of [1, -1]) {
    it(`a pointer moving on the ${side > 0 ? 'right' : 'left'}: the eyes lead there, the head turns at most ~13°`, () => {
      const idle = new Idle()
      const frames = run(idle, 3, (t) => idle.pointer(seen, 200 + side * (150 + 30 * Math.sin(t * 6)), 140, 400, 500, true))
      assert.ok(Math.max(...frames.map((P) => side * P.eyeBallX)) > 0.3, 'eyes toward it')
      assert.ok(Math.max(...frames.map((P) => Math.abs(P.angleX))) <= 14, 'head within ~13°')
    })
  }

  it('a pointer at rest lets go after a while: the character looks back', () => {
    const idle = new Idle()
    const frames = run(idle, 5, () => idle.pointer(seen, 380, 140, 400, 500, true))
    assert.ok(Math.abs(frames[frames.length - 1].eyeBallX) < 0.3)
  })

  it('while a pointer holds a soft part, the pointer is not followed: the look stays where it went down', () => {
    // on the right; held there from 1.5 s, the pointer going to the far left from 1.6 s
    const go = (idle: Idle) => (t: number) => idle.pointer(seen, 200 + (t < 1.6 ? 1 : -1) * (150 + 10 * Math.sin(t * 6)), 140, 400, 500, true)
    const held = new Idle(), free = new Idle()
    const a = run(held, 2.5, go(held), (t) => t >= 1.5), b = run(free, 2.5, go(free))
    assert.ok(a.at(-1)!.eyeBallX > 0.2, `held: eyes ${a.at(-1)!.eyeBallX}`)
    assert.ok(b.at(-1)!.eyeBallX < -0.2, `free: eyes ${b.at(-1)!.eyeBallX}`)
    assert.equal(held.lv.hold, true)
  })

  it("the pointer resting on the face brings a smile, which an expression coming in takes back at once", () => {
    const idle = new Idle(), P = defaultParams()
    let started = -1, free = true
    for (let i = 0; i < 5 * 60; i++) {
      idle.pointer(seen, 200, 120, 400, 500, true)
      P.smile = 0  // the page's (the player starts each frame from its values)
      idle.apply(P, i / 60, 1 / 60, { busy: false, tracked: false, faceFree: free, hold: false })
      idle.shown(P)
      if (started < 0 && P.smile > 0) { started = i; free = false }  // an expression is set as the smile starts
      else if (started >= 0) assert.equal(P.smile, 0, `smile ${P.smile} under an expression, frame ${i}`)
    }
    assert.ok(started >= 0, 'smiled')
  })

  it('lookAt holds the attention, whatever the pointer does; null lets go', () => {
    const idle = new Idle()
    idle.lookAt(seen, -0.9, 0, 400, 500)
    const frames = run(idle, 4, () => idle.pointer(seen, 390, 250, 400, 500, true))
    const P = frames[frames.length - 1]
    assert.ok(P.eyeBallX < -0.5 && P.angleX < -5, `eyes ${P.eyeBallX}, head ${P.angleX}`)
    idle.lookAt(seen, null, 0, 400, 500)
    const after = run(idle, 4)
    assert.ok(Math.abs(after[after.length - 1].eyeBallX) < 0.5)
  })
})

describe('talking', () => {
  it('stays still in silence', () => {
    const t = new TalkMotion(), P = defaultParams()
    for (let i = 0; i < 120; i++) {
      const o = t.update(0, 1 / 60, P)
      assert.ok(Math.abs(o.angleX ?? 0) + Math.abs(o.angleY ?? 0) + Math.abs(o.browLY ?? 0) < 1e-6)
    }
  })

  it('nods on syllables', () => {
    const t = new TalkMotion(), P = defaultParams()
    for (let i = 0; i < 240; i++) t.update(i % 15 < 7 ? 0.8 : 0.05, 1 / 60, P)  // four syllables a second
    assert.ok(t.stats.onsets > 10, `onsets: ${t.stats.onsets}`)
    assert.ok(t.stats.nods > 0)
  })
})

describe('lip-sync envelope', () => {
  const sr = 24000
  const tone = (secs: number, on: (t: number) => boolean) =>
    Float32Array.from({ length: secs * sr }, (_, i) => (on(i / sr) ? 0.3 * Math.sin(2 * Math.PI * 400 * (i / sr)) : 0))

  it('is closed for silence', () => {
    assert.equal(max(envelope(new Float32Array(sr), sr)), 0)
  })

  it('opens while the voice sounds and closes after it', () => {
    const e = envelope(tone(2, (t) => t > 0.5 && t < 1), sr)  // 100 frames a second
    assert.ok(max(e.slice(55, 95)) > 0.5)
    assert.ok(max(e.slice(0, 40)) < 0.05)
    assert.ok(max(e.slice(130)) < 0.05)
  })

  it('the vowel cue stays 0 in silence', () => {
    assert.equal(new VowelCue().push(new Float32Array(512), 46.875, 0, 0.02), 0)
  })
})

describe('filters and traces', () => {
  it('One Euro leaves a constant alone and follows a step', () => {
    const f = new OneEuro(1, 0.1)
    for (let i = 0; i < 30; i++) assert.ok(Math.abs(f.filter(5, 1 / 30) - 5) < 1e-9)
    let v = 5
    for (let i = 0; i < 60; i++) v = f.filter(10, 1 / 30)
    assert.ok(v > 9.5, `${v}`)
  })

  it('the synthetic face trace: 24 s at 30 fps, the same each time, no face at 10-12 s', () => {
    const a = synthTrace()
    assert.equal(a.length, 720)
    assert.deepEqual(a, synthTrace())
    const lost = a.filter((f) => !f.m && !f.b).map((f) => f.t)
    assert.equal(lost.length, 60)
    assert.ok(Math.min(...lost) >= 10_000 && Math.max(...lost) < 12_000)
    assert.equal(a.find((f) => f.b)!.b!.length, BS.length)
  })
})

describe('the mark', () => {
  it('blinks once every 5.5 s', () => {
    assert.equal(eyeOpen(0), 1)
    assert.ok(Math.min(...Array.from({ length: 550 }, (_, i) => eyeOpen(i * 10))) < 0.2)
  })

  it('sits in the bottom-right corner', () => {
    const c = cornerSpot(1920, 1080)
    assert.ok(c.right > 1600 && c.right < 1920 && c.y > 900 && c.y < 1080 && c.logo > 0)
  })
})
