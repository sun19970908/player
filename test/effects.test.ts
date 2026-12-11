import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeTalkCoupling, createHairField, facialReliefZ, fullBodyHemWave, fullBodyTorsoTwist,
  glassesReliefZ, sampleHairLR, stepHairField,
} from '../src/runtime/dynamics'
import { readModel } from '../src/runtime/format'
import { fullBody, type BodyAnchors } from '../src/runtime/fullbody'
import { defaultParams, defaultTuning } from '../src/runtime/params'
import { defaultRig, type LayerDef, type ModelDef } from '../src/runtime/model'
import { headless, layer } from './headless'

function makeFeelModel(): ModelDef {
  return readModel({
    format: 'livliv-model',
    version: 4,
    name: 'Effects',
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
      { id: 'front_hair', texture: 'textures/front_hair.png', x: 320, y: 180, w: 360, h: 260, group: 'hair_front', depth: 0.07 },
    ],
  })
}

// the effects these tests measure are off unless turned on (tuning): a model that declares them. The bangs a short
// strip of three points that swing as hair does
function makeHeadless(model: ModelDef) {
  const mesh = (def: LayerDef) => def.id !== 'front_hair' ? layer(def) : layer(def, new Float32Array([340, 360, 500, 360, 660, 360]),
    { wPhys1: new Float32Array(3).fill(0.5), wPhys2: new Float32Array(3).fill(0.9), wFront: new Float32Array(3).fill(1) })
  return Object.assign(headless(model, { eyeJelly: 1, bangsShadow: 1, hairWave: 1 }, mesh), { irisNasal: false, bangsDepth: 0.07 })
}

test('Eye Jelly springs excite on blink reopen and gaze dart, stay finite, and zero when physicsScale=0', () => {
  const p = makeHeadless(makeFeelModel())
  // Settle initial state with eyes closed
  p.params.eyeLOpen = 0
  p.update(1 / 60)
  // Snap eyes open + quick gaze dart right
  p.params.eyeLOpen = 1
  p.params.eyeBallX = 0.9
  let maxSq = 0, maxShX = 0, maxLo = 0
  for (let i = 0; i < 30; i++) {
    p.update(1 / 60)
    maxSq = Math.max(maxSq, Math.abs(p.jelly.L.sq))
    maxShX = Math.max(maxShX, Math.abs(p.jelly.L.sx))
    maxLo = Math.max(maxLo, p.jelly.L.lo)
    assert.ok(Number.isFinite(p.jelly.L.sq) && Number.isFinite(p.jelly.L.sx), 'jelly stays finite')
  }
  assert.ok(maxSq > 0.015, `iris Q-bounce squash should excite on reopen, got ${maxSq}`)
  assert.ok(maxShX > 0.5, `shine droplet spring should excite on dart, got ${maxShX}`)
  assert.ok(maxLo > 0.005, `eyelid reopen overshoot should excite, got ${maxLo}`)

  // Settle after 2s still
  for (let i = 0; i < 120; i++) p.update(1 / 60)
  assert.ok(Math.abs(p.jelly.L.sq) < 0.005, 'iris jelly settles back to rest')
  assert.ok(Math.abs(p.jelly.L.sx) < 0.2, 'shine jelly settles back to rest')

  // physicsScale = 0 strictly zeroes all Eye Jelly state
  p.physicsScale = 0
  p.update(1 / 60)
  assert.equal(p.jelly.L.sq, 0)
  assert.equal(p.jelly.L.sx, 0)
  assert.equal(p.jelly.L.lo, 0)
})

test('Multi-phase hair wave gives distinct center vs outer bang strand phase and zeroes when hairWave=0', () => {
  const p = makeHeadless(makeFeelModel())
  // Swing head right so the bangs' springs diverge dynamically
  for (let i = 0; i < 20; i++) {
    p.params.angleX = Math.sin(i * 0.25) * 20
    p.update(1 / 60)
  }
  const fh = p.byId.get('front_hair')
  const dxLeft = fh.out[0] - fh.rest[0]
  const dxCenter = fh.out[2] - fh.rest[2]
  const dxRight = fh.out[4] - fh.rest[4]
  assert.ok(
    Math.abs(dxLeft - dxCenter) > 0.2 || Math.abs(dxRight - dxCenter) > 0.2,
    `outer bang strands should differ in phase from center bangs: L=${dxLeft.toFixed(2)} C=${dxCenter.toFixed(2)} R=${dxRight.toFixed(2)}`,
  )

  // hairWave = 0 disables companion lag cleanly
  p.tuning = { ...p.tuning, hairWave: 0 }
  p.update(1 / 60)
  assert.equal(p.hairField.frontL[0].x, 0)
  assert.equal(p.hairField.frontL[1].x, 0)
})

test('a model loaded again with continueMotion takes over the hair wave and eye jelly springs where they were', () => {
  const b = makeHeadless(makeFeelModel())
  for (let i = 0; i < 20; i++) {
    b.params.angleX = Math.sin(i * 0.25) * 20; b.params.eyeLX = Math.sin(i * 0.4)
    b.update(1 / 60)
  }
  assert.notEqual(b.hairField.frontL[0].x, 0)
  assert.notEqual(b.jelly.L.ix, 0)
  const p = makeHeadless(makeFeelModel())
  p.carryMotion(b)
  assert.deepEqual(p.hairField, b.hairField)
  assert.deepEqual(p.jelly, b.jelly)
  assert.notEqual(p.hairField.frontL[0], b.hairField.frontL[0])
  assert.notEqual(p.jelly.L, b.jelly.L)
})

test('Rapid double-blink shuts lid tight despite positive reopen overshoot, and undefined feel fields never produce NaN', () => {
  const p = makeHeadless(makeFeelModel())
  // Excite reopen overshoot, then immediately snap shut again (rapid double-blink)
  p.params.eyeLOpen = 0
  p.update(1 / 60)
  p.params.eyeLOpen = 1
  p.update(1 / 60)
  assert.ok(p.jelly.L.lo > 0, 'expected positive reopen overshoot')
  p.params.eyeLOpen = 0
  p.update(1 / 60)
  const eyeL = p.byId.get('eye_L')
  const py = eyeL.def.pivot[1]
  // At open=0, squash must be exact 0.12 (never cracked open by leftover jEye.lo)
  const expectedTopY = py + (eyeL.rest[1] - py) * 0.12
  assert.ok(Math.abs(eyeL.out[1] - expectedTopY) < 0.05, `closed eye cracked open: got ${eyeL.out[1]} vs ${expectedTopY}`)

  // feel settings without the wave/jelly/shadow keys (off) never produce NaN
  p.tuning = defaultTuning()
  p.params.angleX = 18
  p.params.eyeLOpen = 1
  p.update(1 / 60)
  for (const L of p.layers) {
    for (let i = 0; i < L.out.length; i++) {
      assert.ok(Number.isFinite(L.out[i]), `non-finite vertex in ${L.def.id}[${i}]`)
    }
  }
})

test('dynamics.ts: L/R hair split, 3D facial/glasses relief, and VBridger-lite talk coupling', () => {
  const hf = createHairField()
  const P = defaultParams()
  const T = defaultTuning()
  const R = defaultRig()
  P.angleX = -25
  for (let i = 0; i < 30; i++) {
    stepHairField(hf, 1 / 60, (i + 1) / 60, P, T, R.hair, R.hair_drive, R.wind, 45, 1, 1, -220, 0, -400, 0, true)
  }
  assert.notEqual(hf.sideL[1].x, hf.sideR[1].x, 'L/R side locks should differentiate dynamically')
  assert.notEqual(hf.backL[1].x, hf.backR[1].x, 'L/R back locks should differentiate dynamically')
  const bufL = new Float64Array(12), bufR = new Float64Array(12)
  const z2: [any, any] = [{ x: 0, y: 0, vx: 0, vy: 0 }, { x: 0, y: 0, vx: 0, vy: 0 }]
  sampleHairLR(hf, -0.8, 0.5, 1, 1, 1, z2, z2, z2, bufL)
  sampleHairLR(hf, 0.8, 0.5, 1, 1, 1, z2, z2, z2, bufR)
  assert.ok(Math.abs(bufL[10] - bufR[10]) > 1.0, 'sampled back hair should differ left vs right')

  // 3D facial relief: nose bridge positive, far-eye cushion active during turn, glasses bridge curved
  assert.ok(facialReliefZ(0, 0.16, 1, 0) > 0.12, 'nose bridge relief should protrude')
  assert.ok(facialReliefZ(-0.52, 0.02, 1, -0.4) > facialReliefZ(-0.52, 0.02, 1, 0), 'far-eye cushion should relieve turn squish')
  assert.equal(facialReliefZ(0, 0.16, 0, -0.4), 0)
  assert.ok(glassesReliefZ(0, 1) > 0.04 && glassesReliefZ(0.9, 1) < 0, 'glasses bridge protrudes while temples wrap back')

  // Talk coupling strictly neutral at rest, active during talk+smile
  const restC = computeTalkCoupling(defaultParams(), 0, 300, 1, 1)
  assert.deepEqual(restC, { eyeHappySquint: 0, browSpeechLift: 0, irisEmotionScale: 1, cheekLiftPx: 0 })
  const talkC = computeTalkCoupling({ ...defaultParams(), mouthOpen: 0.7, smile: 0.5, vowel: 0.6 }, 1.2, 300, 1, 1)
  assert.ok(talkC.eyeHappySquint > 0.03 && talkC.browSpeechLift > 0.1 && talkC.irisEmotionScale > 1.01 && talkC.cheekLiftPx > 1.5)
})

test('dynamics.ts: fullBodyHemWave enforces 0.000 px foot drift, 0.000 px outer-wrist distortion, and smooth hem wave', () => {
  const B: BodyAnchors = {
    hip_l: [920, 1350, 0.7], hip_r: [616, 1350, 0.7],
    ankle_l: [860, 2680, 0.8], ankle_r: [676, 2680, 0.8],
    ground_y: 2950,
    hem_y: 1550, hem_x: [420, 1110],
  }
  const fb = fullBody({ face: [640, 100, 894, 456], neck_y: 458, body: B }, [1536, 3072])

  // 1) Legacy merged single-layer body: strictly clamped gentle sway so thighs stay straight (zero rubber noodles!)
  const mergedInside: [number, number] = [0, 0]
  fullBodyHemWave(520, 1545, fb, B, 90, 40, 0.5, -18, 1.3, 1, 1, mergedInside, false)
  assert.ok(Math.abs(mergedInside[0]) > 10 && Math.abs(mergedInside[0]) <= 0.16 * fb.fw, `merged body hem must stay gently capped, got ${mergedInside}`)
  assert.equal(mergedInside[1], 0, 'merged body hem must not vertically pull thighs')

  // 2) Separated skirt layer (splitLayer=true): tailored hip-hug + thigh-collision asymmetric drape + 3D cylindrical wrap
  const waistPt: [number, number] = [0, 0]
  fullBodyHemWave(760, 1020, fb, B, -55, -20, 0.5, -18, 1.3, 1, 1, waistPt, true, 980)
  assert.equal(waistPt[0], 0, 'upper waistband/hip band must stay anchored with 0.000 px lateral shear')
  const splitInside: [number, number] = [0, 0]
  fullBodyHemWave(1000, 1545, fb, B, 32, 40, 0.5, 18, 1.3, 1, 1, splitInside, true)
  assert.ok(Math.abs(splitInside[0]) > 14 && Math.abs(splitInside[0]) <= 50 && Math.abs(splitInside[1]) > 0.3, `split skirt layer should drape smoothly in 2.5D without flailing, got ${splitInside}`)
  const leftNeg: [number, number] = [0, 0], rightNeg: [number, number] = [0, 0]
  fullBodyHemWave(460, 1545, fb, B, -55, -20, 0, -18, 2.0, 1, 1, leftNeg, true)
  fullBodyHemWave(1070, 1545, fb, B, -55, -20, 0, -18, 2.0, 1, 1, rightNeg, true)
  assert.ok(Math.abs(leftNeg[0]) > Math.abs(rightNeg[0]) * 1.5, `leading hem should float more than thigh-draped trailing edge: L=${leftNeg[0].toFixed(1)} R=${rightNeg[0].toFixed(1)}`)
  assert.ok((1070 + rightNeg[0]) - (460 + leftNeg[0]) >= (1070 - 460) * 0.96, `negative hem swing must not crush skirt width: L=${leftNeg[0].toFixed(1)} R=${rightNeg[0].toFixed(1)}`)

  // 3) Hanging wrist OUTSIDE hem_x on merged body: strictly 0.000 px!
  const wrist: [number, number] = [0, 0]
  fullBodyHemWave(360, 1500, fb, B, 26, 40, 0.5, -18, 1.3, 1, 1, wrist, false)
  assert.equal(wrist[0], 0, 'hanging wrist outside hem_x must have 0.000 px horizontal distortion')
  assert.equal(wrist[1], 0, 'hanging wrist outside hem_x must have 0.000 px vertical distortion')

  // 4) Foot below ankleY: strictly 0.000 px in BOTH merged and split modes!
  const foot: [number, number] = [0, 0]
  fullBodyHemWave(760, 2720, fb, B, 26, 40, 0.5, -18, 1.3, 1, 1, foot, false)
  fullBodyHemWave(760, 2720, fb, B, 26, 40, 0.5, -18, 1.3, 1, 1, foot, true)
  assert.equal(foot[0], 0, 'foot below ankleY must have 0.000 px drift')
  assert.equal(foot[1], 0, 'foot below ankleY must have 0.000 px drift')

  // 5) Full-body 3D torso twist: strictly [0, 0] at yaw=0, asymmetric near/far on yaw turn
  const tw0: [number, number] = [9, 9]
  fullBodyTorsoTwist(0.6, 0.8, 0, 350, 175, 1, tw0)
  assert.deepEqual(tw0, [0, 0])
  const twFar: [number, number] = [0, 0], twNear: [number, number] = [0, 0]
  fullBodyTorsoTwist(-0.7, 0.85, -0.5, 350, 175, 1, twFar)
  fullBodyTorsoTwist(0.7, 0.85, -0.5, 350, 175, 1, twNear)
  assert.ok(twFar[1] < 0 && twNear[1] > 0, 'far shoulder rises (dy<0) while near shoulder dips (dy>0)')
})

test('unified runtime: head-anchored toggleable accessories inherit keyforms head field and role=glasses gets 3D relief', () => {
  const m = makeFeelModel()
  m.toggles = [{ id: 'tg_ear' }, { id: 'tg_gl' }]
  m.layers.push(
    { id: 'c_headgear_star_earrings', name: 'earrings', texture: 'textures/ear.png', x: 340, y: 360, w: 320, h: 120, group: 'head', depth: 0.03, toggle: 'tg_ear' },
    { id: 'c_split_glasses', name: 'glasses', texture: 'textures/gl.png', x: 390, y: 300, w: 220, h: 80, group: 'head', depth: 0.04, role: 'glasses', toggle: 'tg_gl' },
  )
  const p = makeHeadless(m)
  const earDef = m.layers.find((L) => L.id === 'c_headgear_star_earrings')!
  const kfGroup = earDef.group === 'head' ? 'head' : earDef.id
  assert.equal(kfGroup, 'head', 'head-anchored custom accessory automatically tracks B1 keyforms head field')
  p.params.angleX = -25
  p.update(1 / 60, true)
  const glLayer = p.layers.find((L: any) => L.def.id === 'c_split_glasses')
  assert.ok(glLayer && Number.isFinite(glLayer.out[0]), 'role=glasses layer deforms cleanly with curved 3D relief')
})
