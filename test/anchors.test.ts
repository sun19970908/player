import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectedAnchor } from '../src/anchors'
import { BodyPlayer, type Body } from '../src/body'
import { PngBody } from '../src/png'
import { defaultParams } from '../src/runtime/params'
import type { ModelDef } from '../src/runtime/model'
import { bare } from './headless'

test('projected anchors use canvas aspect for clockwise rotation and width', () => {
  const a = projectedAnchor([.5, .3], [.6, .4], 2)
  assert.ok(Math.abs(a.rotation - Math.atan2(.2, .1)) < 1e-12)
  assert.ok(Math.abs(a.scale - Math.sqrt(.05) * 2) < 1e-12)
})

test('PNG attachments follow the drawn picture (head, body, eyes, crown) and pixel filtering can change without reloading', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap')
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async () => ({ width: 16, height: 32, close() {} }) })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'createImageBitmap', previous); else Reflect.deleteProperty(globalThis, 'createImageBitmap') })
  const g = { imageSmoothingEnabled: true, clearRect() {}, save() {}, translate() {}, rotate() {}, drawImage() {}, restore() {} }
  const canvas = { width: 0, height: 0, getContext: () => g } as unknown as HTMLCanvasElement
  const body = new PngBody()
  body.attach(canvas)
  await body.load(new Map([['closed.png', new Blob(['test'])], ['open.png', new Blob(['test'])]]))
  const pose = { params: defaultParams(), move: { x: 0, y: 0, s: 1 }, expr: {} }
  pose.params.breath = 0
  body.render(canvas, pose, 200, 400)
  assert.equal(g.imageSmoothingEnabled, true)
  const head = body.anchor('head')!, torso = body.anchor('body')!, eyes = body.anchor('eyes')!, crown = body.anchor('crown')!
  assert.ok(Math.abs(head.x - .5) < 1e-12 && Math.abs(head.y - .26) < 1e-12)
  assert.ok(Math.abs(torso.y - .65) < 1e-12)
  assert.ok(Math.abs(eyes.x - .5) < 1e-12 && Math.abs(eyes.y - .26) < 1e-12 && eyes.scale < head.scale)
  assert.ok(Math.abs(crown.x - .5) < 1e-12 && Math.abs(crown.y - .13) < 1e-12 && crown.y < head.y)
  head.x = 99; assert.equal(body.anchor('head')!.x, .5, 'anchor snapshots do not mutate the renderer')
  body.pixelated = true; pose.move.x = .2; pose.move.y = .1
  body.render(canvas, pose, 200, 400)
  assert.equal(g.imageSmoothingEnabled, false)
  assert.ok(Math.abs(body.anchor('head')!.x - .6) < 1e-12)
  assert.ok(Math.abs(body.anchor('head')!.y - .21) < 1e-12)
  assert.ok(Math.abs(body.anchor('crown')!.x - .6) < 1e-12)
  pose.params.angleZ = 40
  body.render(canvas, pose, 200, 400)
  assert.ok(Math.abs(body.anchor('head')!.rotation - Math.PI / 18) < 1e-12)
  assert.ok(Math.abs(body.anchor('eyes')!.rotation - Math.PI / 18) < 1e-12)
  assert.ok(Math.abs(body.anchor('crown')!.rotation - Math.PI / 18) < 1e-12)
  body.dispose(); assert.equal(body.anchor('head'), null); assert.equal(body.anchor('eyes'), null); assert.equal(body.anchor('crown'), null)
})

test('custom Body without anchor() returns null for body, eyes, and crown', () => {
  const custom: Body = {
    format: 'custom',
    async load() { return { name: 'Custom', expressions: [] } },
    render() {},
    head() { return { x: 0.5, y: 0.3, rx: 0.15, ry: 0.12 } },
    dispose() {},
  }
  const player = Object.create(BodyPlayer.prototype) as BodyPlayer & { info: object; disposed: boolean; canvas: { clientWidth: number; clientHeight: number; width: number; height: number } }
  ;(player as unknown as { body: Body }).body = custom
  player.info = { name: 'Custom', format: 'custom', expressions: [], meta: null }
  player.disposed = false
  player.canvas = { width: 200, height: 200, clientWidth: 200, clientHeight: 200 }
  assert.ok(player.getAnchor('head') !== null)
  assert.equal(player.getAnchor('body'), null)
  assert.equal(player.getAnchor('eyes'), null)
  assert.equal(player.getAnchor('crown'), null)
})

test('Puppet.anchor computes eyes (including tilt, single eye, missing) and crown (clamped to top_y)', () => {
  const baseModel: ModelDef = {
    format: 'livemaker-puppet', version: 3, name: 'A', canvas: [1000, 1000],
    anchors: {
      head: { cx: 500, cy: 400, rx: 160, ry: 180 },
      face: [340, 220, 660, 580],
      neck_y: 600, top_y: 120, bottom_y: 1000, hair_root_y: 220,
      eyes: [[390, 360, 450, 410], [550, 380, 610, 430]], // slight tilt: L center (420,385), R center (580,405)
    },
    layers: [],
  }
  const p = Object.assign(bare(), { model: baseModel, anchorModel: baseModel })
  p.tuning = { turn: 1, nod: 1, hair: 1, blink: 1, expr: 1, mouth: 1, breath: 1 }
  p.rig = { yaw: 0.28, pitch: 0.22, roll: 0.9, bulge: 0, bulge_shape: 0, hair_limit: 0.3, wind: 0, breath: 0, sway: 0, brow: 0.06, pitch_ease: 0,
    hair: { front: [1, 1, 1, 1, 1], back: [1, 1, 1, 1, 1] }, body: { yaw: 0.3, roll: 0.3, breath: 0, bust: 0 } }
  p.lastView = [2 / 1000, 2 / 1000, -1, -1, 1000, 1000] // model px -> clip [-1, 1], canvas share = px / 1000
  const eyes = p.anchor('eyes')!
  assert.ok(Math.abs(eyes.x - 0.5) < 1e-6, `eyes.x=${eyes.x}`)
  assert.ok(Math.abs(eyes.y - 0.395) < 1e-6, `eyes.y=${eyes.y}`)
  assert.ok(Math.abs(eyes.rotation - Math.atan2(20, 160)) < 1e-6)
  assert.ok(Math.abs(eyes.scale - Math.hypot(160, 20) / 1000) < 1e-6)

  const crown = p.anchor('crown')!
  assert.ok(Math.abs(crown.x - 0.5) < 1e-6)
  assert.ok(Math.abs(crown.y - 0.22) < 1e-6, 'crown sits on skull top (220), not above ears (top_y=120)')
  assert.ok(Math.abs(crown.scale - 0.32) < 1e-6)

  // When top_y is lower than head.cy - head.ry (e.g. tight crop), crown clamps to top_y
  baseModel.anchors.top_y = 260
  const crownClamped = p.anchor('crown')!
  assert.ok(Math.abs(crownClamped.y - 0.26) < 1e-6)

  // Head roll rotates both eyes and crown anchors
  p.params.angleZ = 20
  const crownRolled = p.anchor('crown')!
  assert.ok(crownRolled.rotation > 0.25, 'crown rotates with head roll')

  // Single eye & missing eyes edge cases
  p.params.angleZ = 0
  baseModel.anchors.eyes = [[400, 360, 480, 420]]
  const oneEye = p.anchor('eyes')!
  assert.ok(Math.abs(oneEye.x - 0.44) < 1e-6 && Math.abs(oneEye.scale - 0.08) < 1e-6)
  baseModel.anchors.eyes = []
  assert.equal(p.anchor('eyes'), null)
  delete baseModel.anchors.eyes
  assert.equal(p.anchor('eyes'), null)
})
