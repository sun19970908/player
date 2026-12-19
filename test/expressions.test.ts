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

test('2D: switching faces quickly holds only the face just left; one from before it fades as usual', async (t) => {
  const { p, step } = await (await harness(t))()
  p.setExpression('angry', 1, { speed: 0 }); step(2)
  p.setExpression('shy', 1); step(6)
  const angryThen = p.getPose().expr.angry ?? 0
  assert.ok(angryThen > 0.95, 'angry held while shy comes in')
  p.setExpression('surprised', 1)
  const after = step(12)
  // angry (two faces back) fades from the first frame and is under the visible 0.3 within 10 frames (~170 ms)
  let last = angryThen
  for (const f of after.slice(0, 8)) { assert.ok((f.expr.angry ?? 0) < last, 'angry fades every frame'); last = f.expr.angry ?? 0 }
  assert.ok(after.findIndex((f) => (f.expr.angry ?? 0) < 0.3) <= 9)
  // shy, the face just left, is the one held while surprised comes in
  const shyAt = after[0].expr.shy ?? 0
  assert.ok(after.slice(0, 3).every((f) => Math.abs((f.expr.shy ?? 0) - shyAt) < 1e-9), 'shy held')
  // switching every 67 ms: no face is frozen more than one switch, so none piles up at full strength
  p.setExpression(null, 1, { speed: 0 }); step(2)
  const order = ['angry', 'shy', 'surprised', 'angry', 'shy', 'surprised']
  let worst = 0
  for (const id of order) {
    p.setExpression(id, 1)
    for (const f of step(4)) worst = Math.max(worst, Object.entries(f.expr).filter(([k, v]) => k !== id && v > 0.3).length)
  }
  assert.ok(worst <= 2, `faces other than the new one over 0.3 at once: ${worst}`)
})

test('2D: from a smile, the smile stays until the next face is in: no neutral frame between them', async (t) => {
  const { p, step } = await (await harness(t))()
  p.setExpression('smile', 1, { speed: 0 }); step(2)
  assert.equal(p.getPose().params.smile, 1)
  p.setExpression('angry', 1)
  const frames = step(30)
  for (const f of frames) assert.ok(f.smile > 0.3 || (f.expr.angry ?? 0) >= 0.7, `a neutral frame: smile ${f.smile}, angry ${f.expr.angry}`)
  const inAt = frames.findIndex((f) => (f.expr.angry ?? 0) >= 0.72)
  assert.ok(inAt > 0 && frames.slice(0, inAt).every((f) => f.smile > 0.99), 'held whole until angry is in')
  assert.ok(frames.at(-1)!.smile < 1e-6, 'then gone')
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
