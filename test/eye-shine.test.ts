import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readModel } from '../src/runtime/format'
import type { ModelDef } from '../src/runtime/model'
import { headless } from './headless'

function makeUnchainedShineModel(): ModelDef {
  return readModel({
    format: 'livliv-model',
    version: 4,
    name: 'ShineUnchained',
    meta: { generator: { name: 'livemaker' } },
    canvas: [1000, 1000],
    profile: { id: 'anime_half', facing: 'front', glasses: false },
    anchors: {
      head: { cx: 500, cy: 400, rx: 180, ry: 200 },
      face: [320, 220, 680, 600],
      neck_y: 620,
      top_y: 100,
      bottom_y: 1000,
      hair_root_y: 220,
      eyes: [[380, 360, 440, 420], [560, 360, 620, 420]],
    },
    expressions: [],
    layers: [
      { id: 'face', texture: 'textures/face.png', x: 320, y: 220, w: 360, h: 380, group: 'head', depth: 0 },
      { id: 'eye_L', texture: 'textures/eye_L.png', mask: 'textures/eye_L_m.png', x: 380, y: 360, w: 60, h: 60, group: 'head', depth: 0.05, role: 'eye_L', pivot: [410, 396] },
      { id: 'iris_L', texture: 'textures/iris_L.png', x: 392, y: 368, w: 36, h: 42, group: 'head', depth: 0.05, role: 'iris_L', clip: 'eye_L', pivot: [410, 396], range: [14, 10] },
      { id: 'shine_L', texture: 'textures/shine_L.png', x: 396, y: 372, w: 20, h: 20, group: 'head', depth: 0.05, role: 'shine_L', clip: 'eye_L', pivot: [410, 396], range: [8.1, 5.8] },
      { id: 'eye_R', texture: 'textures/eye_R.png', mask: 'textures/eye_R_m.png', x: 560, y: 360, w: 60, h: 60, group: 'head', depth: 0.05, role: 'eye_R', pivot: [590, 396] },
      { id: 'iris_R', texture: 'textures/iris_R.png', x: 572, y: 368, w: 36, h: 42, group: 'head', depth: 0.05, role: 'iris_R', clip: 'eye_R', pivot: [590, 396], range: [14, 10] },
      { id: 'shine_R', texture: 'textures/shine_R.png', x: 576, y: 372, w: 20, h: 20, group: 'head', depth: 0.05, role: 'shine_R', clip: 'eye_R', pivot: [590, 396], range: [8.1, 5.8] },
    ],
  })
}

// a model that turns tuning.eyeShine on (or not)
const makeHeadlessPuppet = (model: ModelDef, eyeShine = 1) => Object.assign(headless(model, { eyeShine }), { irisNasal: false })

test('unchained model shine_L and shine_R stay bit-for-bit exact at rest (t = 0)', () => {
  const p = makeHeadlessPuppet(makeUnchainedShineModel())
  assert.equal(p.chained, false)
  p.deform()
  for (const id of ['shine_L', 'shine_R']) {
    const L = p.byId.get(id)
    for (let i = 0; i < L.rest.length; i++) {
      assert.ok(Math.abs(L.out[i] - L.rest[i]) < 1e-5, `${id}[${i}] drifted at rest: ${L.out[i]} vs ${L.rest[i]}`)
    }
  }
})

test('unchained model shine_L and shine_R follow gaze parallax and twinkle when time > 0', () => {
  const p = makeHeadlessPuppet(makeUnchainedShineModel())
  assert.equal(p.chained, false)
  p.params.eyeBallX = 1.0
  p.params.eyeBallY = 0.5
  p.time = 0.0
  p.deform()

  const shineL = p.byId.get('shine_L')
  const irisL = p.byId.get('iris_L')
  const dxShine = shineL.out[0] - shineL.rest[0]
  const dyShine = shineL.out[1] - shineL.rest[1]
  const dxIris = irisL.out[0] - irisL.rest[0]
  assert.ok(Math.abs(dxShine - 8.1) < 1e-3, `shine_L should travel 8.1px right without chains, got ${dxShine}`)
  assert.ok(Math.abs(dyShine - (-2.9)) < 1e-3, `shine_L should travel -2.9px up without chains, got ${dyShine}`)
  assert.ok(dxShine < dxIris, 'shine_L moves with 0.58x corneal parallax relative to iris_L')

  // When time advances, twinkle subtly scales shine_L around its texture center even without chains
  p.params.eyeBallX = 0
  p.params.eyeBallY = 0
  p.time = 0.75
  p.deform()
  const wRest = shineL.rest[2] - shineL.rest[0]
  const wTwinkle = shineL.out[2] - shineL.out[0]
  assert.notEqual(Math.round(wTwinkle * 10000), Math.round(wRest * 10000), 'shine_L should breathe/twinkle when time > 0')
})

test('without tuning.eyeShine an unchained model\'s highlights stay where they are (as before): no parallax, no twinkle', () => {
  const p = makeHeadlessPuppet(makeUnchainedShineModel(), 0)
  assert.equal(p.chained, false)
  p.params.eyeBallX = 1.0
  p.params.eyeBallY = 0.5
  p.time = 0.75
  p.deform()
  const shineL = p.byId.get('shine_L')
  for (let i = 0; i < shineL.out.length; i++) assert.equal(shineL.out[i], shineL.rest[i], `shine_L[${i}] moved`)
})

test('unchained model shine_L inherits sibling iris_L half-blink drop and soft mask', () => {
  const p = makeHeadlessPuppet(makeUnchainedShineModel())
  p.params.eyeLOpen = 0.5
  p.deform()

  const irisL = p.byId.get('iris_L')
  const shineL = p.byId.get('shine_L')
  const irisDrop = irisL.out[1] - irisL.rest[1]
  const shineDrop = shineL.out[1] - shineL.rest[1]
  assert.ok(irisDrop > 0.5, 'iris drops on half-blink')
  assert.ok(Math.abs(shineDrop - irisDrop) < 1e-4, `shine_L drop (${shineDrop}) must match iris_L drop (${irisDrop})`)
  assert.equal(shineL.soft, irisL.soft, 'shine_L inherits iris_L soft mask weight')
})
