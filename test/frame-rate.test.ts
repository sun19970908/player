import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { BodyPlayer, type Body } from '../src/body'

// maxFrameRate: the frame loop under a stand-in screen (its animation frames called at the screen's rate), the frames
// drawn and the dt each one is given, read by a driver
async function rig(t: TestContext, options: { maxFrameRate?: number } = {}) {
  const names = ['window', 'document', 'addEventListener', 'removeEventListener', 'requestAnimationFrame', 'cancelAnimationFrame', 'IntersectionObserver']
  const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  t.after(() => { for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name) } })
  const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, value })
  let next: FrameRequestCallback | null = null, now = 1000, visibility: (e: { isIntersecting: boolean }[]) => void = () => {}
  set('window', { devicePixelRatio: 1 }); set('document', { addEventListener() {}, removeEventListener() {} })
  set('addEventListener', () => {}); set('removeEventListener', () => {})
  set('requestAnimationFrame', (f: FrameRequestCallback) => { next = f; return 1 }); set('cancelAnimationFrame', () => { next = null })
  set('IntersectionObserver', class { constructor(callback: typeof visibility) { visibility = callback } observe() {} disconnect() {} })
  t.mock.method(performance, 'now', () => now)
  const body: Body = { format: 'test', async load() { return { name: 'Test', expressions: [] } }, render() {}, head() { return { x: .5, y: .3, rx: .1, ry: .1 } }, dispose() {} }
  const canvas = { clientWidth: 200, clientHeight: 300, style: {}, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement
  const player = new BodyPlayer(canvas, body, { autoplay: false, idle: false, followPointer: false, ...options })
  await player.load(new Map([['model', new Blob(['test'])]]))
  const dts: number[] = []
  player.use({ update(f) { dts.push(f.dt) } })
  /** the screen shows `n` frames, `hz` a second (`jitter`: each frame's time off by up to that many ms) */
  let s = 7
  const run = (n: number, hz: number, jitter = 0) => {
    const from = now
    for (let i = 1; i <= n; i++) {
      s = (s * 16807) % 2147483647
      now = from + (i * 1000) / hz
      next?.(now + (jitter ? (s / 2147483647 - 0.5) * 2 * jitter : 0))
    }
  }
  return { player, dts, run, visibility, at: () => now }
}
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0)

test('without maxFrameRate every frame is drawn, each with its own dt, as before', async (t) => {
  const { player, dts, run } = await rig(t)
  assert.equal(player.maxFrameRate, Infinity)
  player.play(); run(120, 60)
  assert.equal(dts.length, 120)
  assert.ok(dts.every((d) => Math.abs(d - 1 / 60) < 1e-9))
  // a stall: the frame after it moves 0.05 s on, as before
  dts.length = 0; run(1, 2); run(3, 60)
  assert.deepEqual(dts.map((d) => +d.toFixed(4)), [0.05, 0.0167, 0.0167, 0.0167])
})

test('maxFrameRate draws that many frames a second, and their dt adds up to the time that passed', async (t) => {
  for (const [cap, hz, jitter, want] of [[30, 60, 0, 30], [30, 60, 1.5, 30], [60, 120, 0, 60], [60, 120, 1, 60], [30, 120, 0, 30], [24, 60, 0, 24], [45, 90, 0, 45], [30, 144, 1, 30], [16, 60, 0, 16]]) {
    await t.test(`${cap} on a ${hz} Hz screen${jitter ? `, frames ${jitter} ms off` : ''}`, async (t) => {
      const { player, dts, run } = await rig(t, { maxFrameRate: cap })
      player.play(); run(hz, hz, jitter)  // the first second: the screen's frame time learnt
      dts.length = 0; run(4 * hz, hz, jitter)
      assert.ok(Math.abs(dts.length / 4 - want) <= 0.5, `${dts.length / 4} frames a second`)
      assert.ok(Math.abs(sum(dts) - 4) < 2 / hz + 2 * jitter / 1000, `the motion moved ${sum(dts).toFixed(3)} s in 4 s`)
      // each drawn frame moves as far as the time since the last one: a 16 fps frame 0.0625 s, not the stall limit's 0.05
      assert.ok(dts.every((d) => Math.abs(d - 1 / cap) < 1.01 / hz + 2 * jitter / 1000), `dt from ${Math.min(...dts).toFixed(4)} to ${Math.max(...dts).toFixed(4)}`)
    })
  }
})

test('at the lowest limit no drawn frame is longer than the idle motion\'s 0.1 s step, on any screen', async (t) => {
  // the idle moves at most 0.1 s a frame (idle.ts): a longer frame would be slow motion. 16 and up, on screens from 30 Hz
  // (a phone saving power) to 165, their frames up to 1 ms off
  for (const cap of [1, 16, 16.5, 20, 24]) for (const hz of [30, 60, 90, 120, 144, 165]) for (const jitter of [0, 1]) {
    const { player, dts, run } = await rig(t, { maxFrameRate: cap })
    player.play(); run(hz, hz, jitter)
    dts.length = 0; run(10 * hz, hz, jitter)
    assert.ok(Math.max(...dts) <= 0.1, `${cap} (${player.maxFrameRate}) on ${hz} Hz ±${jitter} ms: a frame of ${Math.max(...dts).toFixed(4)} s`)
    assert.ok(Math.abs(sum(dts) - 10) < 0.11, `${cap} on ${hz} Hz: ${sum(dts).toFixed(3)} s in 10 s`)
  }
})

test('a limit at or above the screen\'s rate draws every frame', async (t) => {
  for (const cap of [60, 144, 0, Infinity]) {
    const { player, dts, run } = await rig(t, { maxFrameRate: cap })
    player.play(); run(120, 60)
    assert.equal(dts.length, 120, `${cap}`)
  }
})

test('after a stall the limited loop goes on at its rate, without a burst of frames to catch up', async (t) => {
  const { player, dts, run } = await rig(t, { maxFrameRate: 30 })
  player.play(); run(60, 60)
  dts.length = 0; run(1, 2)  // half a second without a frame
  assert.deepEqual(dts.map((d) => +d.toFixed(3)), [0.067], 'the stall limit is two of its frames')
  dts.length = 0; run(60, 60)
  assert.ok(Math.abs(dts.length - 30) <= 1, `${dts.length} frames in the second after it`)
})

test('maxFrameRate can change while playing; pause, play and an off-screen canvas behave as before', async (t) => {
  const { player, dts, run, visibility } = await rig(t)
  player.play(); run(60, 60)
  player.maxFrameRate = 30
  dts.length = 0; run(120, 60)
  assert.ok(Math.abs(dts.length - 60) <= 1, `${dts.length}`)
  player.maxFrameRate = 0
  dts.length = 0; run(60, 60)
  assert.equal(dts.length, 60)
  player.maxFrameRate = 30
  player.pause(); dts.length = 0; run(60, 60)
  assert.equal(dts.length, 0, 'paused: nothing drawn')
  player.play(); run(2, 60)
  assert.ok(dts.length >= 1 && dts[0] < 0.02, 'play draws the next frame, moved only since play()')
  visibility([{ isIntersecting: false }]); dts.length = 0; run(60, 60)
  assert.equal(dts.length, 0, 'off screen: nothing drawn')
  visibility([{ isIntersecting: true }]); run(4, 60)
  assert.ok(dts.length >= 1 && dts.every((d) => d < 0.04), 'back on screen: the motion goes on from where it was')
})

test('maxFrameRate takes a number of frames a second; 0, Infinity and no value mean no limit', async (t) => {
  const { player } = await rig(t, { maxFrameRate: 24 })
  assert.equal(player.maxFrameRate, 24)
  for (const v of [0, Infinity, undefined, null]) { player.maxFrameRate = v as number; assert.equal(player.maxFrameRate, Infinity) }
  for (const v of [-1, NaN, '30', {}]) assert.throws(() => { player.maxFrameRate = v as number }, TypeError)
  player.maxFrameRate = 22.5
  assert.equal(player.maxFrameRate, 22.5)
  player.maxFrameRate = 5
  assert.equal(player.maxFrameRate, 16, 'at least 16: the idle motion moves at most 0.1 s a frame, and under 16 some frames are longer')
  await assert.rejects(async () => rig(t, { maxFrameRate: -5 }), TypeError)
})
