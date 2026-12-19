// An action's gaze (downcast's eyes down and aside, huff's look back) adds to where the character already looks; the sum
// stays inside the idle's ellipse (0.78 aside, 0.55 up / down), further the lids cut the iris. A look that is already
// past it (a webcam's, or the 'turn' idle's) is not pulled in, and with no action playing nothing changes.
import assert from 'node:assert/strict'
import { it, type TestContext } from 'node:test'
import { BodyPlayer, type Body } from '../src/body'

function page(t: TestContext) {
  const names = ['window', 'document', 'addEventListener', 'removeEventListener', 'requestAnimationFrame', 'cancelAnimationFrame', 'matchMedia']
  const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  t.after(() => { for (const [name, d] of saved) { if (d) Object.defineProperty(globalThis, name, d); else Reflect.deleteProperty(globalThis, name) } })
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, value })
  let next: FrameRequestCallback = () => {}, now = 0
  set('window', { devicePixelRatio: 1 }); set('document', { addEventListener() {}, removeEventListener() {} })
  set('addEventListener', () => {}); set('removeEventListener', () => {})
  set('requestAnimationFrame', (f: FrameRequestCallback) => { next = f; return 1 }); set('cancelAnimationFrame', () => {})
  Reflect.deleteProperty(globalThis, 'matchMedia')
  t.mock.method(performance, 'now', () => now)
  let seed = 11
  t.mock.method(Math, 'random', () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x ^= x + Math.imul(x ^ (x >>> 7), 61 | x); return ((x ^ (x >>> 14)) >>> 0) / 4294967296 })
  return { frame() { now += 1000 / 60; next(now) } }
}
const body = (): Body => ({ format: 'test', async load() { return { name: 'T', expressions: [] } }, render() {}, head() { return { x: 0.5, y: 0.3, rx: 0.1, ry: 0.1 } }, dispose() {} }) as unknown as Body
const canvas = () => ({ clientWidth: 200, clientHeight: 300, style: {}, addEventListener() {}, removeEventListener() {} }) as unknown as HTMLCanvasElement
/** the gaze in the idle ellipse's units: 1 on it */
const ellipse = (x: number, y: number) => Math.hypot(x / 0.78, y / 0.55)

it('a move\'s gaze on top of a look toward a corner stays inside the idle\'s ellipse', async (t) => {
  let worst = 0, played = 0
  for (const [lx, ly] of [[1, -1], [-1, -1], [1, 1], [-1, 1], [0, -1]]) for (const id of ['downcast', 'ponder', 'huff', 'turnAway', 'fidget', 'glare'] as const) {
    const { frame } = page(t)
    const p = new BodyPlayer(canvas(), body(), { autoplay: false, followPointer: false })
    await p.load(new Map([['m', new Blob(['x'])]]))
    let most = 0
    p.onFrame = (pose) => { most = Math.max(most, ellipse(pose.params.eyeBallX, pose.params.eyeBallY)) }
    p.play()
    p.lookAt(lx, ly)
    for (let i = 0; i < 90; i++) frame()
    for (let k = 0; k < 4; k++) { p.act(id); played++; for (let i = 0; i < 60 * 3.2; i++) frame() }
    worst = Math.max(worst, most)
    p.dispose()
  }
  assert.ok(played > 0)
  assert.ok(worst <= 1 + 1e-6, `the gaze reached ${worst.toFixed(3)} of the ellipse`)
})

it('addGaze leaves the look alone with no move, and never pulls in a look that is already further', async () => {
  const { addGaze } = await import('../src/runtime/actions')
  const { defaultParams } = await import('../src/runtime/params')
  const P = { ...defaultParams(), eyeBallX: 0.5, eyeBallY: -0.3 }
  addGaze(P, 0, 0)
  assert.deepEqual([P.eyeBallX, P.eyeBallY], [0.5, -0.3])
  const far = { ...defaultParams(), eyeBallX: 0.95, eyeBallY: 0 }  // a webcam's look past the ellipse
  addGaze(far, 0.3, 0)
  assert.equal(far.eyeBallX, 0.95)
  addGaze(far, -0.3, 0)  // back toward the middle: all of it
  assert.ok(Math.abs(far.eyeBallX - 0.65) < 1e-9)
  const inside = { ...defaultParams(), eyeBallX: 0, eyeBallY: 0 }
  addGaze(inside, 0.6, -0.3)  // inside: all of it
  assert.deepEqual([inside.eyeBallX, inside.eyeBallY], [0.6, -0.3])
})

it('the gaze share is the keyed moves\' only: the five moves of 0.7.2 add theirs as they always did', async () => {
  const { ActionPlayer } = await import('../src/runtime/actions')
  const a = new ActionPlayer()
  a.play('shy')
  let most = 0
  for (let i = 0; i < 90; i++) { const o = a.update(1 / 60); most = Math.max(most, Math.abs(o.eyeBallX ?? 0)); assert.deepEqual(a.gaze, { x: 0, y: 0 }) }
  assert.ok(most > 0.5)  // shy's look aside, all in the offsets
  const b = new ActionPlayer()
  b.play('downcast')
  for (let i = 0; i < 60; i++) {
    const o = b.update(1 / 60)
    assert.equal(b.gaze.x, o.eyeBallX ?? 0); assert.equal(b.gaze.y, o.eyeBallY ?? 0)
  }
  assert.ok(Math.abs(b.gaze.y) > 0.3)
})
