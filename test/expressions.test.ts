import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { BodyPlayer, type Body } from '../src/body'

// setExpression's hand-over, on a player without a GPU: a 2D one (overlay patches) and a VRM-like one (blend shapes)
async function harness(t: TestContext) {
  const names = ['window', 'document', 'addEventListener', 'removeEventListener', 'requestAnimationFrame', 'cancelAnimationFrame']
  const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  const players: BodyPlayer[] = []
  t.after(() => {
    for (const p of players) p.dispose()
    for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name) }
  })
  let next: FrameRequestCallback = () => {}, now = 0
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, value })
  set('window', { devicePixelRatio: 1 }); set('document', { addEventListener() {}, removeEventListener() {} })
  set('addEventListener', () => {}); set('removeEventListener', () => {})
  set('requestAnimationFrame', (f: FrameRequestCallback) => { next = f; return 1 }); set('cancelAnimationFrame', () => {})
  t.mock.method(performance, 'now', () => now)
  class Overlay extends BodyPlayer { protected override get overlayExpressions() { return true } }
  return async (overlay = true) => {
    const ids = ['smile', 'angry', 'shy', 'surprised']
    const body: Body = {
      format: 'test', async load() { return { name: 'Test', expressions: ids.map((id) => ({ id, label: id })) } },
      render() {}, head() { return { x: 0.5, y: 0.3, rx: 0.1, ry: 0.1 } }, dispose() {},
    }
    const canvas = { clientWidth: 200, clientHeight: 300, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement
    const o = { autoplay: false, idle: false, followPointer: false }
    const p = overlay ? new Overlay(canvas, body, o) : new BodyPlayer(canvas, body, o)
    await p.load(new Map([['model', new Blob(['test'])]]))
    p.play()
    const step = (n: number) => {
      const list: { expr: Record<string, number>; smile: number }[] = []
      for (let i = 0; i < n; i++) { now += 1000 / 60; next(now); const pose = p.getPose(); list.push({ expr: { ...pose.expr }, smile: pose.params.smile }) }
      return list
    }
    players.push(p)
    return { p, step }
  }
}

test('2D: a smile under an expression gives way only as far as its patches are drawn', async (t) => {
  const make = await harness(t)
  const { p, step } = await make()
  p.params.smile = 0.6
  // a faint expression (its patches are hidden below 0.3): the smile stays whole
  p.setExpression('shy', 0.25)
  assert.ok(step(40).every((f) => Math.abs(f.smile - 0.6) < 1e-9), 'the smile under a faint expression')
  // a whole one: the smile goes as its patches come in, all of it once they are whole
  p.setExpression('shy', 1)
  const coming = step(40)
  assert.ok(coming.some((f) => f.smile > 0.05 && f.smile < 0.55), 'gives way gradually')
  assert.ok(coming.at(-1)!.smile < 1e-6, 'none under a whole patch')
  // back to neutral: the smile is back as soon as the patches have faded out (under 0.3), not 0.9 s later
  p.setExpression(null)
  const back = step(14)
  const at = back.findIndex((f) => Math.abs(f.smile - 0.6) < 1e-9)
  assert.ok(at >= 0 && at <= 12, `back after ${at + 1} frames`)
  assert.ok(back.slice(at).every((f) => (f.expr.shy ?? 0) <= 0.3 + 1e-9))
  // a VRM-like player (no patches) never touches it
  const vrm = await make(false)
  vrm.p.params.smile = 0.6
  vrm.p.setExpression('shy', 1)
  assert.ok(vrm.step(40).every((f) => Math.abs(f.smile - 0.6) < 1e-9))
})

/** equal but for the harness's clock (its frames are 1000 / 60 ms of a performance.now() in ms, not 1 / 60 s exactly) */
const near = (a: number | undefined, b: number, m: string) => assert.ok(a !== undefined && Math.abs(a - b) < 1e-12, `${m}: ${a} for ${b}`)

/** 0.7.2's easing, frame by frame: every expression toward its weight at 8 per second (times the speed) */
const plain = (from: number, to: number, n: number, rate = 8) => {
  const out: number[] = []
  let v = from
  for (let i = 0; i < n; i++) { v += (to - v) * Math.min(1, (1 / 60) * rate); out.push(v) }
  return out
}

test('2D: switching faces holds the face just left until the new one is in, at most 0.12 s; the new one comes 3 times as fast', async (t) => {
  const { p, step } = await (await harness(t))()
  p.setExpression('angry', 1, { speed: 0 }); step(2)
  p.setExpression('shy', 1)
  const f = step(12)
  // shy at 24 per second while angry waits as it was, until shy reaches 0.72 (frame 3); then angry goes at 16, shy on at 8
  const inAt = f.findIndex((x) => (x.expr.shy ?? 0) >= 0.72)
  assert.equal(inAt, 2)
  assert.ok(f.slice(0, inAt + 1).every((x) => x.expr.angry === 1), 'angry held while shy comes in')
  assert.ok(Math.abs(f[0].expr.shy - 0.4) < 1e-9, `shy after a frame: ${f[0].expr.shy}`)
  assert.ok(Math.abs(f[inAt + 1].expr.angry - (1 - 16 / 60)) < 1e-9, `angry let go: ${f[inAt + 1].expr.angry}`)
  const shyThen = f[inAt].expr.shy
  assert.ok(Math.abs(f[inAt + 1].expr.shy - (shyThen + (1 - shyThen) * (8 / 60))) < 1e-9, 'shy on at the usual rate')
  // its patches hidden (under 0.3) in 4 more frames, ~120 ms after the switch: the whole switch about 0.1 s
  assert.ok(f.findIndex((x) => (x.expr.angry ?? 0) < 0.3) <= inAt + 5)
  // never a frame with neither face drawn whole
  for (const x of f) assert.ok(Math.max(x.expr.angry ?? 0, x.expr.shy ?? 0) >= 0.7, `a neutral frame: ${JSON.stringify(x.expr)}`)
})

test('2D: a new face that cannot reach 0.72 in time lets the old one go at 0.12 s, and a slower speed slows both', async (t) => {
  const make = await harness(t)
  for (const speed of [0.25, 0.5]) {
    const { p, step } = await make()
    p.setExpression('angry', 1, { speed: 0 }); step(2)
    p.setExpression('shy', 1, { speed })
    const f = step(30)
    const held = f.findIndex((x) => x.expr.angry !== 1), inAt = f.findIndex((x) => (x.expr.shy ?? 0) >= 0.72)
    // at 0.25 shy is not in by 0.12 s, and the 8th frame lets go (the 7th's countdown leaves 0.0033 s); at 0.5 it is in
    // by the 6th, and the next lets go
    assert.equal(held, speed === 0.25 ? 7 : inAt + 1, `speed ${speed}: held ${held} frames, shy in at ${inAt + 1}`)
    const rate = 8 * speed
    assert.ok(Math.abs(f[0].expr.shy - Math.min(1, (3 * rate) / 60)) < 1e-9, `speed ${speed}: shy ${f[0].expr.shy}`)
    assert.ok(Math.abs(f[held].expr.angry - (1 - (2 * rate) / 60)) < 1e-9, `speed ${speed}: angry ${f[held].expr.angry}`)
  }
})

test('2D: switching faces quickly holds only the face just left; one from before it fades as usual', async (t) => {
  const { p, step } = await (await harness(t))()
  p.setExpression('angry', 1, { speed: 0 }); step(2)
  p.setExpression('shy', 1); step(2)
  const angryThen = p.getPose().expr.angry ?? 0
  assert.ok(angryThen === 1, 'angry held while shy comes in')
  p.setExpression('surprised', 1)
  const after = step(12)
  // angry (two faces back) fades from the first frame and is under the visible 0.3 within 10 frames (~170 ms)
  let last = angryThen
  for (const f of after.slice(0, 8)) { assert.ok((f.expr.angry ?? 0) < last, 'angry fades every frame'); last = f.expr.angry ?? 0 }
  assert.ok(after.findIndex((f) => (f.expr.angry ?? 0) < 0.3) <= 9)
  // shy, the face just left, is the one held while surprised comes in
  const shyAt = after[0].expr.shy ?? 0
  assert.ok(after.slice(0, 2).every((f) => Math.abs((f.expr.shy ?? 0) - shyAt) < 1e-9), 'shy held')
  // switching every 67 ms: no face is frozen more than one switch, so none piles up at full strength
  p.setExpression(null, 1, { speed: 0 }); step(2)
  const order = ['angry', 'shy', 'surprised', 'angry', 'shy', 'surprised']
  let worst = 0
  for (const id of order) {
    p.setExpression(id, 1)
    for (const f of step(4)) worst = Math.max(worst, Object.entries(f.expr).filter(([k, v]) => k !== id && v > 0.3).length)
  }
  assert.ok(worst <= 2, `faces other than the new one over 0.3 at once: ${worst}`)
  // a face asked for again while it goes is the face again, at the usual rate from its first frame
  p.setExpression('angry', 1, { speed: 0 }); step(2)
  p.setExpression('shy', 1); step(4)
  const going = p.getPose().expr.angry ?? 0
  assert.ok(going < 1 && going > 0.3, `angry going: ${going}`)
  p.setExpression('angry', 1)
  const back = step(3)
  near(back[0].expr.angry, going + (1 - going) * (8 / 60), 'angry back at 8 per second, first frame')
  near(back[1].expr.angry, back[0].expr.angry + (1 - back[0].expr.angry) * (8 / 60), 'and the next')
})

test('2D: a recorded pose drawn (renderPose) ends a switch under way; from neutral after it, as in 0.7.2', async (t) => {
  const { p, step } = await (await harness(t))()
  p.setExpression('angry', 1, { speed: 0 }); step(2)
  p.setExpression('shy', 1); step(4)  // angry let go, going
  p.pause()
  p.renderPose({ ...p.getPose(), expr: {} })
  p.play()
  p.setExpression('angry', 1)
  const come = step(30), want = plain(0, 1, 30)
  come.forEach((f, i) => near(f.expr.angry, want[i], `in, frame ${i + 1}`))
  p.setExpression(null)
  const go = step(20), out = plain(come.at(-1)!.expr.angry, 0, 20)
  go.forEach((f, i) => near(f.expr.angry, out[i], `out, frame ${i + 1}`))
})

test('2D: dozing or a move with a face of its own lets the face just left go at once', async (t) => {
  const { p, step } = await (await harness(t))()
  p.setExpression('angry', 1, { speed: 0 }); step(2)
  p.setAway(true); step(3)
  p.setExpression('shy', 1)
  const [f] = step(1)
  assert.ok((f.expr.angry ?? 0) < 1, `angry let go: ${f.expr.angry}`)
})

test('2D: a smile neither waits nor is waited for: to and from it every frame as in 0.7.2', async (t) => {
  const { p, step } = await (await harness(t))()
  p.setExpression('smile', 1, { speed: 0 }); step(2)
  assert.equal(p.getPose().params.smile, 1)
  p.setExpression('angry', 1)
  const go = step(30), want = plain(0, 1, 30)
  go.forEach((f, i) => {
    assert.equal(f.smile, 0, `the smile let go at once (frame ${i + 1})`)
    near(f.expr.angry, want[i], `angry at frame ${i + 1}`)
  })
  p.setExpression('smile', 1)
  const back = step(30), out = plain(go.at(-1)!.expr.angry, 0, 30)
  back.forEach((f, i) => {
    assert.equal(f.smile, 1, `the smile at once (frame ${i + 1})`)
    if (out[i] >= 0.002) near(f.expr.angry, out[i], `angry at frame ${i + 1}`)
  })
})

test('from neutral and back to it every frame is as in 0.7.2, 2D or not, at any speed', async (t) => {
  const make = await harness(t)
  for (const overlay of [true, false]) {
    for (const speed of [undefined, 0.25, 2]) {
      const { p, step } = await make(overlay)
      const rate = 8 * (speed ?? 1)
      p.setExpression('shy', 0.8, speed === undefined ? undefined : { speed })
      const come = step(40), want = plain(0, 0.8, 40, rate)
      come.forEach((f, i) => near(f.expr.shy, want[i], `in, frame ${i + 1}`))
      p.setExpression(null, 1, speed === undefined ? undefined : { speed })
      const go = step(40), out = plain(come.at(-1)!.expr.shy, 0, 40, rate)
      go.forEach((f, i) => { if (out[i] >= 0.002) near(f.expr.shy, out[i], `out, frame ${i + 1}`) })
    }
  }
})

test('setExpression speed: 2 comes in about twice as fast, 0 at once; the default as in 0.7.2', async (t) => {
  const make = await harness(t)
  const framesTo = async (speed?: number) => {
    const { p, step } = await make()
    p.setExpression('angry', 1, speed === undefined ? undefined : { speed })
    return step(40).findIndex((f) => (f.expr.angry ?? 0) >= 0.7) + 1
  }
  const normal = await framesTo(), fast = await framesTo(2), slow = await framesTo(0.5), now = await framesTo(0)
  assert.equal(normal, 9)  // 1 - (1 - 8/60)^9 > 0.7, as 0.7.2's 8 per second
  assert.ok(fast >= 4 && fast <= 5, `fast ${fast}`)
  assert.ok(slow >= 17 && slow <= 19, `slow ${slow}`)
  assert.equal(now, 1)
})

test('dozing takes a smile back once (as in 0.7.2), not twice', async (t) => {
  const make = await harness(t)
  for (const overlay of [true, false]) {
    const { p, step } = await make(overlay)
    p.setExpression('smile', 1, { speed: 0 }); step(2)
    p.setAway(true)
    for (let i = 0; i < 40; i++) {
      const [f] = step(1), awayW = (p as unknown as { actions: { awayW: number } }).actions.awayW
      assert.ok(Math.abs(f.smile - (1 - awayW)) < 1e-6, `smile ${f.smile} at away ${awayW}`)
    }
  }
})
