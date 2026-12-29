/**
 * Radial crown layout for the Quick Phrases bubbles: 1–4 bubbles fan out from the whale's head center.
 * Angles are in degrees, clockwise from straight up.
 */

export interface FanPoint { readonly x: number; readonly y: number }

export interface PhraseFan {
  /** Fan center (the whale's head) relative to the whale slot center. */
  readonly centerY: number
  readonly radius: number
  readonly step: number
  /** Direction the whole fan points to: 0 above the head, 180 mirrored below the waterline. */
  readonly axis: number
  /** One angle per bubble, ordered left to right. */
  readonly angles: readonly number[]
}

/** The regular crown, then a wider ring with a narrower sweep for viewport corners the crown cannot fit in. */
const RINGS = [
  { radius: 70, step: 40 },
  { radius: 100, step: 24 },
] as const
const MAX_LEAN_DEG = 60
const BUBBLE_HALF = 16
const SIDE_CLEARANCE = 8
/** Keeps bubbles off the window title row, matching the height other whale popups flip at. */
const TOP_CLEARANCE = 36
/** Extra reach around the bubbles that still counts as hovering the whale. */
const HOVER_PAD = 12

export function fanPoint(angle: number, radius: number): FanPoint {
  const rad = angle * Math.PI / 180
  return { x: Math.sin(rad) * radius, y: -Math.cos(rad) * radius }
}

const spread = (count: number, axis: number, step: number): readonly number[] =>
  Array.from({ length: count }, (_, i) => axis + (i - (count - 1) / 2) * step)

/** Smallest lean first, trying both directions: 0, -1, 1, -2, 2, … */
const LEANS: readonly number[] = [0, ...Array.from({ length: MAX_LEAN_DEG }, (_, i) => [-(i + 1), i + 1]).flat()]
/** Above the head at every lean, then mirrored below the waterline. */
const AXES: readonly number[] = [0, 180].flatMap(base => LEANS.map(lean => base + lean))

/**
 * Fan `count` bubbles above the whale at `slot`. Near a side edge the whole fan leans inward;
 * when no lean fits below the top edge it mirrors under the waterline. A viewport too small for
 * either keeps the upright crown.
 */
export function phraseFan(count: number, slot: FanPoint, scale: number, viewport: { readonly width: number; readonly height: number }): PhraseFan {
  // The sprite scales around its waterline, 23px below the slot center and 27px below the head center.
  const centerY = Math.max(30 - slot.y, Math.round(23 - 27 * scale))
  const fits = (angle: number, radius: number): boolean => {
    const p = fanPoint(angle, radius)
    const x = slot.x + p.x
    const y = slot.y + centerY + p.y
    return x - BUBBLE_HALF >= SIDE_CLEARANCE && x + BUBBLE_HALF <= viewport.width - SIDE_CLEARANCE
      && y - BUBBLE_HALF >= TOP_CLEARANCE && y + BUBBLE_HALF <= viewport.height - SIDE_CLEARANCE
  }
  // The buttons stay full size even on the smallest whale.
  const extraRadius = Math.max(-10, Math.round((scale - 1) * 40))
  const rings = RINGS.map(ring => ({ step: ring.step, radius: ring.radius + extraRadius }))
  for (const { step, radius } of rings) {
    const axis = AXES.find(candidate => spread(count, candidate, step).every(angle => fits(angle, radius)))
    if (axis === undefined) continue
    const angles = spread(count, axis, step)
    return { centerY, radius, step, axis, angles: isMirrored(axis) ? [...angles].reverse() : angles }
  }
  return { centerY, ...rings[0], axis: 0, angles: spread(count, 0, rings[0].step) }
}

export const isMirrored = (axis: number): boolean => axis > 90

/** Tooltips open away from the whale so they never cover a neighboring bubble. */
export function outwardSide(angle: number): 'top' | 'right' | 'bottom' | 'left' {
  const { x, y } = fanPoint(angle, 1)
  if (Math.abs(x) <= 0.6) return y < 0 ? 'top' : 'bottom'
  return x < 0 ? 'left' : 'right'
}

/**
 * SVG wedge from the head past a full fan of `capacity` bubbles, so crossing any gap keeps the whale hovered.
 * Sized by capacity rather than the bubbles left, so popping an outer one never drops the pointer out of the fan.
 */
export function hoverWedgePath({ radius, step, axis }: PhraseFan, capacity: number): string {
  const outer = radius + BUBBLE_HALF + HOVER_PAD
  const half = (capacity - 1) / 2 * step + Math.asin((BUBBLE_HALF + HOVER_PAD) / radius) * 180 / Math.PI
  const at = (angle: number): string => {
    const p = fanPoint(angle, outer)
    return `${p.x.toFixed(1)} ${p.y.toFixed(1)}`
  }
  return `M0 0L${at(axis - half)}A${outer} ${outer} 0 0 1 ${at(axis + half)}Z`
}
