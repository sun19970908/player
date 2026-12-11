// The soft parts' strengths (tuning.parts, and each kind's: partsEar, partsCheek, partsMass). The renderer reads them every
// frame, so they live here, in the core, and not in parts.ts, which a page fetches only for a model with rig.parts.

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** tuning.parts above this counts as this: the parts' motion at twice its own is as far as a picture bends cleanly */
export const PARTS_GAIN_MAX = 2

/** tuning.parts as the player reads it: 0 (off) to PARTS_GAIN_MAX, anything not a number from 0 up the default 1 */
export function partsGain(v: unknown): number {
  return finite(v) && v >= 0 ? Math.min(v, PARTS_GAIN_MAX) : 1
}

/** each kind's strength: tuning.parts times the kind's own (partsEar, partsCheek, partsMass), each read as partsGain
 *  reads it, at most PARTS_GAIN_MAX. 0 is off
 *  @internal */
export interface PartsGains { ear: number; cheek: number; mass: number }
/** @internal */
export function partsGains(t: { parts?: unknown; partsEar?: unknown; partsCheek?: unknown; partsMass?: unknown }): PartsGains {
  const all = partsGain(t.parts), of = (v: unknown) => Math.min(PARTS_GAIN_MAX, all * partsGain(v))
  return { ear: of(t.partsEar), cheek: of(t.partsCheek), mass: of(t.partsMass) }
}
/** whether any kind is on
 *  @internal */
export const partsOn = (g: PartsGains) => g.ear > 0 || g.cheek > 0 || g.mass > 0
