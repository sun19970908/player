// A Puppet with no GPU, for tests of its geometry: a real one (its own fields as a new one has them) over a WebGL2
// stand-in that answers every call and draws nothing
import type { TestContext } from 'node:test'
import { effectsOf } from '../src/runtime/dynamics'
import { defaultTuning, type Tuning } from '../src/runtime/params'
import type { LayerDef, ModelDef } from '../src/runtime/model'
import { Puppet } from '../src/runtime/puppet'
import { ToggleStore } from '../src/runtime/toggles'

export type Bare = Puppet & Record<string, any>

function noGL(): WebGL2RenderingContext {
  const own: Record<string, unknown> = { getShaderParameter: () => true, getProgramParameter: () => true, getError: () => 0 }
  return new Proxy(own, {
    get: (o, k) => (typeof k !== 'string' ? undefined : k in o ? o[k] : /^[A-Z0-9_]+$/.test(k) ? 0 : () => ({})),
  }) as unknown as WebGL2RenderingContext
}

export function bare(): Bare {
  const gl = noGL()
  return new Puppet({ getContext: () => gl } as unknown as HTMLCanvasElement) as Bare
}

/** the four corners of a layer's box */
export const quad = (d: LayerDef) => new Float32Array([d.x, d.y, d.x + d.w, d.y, d.x, d.y + d.h, d.x + d.w, d.y + d.h])

/** a layer as buildLayer would leave it, without its textures: its rest mesh and weights, those of a head layer unless
 *  `w` says otherwise */
export function layer(def: LayerDef, rest = quad(def), w: Record<string, unknown> = {}) {
  const n = rest.length / 2, f = (v: number) => new Float32Array(n).fill(v)
  return {
    def, tex: {}, frames: [], rest, out: new Float32Array(rest.length), tri: new Uint32Array(0),
    wHead: f(1), wPhys1: f(0), wPhys2: f(0), wFront: f(0), wSway: f(0), dep: f(def.depth), wJaw: f(0),
    wBrow: f(0), browSide: new Int8Array(n).fill(-1), browU: f(0), browCap: f(Infinity),
    stencilRef: 0, soft: 0, maskCh: -1, ...w,
  }
}

/** `model` on a bare Puppet as build() leaves it, each layer from `mesh` (layer() by default), its bangs, a highlight on
 *  its eye's iris; the tuning on top of the defaults, its effects as update() works them out */
export function headless(model: ModelDef, tuning: Partial<Tuning> = {}, mesh: (def: LayerDef) => object = (d) => layer(d)): Bare {
  const p = bare()
  p.model = model
  p.tuning = { ...defaultTuning(), ...tuning }
  p.toggleStore = new ToggleStore(model.toggles)
  p.layers = model.layers.map(mesh)
  p.byId = new Map(p.layers.map((L: Bare) => [L.def.id, L]))
  p.bangs = p.layers.filter((L: Bare) => L.def.group === 'hair_front').reduce((a: Bare | null, L: Bare) => (!a || L.def.w * L.def.h > a.def.w * a.def.h ? L : a), null)
  for (const L of p.layers) {
    const side = /^shine_([LR])$/.exec(L.def.role ?? '')?.[1]
    if (side) L.irisRef = p.layers.find((I: Bare) => I.def.role === `iris_${side}`)
  }
  p.fx = effectsOf(p.tuning, model.profile?.id === 'mascot', false, p.physicsScale)
  return p
}

/** what `p.render()` draws, frame by frame: each layer it draws (id, texture, opacity) recorded in the array returned, the
 *  view as a first frame has it on a 200 px canvas; `window` stands in for the browser's until `t` ends */
export function recordDraws(p: Bare, t: TestContext) {
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { devicePixelRatio: 1 } })
  t.after(() => { if (prevWin) Object.defineProperty(globalThis, 'window', prevWin); else Reflect.deleteProperty(globalThis, 'window') })
  const drawn: { id: string; tex: any; alpha: number }[] = []
  Object.assign(p, {
    canvas: { clientWidth: 200, clientHeight: 200, width: 200, height: 200 }, maxDpr: 1, size: [200, 200], background: [0, 0, 0, 0],
    zoom: 1, panY: 0, view: { x: 0, y: 0, s: 1 }, move: { x: 0, y: 0, s: 1 },
    cutBottom: false, fit: 'frame', focusHead: false, cold: false, prewarm: false,
    drawMasks: () => {}, drawLayer: (L: Bare, tex: unknown, alpha: number) => { drawn.push({ id: L.def.id, tex, alpha }) },
  })
  return drawn
}
