import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { FEATURES, readModel } from '../src/runtime/format'
import { defaultParams } from '../src/runtime/params'
import type { LayerDef, ModelDef } from '../src/runtime/model'
import { Puppet } from '../src/runtime/puppet'
import { TOGGLE_FADE, TOGGLE_SENTINEL, ToggleStore } from '../src/runtime/toggles'
import { headless, recordDraws } from './headless'

function v4WithToggles(requires?: string[]) {
  return {
    format: 'livliv-model',
    version: 4,
    name: 'ToggleDemo',
    meta: { generator: { name: 'livemaker' } },
    ...(requires ? { requires } : {}),
    canvas: [1000, 1000] as [number, number],
    anchors: {
      head: { cx: 500, cy: 400, rx: 160, ry: 180 },
      face: [340, 220, 660, 580] as [number, number, number, number],
      neck_y: 600, top_y: 120, bottom_y: 1000, hair_root_y: 220,
      eyes: [[390, 360, 450, 410], [550, 360, 610, 410]] as [number, number, number, number][],
    },
    expressions: [
      { id: 'smile', label: { en: 'Smile', zh: '笑' } },
      { id: 'shy', label: { en: 'Shy', zh: '害羞' } },
    ],
    toggles: [
      { id: 'glasses_orig', group: 'eyewear', default: true, label: { en: 'Classic Glasses', zh: '经典眼镜' }, hotkey: '1' },
      { id: 'glasses_sun', group: 'eyewear', default: true, label: { en: 'Sunglasses', zh: '墨镜' } }, // second default-on -> coerced off
      { id: 'halo', default: false, label: { en: 'Halo', zh: '光环' } },
      { id: 'star_fx', default: true },
      { id: 'badge', default: true },
    ],
    layers: [
      { id: 'face', texture: 'textures/face.png', x: 300, y: 200, w: 400, h: 400, group: 'head', depth: 0 },
      { id: 'base_shine', texture: 'textures/base_shine.png', x: 400, y: 365, w: 30, h: 30, group: 'head', depth: 0.05, toggle: '!halo' },
      {
        id: 'c_glasses_orig', texture: 'textures/glasses_orig.png', x: 360, y: 340, w: 280, h: 100, group: 'head', depth: 0.12,
        toggle: 'glasses_orig',
        show: { [TOGGLE_SENTINEL]: 1 },
      },
      {
        id: 'c_glasses_sun', texture: 'textures/glasses_sun.png', x: 360, y: 340, w: 280, h: 100, group: 'head', depth: 0.12,
        toggle: 'glasses_sun',
        show: { [TOGGLE_SENTINEL]: 1 },
      },
      {
        id: 'c_halo', texture: 'textures/halo.png', x: 380, y: 120, w: 240, h: 80, group: 'hair_front', depth: 0.2,
        toggle: 'halo',
        show: { [TOGGLE_SENTINEL]: 1 },
      },
      {
        id: 'c_star_smile', texture: 'textures/star.png', x: 380, y: 340, w: 240, h: 80, group: 'head', depth: 0.15,
        toggle: 'star_fx',
        show: { [TOGGLE_SENTINEL]: 1 },
        toggle_show: { smile: 1 },
      },
      {
        id: 'c_blush_hide', texture: 'textures/badge.png', x: 400, y: 650, w: 80, h: 80, group: 'body', depth: 0.05,
        toggle: 'badge',
        show: { [TOGGLE_SENTINEL]: 1 },
        hide: { shy: 1 },
      },
    ],
  }
}

test('format validates format 4.3 toggles[], negated layer.toggle, and advertises toggles feature', () => {
  assert.ok(FEATURES.includes('toggles'))
  const mSoft = readModel(v4WithToggles())
  assert.equal(mSoft.toggles?.length, 5)
  assert.equal(mSoft.layers[1].toggle, '!halo')
  assert.equal(mSoft.layers[2].toggle, 'glasses_orig')
  const mStrict = readModel(v4WithToggles(['toggles']))
  assert.equal(mStrict.layers.length, 7)

  const bad1 = v4WithToggles()
  ;(bad1.layers[2] as Record<string, unknown>).toggle = 123
  assert.throws(() => readModel(bad1), /toggle is not text/)

  const bad2 = v4WithToggles()
  ;(bad2.layers[2] as Record<string, unknown>).toggle = '!'
  assert.throws(() => readModel(bad2), /toggle is not a valid id/)

  const bad3 = v4WithToggles()
  ;(bad3.toggles[0] as Record<string, unknown>).default = 'yes'
  assert.throws(() => readModel(bad3), /default is not a boolean/)
})

test('ToggleStore: the declared slots, 180 ms fade, group exclusivity, negated toggles, carry() exclusivity; an undeclared slot is off', () => {
  const m = readModel(v4WithToggles())
  const store = new ToggleStore(m.toggles)

  // First default-on in group wins; second coerced off; labels & hotkey kept (the Player picks the label)
  const byId = Object.fromEntries(store.list().map((t) => [t.id, t]))
  assert.equal(byId.glasses_orig.defaultOn, true)
  assert.deepEqual(byId.glasses_orig.labels, { en: 'Classic Glasses', zh: '经典眼镜' })
  assert.equal(byId.glasses_orig.hotkey, '1')
  assert.equal(byId.glasses_sun.defaultOn, false, 'second default-on in eyewear group is coerced off')
  assert.equal(byId.halo.defaultOn, false)
  assert.deepEqual(store.state(), { glasses_orig: true, glasses_sun: false, halo: false, star_fx: true, badge: true })
  assert.equal(store.alpha('glasses_orig'), 1)
  assert.equal(store.alpha('glasses_sun'), 0)

  // Negated toggle "!halo": visible when halo is off, fades out when halo turns on
  const exprs: Record<string, number> = { smile: 1, shy: 1 }
  const exprOf = (k: string) => exprs[k] ?? 0
  assert.equal(store.layerAlpha(m.layers[1], exprOf), 1, 'base_shine (!halo) shown while halo=off')
  assert.equal(store.layerAlpha(m.layers[2], exprOf), 1, 'glasses_orig ignores x_toggle sentinel and stays orthogonal to expressions')

  // Switch eyewear group -> smooth 180ms fade
  assert.equal(store.set('glasses_sun', true), true)
  assert.equal(store.set('nonexistent', true), false)
  store.step(TOGGLE_FADE / 2)
  assert.ok(Math.abs(store.alpha('glasses_orig') - 0.5) < 1e-6)
  assert.ok(Math.abs(store.alpha('glasses_sun') - 0.5) < 1e-6)
  store.step(TOGGLE_FADE / 2)
  assert.equal(store.alpha('glasses_orig'), 0)
  assert.equal(store.alpha('glasses_sun'), 1)

  // Negated toggle flips smoothly when halo turns on
  store.set('halo', true)
  store.step(TOGGLE_FADE)
  assert.equal(store.layerAlpha(m.layers[1], exprOf), 0, 'base_shine (!halo) hidden when halo=on')
  assert.equal(store.layerAlpha(m.layers[4], exprOf), 1, 'halo visible when halo=on')

  // Expression-linked toggle_show x toggle
  exprs.smile = 0
  assert.equal(store.layerAlpha(m.layers[5], exprOf), 0)
  exprs.smile = 0.6
  assert.ok(Math.abs(store.layerAlpha(m.layers[5], exprOf) - 0.6) < 1e-6)
  store.set('star_fx', false, true)
  assert.equal(store.layerAlpha(m.layers[5], exprOf), 0)

  // Hide expression x toggle
  exprs.shy = 1
  assert.equal(store.layerAlpha(m.layers[6], exprOf), 0)
  exprs.shy = 0
  assert.equal(store.layerAlpha(m.layers[6], exprOf), 1)

  // setMany switches atomically (off first, then on)
  store.setMany({ glasses_orig: true, halo: false, badge: false }, true)
  assert.deepEqual(store.state(), { glasses_orig: true, glasses_sun: false, halo: false, star_fx: false, badge: false })

  // carry() enforces group exclusivity even when the new model adds a default-on sibling in the same group!
  const nextModel = readModel({
    ...v4WithToggles(),
    toggles: [
      { id: 'glasses_new', group: 'eyewear', default: true },
      { id: 'glasses_orig', group: 'eyewear', default: false },
      { id: 'halo', default: false },
    ],
  })
  const nextStore = new ToggleStore(nextModel.toggles)
  assert.equal(nextStore.state().glasses_new, true, 'fresh model starts with glasses_new on')
  nextStore.carry(store)
  assert.equal(nextStore.state().glasses_orig, true, 'carried glasses_orig stays on')
  assert.equal(nextStore.state().glasses_new, false, 'newly added default-on sibling coerced off by carry()')

  // a slot the model does not declare is off: its layer hidden, a "!" layer of it shown
  assert.equal(store.layerAlpha({ toggle: 'nowhere' }, exprOf), 0)
  assert.equal(store.layerAlpha({ toggle: '!nowhere' }, exprOf), 1)
  assert.equal(store.set('nowhere', true), false)
})

test('pre-0.7 soft-degradation: x_toggle sentinel hides all optional toggle layers while core layers stay visible', async () => {
  const raw = v4WithToggles()
  const parsed = readModel(raw)

  // Pure pre-0.7 moodAlpha semantics (unknown show key x_toggle evaluates to 0)
  const pre07MoodAlpha = (L: LayerDef, exprs: Record<string, number>) => {
    const sum = (m?: Record<string, number>) => Object.entries(m || {}).reduce((a, [k, v]) => a + v * (exprs[k] ?? 0), 0)
    return (L.show ? Math.min(1, sum(L.show)) : 1) * (L.hide ? 1 - Math.min(1, sum(L.hide)) : 1)
  }
  const activeExprs = { smile: 1, shy: 0 }
  assert.equal(pre07MoodAlpha(parsed.layers[0], activeExprs), 1, 'face stays visible on pre-0.7')
  assert.equal(pre07MoodAlpha(parsed.layers[1], activeExprs), 1, 'base_shine (!halo) stays visible on pre-0.7')
  for (let i = 2; i < parsed.layers.length; i++) {
    assert.equal(pre07MoodAlpha(parsed.layers[i], activeExprs), 0, `optional toggle layer ${parsed.layers[i].id} hidden on pre-0.7`)
  }

  // Optional real v0.6.2 runtime cross-check when LIVLIV_062_RUNTIME env var is provided locally
  const oldRoot = process.env.LIVLIV_062_RUNTIME
  if (oldRoot && existsSync(`${oldRoot}/format.ts`)) {
    const oldFmt = await import(`${oldRoot}/format.ts`)
    const oldPup = await import(`${oldRoot}/puppet.ts`)
    const oldParsed = oldFmt.readModel(raw)
    assert.equal(oldParsed.layers.length, 7)
    const oldP = Object.create(oldPup.Puppet.prototype) as Puppet & Record<string, any>
    oldP.model = oldParsed; oldP.params = defaultParams(); oldP.expr = { shy: 0 }; oldP.smileShown = 1
    oldP.hidden = new Set(); oldP.bodyHidden = false; oldP.headHidden = false
    assert.equal(oldP.shown({ def: oldParsed.layers[0] }), true)
    assert.equal(oldP.shown({ def: oldParsed.layers[1] }), true)
    for (let i = 2; i < oldParsed.layers.length; i++) {
      assert.equal(oldP.shown({ def: oldParsed.layers[i] }), false)
    }
    assert.throws(
      () => oldFmt.readModel(v4WithToggles(['toggles'])),
      (e: { code?: string }) => e.code === 'missing-feature',
    )
  }
})

test('a layer its toggle turns off is not drawn, whatever its role (eyes, lids, blush, expressions, brows); on, it is', (t) => {
  const own = [
    { id: 'eye_L', role: 'eye_L' }, { id: 'lid_L', role: 'lid_L' }, { id: 'blush', role: 'blush', blush: { shy: 1 } },
    { id: 'expr_shy', role: 'expr', expression: 'shy' }, { id: 'expr_shy_brows', role: 'expr_brows', expression: 'shy' },
    { id: 'brows' }, { id: 'scarf' },
  ]
  const m = readModel({
    ...v4WithToggles(), toggles: [{ id: 'hat', default: false }],
    layers: own.map((L, i) => ({ texture: `textures/${L.id}.png`, x: 300, y: 300 + 10 * i, w: 100, h: 40, group: 'head', depth: 0.1, toggle: 'hat', ...L })),
  })
  const p = headless(m)
  p.params.eyeLOpen = 0.2; p.expr.shy = 1
  const drawn = recordDraws(p, t)
  p.update(0); p.render()
  assert.deepEqual(drawn.map((d) => d.id), [])
  p.setToggles({ hat: true }, true)
  p.update(0); p.render()
  assert.deepEqual([...new Set(drawn.map((d) => d.id))].sort(), own.map((L) => L.id).sort())
})
