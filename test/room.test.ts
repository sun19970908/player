import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fullBody, TOP_ROOM } from '../src/runtime/fullbody'
import type { ModelDef } from '../src/runtime/model'
import { headless, recordDraws, type Bare } from './headless'

// the top of the drawing (anchors.top_y) and the ground line in clip space (y up, the view's top edge at 1) as the
// last render() placed them
const clipY = (p: Bare, y: number) => { const [, sy, , oy] = p.lastView; return -(y * sy + oy) }

const head = { cx: 768, cy: 300, rx: 140, ry: 160 }
const full = {
  canvas: [1536, 3072], layers: [], expressions: [],
  anchors: {
    head, face: [640, 150, 894, 456], neck_y: 470, top_y: 104, bottom_y: 3009, hair_root_y: 150, frame: [140, -74, 1400, 1816],
    body: { hip_l: [920, 1350, 0.7], hip_r: [616, 1350, 0.7], ankle_l: [860, 2900, 0.8], ankle_r: [676, 2900, 0.8], ground_y: 3009, hem_y: 1550, hem_x: [420, 1110] },
  },
} as unknown as ModelDef
const half = {
  canvas: [1024, 1536], layers: [], expressions: [],
  anchors: { head: { cx: 512, cy: 330, rx: 200, ry: 230 }, face: [380, 200, 650, 560], neck_y: 600, top_y: 21, bottom_y: 1535, hair_root_y: 80 },
} as unknown as ModelDef

function puppet(model: ModelDef, t: Parameters<typeof recordDraws>[1], fit: 'whole' | 'knee' | 'frame' = 'frame', [w, h] = [540, 960]) {
  const p = headless(model)
  recordDraws(p, t)
  p.size = [w, h]; p.canvas = { clientWidth: w, clientHeight: h, width: w, height: h }
  p.fb = model.anchors.body ? fullBody(model.anchors, model.canvas) : null
  p.cutBottom = !p.fb && model.anchors.bottom_y >= model.canvas[1] - 4
  p.fit = fit
  return p
}
const draw = (p: Bare, s: number, actS: number) => { p.move = { x: 0, y: 0, s }; p.actS = actS; p.render(); return [...p.lastView] }

test("approach keeps the top of the figure in view: the whole figure grows only as far as the room above its head, feet on the ground", (t) => {
  const p = puppet(full, t, 'whole'), lim = 1 - 2 * TOP_ROOM
  draw(p, 1, 1)
  const ground0 = clipY(p, 3009), top0 = clipY(p, 104)
  assert.ok(top0 < lim, `room above the head at rest: ${top0}`)
  draw(p, 1.057, 1.057)
  const grown = p.lastView[1]
  assert.ok(clipY(p, 104) <= lim + 1e-6, `top ${clipY(p, 104)} past ${lim}`)
  assert.ok(Math.abs(clipY(p, 3009) - ground0) < 1e-9, 'the feet stay on the ground line')
  const at1 = (draw(p, 1, 1), p.lastView[1])
  assert.ok(grown > at1 * 1.005, 'it still grows a little')
  // the webcam's distance is the user's own: not limited
  draw(p, 1.057, 1)
  assert.ok(clipY(p, 104) > lim, 'the webcam grows it as before')
  assert.ok(p.lastView[1] > grown)
})

test('approach on a picture cut at the bottom keeps its size and moves down so the top stays in view', (t) => {
  const p = puppet(half, t, 'frame', [800, 800]), lim = 1 - 2 * TOP_ROOM
  draw(p, 1, 1)
  const top0 = clipY(p, 21)
  const free = draw(p, 1.057, 1)
  assert.ok(clipY(p, 21) > Math.max(top0, lim), 'without the rule the top goes up')
  const kept = draw(p, 1.057, 1.057)
  assert.equal(kept[1], free[1], 'same size')
  assert.ok(Math.abs(clipY(p, 21) - Math.max(top0, lim)) < 1e-9, `top at ${clipY(p, 21)}`)
  // the cut edge still out of view
  assert.ok(clipY(p, 1535) <= -1 + 1e-9)
})

test('a shot that already cuts the top off, stepBack and no action draw as before', (t) => {
  const p = puppet(half, t, 'frame', [800, 800])
  p.focusHead = true; p.zoom = 2
  assert.deepEqual(draw(p, 1.057, 1.057), draw(p, 1.057, 1), 'a close-up')
  p.focusHead = false; p.zoom = 1
  assert.deepEqual(draw(p, 0.95, 0.95), draw(p, 0.95, 1), 'stepBack')
  const q = puppet(full, t, 'whole')
  assert.deepEqual(draw(q, 0.95, 0.95), draw(q, 0.95, 1), 'stepBack, full body')
  assert.deepEqual(draw(q, 1, 1), draw(q, 1, 1))
})
