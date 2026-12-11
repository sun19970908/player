// Parts a model switches on and off (toggles, format 4.3), apart from its expressions: the slots it declares in
// `toggles[]`, each layer of one naming it in `layer.toggle`. A slot fades over TOGGLE_FADE, and one switched on in a
// group switches the others of the group off. Data and arithmetic only (no WebGL, no DOM)
import type { Labels, ToggleDef } from './model'

/** how long a slot takes to fade in or out (s) */
export const TOGGLE_FADE = 0.18
/** what a toggle layer's `show` carries (`{ "x_toggle": 1 }`) so a player before 0.7, which knows no toggles, keeps it
 *  hidden (no expression of that name) instead of drawing every variant at once. This one leaves it out */
export const TOGGLE_SENTINEL = 'x_toggle'

/** a slot of the loaded model: on at load (defaultOn: the first of a group that says so), its names by language and
 *  the one in the player's (label), its key 1-9. Whether it is on now: player.toggles */
export interface ToggleInfo {
  id: string
  group: string | null
  defaultOn: boolean
  label?: string
  labels?: Labels
  hotkey?: string
}

/** what of a layer its opacity here reads */
export interface ToggleLayerLike {
  toggle?: string
  toggle_show?: Record<string, number>
  show?: Record<string, number>
  hide?: Record<string, number>
}

/** a layer's `toggle`: `"<id>"` shows it while the slot is on, `"!<id>"` while it is off */
function parseToggleRef(ref: string): { id: string; invert: boolean } {
  return ref.startsWith('!') ? { id: ref.slice(1), invert: true } : { id: ref, invert: false }
}

/** one model's slots: each one's state and fade. A slot the model does not declare is off */
export class ToggleStore {
  private slots: Omit<ToggleInfo, 'label'>[] = []
  private byId = new Map<string, Omit<ToggleInfo, 'label'>>()
  private target: Record<string, number> = {}
  private shown: Record<string, number> = {}

  constructor(decls: readonly ToggleDef[] = []) {
    const groupOn = new Set<string>()
    for (const d of decls) {
      if (!d || typeof d.id !== 'string' || !d.id || this.byId.has(d.id)) continue
      const group = d.group || null
      let on = d.default !== false
      if (on && group) {
        if (groupOn.has(group)) on = false
        else groupOn.add(group)
      }
      const slot = { id: d.id, group, defaultOn: on, ...(d.label ? { labels: d.label } : {}), ...(d.hotkey && /^[1-9]$/.test(d.hotkey) ? { hotkey: d.hotkey } : {}) }
      this.slots.push(slot)
      this.byId.set(d.id, slot)
      this.target[d.id] = this.shown[d.id] = on ? 1 : 0
    }
  }

  get size(): number { return this.slots.length }

  list(): Omit<ToggleInfo, 'label'>[] { return this.slots.map((s) => ({ ...s })) }

  /** current target state map (id -> on/off), suitable for PlaybackPose and Player.toggles */
  state(): Record<string, boolean> {
    const out: Record<string, boolean> = {}
    for (const s of this.slots) out[s.id] = (this.target[s.id] ?? 0) > 0.5
    return out
  }

  /** current rendered alpha (0..1) of a toggle slot */
  alpha(id: string): number { return this.shown[id] ?? 0 }

  /** switch one slot on or off, enforcing group mutual exclusivity; returns false if unknown */
  set(id: string, on: boolean, immediate = false): boolean {
    const slot = this.byId.get(id)
    if (!slot) return false
    const want = on ? 1 : 0
    this.target[id] = want
    if (immediate) this.shown[id] = want
    if (want && slot.group) {
      for (const other of this.slots) {
        if (other.id !== id && other.group === slot.group) {
          this.target[other.id] = 0
          if (immediate) this.shown[other.id] = 0
        }
      }
    }
    return true
  }

  /** apply a batch of toggle states deterministically (off first, then on respecting group exclusivity) */
  setMany(patch: Record<string, boolean>, immediate = false): void {
    for (const [id, on] of Object.entries(patch)) if (!on) this.set(id, false, immediate)
    for (const [id, on] of Object.entries(patch)) if (on) this.set(id, true, immediate)
  }

  /** carry active toggle targets from a previous Puppet load while preserving group exclusivity */
  carry(prev: ToggleStore): void {
    if (!this.slots.length || !prev.slots.length) return
    const prevState = prev.state()
    // apply off transitions first, then on transitions, so newly added default-on items don't collide with carried ones
    const onIds: string[] = []
    for (const s of this.slots) {
      if (!(s.id in prevState)) continue
      if (prevState[s.id]) onIds.push(s.id)
      else {
        this.target[s.id] = 0
        this.shown[s.id] = prev.alpha(s.id)
      }
    }
    for (const id of onIds) {
      this.set(id, true, false)
      this.shown[id] = prev.alpha(id)
    }
  }

  /** advance smooth fade alphas by dt seconds */
  step(dt: number): void {
    if (!(dt > 0) || !this.slots.length) return
    const delta = dt / TOGGLE_FADE
    for (const s of this.slots) {
      const want = this.target[s.id] ?? 0
      const cur = this.shown[s.id] ?? 0
      if (cur === want) continue
      this.shown[s.id] = Math.abs(want - cur) <= delta ? want : cur + Math.sign(want - cur) * delta
    }
  }

  /** a layer's opacity (0..1): its slot's (`toggle`) times its expressions' (`show`, `toggle_show`, each a weighted sum
   *  up to 1, and 1 less `hide`'s). A toggle layer's `show` leaves out the x_toggle sentinel, and shows whatever its
   *  expressions if that is all it holds */
  layerAlpha(L: ToggleLayerLike, exprOf: (id: string) => number): number {
    const sum = (m: Record<string, number>, skip?: string) => {
      let a = 0, n = 0
      for (const k in m) if (k !== skip) { n++; a += m[k] * exprOf(k) }
      return n || !skip ? Math.min(1, Math.max(0, a)) : 1
    }
    const t = L.toggle ? parseToggleRef(L.toggle) : null
    const slot = t ? (t.invert ? 1 - this.alpha(t.id) : this.alpha(t.id)) : 1
    return slot * (L.show ? sum(L.show, t ? TOGGLE_SENTINEL : undefined) : 1) * (L.toggle_show ? sum(L.toggle_show) : 1)
      * (L.hide ? 1 - sum(L.hide) : 1)
  }
}
