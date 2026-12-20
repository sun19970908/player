// The smile patch's own eyes, without a GPU: their switch (stepSmileEyes) and how opaque they are drawn
// (smileEyesShown, smileEyesAlpha), against the rest of the patch (patchAlpha). The patch's closed eyes used to fade with
// it, over the open ones: any smile held between 0.3 and 0.7 showed two pairs of eyes. Switching them on their own
// everywhere (0.7.4 as first built) put them a frame or two behind the mouth in a quick switch of faces. Puppet.update
// eases the smile shown toward params.smile at dt * 7, as here, and goes by params.smile for where it is going
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SMILE_EYES, patchAlpha, smileEyesAlpha, smileEyesShown, stepSmileEyes } from '../src/runtime/params'

/** a smile played at `fps` frame by frame from `from` (its eyes as there: e0 = 1 shown, 0 not) toward each target in
 *  turn, held `hold` s each: per frame the smile shown, the patch's alpha and its eyes' */
function play(targets: number[], { fps = 60, hold = 2, from = 0, e0 = 0, on0 = false } = {}) {
  let w = from, e = e0, on = on0, shown = e0
  const frames: { w: number; a: number; eyes: number }[] = []
  for (const target of targets) {
    for (let i = 0; i < Math.round(hold * fps); i++) {
      const dt = 1 / fps, before = w
      w += (target - w) * Math.min(1, dt * 7);
      [e, on] = stepSmileEyes(e, on, w, dt)
      shown = smileEyesShown(shown, e, w, target, dt, before)
      const a = patchAlpha(w)
      frames.push({ w, a, eyes: smileEyesAlpha(shown, a) })
    }
  }
  return frames
}

/** no frame moves the eyes further than one of the switch's own fade steps at its steepest, beyond what the rest of the
 *  patch moved that frame */
const steepest = (fps: number) => Math.min(1, 1.5 / (fps * SMILE_EYES.fade)) + 1e-9

test('a smile held anywhere shows one pair of eyes, whichever way it came', () => {
  for (let v = 0; v <= 1.0001; v += 0.01) {
    for (const from of [0, 1]) {
      const f = play([v], { from, e0: from, on0: from === 1 })
      const { eyes } = f[f.length - 1]
      // (a smile held at 0.7 draws its eyes as its patch, 1 - 1e-12: as 0.7.3 did)
      assert.ok(eyes < 1e-9 || eyes > 1 - 1e-9, `held ${v.toFixed(2)} from ${from}: the smile's eyes at ${eyes}`)
    }
  }
})

test('where the patch is hidden or whole its eyes are too, whatever the switch says', () => {
  for (const e of [0, 0.3, 0.5, 0.9, 1]) {
    assert.equal(smileEyesAlpha(e, 0), 0)
    assert.equal(smileEyesAlpha(e, 1), 1)
  }
  for (const w of [0, 0.1, 0.3, 0.7, 0.8, 1]) {
    for (const e of [0, 1]) {
      const a = patchAlpha(w)
      if (a === 0 || a === 1) assert.equal(smileEyesAlpha(e, a), a, `smile ${w}`)
    }
  }
})

test('the switch has a dead band: on above it, off below it, kept inside it', () => {
  assert.deepEqual(stepSmileEyes(0, false, SMILE_EYES.on, 0), [0, true])
  assert.deepEqual(stepSmileEyes(1, true, SMILE_EYES.off, 0), [1, false])
  assert.deepEqual(stepSmileEyes(0, false, 0.5, 1), [0, false])
  assert.deepEqual(stepSmileEyes(1, true, 0.5, 1), [1, true])
  // a tracked smile wavering around the middle (±0.015, as a webcam's does) never switches
  let e = 0, on = false
  for (let i = 0; i < 600; i++) [e, on] = stepSmileEyes(e, on, 0.5 + 0.015 * Math.sin(i * 0.7), 1 / 60)
  assert.deepEqual([e, on], [0, false])
  // a time step backwards (or none) moves nothing; a long one finishes the switch
  assert.deepEqual(stepSmileEyes(0.5, true, 0.9, -1), [0.5, true])
  assert.deepEqual(stepSmileEyes(0, true, 0.9, 10), [1, true])
})

test('a smile coming whole or going takes its eyes along with the rest of it, never behind it, at 60, 30 and 24 fps', () => {
  for (const fps of [60, 30, 24]) {
    for (const [from, to] of [[0, 1], [1, 0], [0, 0.8], [0.9, 0.2], [0.6, 1], [0.4, 0]]) {
      const e0 = from >= 0.5 ? 1 : 0
      const f = play([to], { fps, from, e0, on0: e0 === 1, hold: 1 })
      for (const x of f) {
        // coming: never less than the rest of the patch (its eyes no later than its mouth); going: never more
        if (to > from) assert.ok(x.eyes >= x.a - 1e-9, `${fps} fps ${from}->${to}: eyes ${x.eyes.toFixed(3)} behind ${x.a.toFixed(3)}`)
        else assert.ok(x.eyes <= x.a + 1e-9, `${fps} fps ${from}->${to}: eyes ${x.eyes.toFixed(3)} behind ${x.a.toFixed(3)}`)
        // and from none or a whole smile exactly with it, as in 0.7.3
        if (from === 0 || from === 1) assert.equal(x.eyes, x.a, `${fps} fps ${from}->${to}`)
        assert.ok(Math.abs(x.eyes - x.a) <= 0.25, `${fps} fps ${from}->${to}: eyes ${x.eyes.toFixed(3)}, patch ${x.a.toFixed(3)}`)
      }
      let jump = 0
      for (let i = 1; i < f.length; i++) jump = Math.max(jump, Math.abs(f[i].eyes - f[i - 1].eyes) - Math.abs(f[i].a - f[i - 1].a))
      assert.ok(jump <= steepest(fps), `${fps} fps ${from}->${to}: a step of ${jump.toFixed(3)}`)
      assert.equal(f[f.length - 1].eyes, patchAlpha(to) >= 0.5 ? 1 : 0)
    }
  }
})

test('a smile coming in faster than the switch fades (a touch reaction: in 0.12 s) still has its eyes with it', () => {
  for (const fps of [30, 60, 144]) {
    for (const to of [0.8, 1]) {
      let w = 0, e = 0, on = false, shown = 0
      for (let i = 0; i < fps; i++) {
        const dt = 1 / fps, before = w
        w = Math.min(to, w + dt / 0.12);
        [e, on] = stepSmileEyes(e, on, w, dt)
        shown = smileEyesShown(shown, e, w, to, dt, before)
        const a = patchAlpha(w)
        assert.equal(smileEyesAlpha(shown, a), a, `${fps} fps to ${to}, frame ${i + 1}`)
      }
    }
  }
})

test('a smile asked for that eases through the middle (dozing, tracked, smoothed) shows one pair of eyes there', () => {
  // the smile asked for falls from 1 to 0 over half a second: while it is between 0.3 and 0.7 the eyes are the switch's
  let w = 1, e = 1, on = true, shown = 1
  const smooth01 = (x: number) => x * x * (3 - 2 * x)
  for (let i = 0; i < 60; i++) {
    const dt = 1 / 60, goal = Math.max(0, 1 - (i + 1) / 30), before = w
    w += (goal - w) * Math.min(1, dt * 7);
    [e, on] = stepSmileEyes(e, on, w, dt)
    shown = smileEyesShown(shown, e, w, goal, dt, before)
    if (goal > 0.3 && goal < 0.7) assert.ok(Math.abs(shown - smooth01(e)) < 1e-12, `frame ${i + 1}: ${shown} for the switch's ${smooth01(e)}`)
  }
  assert.equal(shown, 0)
})

test('a smile settling between hidden and whole switches its eyes in a short fade, at 60, 30 and 24 fps', () => {
  for (const fps of [60, 30, 24]) {
    for (const [from, to] of [[0, 0.6], [1, 0.4], [0, 0.69], [1, 0.31]]) {
      const e0 = from >= 0.5 ? 1 : 0
      const f = play([to], { fps, from, e0, on0: e0 === 1, hold: 1 })
      const between = f.filter((x) => x.eyes > 0 && x.eyes < 1)
      assert.ok(between.length * (1 / fps) <= SMILE_EYES.fade + 1 / fps, `${fps} fps ${from}->${to}: ${between.length} frames between`)
      let jump = 0
      for (let i = 1; i < f.length; i++) jump = Math.max(jump, Math.abs(f[i].eyes - f[i - 1].eyes) - Math.abs(f[i].a - f[i - 1].a))
      assert.ok(jump <= steepest(fps), `${fps} fps ${from}->${to}: a step of ${jump.toFixed(3)}`)
      assert.equal(f[f.length - 1].eyes, to >= 0.5 ? 1 : 0)
    }
  }
})

test('from a held half smile to a whole one or none, and back, the eyes never jump', () => {
  for (const fps of [60, 30, 24]) {
    for (const path of [[0.5, 1], [0.5, 0], [0.6, 0], [0.45, 1], [1, 0.5, 1], [0, 0.6, 0.35, 1, 0.5, 0]]) {
      const f = play(path, { fps, hold: 0.7 })
      let jump = 0
      for (let i = 1; i < f.length; i++) jump = Math.max(jump, Math.abs(f[i].eyes - f[i - 1].eyes) - Math.abs(f[i].a - f[i - 1].a))
      assert.ok(jump <= steepest(fps), `${fps} fps ${path.join('->')}: a step of ${jump.toFixed(3)}`)
    }
  }
})

test('a smile held between hidden and whole draws its eyes as 0.7.4 first did: the switch alone', () => {
  // the switch as it was, eased (smooth(0, 1, e)): what smileEyesShown gives when the smile asked for is in between
  const smooth01 = (x: number) => x * x * (3 - 2 * x)
  for (const fps of [60, 30, 24]) {
    for (const [from, to] of [[0, 0.6], [1, 0.4], [0, 0.45], [1, 0.55], [0.45, 0.6], [0.6, 0.5]]) {
      let w = from, e = from >= 0.5 ? 1 : 0, on = e === 1, shown = e
      for (let i = 0; i < fps; i++) {
        const dt = 1 / fps, before = w
        w += (to - w) * Math.min(1, dt * 7);
        [e, on] = stepSmileEyes(e, on, w, dt)
        shown = smileEyesShown(shown, e, w, to, dt, before)
        assert.equal(shown, smooth01(e), `${fps} fps ${from}->${to}, frame ${i + 1}`)
      }
    }
  }
})
