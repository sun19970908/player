// Soft parts (rig.parts, parts.ts): reading them as untrusted input (ears, cheeks, masses and the blocks they share),
// their fields, an ear's spring and its twitches.
// No GPU: the parts the Puppet calls are plain functions and a class.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { GROUPS, LIMITS } from '../src/runtime/format'
import { bare as noGpu } from './headless'
import { ownTuning } from '../src/runtime/params'
import { partsGains } from '../src/runtime/parts-gain'
import { loadParts } from '../src/runtime/puppet'
import {
  CHEEK, CHEEK_REACH, EAR, EAR_EVERY, EVERY_RANGE, MASS, MASS_BAND, MASS_PAIR, MASS_SCALED, PART_FIELDS, PARTS_GAIN_MAX, SoftRig, TWITCH_PUSH,
  CAP_WAYS, DENT_MAX, DENT_R, FOLD_SHARE, HOLD_LOST, MIN_PRESS, REACT_IN, REACT_OUT, capAlong, cheekField, dentNorm, dragCap, fieldOf, foldCap, lobeAt, meshSlope, maskAt, massField, moveVertices, partsGain, pullSlopes,
  reactionExpression, readParts, seeded, sharedAt, spineField, stepReaction, vertexData, withinBudget, type Cheek, type Ear, type Mass,
  REACT_GAP, REACT_HOLD_AFTER, REACT_MANY_FROM, REACT_POKE_FROM, REACT_POOL_MAX, reactionDraw, reactionIds, reactionOn, reactionPick, reactionRun, stepReactions, type ReactFace,
  type Part, type ShiftRun,
} from '../src/runtime/parts'

const CANVAS: [number, number] = [1024, 1024]
/** a left ear (tip up and to the image's left of a head centred at x 512), as a build writes it */
const ear = (o: Record<string, unknown> = {}) => ({ kind: 'ear', id: 'ear_L', spine: [[330, 300], [210, 40]], width: [120, 45], ...o })
const read = (parts: unknown, canvas = CANVAS) => {
  const why: string[] = []
  return { ears: readParts({ canvas, rig: { parts } }, (w) => why.push(w)) as Ear[], why }
}
/** a left cheek, a mascot's belly (one lobe, low in the middle) and a plush toy's two feet (two lobes at the bottom, the
 *  right one given first), as a writer gives them */
const cheek = (o: Record<string, unknown> = {}) => ({ kind: 'cheek', id: 'cheek_L', center: [400, 620], radius: [90, 70], ...o })
const mass = (o: Record<string, unknown> = {}) => ({ kind: 'mass', id: 'belly', lobes: [{ center: [512, 900], radius: [100, 70] }], max: 18, ...o })
const feet = (o: Record<string, unknown> = {}) => ({ kind: 'mass', id: 'feet', lobes: [{ center: [596, 930], radius: [70, 50] }, { center: [428, 930], radius: [70, 50] }], max: 18, ...o })
const parts = (list: unknown, canvas = CANVAS) => {
  const why: string[] = []
  return { got: readParts({ canvas, rig: { parts: list } }, (w) => why.push(w)), why }
}
/** a mask of w x h points `step` apart from `origin`, each point's byte from f */
const mask = (w: number, h: number, f: (i: number, j: number) => number, o: Record<string, unknown> = {}) => ({
  origin: [0, 0], step: 8, size: [w, h], data: Buffer.from(Array.from({ length: w * h }, (_, k) => f(k % w, Math.floor(k / w)))).toString('base64'), ...o,
})

describe('reading rig.parts', () => {
  it('an ear with only its required fields plays the tuned defaults', () => {
    const { ears, why } = read([ear()])
    assert.deepEqual(why, [])
    assert.equal(ears.length, 1)
    const e = ears[0]
    for (const [k, [def]] of Object.entries(EAR)) assert.equal(e[k as keyof typeof EAR], def, k)
    assert.deepEqual(e.twitch_every, [5, 10])
    assert.deepEqual(e.spine, [[330, 300], [210, 40]])
    assert.deepEqual(EAR.hz[0], 5); assert.deepEqual(EAR.damp[0], 0.5); assert.deepEqual(EAR.drive[0], 4); assert.deepEqual(EAR.twitch[0], 7)
  })

  it('reads nothing where there is nothing, and skips kinds it does not know without a word', () => {
    assert.deepEqual(readParts({ canvas: CANVAS }), [])
    assert.deepEqual(readParts({ canvas: CANVAS, rig: {} }), [])
    const { ears, why } = read([{ kind: 'tail', id: 'b', center: [1, 2] }, { kind: 'x_tail' }, { kind: 'Ear', id: 'e' }, ear()])
    assert.equal(ears.length, 1); assert.deepEqual(why, [])
  })

  it('ignores fields it does not know: a writer\'s own marks and x- data', () => {
    const { ears, why } = read([ear({ note: 'ears', 'x-note': 'ears', 'x-layers': ['front_hair'], layers: ['front_hair'], whatever: { a: 1 } })])
    assert.equal(ears.length, 1); assert.deepEqual(why, [])
    assert.equal('note' in ears[0] || 'x-note' in ears[0], false)
  })

  it('a list that is no list, or longer than the limit, is not read at all', () => {
    for (const parts of [{ 0: ear() }, 'ear', 7, Array.from({ length: LIMITS.parts + 1 }, (_, i) => ear({ id: `e${i}` }))]) {
      const { ears, why } = read(parts)
      assert.deepEqual(ears, []); assert.equal(why.length, 1)
    }
    assert.equal(read(Array.from({ length: LIMITS.parts }, (_, i) => ({ kind: 'x', id: `e${i}` }))).why.length, 0)
  })

  it('drops an entry that is not valid, keeps the others and says why', () => {
    const bad: unknown[] = [
      null, [ear()], 'ear',
      ear({ id: undefined }), ear({ id: '1ear' }), ear({ id: 'ear-L' }), ear({ id: 'x'.repeat(65) }),
      ear({ spine: [[330, 300]] }), ear({ spine: Array.from({ length: LIMITS.partPoints + 1 }, (_, i) => [300, 300 - 10 * i]) }),
      ear({ spine: [[330, 300], [210, NaN]] }), ear({ spine: [[330, 300], [210, Infinity]] }), ear({ spine: [[330, 300], ['210', 40]] }),
      ear({ spine: [[330, 300], [210, 40, 5]] }), ear({ spine: [[330, 300], [210, -1100]] }), ear({ spine: [[330, 300], [332, 301]] }),
      ear({ spine: 'up' }), ear({ width: [0, 45] }), ear({ width: [120] }), ear({ width: [120, -1] }), ear({ width: [120, NaN] }),
      ear({ hz: '5' }), ear({ damp: NaN }), ear({ drive: Infinity }), ear({ twitch: [7] }), ear({ twitch_every: [5] }), ear({ twitch_every: [5, '10'] }),
    ]
    const { ears, why } = read([...bad, ear({ id: 'ok' })])
    assert.deepEqual(ears.map((e) => e.id), ['ok'])
    assert.equal(why.length, bad.length)
  })

  it('an id used twice: the first is played', () => {
    const { ears, why } = read([ear({ twitch: 3 }), ear({ twitch: 9 })])
    assert.deepEqual(ears.map((e) => e.twitch), [3]); assert.equal(why.length, 1)
  })

  it('brings numbers out of range into it; null is the default', () => {
    const [e] = read([ear({ hz: 100, damp: -1, drive: 1e9, max_angle: 90, hang: 2, twitch: -3, feather: 5, bend: 0, twitch_every: [0, 500], width: [5000, 1e9] })]).ears
    assert.deepEqual([e.hz, e.damp, e.drive, e.max_angle, e.hang, e.twitch, e.feather, e.bend], [20, 0, 20, 45, 1, 0, 2, 0.05])
    assert.deepEqual(e.twitch_every, [1, 120])
    assert.deepEqual(e.width, [1024, 1024])
    assert.deepEqual(read([ear({ twitch_every: [10, 5] })]).ears[0].twitch_every, [10, 10])
    assert.equal(read([ear({ hz: null })]).ears[0].hz, EAR.hz[0])
  })

  it('plays at most LIMITS.ears ears', () => {
    const { ears, why } = read(Array.from({ length: LIMITS.ears + 3 }, (_, i) => ear({ id: `e${i}` })))
    assert.equal(ears.length, LIMITS.ears); assert.equal(why.length, 3)
  })

  it('never throws, whatever the list holds (random trees)', () => {
    const rnd = seeded(7)
    const value = (d: number): unknown => {
      const r = rnd()
      if (d > 3 || r < 0.25) return [0, -1, 1e308, -1e308, NaN, Infinity, 3.5, 'ear', '', null, true, undefined][Math.floor(rnd() * 12)]
      if (r < 0.55) return Array.from({ length: Math.floor(rnd() * 6) }, () => value(d + 1))
      const o: Record<string, unknown> = {}
      for (const k of [...PART_FIELDS, '__proto__']) if (rnd() < 0.35) o[k] = k === 'kind' && rnd() < 0.8 ? ['ear', 'cheek', 'mass'][Math.floor(rnd() * 3)] : value(d + 1)
      return o
    }
    for (let n = 0; n < 4000; n++) {
      const got = readParts({ canvas: CANVAS, rig: { parts: value(0) } })
      for (const p of got) {
        const table = p.kind === 'ear' ? EAR : p.kind === 'cheek' ? CHEEK : MASS
        for (const k of Object.keys(table)) assert.ok(Number.isFinite((p as unknown as Record<string, number>)[k]))
        if (p.kind === 'ear') assert.ok(p.spine.length >= 2 && p.spine.length <= LIMITS.partPoints)
        const f = fieldOf(p)
        for (const [x, y] of [[0, 0], [512, 512], [400, 620], [-3000, 9000]]) { const w = f.at(x, y); assert.ok(w >= 0 && w <= 1, `${w}`) }
      }
    }
  })
})

describe('an ear\'s field', () => {
  const [e] = read([ear()]).ears
  const f = spineField(e)

  it('is 0 at the root, 1 along the tip, 0 past the width and its feather', () => {
    assert.equal(f.at(330, 300), 0)
    assert.equal(f.at(210, 40), 1)
    const mid = f.at(270, 170)
    assert.ok(Math.abs(mid - 0.5) < 1e-9, `${mid}`)  // halfway along: smoothstep(0.5)
    // across the spine at the tip: inside the width, inside the feather, past it
    const nx = 260 / Math.hypot(120, 260), ny = -120 / Math.hypot(120, 260)  // a unit normal to the spine
    assert.ok(f.at(210 + 40 * nx, 40 + 40 * ny) > 0.999)
    assert.ok(f.at(210 + 60 * nx, 40 + 60 * ny) > 0 && f.at(210 + 60 * nx, 40 + 60 * ny) < 1)
    assert.equal(f.at(210 + 95 * nx, 40 + 95 * ny), 0)
  })

  it('is 0 everywhere outside its box', () => {
    const [x0, y0, x1, y1] = f.box
    for (let y = -200; y < 700; y += 7) for (let x = -200; x < 900; x += 7) if (f.at(x, y) > 0) assert.ok(x >= x0 && x <= x1 && y >= y0 && y <= y1, `${x} ${y}`)
  })

  it('bend: the upper part at full weight, only the base bending', () => {
    const [b] = read([ear({ bend: 0.5 })]).ears
    assert.equal(spineField(b).at(240, 105), 1)  // three quarters along
    assert.ok(spineField(b).at(300, 235) < 1)    // a quarter along
  })

  it('no feather is a hard edge; a spine with a point twice is no trouble', () => {
    const [h] = read([ear({ feather: 0, spine: [[330, 300], [330, 300], [210, 40], [210, 40]] })]).ears
    const g = spineField(h)
    for (let y = 0; y < 400; y += 3) for (let x = 100; x < 500; x += 3) { const w = g.at(x, y); assert.ok(w >= 0 && w <= 1, `${x} ${y} ${w}`) }
  })
})

describe('reading cheeks and masses', () => {
  it('a cheek with only its required fields plays the tuned defaults', () => {
    const { got, why } = parts([cheek()])
    assert.deepEqual(why, [])
    const c = got[0] as Cheek
    for (const [k, [def]] of Object.entries(CHEEK)) assert.equal(c[k as keyof typeof CHEEK], def, k)
    assert.equal(c.reach, CHEEK_REACH * 90)
    assert.deepEqual([c.center, c.radius], [[400, 620], [90, 70]])
    assert.deepEqual([c.cuts, c.pins, c.mask, c.avoid], [[], [], null, []])
  })

  it('a mass with only its required fields plays the tuned defaults, its lobes left first', () => {
    const { got, why } = parts([feet()])
    assert.deepEqual(why, [])
    const m = got[0] as Mass
    for (const [k, [def]] of Object.entries(MASS)) assert.equal(m[k as keyof typeof MASS], def, k)
    assert.deepEqual(m.band, [...MASS_BAND])
    assert.deepEqual(m.pair, { hz: MASS_PAIR.hz[0], gain: MASS_PAIR.gain[0] })
    assert.deepEqual([m.head, m.breath, m.talk, m.max], [[0, 0, 0], 0, 0, 18])
    assert.deepEqual(m.lobes.map((l) => l.center[0]), [428, 596])
    // the defaults are the values the motion was tuned to
    assert.deepEqual([MASS.hz[0], MASS.damp[0], MASS.drive[0], MASS.side[0], MASS.lag[0], MASS.swing[0], MASS.squash[0]], [2, 0.3, 0.5, 1, 0.05, 0.12, 0.15])
  })

  it('brings numbers out of range into it; head, breath and talk by the canvas\'s longer side', () => {
    const c = parts([cheek({ core: 2, hz: 100, damp: 0, reach: 1e9, radius: [5000, 1e-180], inward: -1, press: 3, squish: null })]).got[0] as Cheek
    assert.deepEqual([c.core, c.hz, c.damp, c.reach, c.radius, c.inward, c.press, c.squish], [0.95, 20, 0.05, 1024, [1024, 1], 0, 1, CHEEK.squish[0]])  // a radius at least 1 px
    assert.deepEqual((parts([mass({ lobes: [{ center: [512, 900], radius: [1e-9, 3000] }] })]).got[0] as Mass).lobes[0].radius, [1, 1024])
    const canvas: [number, number] = [2048, 1024]
    const m = parts([mass({ hz: 100, band: [0, 9, 1], pair: { hz: 2, gain: 0 }, head: [1e9, -1, 5], breath: 1e9, talk: 1e9, max: 1e9, side: 9, lag: -1 })], canvas).got[0] as Mass
    assert.deepEqual([m.hz, m.band, m.pair, m.side, m.lag], [6, [0.2, 3, 1], { hz: 1, gain: 0.5 }, 1.5, 0])
    assert.deepEqual([m.head, m.breath, m.talk, m.max], [[2048 * MASS_SCALED.head, 0, 5], 2048 * MASS_SCALED.breath, 2048 * MASS_SCALED.talk, 2048])
    assert.deepEqual((parts([mass({ pair: { gain: 0.6 } })]).got[0] as Mass).pair, { hz: MASS_PAIR.hz[0], gain: 0.6 })
  })

  it('drops an entry that is not valid, keeps the others and says why', () => {
    const lobe = { center: [512, 900], radius: [100, 70] }
    const bad: unknown[] = [
      cheek({ center: undefined }), cheek({ center: [400, 5000] }), cheek({ radius: [0, 70] }), cheek({ radius: [90] }), cheek({ reach: 0 }),
      cheek({ reach: '3' }), cheek({ core: NaN }), cheek({ id: 'cheek-L' }),
      mass({ lobes: [] }), mass({ lobes: [lobe, lobe, lobe] }), mass({ lobes: [{ center: [512, 900] }] }), mass({ lobes: [{ ...lobe, center: [512, -3000] }] }),
      mass({ lobes: [null] }), mass({ lobes: 'two' }), mass({ max: undefined }), mass({ max: 0 }), mass({ band: [1, 2] }), mass({ band: '1' }),
      mass({ pair: 'x' }), mass({ pair: [0.9, 0.9] }), mass({ pair: { hz: 'a' } }), mass({ head: [1, 2] }), mass({ breath: 'a' }), mass({ talk: NaN }), mass({ swing: Infinity }),
    ]
    const { got, why } = parts([...bad, cheek({ id: 'ok' }), mass({ id: 'ok2' })])
    assert.deepEqual(got.map((p) => p.id), ['ok', 'ok2'])
    assert.equal(why.length, bad.length)
  })

  it('an id is unique across the kinds: the first is played', () => {
    const { got, why } = parts([ear({ id: 'a' }), cheek({ id: 'a' }), mass({ id: 'a' }), cheek({ id: 'b' })])
    assert.deepEqual(got.map((p) => [p.kind, p.id]), [['ear', 'a'], ['cheek', 'b']]); assert.equal(why.length, 2)
  })

  it('plays at most LIMITS.cheeks cheeks and LIMITS.masses masses', () => {
    const { got, why } = parts([...Array.from({ length: LIMITS.cheeks + 1 }, (_, i) => cheek({ id: `c${i}` })), ...Array.from({ length: LIMITS.masses + 2 }, (_, i) => mass({ id: `m${i}` }))])
    assert.deepEqual([got.filter((p) => p.kind === 'cheek').length, got.filter((p) => p.kind === 'mass').length, why.length], [LIMITS.cheeks, LIMITS.masses, 3])
  })
})

describe('the shared blocks', () => {
  const one = (o: Record<string, unknown>, make = cheek) => parts([make(o)])

  it('reads cuts: an axis and two different numbers, at most LIMITS.cuts', () => {
    const c = one({ cuts: [{ axis: 'y', from: 560, to: 590 }, { axis: 'x', from: 5000, to: -9000 }] }).got[0]
    assert.deepEqual(c.cuts, [{ axis: 'y', from: 560, to: 590 }, { axis: 'x', from: 5000, to: -9000 }])  // as given: a cut far off is a gentle one
    for (const cuts of [[{ axis: 'z', from: 1, to: 2 }], [{ axis: 'x', from: 1, to: 1 }], [{ axis: 'x', from: 1 }], 'y', [null],
      Array.from({ length: LIMITS.cuts + 1 }, () => ({ axis: 'x', from: 0, to: 1 }))]) assert.equal(one({ cuts }).why.length, 1, JSON.stringify(cuts))
  })

  it('reads pins: a line of 2 to 16 points on the canvas, 0 <= near < far, at most LIMITS.pins', () => {
    const c = one({ pins: [{ line: [[300, 500], [320, 700]], near: 10, far: 40 }, { line: [[0, 0], [1024, 0]], near: 0, far: 4096 }] }).got[0]
    assert.deepEqual(c.pins, [{ line: [[300, 500], [320, 700]], near: 10, far: 40 }, { line: [[0, 0], [1024, 0]], near: 0, far: 4096 }])
    const pin = { line: [[300, 500], [320, 700]], near: 10, far: 40 }
    for (const pins of [[{ ...pin, line: [[300, 500]] }], [{ ...pin, line: Array.from({ length: 17 }, (_, i) => [300, 400 + i]) }], [{ ...pin, near: -1 }],
      [{ ...pin, far: 10 }], [{ ...pin, line: [[300, 500], [320, 9000]] }], [{ ...pin, near: '1' }], Array.from({ length: LIMITS.pins + 1 }, () => pin)]) {
      assert.equal(one({ pins }).why.length, 1, JSON.stringify(pins).slice(0, 80))
    }
  })

  it('reads a mask only when its size, length and alphabet are right; its step within 2-64', () => {
    const m = one({ mask: mask(3, 2, (i, j) => 10 * i + j) }).got[0].mask!
    assert.deepEqual([m.w, m.h, m.step, [...m.data]], [3, 2, 8, [0, 10, 20, 1, 11, 21]])
    assert.equal(one({ mask: mask(3, 2, () => 0, { step: 1 }) }).got[0].mask!.step, 2)
    assert.equal(one({ mask: mask(3, 2, () => 0, { step: 100 }) }).got[0].mask!.step, 64)
    const good = mask(2, 1, () => 255)  // 2 bytes: '//8='
    const bads = [
      { ...good, data: good.data.replace(/=+$/, '') },  // padding left out
      { ...good, data: '//8' + '-' },                    // not the alphabet
      { ...good, data: '/w==' },                         // one byte, padded to the right length
      { ...good, size: [0, 1] }, { ...good, size: [1.5, 1] }, { ...good, size: [2] },
      mask(LIMITS.maskCells + 1, 1, () => 0), { ...good, origin: [5000, 0] }, { ...good, step: 'x' }, { ...good, data: 7 }, 'mask',
    ]
    for (const b of bads) assert.equal(one({ mask: b }).why.length, 1, JSON.stringify(b).slice(0, 60))
  })

  it('reads at most LIMITS.maskBytes of masks in all', () => {
    const full = mask(LIMITS.maskCells, 1, () => 255)
    const n = LIMITS.maskBytes / LIMITS.maskCells
    const { got, why } = parts([...Array.from({ length: n }, (_, i) => cheek({ id: `c${i}`, mask: full })).slice(0, LIMITS.cheeks), ear({ mask: full }), mass({ mask: mask(1, 1, () => 1) })])
    assert.equal(n, LIMITS.cheeks)  // four whole masks fill it
    assert.deepEqual(got.map((p) => p.id), ['c0', 'c1', 'c2', 'c3']); assert.equal(why.length, 2)
  })

  it('reads avoid: layer groups, each once', () => {
    assert.deepEqual(one({ avoid: ['hair_front', 'hair_front', 'hair_side'] }).got[0].avoid, ['hair_front', 'hair_side'])
    for (const avoid of [['hair'], 'hair_front', [1], [...GROUPS, 'head']]) assert.equal(one({ avoid }).why.length, 1, JSON.stringify(avoid))
  })

  it('needs: a part that needs a field this player does not know is skipped without a word; one it knows is played', () => {
    assert.equal(one({ needs: ['mask', 'cuts', 'center'] }).got.length, 1)
    for (const make of [ear, cheek, mass]) {
      const { got, why } = parts([make({ needs: ['mask', 'x_lean'] }), make({ id: 'z', needs: ['x-unknown-7'], spine: 'bad', center: 'bad', lobes: 'bad' })])
      assert.deepEqual([got.length, why.length], [0, 0])
    }
    for (const needs of ['mask', [1], Array.from({ length: LIMITS.needs + 1 }, () => 'mask')]) assert.equal(one({ needs }).why.length, 1)
  })

  it('needs: a field belonging only to another kind is skipped without a word', () => {
    assert.deepEqual(parts([cheek({ needs: ['bend'] }), ear({ needs: ['squish'] }), mass({ needs: ['center'] })]), { got: [], why: [] })
  })
})

describe('the fields', () => {
  it('a mask: bilinear between its points, its edge outside it', () => {
    const m = one1(mask(3, 2, (i, j) => (i === 2 ? 255 : 0) + (j ? 0 : 0), { origin: [100, 100], step: 10 })).mask!
    assert.equal(maskAt(m, 100, 100), 0)
    assert.equal(maskAt(m, 120, 110), 1)
    assert.ok(Math.abs(maskAt(m, 115, 105) - 0.5) < 1e-9)
    assert.equal(maskAt(m, 500, 105), 1)    // right of it: its right edge
    assert.equal(maskAt(m, -500, -500), 0)  // up and left: its corner
    const dot = one1(mask(1, 1, () => 51)).mask!
    assert.ok(Math.abs(maskAt(dot, 0, 0) - 0.2) < 1e-9 && Math.abs(maskAt(dot, 900, -900) - 0.2) < 1e-9)
  })

  it('cuts rise from 0 at `from` to 1 at `to`; pins are 0 near their line, 1 past far', () => {
    const s = one1(null, { cuts: [{ axis: 'y', from: 560, to: 590 }, { axis: 'x', from: 480, to: 450 }], pins: [{ line: [[300, 400], [300, 800]], near: 10, far: 30 }] })
    assert.equal(sharedAt(s, 400, 559), 0)
    assert.equal(sharedAt(s, 400, 600), 1)
    assert.ok(Math.abs(sharedAt(s, 400, 575) - 0.5) < 1e-9)
    assert.equal(sharedAt(s, 481, 600), 0)   // the second cut runs the other way: 0 past 480
    assert.ok(Math.abs(sharedAt(s, 465, 600) - 0.5) < 1e-9)
    assert.equal(sharedAt(s, 305, 600), 0)   // within near of the pin
    assert.ok(Math.abs(sharedAt(s, 320, 600) - 0.5) < 1e-9)
    assert.equal(sharedAt(s, 340, 600), 1)
  })

  it('a cheek: full within its core, 0 at its ellipse, times the blocks; the dent\'s reach too', () => {
    const c = parts([cheek()]).got[0] as Cheek, f = cheekField(c)
    assert.equal(f.at(400, 620), 1)
    assert.equal(f.at(400 + 0.4 * 90, 620), 1)
    assert.equal(f.at(490, 620), 0)
    assert.ok(f.at(400 + 0.7 * 90, 620) > 0 && f.at(400 + 0.7 * 90, 620) < 1)
    assert.equal(f.env(400 + 0.7 * 90, 620), 1)
    assert.deepEqual(f.box, [310, 550, 490, 690])
    const cut = cheekField(parts([cheek({ cuts: [{ axis: 'y', from: 600, to: 610 }] })]).got[0] as Cheek)
    assert.equal(cut.at(400, 595), 0); assert.equal(cut.at(400, 620), 1); assert.equal(cut.env(400, 595), 0)
  })

  it('a lobe: 1 inside, falling off over its band, longest up, between up and across by the angle', () => {
    const l = { center: [500, 500] as [number, number], radius: [100, 50] as [number, number] }, band: [number, number, number] = [1.2, 0.9, 0.6]
    assert.equal(lobeAt(l, band, 500, 500), 1)
    assert.equal(lobeAt(l, band, 600, 500), 1)
    assert.equal(lobeAt(l, band, 500, 500 - 50 * 2.2), 0)                                      // up: 1 + 1.2 radii
    assert.ok(Math.abs(lobeAt(l, band, 500, 500 - 50 * 1.6) - 0.5) < 1e-9)                     // halfway up the band
    assert.ok(Math.abs(lobeAt(l, band, 500 + 100 * 1.45, 500) - 0.5) < 1e-9)                   // halfway across
    assert.ok(Math.abs(lobeAt(l, band, 500, 500 + 50 * 1.3) - 0.5) < 1e-9)                     // halfway down
    // at 45 degrees up: the band is side + (up - side) / 2 = 1.05, halfway at d = 1.525
    const q = 1.525 / Math.SQRT2
    assert.ok(Math.abs(lobeAt(l, band, 500 + 100 * q, 500 - 50 * q) - 0.5) < 1e-9)
    const at: [number, number] = [0, 0]; lobeAt(l, band, 550, 525, at); assert.deepEqual(at, [0.5, 0.5])
  })

  it('a mass: its lobes joined smoothly, 0 outside its box, times the blocks', () => {
    const m = parts([feet()]).got[0] as Mass, f = massField(m)
    const a = lobeAt(m.lobes[0], m.band, 512, 930), b = lobeAt(m.lobes[1], m.band, 512, 930)
    assert.ok(a > 0 && a < 1 && b > 0 && b < 1)
    assert.ok(Math.abs(f.at(512, 930) - (1 - (1 - a) * (1 - b))) < 1e-12)
    const [x0, y0, x1, y1] = f.box
    for (let y = 500; y < 1100; y += 9) for (let x = 200; x < 900; x += 9) if (f.at(x, y) > 0) assert.ok(x >= x0 && x <= x1 && y >= y0 && y <= y1, `${x} ${y}`)
    const one = massField(parts([mass()]).got[0] as Mass)
    const pinned = massField(parts([mass({ pins: [{ line: [[300, 880], [700, 880]], near: 0, far: 60 }] })]).got[0] as Mass)
    assert.equal(pinned.at(512, 880), 0); assert.equal(pinned.at(512, 940), 1)
    assert.equal(pinned.cost, one.cost + 1)
  })

  it('an ear with blocks: its band times them; without, as before', () => {
    const [plain] = read([ear()]).ears
    const masked = read([ear({ mask: mask(1, 1, () => 0), cuts: [{ axis: 'y', from: 0, to: 1 }] })]).ears[0]
    assert.equal(spineField(masked).at(210, 40), 0)
    assert.equal(spineField(plain).at(210, 40), 1)
    const half = read([ear({ mask: mask(1, 1, () => 51) })]).ears[0]
    assert.ok(Math.abs(spineField(half).at(270, 170) - 0.5 * 0.2) < 1e-9)
    assert.equal(spineField(read([ear({ pins: [{ line: [[0, 0], [10, 0], [20, 0]], near: 0, far: 1 }] })]).ears[0]).cost, spineField(plain).cost + 2)
  })
})

/** the shared blocks read from a cheek: its mask (`m`) or the blocks in `o` */
function one1(m: unknown, o: Record<string, unknown> = {}): Part {
  const { got, why } = parts([cheek(m ? { mask: m, ...o } : o)])
  assert.deepEqual(why, [])
  return got[0]
}

describe('the load\'s budget', () => {
  const one = (o: Record<string, unknown> = {}) => { const [e] = read([ear(o)]).ears; return { id: e.id, field: spineField(e) } }
  it('keeps real ears, counting the lattice points their boxes hold', () => {
    const p = one()
    const kept = withinBudget([p], [{ x: 0, y: 0, w: 1024, h: 1024 }], 8)
    assert.equal(kept.length, 1)
  })
  it('drops what would weigh more than LIMITS allow', () => {
    const big = one({ width: [1024, 1024], spine: Array.from({ length: 16 }, (_, i) => [512, 1000 - 60 * i]) })
    const layers = Array.from({ length: 40 }, () => ({ x: 0, y: 0, w: 1024, h: 1024 }))
    const why: string[] = []
    assert.equal(withinBudget([big, { ...big, id: 'b' }], layers, 6, (w) => why.push(w)).length, 0)
    assert.equal(why.length, 2)
  })
})

/** a run of `seconds` at `fps`, sub-stepped at 120 Hz as the Puppet does: the left ear's angle each frame */
function play(e: Ear[], root: (t: number) => [number, number], seconds: number, { fps = 60, gain = (_t: number) => 1, seed = 1, roll = 0 } = {}) {
  const rig = new SoftRig(e, 512, 0, seeded(seed)), th: number[][] = e.map(() => [])
  let time = 0
  const dt = 1 / fps, steps = Math.max(1, Math.ceil(dt / (1 / 120)))
  for (let f = 0; f < seconds * fps; f++) {
    time += dt
    const g = gain(time)
    rig.frame(time, g)
    for (let i = 0; i < steps; i++) {
      const t = time - dt + (i + 1) * (dt / steps)
      for (const R of rig.runs) rig.step(R, { dt: dt / steps, time: t, gain: g, root: root(t), roll })
      rig.settle()
    }
    rig.runs.forEach((R, k) => th[k].push(R.theta))
  }
  return { rig, th }
}
const still = (): [number, number] => [330, 300]
/** the head shifted 40 px sideways over 0.25 s at 1 s, eased */
const jerk = (t: number): [number, number] => [330 + (t < 1 ? 0 : t < 1.25 ? 40 * (0.5 - 0.5 * Math.cos((Math.PI * (t - 1)) / 0.25)) : 40), 300]

describe('an ear\'s spring and twitches', () => {
  const quiet = read([ear({ twitch: 0 })]).ears
  const twitchy = read([ear()]).ears

  it('stays at exactly 0 while nothing moves it', () => {
    const { th, rig } = play(quiet, still, 4)
    assert.ok(th[0].every((a) => a === 0)); assert.ok(rig.still)
  })

  it('is thrown by the head, stays within its limit and comes back to exactly 0', () => {
    const { th } = play(quiet, jerk, 5)
    const peak = Math.max(...th[0].map(Math.abs))
    assert.ok(peak > 0.005, `${peak}`)
    assert.ok(peak <= (12 * Math.PI) / 180 + 1e-12)
    assert.equal(th[0][th[0].length - 1], 0)
  })

  it('does nothing at tuning.parts 0, and is at rest at once when it goes to 0 mid-swing', () => {
    assert.ok(play(twitchy, jerk, 8, { gain: () => 0 }).th[0].every((a) => a === 0))
    const { th } = play(quiet, jerk, 6, { gain: (t) => (t < 1.3 ? 1 : 0) })
    const f = Math.round(1.3 * 60)
    assert.notEqual(th[0][f - 2], 0)
    assert.ok(th[0].slice(f).every((a) => a === 0))
  })

  it('a hanging ear hangs as far as tuning.parts says: not at all at 0', () => {
    const lop = read([ear({ hang: 1, twitch: 0 })]).ears
    assert.ok(play(lop, still, 2, { gain: () => 0, roll: 0.2 }).th[0].every((a) => a === 0))
    const hung = play(lop, still, 2, { roll: 0.2 }).th[0]
    assert.ok(Math.abs(hung[hung.length - 1] + 0.2) < 1e-3, `${hung[hung.length - 1]}`)  // keeps hanging: turned back by the roll
  })

  it('a slow hanging ear settles to a tiny roll without snapping to 0, and dt 0 leaves state untouched', () => {
    const slow = read([ear({ hz: 0.5, hang: 1, twitch: 0 })]).ears
    const tiny = play(slow, still, 6, { roll: 0.005 }).th[0]
    assert.ok(Math.abs(tiny[tiny.length - 1] + 0.005) < 5e-4, `${tiny[tiny.length - 1]}`)
    const rig = new SoftRig(twitchy, 512, 0, seeded(1)), R = rig.turns[0]
    rig.twitches.pending.push({ t: 0, R, deg: 7 })
    rig.step(R, { dt: 0, time: 1, gain: 1, root: [400, 300], roll: 0.2 })
    assert.deepEqual([R.theta, R.omega, R.started, R.pulses.length, rig.twitches.pending.length], [0, 0, false, 0, 1])
  })

  it('a stiff, heavily damped spring settles too (20 Hz, damping 2, at 120 Hz sub-steps)', () => {
    const stiff = read([ear({ hz: 20, damp: 2, twitch: 0 })]).ears
    const nudge = (t: number): [number, number] => (t < 0.5 ? [330, 300] : [331, 300])
    const { th } = play(stiff, nudge, 4)
    assert.ok(th[0].every(Number.isFinite))
    assert.ok(Math.max(...th[0].map(Math.abs)) < (12 * Math.PI) / 180, 'never pinned at its limit')
    assert.equal(th[0][th[0].length - 1], 0)
    const loose = read([ear({ hz: 0.5, damp: 0, twitch: 0, drive: 20 })]).ears
    assert.ok(play(loose, jerk, 6).th[0].every(Number.isFinite))
  })

  it('never draws on Math.random, which the idle motion\'s blinks and glances come from', () => {
    const real = Math.random
    Math.random = () => { throw new Error('Math.random') }
    try {
      const rig = new SoftRig(twitchy, 512, 0)
      for (let t = 0; t < 30; t += 1 / 60) { rig.frame(t, 1); for (const R of rig.runs) rig.step(R, { dt: 1 / 60, time: t, gain: 1, root: still(), roll: 0 }); rig.settle() }
    } finally { Math.random = real }
  })

  it('throws about as far at 30 and 60 frames a second', () => {
    const a = Math.max(...play(quiet, jerk, 3).th[0].map(Math.abs)), b = Math.max(...play(quiet, jerk, 3, { fps: 30 }).th[0].map(Math.abs))
    assert.ok(Math.abs(a - b) < 0.15 * a, `${a} ${b}`)
  })

  it('twitches outward every 5-10 s, the first 2-6 s in, easing in and back', () => {
    const { rig, th } = play(twitchy, still, 40)
    const a = th[0], starts: number[] = []
    for (let f = 1; f < a.length; f++) if (a[f] !== 0 && a[f - 1] === 0) starts.push((f + 1) / 60)
    assert.ok(starts.length >= 3, `${starts}`)
    assert.ok(starts[0] >= 2 && starts[0] <= 6 + 1 / 60, `${starts[0]}`)
    for (let k = 1; k < starts.length; k++) { const d = starts[k] - starts[k - 1]; assert.ok(d >= 5 - 0.02 && d <= 10 + 0.1, `${d}`) }
    // the left ear's tip is left of the head's centre: outward turns it toward -x, a negative angle for this spine
    const f0 = Math.round(starts[0] * 60) - 1, peak = Math.min(...a.slice(f0, f0 + 20))
    assert.ok(peak < 0)
    const deg = (-peak * 180) / Math.PI
    assert.ok(deg > 7 * 0.8 * 0.9 && deg < 7 * 1.2 * 1.05, `${deg}`)
    // eases in: a small first frame, the top two or three frames later; back within 1 px of the tip by 0.35 s
    assert.ok(Math.abs(a[f0]) < 0.2 * -peak, `${a[f0]} ${peak}`)
    const top = a.slice(f0, f0 + 20).indexOf(peak)
    assert.ok(top >= 2 && top <= 6, `${top}`)
    const reach = rig.runs[0].reach
    assert.ok(Math.abs(a[f0 + Math.round(0.35 * 60)]) * reach < 1, `${a[f0 + 21] * reach}`)
    assert.ok(TWITCH_PUSH > 0)
  })

  it('the same seed twitches the same way; another does not', () => {
    const a = play(twitchy, still, 20, { seed: 3 }).th[0], b = play(twitchy, still, 20, { seed: 3 }).th[0], c = play(twitchy, still, 20, { seed: 4 }).th[0]
    assert.deepEqual(a, b); assert.notDeepEqual(a, c)
  })

  it('two ears: sometimes both, the second a little later', () => {
    const two = read([ear(), ear({ id: 'ear_R', spine: [[694, 300], [814, 40]] })]).ears
    const { th } = play(two, still, 400, { seed: 5 })
    let both = 0, one = 0
    for (let f = 1; f < th[0].length; f++) {
      const s0 = th[0][f] !== 0 && th[0][f - 1] === 0, s1 = th[1][f] !== 0 && th[1][f - 1] === 0
      if (!s0 && !s1) continue
      const near = (k: number) => th[k].slice(Math.max(0, f - 8), f + 8).some((v, i, arr) => i > 0 && v !== 0 && arr[i - 1] === 0)
      if (near(0) && near(1)) both++; else one++
    }
    assert.ok(both > 0 && one > 0, `${both} ${one}`)
  })

  it('a root that is no number puts the ear at rest, not NaN', () => {
    const { th } = play(quiet, (t) => (t > 1 && t < 1.1 ? [NaN, 300] : jerk(t)), 3)
    assert.ok(th[0].every(Number.isFinite))
  })

  it('carries its motion over to the same character loaded again, a twitch on its way too', () => {
    const { rig } = play(quiet, jerk, 1.3)
    const again = new SoftRig(quiet, 512, 1.3, seeded(1))
    again.carry(rig)
    assert.equal(again.runs[0].theta, rig.runs[0].theta); assert.notEqual(again.runs[0].theta, 0)
    // an edit that moved the root: the angle goes on, the root's motion starts again there (not taken for a fling)
    const moved = read([ear({ twitch: 0, spine: [[360, 320], [240, 60]] })]).ears
    const c = new SoftRig(moved, 512, 1.3, seeded(1))
    c.carry(rig)
    assert.equal(c.runs[0].theta, rig.runs[0].theta); assert.equal(c.runs[0].started, false)
    for (let i = 0; i < 4; i++) c.step(c.runs[0], { dt: 1 / 120, time: 1.3 + i / 120, gain: 1, root: [400, 330], roll: 0 })
    assert.ok(Math.abs(c.runs[0].theta) < Math.abs(rig.runs[0].theta) + 0.01, `${c.runs[0].theta} ${rig.runs[0].theta}`)
    const two = read([ear(), ear({ id: 'ear_R', spine: [[694, 300], [814, 40]] })]).ears
    const a = new SoftRig(two, 512, 0, seeded(5))
    a.twitches.pending.push({ t: 9, R: a.runs[1], deg: 7 })
    const b = new SoftRig(two, 512, 0, seeded(5))
    b.carry(a)
    assert.equal(b.twitches.pending.length, 1)
    assert.equal(b.twitches.pending[0].R, b.runs[1])
  })
})

/** a run of `seconds` at `fps` of a mass (or a cheek), sub-stepped at 120 Hz as the Puppet does: its shown offsets each frame */
function sway(def: Part, root: (t: number) => [number, number], seconds: number,
  { fps = 60, gain = (_t: number) => 1, mouth = (_t: number) => 0, breath = (_t: number) => 0 } = {}) {
  const rig = new SoftRig([def], 512, 0, seeded(1)), R = rig.shifts[0], shown: number[][] = []
  let time = 0
  const dt = 1 / fps, steps = Math.max(1, Math.ceil(dt / (1 / 120)))
  for (let f = 0; f < seconds * fps; f++) {
    time += dt
    for (let i = 0; i < steps; i++) {
      const t = time - dt + (i + 1) * (dt / steps)
      rig.stepShift(R, { dt: dt / steps, time: t, gain: gain(t), root: root(t), roll: 0, mouth: mouth(t), breath: breath(t) })
    }
    shown.push([...R.shown])
  }
  return { rig, R, shown }
}
const belly = (o: Record<string, unknown> = {}) => parts([mass(o)]).got[0] as Mass
const twoFeet = (o: Record<string, unknown> = {}) => parts([feet(o)]).got[0] as Mass
const middle: [number, number] = [512, 900]
const calm = (): [number, number] => middle
/** the body dropped 30 px and back over 0.3 s at 1 s, eased */
const hop = (t: number): [number, number] => [512, 900 + (t < 1 || t > 1.3 ? 0 : 30 * Math.sin((Math.PI * (t - 1)) / 0.3))]
const peak = (shown: number[][], k: number) => Math.max(...shown.map((v) => Math.abs(v[k])))

describe('a mass\'s springs', () => {
  it('stays at exactly 0 while nothing moves it; its middle is the mean of its lobes\' centres', () => {
    const { R, shown } = sway(twoFeet(), calm, 3)
    assert.deepEqual(R.anchor, [512, 930])
    assert.ok(shown.every((v) => v.every((x) => x === 0)))
  })

  it('is thrown by the body, within its soft limit, and comes back to exactly 0', () => {
    const m = belly(), { rig, shown } = sway(m, hop, 6)
    assert.ok(peak(shown, 1) > 2, `${peak(shown, 1)}`)
    assert.ok(shown.every((v) => v.every((x) => Math.abs(x) < m.max)))
    assert.ok(shown.at(-1)!.every((x) => x === 0)); assert.equal(rig.still, true)
  })

  it('the second lobe on its own spring, its gain inside the soft limit', () => {
    const m = twoFeet({ max: 6 }), { R, shown } = sway(m, hop, 2)
    assert.ok(shown.some((v) => Math.abs(v[1] - v[3]) > 0.05))
    const { R: R2 } = sway(m, hop, 1.2)
    assert.ok(Math.abs(R2.shown[3] - m.max * Math.tanh((m.pair.gain * R2.x[3]) / m.max)) < 1e-12)
    assert.ok(Math.abs(R2.shown[1] - m.max * Math.tanh(R2.x[1] / m.max)) < 1e-12)
    assert.equal(R.lobes, 2)
    const one = sway(belly(), hop, 2)
    assert.ok(peak(one.shown, 1) > 2 && one.shown.every((v) => v[2] === 0 && v[3] === 0))
  })

  it('sideways it is thrown `side` as far, and trails the body by `lag`', () => {
    const across = (t: number): [number, number] => [512 + (t < 1 || t > 1.3 ? 0 : 30 * Math.sin((Math.PI * (t - 1)) / 0.3)), 900]
    // (a limit far off: the travel as the spring gives it)
    const a = peak(sway(belly({ max: 1000 }), across, 3).shown, 0), half = peak(sway(belly({ side: 0.5, lag: 0, max: 1000 }), across, 3).shown, 0)
    const noLag = peak(sway(belly({ lag: 0, max: 1000 }), across, 3).shown, 0)
    assert.ok(Math.abs(half / noLag - 0.5) < 1e-3, `${half} ${noLag}`)
    assert.ok(a !== noLag)
  })

  it('a breath lifts where it rests; the mouth opening pushes it down', () => {
    const m = belly({ breath: 4, talk: 0 }), { shown } = sway(m, calm, 6, { breath: () => 1 })
    assert.ok(Math.abs(shown.at(-1)![1] - m.max * Math.tanh(-4 / m.max)) < 0.01, `${shown.at(-1)![1]}`)
    const talk = sway(belly({ talk: 20 }), calm, 2, { mouth: (t) => (t > 1 ? Math.min(1, (t - 1) * 8) : 0) })
    assert.ok(Math.max(...talk.shown.map((v) => v[1])) > 0.5)
    assert.ok(sway(belly({ talk: 20 }), calm, 2, { mouth: () => 0.7 }).shown.every((v) => v.every((x) => x === 0)))  // held open: no push
  })

  it('does nothing at gain 0, and is at rest at once when the gain goes to 0 mid-sway; gain 2 throws it twice as far', () => {
    assert.ok(sway(belly(), hop, 3, { gain: () => 0 }).shown.every((v) => v.every((x) => x === 0)))
    const cut = sway(belly(), hop, 3, { gain: (t) => (t < 1.2 ? 1 : 0) })
    assert.ok(cut.shown[70].some((x) => x !== 0) && cut.shown.slice(71).every((v) => v.every((x) => x === 0)))
    const m = belly({ max: 1e6, lag: 0 }), one = sway(m, hop, 2), two = sway(m, hop, 2, { gain: () => 2 })  // (max: the canvas's side)
    assert.ok(Math.abs(peak(two.shown, 1) / peak(one.shown, 1) - 2) < 1e-3)
  })

  it('a place that is no number moves nothing; a spring that went wrong is at rest again', () => {
    const { R, rig } = sway(belly(), hop, 1.1)
    const before = [...R.x]
    rig.stepShift(R, { dt: 1 / 120, time: 2, gain: 1, root: [NaN, 900], roll: 0 })
    assert.deepEqual([...R.x], before)
    R.x[0] = Infinity
    rig.stepShift(R, { dt: 1 / 120, time: 2, gain: 1, root: middle, roll: 0 })
    assert.ok([...R.x, ...R.shown].every((v) => v === 0))
  })

  it('throws about as far at 30 and 60 frames a second', () => {
    const a = peak(sway(belly(), hop, 3).shown, 1), b = peak(sway(belly(), hop, 3, { fps: 30 }).shown, 1)
    assert.ok(Math.abs(a - b) / a < 0.12, `${a} ${b}`)
  })

  it('a lobe twice the size: its lengths and push twice, its frequency x 2^-0.3, shows twice the travel (the size a writer folds in)', () => {
    const s = 2, base = { max: 9, breath: 3, talk: 5, lag: 0.05, drive: 0.5, hz: 2 * s ** -0.3 }
    const big = { ...base, max: 9 * s, breath: 3 * s, talk: 5 * s, lag: 0.05 * s, drive: 0.5 * s }
    const opts = { mouth: (t: number) => Math.max(0, Math.sin(4 * t)), breath: (t: number) => 0.5 + 0.5 * Math.sin(1.3 * t) }
    const a = sway(belly(base), hop, 3, opts).shown, b = sway(belly(big), hop, 3, opts).shown
    for (let f = 0; f < a.length; f++) for (let k = 0; k < 4; k++) assert.ok(Math.abs(b[f][k] - s * a[f][k]) < 1e-9, `${f} ${k}`)
  })

  it('carries its motion over to the same character loaded again', () => {
    const m = belly(), { rig } = sway(m, hop, 1.15)
    const b = new SoftRig([m], 512, 0, seeded(2))
    b.carry(rig)
    assert.deepEqual([...b.shifts[0].x], [...rig.shifts[0].x]); assert.deepEqual(b.shifts[0].a, rig.shifts[0].a)
    const moved = new SoftRig([belly({ lobes: [{ center: [512, 920], radius: [100, 70] }] })], 512, 0)
    moved.carry(rig)
    assert.equal(moved.shifts[0].started, false)  // its middle moved: the speed starts again
  })
})

describe('a cheek\'s spring', () => {
  it('nothing moves it but a pointer: still as the head and body move', () => {
    const c = parts([cheek()]).got[0] as Cheek, { R, rig, shown } = sway(c, hop, 3)
    assert.deepEqual(R.anchor, [400, 620])
    assert.ok(shown.every((v) => v.every((x) => x === 0))); assert.equal(rig.still, true)
  })
  it('let go off rest, it springs back to exactly 0', () => {
    const c = parts([cheek()]).got[0] as Cheek, rig = new SoftRig([c], 512, 0), R = rig.shifts[0]
    R.x[0] = 8; R.x[1] = -4
    for (let i = 0; i < 6 * 120; i++) rig.stepShift(R, { dt: 1 / 120, time: i / 120, gain: 1, root: [400, 620], roll: 0 })
    assert.ok(R.x.every((v) => v === 0) || R.x.every((v) => Math.abs(v) < 1e-6), `${[...R.x]}`)
  })
})

describe('a cheek under a pointer', () => {
  const left = () => parts([cheek()]).got[0] as Cheek
  /** a cheek left of the face's middle (x 512), stepped at 120 Hz for `seconds`, `act` at each step's time first */
  const hold = (c: Cheek, seconds: number, act: (rig: SoftRig, R: ShiftRun, t: number) => void, gain = 1) => {
    const rig = new SoftRig([c], 512, 0, seeded(1), undefined, 512), R = rig.shifts[0], seen: { x: number[]; press: number; dent: number }[] = []
    for (let i = 0; i < seconds * 120; i++) {
      const t = (i + 1) / 120
      act(rig, R, t)
      rig.stepShift(R, { dt: 1 / 120, time: t, gain, root: R.anchor, roll: 0 })
      seen.push({ x: [R.shown[0], R.shown[1]], press: R.press, dent: R.shown[2] })
    }
    return { rig, R, seen }
  }

  it('a drag is softly capped at the reach, and toward the face\'s middle at `inward` of it', () => {
    const n: [number, number] = [1, 0]
    assert.ok(Math.abs(dragCap(-0.5, 0.2, n, 10, 0.4)[0] + 0.5) < 0.01)                       // small: about as it is
    const out = dragCap(-80, 0, n, 10, 0.4), inn = dragCap(80, 0, n, 10, 0.4), up = dragCap(0, -80, n, 10, 0.4)
    assert.ok(out[0] < -9.9 && out[0] > -10)
    assert.ok(inn[0] > 3.9 && inn[0] <= 4 + 1e-9, `${inn[0]}`)
    assert.ok(up[1] < -9.9 && up[1] > -10 && Math.abs(up[0]) < 1e-9)
    const none = dragCap(80, 0, [0, 0], 10, 0.4)  // no way toward the middle: as far every way
    assert.ok(Math.abs(none[0] - 10 * Math.tanh(8)) < 1e-9 && none[1] === 0)
    assert.deepEqual(dragCap(0, 0, n, 10, 0.4), [0, 0])
  })

  /** a lattice of `cell` px over [x0, x1] x [y0, y1], as a layer's mesh: its rest places and triangles */
  const lattice = (x0: number, y0: number, x1: number, y1: number, cell: number) => {
    const nx = Math.round((x1 - x0) / cell) + 1, ny = Math.round((y1 - y0) / cell) + 1, rest: number[] = [], tri: number[] = []
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) rest.push(x0 + i * cell, y0 + j * cell)
    for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) { const a = j * nx + i; tri.push(a, a + 1, a + nx, a + 1, a + nx + 1, a + nx) }
    return { rest: Float32Array.from(rest), tri: Uint32Array.from(tri) }
  }
  /** whether moving every vertex by u times its weight turns any triangle over */
  const folds = (m: ReturnType<typeof lattice>, w: Float32Array, u: [number, number]) => {
    const p = m.rest.map((v, k) => v + u[k % 2] * w[k >> 1])
    for (let t = 0; t < m.tri.length; t += 3) {
      const [a, b, c] = [m.tri[t], m.tri[t + 1], m.tri[t + 2]], area = (q: Float32Array) => (q[2 * b] - q[2 * a]) * (q[2 * c + 1] - q[2 * a + 1]) - (q[2 * b + 1] - q[2 * a + 1]) * (q[2 * c] - q[2 * a])
      if (Math.sign(area(p)) !== Math.sign(area(m.rest))) return true
    }
    return false
  }

  it('its pull stops short of where its mesh would fold: FOLD_SHARE of the meshes\' steepest slope', () => {
    const c = left(), f = cheekField(c), m = lattice(300, 540, 500, 700, 4), w = new Float32Array(m.rest.length / 2).map((_, k) => f.at(m.rest[2 * k], m.rest[2 * k + 1]))
    // full within 0.4 of the radius, smoothstep to 0 at it: the steepest slope about 1.5 over 0.6 of the smaller radius
    const cap = foldCap(meshSlope(m.rest, m.tri, w)), want = (FOLD_SHARE * 0.6 * 70) / 1.5
    assert.ok(Math.abs(cap - want) / want < 0.1, `${cap} ${want}`)
    for (const u of [[cap, 0], [0, -cap], [-0.7 * cap, 0.7 * cap]] as [number, number][]) assert.equal(folds(m, w, u), false)
    // a cut one px wide between lattice points: the mesh's own slope, a lattice cell, is what folds it, not the field's
    const cut = parts([cheek({ cuts: [{ axis: 'x', from: 400, to: 401 }], radius: [200, 200] })]).got[0] as Cheek, fc = cheekField(cut)
    const mc = lattice(200, 420, 600, 820, 8), wc = new Float32Array(mc.rest.length / 2).map((_, k) => fc.at(mc.rest[2 * k], mc.rest[2 * k + 1]))
    const capc = foldCap(meshSlope(mc.rest, mc.tri, wc))
    assert.ok(capc <= 8 * FOLD_SHARE + 1e-6, `${capc}`)
    assert.equal(folds(mc, wc, [-capc, 0]), false); assert.equal(folds(mc, wc, [-8.5, 0]), true)
    assert.equal(foldCap(0), Infinity)
    const R = new SoftRig([c], 512, 0, seeded(1), undefined, 512).shifts[0]
    assert.deepEqual(R.dir, [1, 0])
  })

  it('measured the way it is pulled: a pull that only stretches the mesh goes farther, and none folds it', () => {
    // cut across below an eye: the weight rises over a band going down, so a pull up closes the band and one down
    // stretches it
    const c = parts([cheek({ cuts: [{ axis: 'y', from: 600, to: 625 }] })]).got[0] as Cheek, f = cheekField(c)
    const m = lattice(300, 540, 500, 700, 4), w = new Float32Array(m.rest.length / 2).map((_, k) => f.at(m.rest[2 * k], m.rest[2 * k + 1]))
    const slopes = pullSlopes(m.rest, m.tri, w), R = { cap: foldCap(meshSlope(m.rest, m.tri, w)), caps: Float64Array.from(slopes, foldCap) }
    assert.equal(slopes.length, CAP_WAYS)
    // every way round, to the degree: the cap that way folds nothing, and is never less than the one cap every way
    let farther = 0
    for (let deg = 0; deg < 360; deg++) {
      const th = (deg * Math.PI) / 180, x = Math.cos(th), y = Math.sin(th), cap = capAlong(R, x, y)
      assert.ok(cap >= R.cap - 1e-9, `${deg}`)
      assert.equal(folds(m, w, [cap * x, cap * y]), false, `${deg} ${cap}`)
      if (cap > 1.4 * R.cap) farther++
    }
    assert.ok(farther > 90, `${farther}`)
    // up closes the band: about the cap every way, and the fold itself (FOLD_SHARE farther) does fold; down, much farther
    const up = capAlong(R, 0, -1), down = capAlong(R, 0, 1)
    assert.ok(up < 1.1 * R.cap, `${up} ${R.cap}`)
    assert.equal(folds(m, w, [0, (-1.05 * up) / FOLD_SHARE]), true)
    assert.ok(down > 1.5 * R.cap, `${down} ${R.cap}`)
    // no caps, or no way: the one cap
    assert.equal(capAlong({ cap: 7, caps: null }, 1, 0), 7)
    assert.equal(capAlong(R, 0, 0), R.cap)
  })

  it('a drag goes as far as the way it goes allows, past the cap every way where that only stretches', () => {
    const c = parts([cheek({ reach: 30 })]).got[0] as Cheek
    const caps = new Float64Array(CAP_WAYS).fill(25); caps[CAP_WAYS / 4] = 25; caps[(3 * CAP_WAYS) / 4] = 8  // up: 8
    const pull = (dx: number, dy: number, withCaps: boolean) => hold(c, 1.5, (rig, R2, t) => {
      if (Math.abs(t - 1 / 120) < 1e-9) { R2.cap = 8; R2.caps = withCaps ? caps : null; rig.touchDown(R2, [400, 620], [400, 620], t); rig.touchMove(dx, dy, t) }
    }).seen.at(-1)!.x
    const len = (v: number[]) => Math.hypot(v[0], v[1])
    assert.ok(len(pull(0, 500, false)) <= 8 + 1e-9)                       // the one cap: 8 every way
    assert.ok(len(pull(0, 500, true)) > 20 && len(pull(0, 500, true)) <= 25)  // down: to its own cap
    assert.ok(len(pull(0, -500, true)) <= 8 + 1e-9)                       // up: still 8
  })

  it('pressed, dragged and let go at press 1, squish 1, strength 2, no triangle turns over; at the defaults the dent is as before', () => {
    // a cheek cut below the eyes and at the face's middle, on a 12 px lattice, as a layer's mesh; the player's own work at
    // a press (cap from the meshes, the dent's bend there) as Puppet.touch does it
    const make = (o: Record<string, unknown>) => parts([cheek({ cuts: [{ axis: 'y', from: 560, to: 585 }, { axis: 'x', from: 490, to: 455 }], ...o })]).got[0] as Cheek
    const m = lattice(288, 528, 504, 708, 12), n = m.rest.length / 2
    const run = (c: Cheek, gain: number, held: boolean) => {
      let turned = 0, bit = 0
      for (const at of [[400, 620], [430, 595], [380, 660], [465, 630]] as [number, number][]) for (const drag of [[0, 0], [-40, 0], [40, 0], [0, -40], [0, 40]]) {
        const rig = new SoftRig([c], 512, 0, seeded(1), undefined, 512), R = rig.shifts[0], f = R.part.field
        const ii: number[] = [], dd: number[] = [], w = new Float32Array(n), env = new Float32Array(n)
        for (let k = 0; k < n; k++) { const v = f.at(m.rest[2 * k], m.rest[2 * k + 1]); if (v > 1e-3) { ii.push(k); vertexData(R, m.rest[2 * k], m.rest[2 * k + 1], v, dd); w[k] = v; env[k] = dd.at(-3)! } }
        R.cap = foldCap(meshSlope(m.rest, m.tri, w))
        const I = Int32Array.from(ii), D = Float32Array.from(dd)
        for (let s = 0; s < 240; s++) {
          const t = (s + 1) / 120
          if (s === 5) { rig.touchDown(R, at, at, t); if (held) R.dentNorm = dentNorm(m.rest, m.tri, env, at, DENT_R * Math.min(c.radius[0], c.radius[1])) }
          if (s > 20 && s < 80) rig.touchMove((drag[0] * (s - 20)) / 60, (drag[1] * (s - 20)) / 60, t)
          if (s === 90) rig.touchUp(t)
          rig.stepShift(R, { dt: 1 / 120, time: t, gain, root: R.anchor, roll: 0 })
          if (R.press !== 0 && Math.abs(R.shown[2] - Math.max(-DENT_MAX, Math.min(DENT_MAX, R.press * c.press * gain))) > 1e-12) bit++
          if (!held) R.shown[2] = R.press === 0 ? 0 : Math.max(-DENT_MAX, Math.min(DENT_MAX, R.press * c.press * gain))  // as before the hold
          const out = new Float32Array(2 * n)
          moveVertices(R, I, D, out, undefined, 1, 0)
          const p = m.rest.map((v, k) => v + out[k])
          for (let q = 0; q < m.tri.length; q += 3) {
            const [a, b, d] = [m.tri[q], m.tri[q + 1], m.tri[q + 2]]
            if ((p[2 * b] - p[2 * a]) * (p[2 * d + 1] - p[2 * a + 1]) - (p[2 * b + 1] - p[2 * a + 1]) * (p[2 * d] - p[2 * a]) <= 0) { turned++; break }
          }
        }
      }
      return { turned, bit }
    }
    const hard = make({ press: 1, squish: 1, inward: 1, reach: 500 })
    assert.equal(run(hard, 2, true).turned, 0)
    assert.ok(run(hard, 2, false).turned > 0, 'without the hold some do: the test sees a fold')
    const plain = run(make({}), 1, true)
    assert.deepEqual(plain, { turned: 0, bit: 0 })
  })

  it('whatever its spring does, the offset shown stays within the cap', () => {
    // a weak, hardly damped spring let go at speed, and a cheek carried into a smaller one
    const c = parts([cheek({ reach: 500, hz: 0.5, damp: 0.05, press: 0, squish: 0, radius: [90, 90] })]).got[0] as Cheek
    const { R, seen } = hold(c, 3, (rig, R2, t) => {
      if (Math.abs(t - 1 / 120) < 1e-9) { R2.cap = 22.96; rig.touchDown(R2, [400, 620], [400, 620], t); rig.touchMove(-500, 0, t) }
      if (Math.abs(t - 9 / 120) < 1e-9) rig.touchUp(t)
    })
    assert.ok(seen.every((v) => Math.hypot(v.x[0], v.x[1]) <= 22.96 + 1e-9))
    const b = new SoftRig([c], 512, 0, seeded(1), undefined, 512)
    b.shifts[0].cap = 5; R.x[0] = -40
    b.carry({ ...R, runs: [R], turns: [], shifts: [R], twitches: { next: 0, pending: [] }, touchT: { down: 0, up: 0, cancel: false }, held: null } as unknown as SoftRig, 0)
    assert.ok(Math.abs(b.shifts[0].shown[0] + 5) < 1e-9)
  })

  it('a hold that hears nothing for HOLD_LOST s lets go, as a lost pointerup would have', () => {
    const { rig } = hold(left(), HOLD_LOST + 1, (rig, R, t) => { if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t) })
    assert.deepEqual([rig.held, rig.touchT.cancel], [null, true])
    const kept = hold(left(), HOLD_LOST + 1, (rig, R, t) => { if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t); else if (rig.held) rig.touchMove(0, 0, t) })
    assert.notEqual(kept.rig.held, null)
  })

  it('a press dents it and pushes it a little in while held; let go, it springs back to exactly 0', () => {
    const c = left(), { rig, R, seen } = hold(c, 4, (rig, R, t) => {
      if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t)
      if (Math.abs(t - 1) < 1e-9) rig.touchUp(t)
    })
    const at = seen[110], reach = Math.min(c.reach, R.cap)
    assert.ok(Math.abs(at.x[0] - c.squish * reach) < 0.05, `${at.x[0]} ${c.squish * reach}`)
    assert.ok(Math.abs(at.press - 1) < 0.01 && Math.abs(at.dent - c.press) < 0.01)
    assert.ok(seen.every((v) => Math.abs(v.dent) <= DENT_MAX))
    assert.ok(seen.at(-1)!.x.every((v) => v === 0) && seen.at(-1)!.press === 0); assert.equal(rig.still, true)
    assert.equal(rig.held, null)
  })

  it('the quickest tap still dents it for MIN_PRESS', () => {
    const { seen } = hold(left(), 1, (rig, R, t) => { if (Math.abs(t - 0.1) < 1e-9) { rig.touchDown(R, [420, 630], [420, 630], t); rig.touchUp(t) } })
    assert.ok(Math.max(...seen.map((v) => v.press)) > 0.5)
    assert.ok(MIN_PRESS >= 0.05)
  })

  it('a drag past the slop pulls it after the pointer, within its reach; the dent lets go', () => {
    const c = left(), { R, seen } = hold(c, 2, (rig, R, t) => {
      if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t)
      if (t > 0.2) rig.touchMove(-60 * Math.min(1, (t - 0.2) * 4), 0)
    })
    const reach = Math.min(c.reach, R.cap)
    assert.equal(R.hold.moved, true)
    assert.ok(Math.abs(seen.at(-1)!.x[0] - dragCap(-60, 0, [1, 0], reach, c.inward)[0]) < 0.05)
    assert.ok(seen.every((v) => Math.abs(v.x[0]) < reach) && Math.abs(seen.at(-1)!.press) < 0.01)
  })

  it('a cancel lets go too; at strength 0 nothing is held and it is at rest at once', () => {
    const { rig } = hold(left(), 0.5, (rig, R, t) => { if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t); if (Math.abs(t - 0.3) < 1e-9) rig.touchUp(t, true) })
    assert.deepEqual([rig.held, rig.touchT.cancel], [null, true])
    const off = hold(left(), 0.5, (rig, R, t) => { if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t) }, 0)
    assert.equal(off.rig.held, null); assert.ok(off.seen.every((v) => v.x.every((x) => x === 0) && v.press === 0))
  })

  it('twice the strength reaches twice as far, never past the fold', () => {
    const c = parts([cheek({ reach: 5 })]).got[0] as Cheek
    const drag = (g: number) => hold(c, 2, (rig, R, t) => { if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t); if (t > 0.2) rig.touchMove(0, -6) }, g).seen.at(-1)!.x[1]
    assert.ok(Math.abs(drag(1) + 5 * Math.tanh(6 / 5)) < 0.02 && Math.abs(drag(2) + 10 * Math.tanh(6 / 10)) < 0.02, `${drag(1)} ${drag(2)}`)
    const big = parts([cheek({ reach: 500 })]).got[0] as Cheek
    const far = hold(big, 2, (rig, R2, t) => { if (Math.abs(t - 0.1) < 1e-9) { R2.cap = 12; rig.touchDown(R2, [420, 630], [420, 630], t) } if (t > 0.2) rig.touchMove(0, -500) }, 2).seen
    assert.ok(far.every((v) => Math.abs(v.x[1]) <= 12) && Math.abs(far.at(-1)!.x[1] + 12) < 1e-6)
  })

  it('the dent draws the skin round the press in toward it', () => {
    const c = left(), rig = new SoftRig([c], 512, 0, seeded(1), undefined, 512), R = rig.shifts[0]
    R.pressAt = [400, 620]; R.press = 1; R.shown.set([0, 0, 0.45, 0])
    const f = R.part.field, pts: [number, number][] = [[400, 620], [415, 620], [400, 605]], ii: number[] = [], dd: number[] = []
    pts.forEach(([x, y], k) => { ii.push(k); vertexData(R, x, y, f.at(x, y), dd) })
    const out = new Float32Array(6)
    moveVertices(R, Int32Array.from(ii), Float32Array.from(dd), out, undefined, 1, 0)
    assert.deepEqual([out[0], out[1]], [0, 0])
    assert.ok(out[2] < 0 && Math.abs(out[3]) < 1e-9)   // right of it: drawn left
    assert.ok(out[5] > 0 && Math.abs(out[4]) < 1e-9)   // above it: drawn down
  })

  it('carries its spring over to the same character loaded again; a hold lets go there', () => {
    const { rig } = hold(left(), 0.5, (rig, R, t) => { if (Math.abs(t - 0.1) < 1e-9) rig.touchDown(R, [420, 630], [420, 630], t) })
    const b = new SoftRig([left()], 512, 0, seeded(2), undefined, 512)
    b.carry(rig, 0.5)
    assert.deepEqual([...b.shifts[0].x], [...rig.shifts[0].x]); assert.equal(b.shifts[0].press, rig.shifts[0].press)
    assert.equal(b.held, null); assert.deepEqual(b.touchT, { down: rig.touchT.down, up: 0.5, cancel: false })
  })
})

describe('the touch reaction', () => {
  const k01 = [{ id: 'smile', label: 'Smile' }, { id: 'shy', label: 'Shy' }]
  it('finds its expression by id; shy also by the standard label, in any case and language', () => {
    assert.equal(reactionExpression(k01, 'shy'), 'shy')
    assert.equal(reactionExpression([{ id: 'x_mood_7', label: '\u5bb3\u7f9e' }], 'shy'), 'x_mood_7')
    assert.equal(reactionExpression([{ id: 'x_1', label: 'x', labels: { ja: '\u7167\u308c' } }], 'shy'), 'x_1')
    assert.equal(reactionExpression([{ id: 'x_2', label: ' SHY ' }], 'shy'), 'x_2')
    assert.equal(reactionExpression([{ id: 'x_3', label: 'Blush' }], 'shy'), null)
    assert.equal(reactionExpression(k01, 'angry'), null)
    assert.equal(reactionExpression(undefined, 'shy'), null)
  })

  it('comes in from the press, stays while held and `tap` s after, then goes; at once on a cancel or another expression', () => {
    const r = { weight: 0.8, tap: 1.2 }
    const run = (seconds: number, t: (time: number) => { down: number; up: number; cancel: boolean }, held: (time: number) => boolean, other = (_t: number) => false, react: typeof r | null = r) => {
      let w = 0
      const seen: number[] = []
      for (let i = 1; i <= seconds * 60; i++) { const time = i / 60; w = stepReaction(w, 1 / 60, time, t(time), held(time), react, other(time)); seen.push(w) }
      return seen
    }
    // a tap at 0.5 s
    const tap = run(3, (s) => ({ down: s >= 0.5 ? 0.5 : -Infinity, up: s >= 0.5 ? 0.5 : -Infinity, cancel: false }), () => false)
    assert.ok(tap[28] === 0 && tap[29] > 0)  // (the frame at 0.5 s is the first)
    assert.ok(Math.abs(tap[Math.round((0.5 + REACT_IN) * 60)] - 0.8) < 1e-9)
    assert.ok(tap[Math.round(1.6 * 60)] === 0.8 && tap[Math.round((1.7 + REACT_OUT * 0.8) * 60) + 1] === 0)
    // held from 0.5 s to 2 s
    const held = run(3, (s) => ({ down: 0.5, up: s >= 2 ? 2 : -Infinity, cancel: false }), (s) => s >= 0.5 && s < 2)
    assert.ok(held[Math.round(1.9 * 60)] === 0.8 && held[Math.round(3 * 60) - 1] === 0.8)
    const cancel = run(3, (s) => ({ down: 0.5, up: s >= 1 ? 1 : -Infinity, cancel: s >= 1 }), (s) => s >= 0.5 && s < 1)
    assert.equal(cancel[Math.round((1 + REACT_OUT) * 60) + 1], 0)
    const other = run(2, () => ({ down: 0.5, up: -Infinity, cancel: false }), (s) => s >= 0.5, (s) => s > 1)
    assert.ok(other[59] === 0.8 && other[Math.round((1 + REACT_OUT) * 60) + 1] === 0)
    assert.ok(run(1, () => ({ down: 0.1, up: -Infinity, cancel: false }), () => true, () => false, null).every((v) => v === 0))
  })
})

describe('the touch reaction by gesture', () => {
  const E = ['smile', 'shy', 'angry', 'sad', 'pout'].map((id) => ({ id }))
  const all = { expression: 'shy', weight: 0.8, tap: 1.2, poke: { expression: 'angry', from: 3 }, many: { expression: 'sad', from: 6 }, hold: { expression: 'pout', after: 0.8 }, gap: 2 }
  type Press = { phase: 'down' | 'up' | 'cancel'; t: number }
  /** the rules as written, on their own: which expression shows at `at` after `presses` (the cheeks' taken presses) */
  const expected = (r: typeof all, presses: Press[], at: number): string | null => {
    const pick = (n: number) => (r.many && n >= (r.many.from ?? 6) ? r.many.expression : r.poke && n >= (r.poke.from ?? 3) ? r.poke.expression : r.expression || null)
    const after = r.hold ? r.hold.after ?? 0.8 : Infinity
    let n = 0, up = -Infinity, down: number | null = null, shows: string | null = null
    for (const e of presses) {
      if (e.t > at) break
      if (e.phase === 'down') { n = e.t - up <= (r.gap ?? 2) ? n + 1 : 1; down = e.t; shows = pick(n) }
      else if (e.phase === 'up' && down !== null) { if (e.t - down >= after) shows = r.hold!.expression; up = e.t; down = null }
      else if (e.phase === 'cancel') { n = 0; up = -Infinity; down = null; shows = null }
    }
    if (down !== null) return at - down >= after ? r.hold!.expression : shows
    return at - up < r.tap ? shows : null
  }
  /** the player's side of it, as Puppet keeps it: the run counted at each press a cheek takes, the press's times as
   *  SoftRig keeps them, and at `at` the expression picked when the reaction is on */
  const played = (r: typeof all, presses: Press[], at: number): string | null => {
    const ids = reactionIds(E, r)!
    let n = 0, t = { down: -Infinity, up: -Infinity, cancel: false }, held = false
    for (const e of presses) {
      if (e.t > at) break
      if (e.phase === 'down') { n = reactionRun(n, t, e.t, ids.gap); t = { down: e.t, up: -Infinity, cancel: false }; held = true }
      else if (held) { t = { ...t, up: e.t, cancel: e.phase === 'cancel' }; held = false }
    }
    const id = reactionPick(ids, n, t, held, at)
    return id !== null && reactionOn(at, t, held, r, false) > 0 ? id : null
  }

  it('picks as the rules do: the run, poke from the 3rd press, many from the 6th, hold after 0.8 s; a cancel ends the run', () => {
    const rnd = seeded(11)
    let checked = 0
    for (let run = 0; run < 400; run++) {
      const presses: Press[] = []
      let t = rnd() * 0.5
      for (let k = 0; k < 2 + Math.floor(rnd() * 9); k++) {
        presses.push({ phase: 'down', t })
        t += rnd() < 0.3 ? 0.5 + rnd() * 1.2 : 0.05 + rnd() * 0.2
        presses.push({ phase: rnd() < 0.08 ? 'cancel' : 'up', t })
        t += rnd() < 0.2 ? 1.5 + rnd() * 2 : 0.1 + rnd() * 0.6
      }
      for (const r of [all, { ...all, expression: '' }, { ...all, poke: { expression: 'angry', from: 2 }, gap: 0.5 }, { expression: 'shy', weight: 0.8, tap: 1.2 }] as (typeof all)[]) {
        for (let at = 0; at < t + 2; at += 1 / 30) { assert.equal(played(r, presses, at), expected(r, presses, at), `${JSON.stringify(presses)} ${at}`); checked++ }
      }
    }
    assert.ok(checked > 100000)
    // three taps, a hold of 1 s, six pokes
    const taps = (k: number, every: number) => Array.from({ length: k }, (_, i) => [{ phase: 'down', t: i * every }, { phase: 'up', t: i * every + 0.1 }]).flat() as Press[]
    assert.deepEqual([0.05, 0.55, 1.05].map((at) => played(all, taps(3, 0.5), at)), ['shy', 'shy', 'angry'])
    const hold: Press[] = [{ phase: 'down', t: 0 }, { phase: 'up', t: 1 }]
    assert.deepEqual([0.5, 0.79, 0.81, 1.5, 2.21].map((at) => played(all, hold, at)), ['shy', 'shy', 'pout', 'pout', null])
    assert.deepEqual([0.05, 0.45, 0.85, 1.25, 1.65, 2.05].map((at) => played(all, taps(6, 0.4), at)), ['shy', 'shy', 'angry', 'angry', 'angry', 'sad'])
    // past the gap the run starts again
    assert.equal(played(all, [...taps(3, 0.5), { phase: 'down', t: 3.2 }], 3.25), 'shy')
  })

  it('reads its fields: numbers not valid at their defaults, an id the model does not have as if not given', () => {
    assert.deepEqual(reactionIds(E, { expression: 'shy', weight: 0.8, tap: 1.2 }), { tap: 'shy', pool: [], poke: null, many: null, hold: null, gap: REACT_GAP })
    for (const bad of [NaN, Infinity, -1, 0, 0.5, '3', null]) {
      const ids = reactionIds(E, { ...all, poke: { expression: 'angry', from: bad }, many: { expression: 'sad', from: bad }, hold: { expression: 'pout', after: bad }, gap: bad })!
      assert.deepEqual([ids.poke!.from, ids.many!.from, ids.gap], [REACT_POKE_FROM, REACT_MANY_FROM, typeof bad === 'number' && bad >= 0 && Number.isFinite(bad) ? bad : REACT_GAP], String(bad))
      assert.equal(ids.hold!.after, typeof bad === 'number' && bad > 0 && Number.isFinite(bad) ? bad : REACT_HOLD_AFTER)
    }
    assert.equal(reactionIds(E, { ...all, poke: { expression: 'angry', from: 2.2 } })!.poke!.from, 3)  // up to a whole press
    assert.equal(reactionIds(E, { ...all, poke: { expression: 'angry' } })!.poke!.from, REACT_POKE_FROM)
    // ids it does not have: many falls back to poke, poke to the tap's; '' shows nothing by the tap
    const ids = reactionIds(E, { ...all, expression: '', many: { expression: 'gone' }, hold: { expression: 'gone' }, poke: { expression: 'angry' } })!
    assert.deepEqual([ids.tap, ids.many, ids.hold, ids.poke?.id], [null, null, null, 'angry'])
    const t = { down: 0, up: 0.1, cancel: false }
    assert.deepEqual([1, 2, 3, 7].map((n) => reactionPick(ids, n, t, false, 0.2)), [null, null, 'angry', 'angry'])
    // the label lookup is the tap's 'shy' alone
    const labelled = [{ id: 'x_1', label: 'Shy' }, { id: 'angry' }]
    assert.deepEqual(reactionIds(labelled, { ...all, poke: { expression: 'shy' } })!.tap, 'x_1')
    assert.equal(reactionIds(labelled, { ...all, poke: { expression: 'shy' } })!.poke, null)
    assert.equal(reactionIds(E, null), null); assert.equal(reactionIds(E, 'shy'), null)
    assert.deepEqual(reactionIds(E, { ...all, poke: 'angry', many: [1], hold: { expression: 7 } }), { tap: 'shy', pool: [], poke: null, many: null, hold: null, gap: 2 })
  })

  it('a pool: each run draws its own, never the run before\'s while there is another; poke, many and hold over it', () => {
    // the pool as the model has it: ids it has (shy also by label), each once; '', others and what is no string left out
    const labelled = [{ id: 'x_1', label: 'Shy' }, ...E.filter((e) => e.id !== 'shy')]
    assert.deepEqual(reactionIds(labelled, { ...all, expressions: ['smile', 'gone', '', 'shy', 7, null, 'smile', 'angry'] })!.pool, ['smile', 'x_1', 'angry'])
    assert.deepEqual(reactionIds(E, { ...all, expressions: ['gone', ''] })!.pool, [])
    for (const bad of [undefined, null, 'smile', { 0: 'smile' }, 3]) assert.deepEqual(reactionIds(E, { ...all, expressions: bad })!.pool, [], String(bad))
    const long = [...Array(REACT_POOL_MAX).fill('gone'), 'smile']
    assert.deepEqual(reactionIds(E, { ...all, expressions: long })!.pool, [])  // the first REACT_POOL_MAX are read
    // the run's own in place of the tap's; poke, many and hold still over it
    const ids = reactionIds(E, { ...all, expressions: ['smile'] })!, t = { down: 0, up: 0.1, cancel: false }
    assert.deepEqual([1, 2, 3, 6].map((n) => reactionPick(ids, n, t, false, 0.2, 'smile')), ['smile', 'smile', 'angry', 'sad'])
    assert.equal(reactionPick(ids, 1, { down: 0, up: 1, cancel: false }, false, 1.1, 'smile'), 'pout')
    assert.equal(reactionPick(ids, 1, t, false, 0.2), 'shy')
    // a draw: never the last while the pool has another, each of the others as likely; one entry, that one
    const pool = ['shy', 'smile', 'angry', 'sad'], rnd = seeded(5), seen: Record<string, number> = {}
    let last: string | null = null
    for (let k = 0; k < 40000; k++) {
      const id = reactionDraw(pool, last, rnd)
      assert.ok(pool.includes(id) && id !== last)
      seen[`${last}>${id}`] = (seen[`${last}>${id}`] ?? 0) + 1
      last = id
    }
    for (const a of pool) for (const b of pool) if (a !== b) assert.ok(Math.abs(seen[`${a}>${b}`] / 40000 - 1 / 12) < 0.01, `${a}>${b}`)
    assert.equal(reactionDraw(['shy'], 'shy', rnd), 'shy')
    assert.ok(['shy', 'smile'].includes(reactionDraw(['shy', 'smile'], 'gone', rnd)))
    assert.equal(reactionDraw(['shy', 'smile'], 'shy', () => 0.999999), 'smile')
    // the same seed, the same draws
    const draws = (seed: number) => { const r = seeded(seed); let l: string | null = null; return Array.from({ length: 12 }, () => (l = reactionDraw(pool, l, r))) }
    assert.deepEqual(draws(9), draws(9))
    assert.notDeepEqual(draws(9), draws(10))
  })

  it('one face: every frame as stepReaction', () => {
    const rnd = seeded(3)
    for (let run = 0; run < 50; run++) {
      let one = 0, faces: ReactFace[] = []
      for (let f = 0; f < 600; f++) {
        const on = rnd() < 0.02 ? 0 : f % 97 < 60 ? [0.8, 0.5, 1][run % 3] : 0, dt = rnd() < 0.05 ? 0 : 1 / (30 + 90 * rnd())
        const t = on > 0 ? { down: 0, up: -Infinity, cancel: false } : { down: 0, up: 0, cancel: true }
        one = stepReaction(one, dt, 1, t, on > 0, { weight: on || 0.8, tap: 0 }, false)
        faces = stepReactions(faces, 'shy', reactionOn(1, t, on > 0, { weight: on || 0.8, tap: 0 }, false), dt)
        assert.equal(faces.length ? faces[0].shown : 0, one, `${run} ${f}`)
        assert.ok(faces.length <= 1)
      }
    }
  })

  it('a new face comes in full before the last one goes: no frame without one at the weight, then the old one goes', () => {
    const dt = 1 / 60, w = 0.8
    let faces: ReactFace[] = []
    for (let f = 0; f < 30; f++) faces = stepReactions(faces, 'shy', w, dt)
    assert.deepEqual(faces, [{ id: 'shy', shown: w, going: false }])
    const seen: ReactFace[][] = []
    for (let f = 0; f < 40; f++) { faces = stepReactions(faces, 'angry', w, dt); seen.push(faces) }
    for (const fs of seen) assert.equal(Math.max(...fs.map((x) => x.shown)), w)  // one in full every frame
    const inFull = seen.findIndex((fs) => fs.at(-1)!.shown === w)
    assert.equal(inFull, Math.ceil(REACT_IN * 60 * w) - 1)
    for (const fs of seen.slice(0, inFull)) assert.equal(fs.find((x) => x.id === 'shy')!.shown, w)  // the old one waits
    assert.deepEqual(seen.at(-1), [{ id: 'angry', shown: w, going: false }])  // then goes
    // back to one on its way out: it comes up from where it is and the other waits for it; back to one still in full:
    // the other goes at once
    let back: ReactFace[] = [{ id: 'shy', shown: 0.5, going: true }, { id: 'angry', shown: w, going: false }]
    back = stepReactions(back, 'shy', w, dt)
    assert.deepEqual(back, [{ id: 'angry', shown: w, going: false }, { id: 'shy', shown: 0.5 + dt / REACT_IN, going: false }])
    faces = [{ id: 'shy', shown: w, going: false }]
    for (let f = 0; f < 5; f++) faces = stepReactions(faces, 'angry', w, dt)
    faces = stepReactions(faces, 'shy', w, dt)
    assert.deepEqual(faces.map((x) => [x.id, x.going]), [['angry', true], ['shy', false]])
    assert.equal(faces[1].shown, w)
    // a third while one is going: that one keeps going
    let three: ReactFace[] = [{ id: 'shy', shown: 0.5, going: true }, { id: 'angry', shown: w, going: false }]
    three = stepReactions(three, 'sad', w, dt)
    assert.ok(three[0].id === 'shy' && three[0].shown < 0.5 && three[1].shown === w && three[2].id === 'sad')
    // nothing picked: all go, in REACT_OUT s from the weight
    let off: ReactFace[] = [{ id: 'shy', shown: w, going: false }, { id: 'angry', shown: 0.3, going: false }]
    for (let f = 0; f < Math.ceil(REACT_OUT * w * 60) + 1; f++) off = stepReactions(off, null, 0, dt)
    assert.deepEqual(off, [])
    // the same id picked again: nothing changes; no time: nothing changes
    const still = [{ id: 'shy', shown: w, going: false }]
    assert.deepEqual(stepReactions(still, 'shy', w, dt), still)
    assert.equal(stepReactions(still, 'angry', w, 0), still)
  })
})

describe('a model without soft parts', () => {
  const bare = (o: Record<string, unknown> = {}) => Object.assign(noGpu(), o)
  const shy = () => [{ id: 'shy', shown: 0.8, going: false }]

  it('runs none of the touch reaction: it reads nothing of it, and shows none', () => {
    const p = bare({ reactFaces: shy() })
    Object.defineProperty(p, 'touchReaction', { get() { throw new Error('read') } })
    p.stepReaction(1 / 60)
    assert.deepEqual(p.reactFaces, [])
  })

  it('a load that goes on from the last (continueMotion) carries the reaction onto cheeks only', () => {
    const was = bare({ reactFaces: shy(), pressN: 3, runFace: 'smile' })
    const none = bare()
    none.carryMotion(was)
    assert.deepEqual([none.reactFaces, none.pressN, none.runFace], [[], 0, null])
    const ears = bare({ soft: { shifts: [], turns: [{}] } })
    ears.carryMotion(was)
    assert.deepEqual(ears.reactFaces, [])
    const cheeks = bare({ soft: { shifts: [{ kind: 'cheek' }] }, model: { expressions: [{ id: 'shy' }, { id: 'smile' }] } })
    cheeks.carryMotion(was)
    assert.deepEqual([cheeks.reactFaces, cheeks.pressN, cheeks.runFace], [shy(), 3, 'smile'])
    // the run's drawn face goes on only where the new model has it
    const other = bare({ soft: { shifts: [{ kind: 'cheek' }] }, model: { expressions: [{ id: 'shy' }] } })
    other.carryMotion(was)
    assert.equal(other.runFace, null)
  })

  it('carryMotion filters missing faces; stepReaction hides while away and allows smile when smileChosen is on', async () => {
    await loadParts()  // (cheeks set by hand: a load of a model with them fetches their code first)
    const was = bare({ reactFaces: [{ id: 'shy', shown: 0.8, going: false }, { id: 'pout', shown: 0.5, going: true }], pressN: 2, runFace: null })
    const next = bare({ soft: { shifts: [{ kind: 'cheek' }] }, model: { expressions: [{ id: 'shy' }] } })
    next.carryMotion(was)
    assert.deepEqual(next.reactFaces, shy())
    const p = bare({
      time: 0.5, tuning: {}, smileChosen: true, away: 0,
      model: { expressions: [{ id: 'smile' }, { id: 'shy' }] },
      touchReaction: { expression: 'smile', weight: 0.8, tap: 1.2 },
      soft: { hasCheeks: true, held: {}, touchT: { down: 0, up: -Infinity, cancel: false } },
    })
    for (let i = 0; i < 15; i++) p.stepReaction(1 / 60, 1)
    assert.deepEqual(p.touchReactionShown, { expression: 'smile', weight: 0.8 })
    p.away = 1
    for (let i = 0; i < 20; i++) p.stepReaction(1 / 60, 1)
    assert.equal(p.touchReactionShown, null)
  })
})

describe('moving the vertices', () => {
  const at = (R: Parameters<typeof vertexData>[0], pts: [number, number][]) => {
    const f = R.part.field, ii: number[] = [], dd: number[] = []
    pts.forEach(([x, y], i) => { const w = f.at(x, y); if (w > 1e-3) { ii.push(i); vertexData(R, x, y, w, dd) } })
    return { i: Int32Array.from(ii), d: Float32Array.from(dd), n: pts.length }
  }
  const move = (R: Parameters<typeof vertexData>[0], v: ReturnType<typeof at>, rc = 1, rs = 0) => {
    const out = new Float32Array(2 * v.n)
    moveVertices(R, v.i, v.d, out, undefined, rc, rs)
    return out
  }

  it('a mass: a lobe\'s middle moves by its offset, lower in it a little more, its sides drawn in as it drops', () => {
    const m = belly({ lobes: [{ center: [300, 900], radius: [80, 70] }, { center: [724, 900], radius: [80, 70] }] })
    const rig = new SoftRig([m], 512, 0), R = rig.shifts[0]
    R.shown.set([2, 3, -1, 4])
    const v = at(R, [[300, 900], [300, 970], [380, 900], [724, 900], [512, 900], [300, 700]])
    const o = move(R, v)
    assert.ok(Math.abs(o[0] - 2) < 1e-6 && Math.abs(o[1] - 3) < 1e-6)                                   // the first lobe's middle
    assert.ok(Math.abs(o[3] - 3 * (1 + m.swing)) < 1e-5)                                                // its bottom: 1 + swing
    assert.ok(Math.abs(o[4] - (2 - m.squash * 3 * 1)) < 1e-5)                                           // its right side: drawn in
    assert.ok(Math.abs(o[6] + 1) < 1e-6 && Math.abs(o[7] - 4) < 1e-6)                                   // the second lobe's middle
    assert.deepEqual([o[8], o[9], o[10], o[11]], [0, 0, 0, 0])                                          // between them, past both bands; above
  })

  it('a cheek: its offset times the weight, turned with the head\'s roll', () => {
    const c = parts([cheek()]).got[0] as Cheek, rig = new SoftRig([c], 512, 0), R = rig.shifts[0]
    R.shown.set([4, 0, 0, 0])
    const v = at(R, [[400, 620], [400 + 0.7 * 90, 620]]), o = move(R, v, Math.cos(Math.PI / 2), Math.sin(Math.PI / 2))
    assert.ok(Math.abs(o[0]) < 1e-6 && Math.abs(o[1] - 4) < 1e-6)
    assert.ok(o[3] > 0 && o[3] < 4)
  })

  it('nothing at rest: the arrays are left as they are', () => {
    const rig = new SoftRig([belly(), parts([cheek()]).got[0], read([ear()]).ears[0]], 512, 0)
    for (const R of rig.runs) assert.ok(move(R, at(R, [[400, 620], [512, 900], [250, 100]])).every((x) => x === 0))
  })
})

describe('the soft parts\' code', () => {
  it('is parts.ts, a chunk of its own: asked for once, by every load of a model with soft parts', async () => {
    const a = loadParts(), b = loadParts()
    assert.equal(a, b)
    const code = await a
    assert.equal(code.readParts, readParts)
    assert.equal(code.SoftRig, SoftRig)
    assert.equal(await loadParts(), code)
  })
})

describe('tuning.parts', () => {
  it('each kind\'s strength: parts times its own, at most PARTS_GAIN_MAX; 0 off', () => {
    assert.deepEqual(partsGains({}), { ear: 1, cheek: 1, mass: 1 })
    assert.deepEqual(partsGains({ parts: 0.5, partsEar: 2, partsCheek: 0, partsMass: 'x' }), { ear: 1, cheek: 0, mass: 0.5 })
    assert.deepEqual(partsGains({ parts: 2, partsEar: 2, partsMass: 7 }), { ear: PARTS_GAIN_MAX, cheek: 2, mass: PARTS_GAIN_MAX })
    assert.deepEqual(partsGains({ parts: 0, partsEar: 2 }), { ear: 0, cheek: 0, mass: 0 })
  })

  it('a model\'s own: a parts that is no number from 0 up is left out (the default), the rest as the file has it', () => {
    for (const k of ['partsEar', 'partsCheek', 'partsMass']) {
      assert.equal(k in ownTuning({ tuning: { [k]: 'abc' } as never }), false)
      assert.equal(k in ownTuning({ tuning: { [k]: -0.5 } as never }), false)
      assert.equal(ownTuning({ tuning: { [k]: 0 } as never })[k as 'partsEar'], 0)
    }
    assert.equal('parts' in ownTuning({ tuning: { parts: 'abc' as unknown as number, turn: 2 } }), false)
    assert.equal(ownTuning({ tuning: { parts: 'abc' as unknown as number, turn: 2 } }).turn, 2)
    assert.equal('parts' in ownTuning({ tuning: { parts: -1 } }), false)
    assert.equal(ownTuning({ tuning: { parts: 0 } }).parts, 0)
    assert.equal(ownTuning({ tuning: { parts: 1.5 } }).parts, 1.5)
    assert.deepEqual(ownTuning(null), ownTuning({}))
  })

  it('is a factor from 0 to PARTS_GAIN_MAX, anything else 1', () => {
    assert.deepEqual([0, 0.5, 1, 2, 7].map(partsGain), [0, 0.5, 1, 2, PARTS_GAIN_MAX])
    assert.deepEqual([undefined, null, -1, NaN, Infinity, '0'].map(partsGain), [1, 1, 1, 1, 1, 1])
  })
})

describe('the schema', () => {
  const schema = JSON.parse(readFileSync(new URL('../schema/livliv-model-v4.json', import.meta.url), 'utf8'))
  const ranges = (P: Record<string, { default?: unknown; minimum?: number; maximum?: number }>, table: Record<string, readonly [number, number, number]>) => {
    for (const [k, [def, lo, hi]] of Object.entries(table)) assert.deepEqual([P[k].default, P[k].minimum, P[k].maximum], [def, lo, hi], k)
  }
  const SHARED = ['needs', 'cuts', 'pins', 'mask', 'avoid']
  it('gives an ear\'s fields the defaults and ranges the player reads them with', () => {
    const part = schema.$defs.ear, P = part.properties
    assert.deepEqual(part.required, ['kind', 'id', 'spine', 'width'])
    assert.deepEqual(P.kind, { const: 'ear' })
    // any entry: a kind this player knows (held to its fields) or a writer's own x_ kind, which readers skip as they skip any other
    const any = schema.$defs.part
    assert.deepEqual(any.required, ['kind', 'id'])
    assert.deepEqual(any.allOf.map((c: { then: { $ref: string } }) => c.then.$ref), ['#/$defs/ear', '#/$defs/cheek', '#/$defs/mass'])
    assert.deepEqual(any.properties.kind.anyOf[0].enum, ['ear', 'cheek', 'mass'])
    assert.ok(new RegExp(any.properties.kind.anyOf[1].pattern).test('x_tail'))
    assert.deepEqual(read([{ kind: 'x_tail', id: 'tail', anything: 1 }]).ears, [])
    ranges(P, EAR)
    assert.deepEqual(P.twitch_every.default, EAR_EVERY)
    for (const q of P.twitch_every.prefixItems) assert.deepEqual([q.minimum, q.maximum], EVERY_RANGE)
    assert.deepEqual([P.spine.minItems, P.spine.maxItems], [2, LIMITS.partPoints])
    assert.equal(schema.$defs.rig.properties.parts.maxItems, LIMITS.parts)
    // every field the player reads is in the schema, and nothing else is
    assert.deepEqual(Object.keys(P).sort(), ['kind', 'id', ...SHARED, 'spine', 'width', 'twitch_every', ...Object.keys(EAR)].sort())
  })

  it('gives a cheek\'s and a mass\'s fields the defaults and ranges the player reads them with', () => {
    const C = schema.$defs.cheek, M = schema.$defs.mass
    assert.deepEqual(C.required, ['kind', 'id', 'center', 'radius'])
    assert.deepEqual(M.required, ['kind', 'id', 'lobes', 'max'])
    ranges(C.properties, CHEEK)
    ranges(M.properties, MASS)
    assert.deepEqual(M.properties.band.default, MASS_BAND)
    assert.deepEqual(Object.entries(M.properties.pair.properties).map(([k, q]) => [k, (q as { default: number }).default, (q as { minimum: number }).minimum, (q as { maximum: number }).maximum]),
      Object.entries(MASS_PAIR).map(([k, [d, lo, hi]]) => [k, d, lo, hi]))
    assert.equal(M.properties.lobes.maxItems, LIMITS.lobes)
    assert.deepEqual(Object.keys(C.properties).sort(), ['kind', 'id', ...SHARED, 'center', 'radius', 'reach', ...Object.keys(CHEEK)].sort())
    assert.deepEqual(Object.keys(M.properties).sort(), ['kind', 'id', ...SHARED, 'lobes', 'band', 'pair', 'head', 'breath', 'talk', 'max', ...Object.keys(MASS)].sort())
  })

  it('holds the shared blocks to the limits the player reads them with; a 4.3 reader knows every field the schema has', () => {
    const D = schema.$defs
    assert.deepEqual([D.partCuts.maxItems, D.partPins.maxItems, D.partNeeds.maxItems], [LIMITS.cuts, LIMITS.pins, LIMITS.needs])
    assert.equal(D.partPins.items.properties.line.maxItems, LIMITS.partPoints)
    assert.deepEqual(D.partAvoid.items.enum, D.layer.properties.group.enum)
    assert.deepEqual(D.partAvoid.items.enum, GROUPS)
    const fields = new Set(['ear', 'cheek', 'mass'].flatMap((k) => Object.keys(D[k].properties)))
    assert.deepEqual([...fields].sort(), [...PART_FIELDS].sort())
  })
})
