/** Safe water-zone geometry, pointer-guard slot allocation, and resize clamping. */

import type { WaterZone } from './preferences.js'

export interface Point { readonly x: number; readonly y: number }

export interface PondGeometry {
  readonly width: number
  readonly height: number
  readonly safeLeft: number
  readonly safeRight: number
  readonly safeTop: number
  readonly safeBottom: number
  readonly contentLeft: number
  readonly contentRight: number
  readonly narrow: boolean
}

export interface WhaleSlot {
  readonly x: number
  readonly y: number
  readonly nx: number
  readonly ny: number
  readonly facing: 'left' | 'right'
}

export const WHALE_HALF_W = 40
export const WHALE_HALF_H = 38
export const MIN_WHALE_SPACING = 82
export const POINTER_GUARD_RADIUS = 72
export const NARROW_VIEWPORT_PX = 768

const clamp = (v: number, min: number, max: number) => (max < min ? min : Math.max(min, Math.min(max, v)))

function hashUnit(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619)
  return (h >>> 0) / 0xffffffff
}

export function measurePondGeometry(doc: Document | null = typeof document === 'undefined' ? null : document): PondGeometry {
  const width = doc?.defaultView?.innerWidth ?? 1280
  const height = doc?.defaultView?.innerHeight ?? 800
  const narrow = width < NARROW_VIEWPORT_PX
  let left = 14
  let right = width - 14
  let bottom = height - 136

  if (doc) {
    const sb = doc.querySelector<HTMLElement>('[data-slot="sidebar"], aside')?.getBoundingClientRect()
    if (sb && sb.width >= 40 && sb.width < width * 0.55 && sb.left <= 8 && sb.right < width - 180) {
      left = Math.max(left, Math.round(sb.right) + 14)
    }
    const rb = doc.querySelector<HTMLElement>('[data-slot="rightbar"]')?.getBoundingClientRect()
    if (rb && rb.width >= 40 && rb.width < width * 0.55 && rb.right >= width - 8 && rb.left > left + 180) {
      right = Math.min(right, Math.round(rb.left) - 14)
    }
    const comp = doc.querySelector<HTMLElement>('[data-slot="conversation.composer"]')?.getBoundingClientRect()
    if (comp && comp.height > 16 && comp.top > 146) {
      bottom = Math.min(height - 14, Math.round(comp.top) - 20)
    }
  }

  const mainW = Math.max(220, right - left)
  const colW = Math.min(mainW, narrow ? mainW : 780)
  const contentLeft = Math.round(left + (mainW - colW) / 2)
  const safeTop = 56 + WHALE_HALF_H
  const safeLeft = Math.min(right - WHALE_HALF_W, left + WHALE_HALF_W)
  return {
    width, height, narrow, contentLeft, contentRight: contentLeft + colW, safeTop,
    safeLeft,
    safeRight: Math.max(safeLeft + 20, right - WHALE_HALF_W),
    safeBottom: Math.max(safeTop + 20, bottom - WHALE_HALF_H),
  }
}

export function facingForPosition(x: number, g: PondGeometry): 'left' | 'right' {
  return x >= (g.safeLeft + g.safeRight) / 2 ? 'left' : 'right'
}

export function toSlot(x: number, y: number, g: PondGeometry): WhaleSlot {
  const cx = clamp(Math.round(x), g.safeLeft, g.safeRight)
  const cy = clamp(Math.round(y), g.safeTop, g.safeBottom)
  return {
    x: cx, y: cy,
    nx: clamp((cx - g.safeLeft) / Math.max(1, g.safeRight - g.safeLeft), 0, 1),
    ny: clamp((cy - g.safeTop) / Math.max(1, g.safeBottom - g.safeTop), 0, 1),
    facing: facingForPosition(cx, g),
  }
}

export function clampWhalePosition(anchor: { readonly nx: number; readonly ny: number }, g: PondGeometry, occupied: readonly Point[] = []): WhaleSlot {
  let x = clamp(Math.round(g.safeLeft + anchor.nx * (g.safeRight - g.safeLeft)), g.safeLeft, g.safeRight)
  let y = clamp(Math.round(g.safeTop + anchor.ny * (g.safeBottom - g.safeTop)), g.safeTop, g.safeBottom)
  for (let pass = 0; pass < 4; pass++) {
    let pushed = false
    for (const o of occupied) {
      const dist = Math.hypot(x - o.x, y - o.y)
      if (dist >= MIN_WHALE_SPACING) continue
      const angle = dist > 1 ? Math.atan2(y - o.y, x - o.x) : -Math.PI / 2
      const step = (MIN_WHALE_SPACING - dist) + 4
      x = clamp(Math.round(x + Math.cos(angle) * step), g.safeLeft, g.safeRight)
      y = clamp(Math.round(y + Math.sin(angle) * step), g.safeTop, g.safeBottom)
      pushed = true
    }
    if (!pushed) break
  }
  return toSlot(x, y, g)
}

function candidatesFor(zone: WaterZone, g: PondGeometry): Point[] {
  const yAt = (f: number) => Math.round(g.safeTop + clamp(f, 0, 1) * Math.max(40, g.safeBottom - g.safeTop))
  if (zone === 'dock') {
    return Array.from({ length: 6 }, (_, i) => ({
      x: clamp(g.safeRight - 8 - Math.floor(i / 2) * 86 - (i % 2) * 18, g.safeLeft, g.safeRight),
      y: clamp(g.safeBottom - (i % 2) * 84 - Math.floor(i / 2) * 10, g.safeTop, g.safeBottom),
    }))
  }
  const hasRight = !g.narrow && (g.safeRight - (g.contentRight + WHALE_HALF_W * 0.5)) >= 32
  const hasLeft = !g.narrow && ((g.contentLeft - WHALE_HALF_W * 0.5) - g.safeLeft) >= 32
  const margin: Point[] = hasRight ? [
    ...[0.84, 0.56, 0.28].map(f => ({ x: clamp(Math.round((g.contentRight + g.safeRight + WHALE_HALF_W) / 2), g.safeLeft, g.safeRight), y: yAt(f) })),
    { x: clamp(Math.round((g.contentRight + g.safeRight + WHALE_HALF_W) / 2) - 18, g.safeLeft, g.safeRight), y: yAt(0.96) },
    ...(hasLeft ? [0.78, 0.44, 0.18].map(f => ({ x: clamp(Math.round((g.safeLeft + g.contentLeft - WHALE_HALF_W) / 2), g.safeLeft, g.safeRight), y: yAt(f) })) : []),
    { x: clamp(g.safeRight - 80, g.safeLeft, g.safeRight), y: yAt(0.96) },
    { x: clamp(g.safeLeft + 80, g.safeLeft, g.safeRight), y: yAt(0.96) },
  ] : [
    { x: g.safeRight - 6, y: yAt(0.92) }, { x: clamp(g.safeRight - 92, g.safeLeft, g.safeRight), y: yAt(0.96) },
    { x: g.safeRight - 10, y: yAt(0.64) }, { x: g.safeLeft + 10, y: yAt(0.92) },
  ]
  if (zone === 'margin') return margin
  const spanX = Math.max(40, g.safeRight - g.safeLeft)
  const free: [number, number][] = [[0.78, 0.74], [0.24, 0.68], [0.64, 0.88], [0.38, 0.86], [0.72, 0.36], [0.28, 0.3], [0.52, 0.62]]
  return [...margin, ...free.map(([fx, fy]) => ({ x: Math.round(g.safeLeft + spanX * fx), y: yAt(fy) }))]
}

export function allocateWhaleSlot({ key, zone, geom, occupied, pointer }: {
  readonly key: string
  readonly zone: WaterZone
  readonly geom: PondGeometry
  readonly occupied: readonly Point[]
  readonly pointer: Point | null
}): WhaleSlot {
  const jitter = zone === 'dock' ? 0 : 10
  const pts = candidatesFor(zone, geom).map((p, i) => ({
    x: clamp(Math.round(p.x + (hashUnit(`${key}:${i}:x`) - 0.5) * 2 * jitter), geom.safeLeft, geom.safeRight),
    y: clamp(Math.round(p.y + (hashUnit(`${key}:${i}:y`) - 0.5) * 2 * jitter), geom.safeTop, geom.safeBottom),
  }))

  const clearOthers = (p: Point, d: number) => occupied.every(o => Math.hypot(p.x - o.x, p.y - o.y) >= d)
  const clearPtr = (p: Point) => !pointer || Math.hypot(p.x - pointer.x, p.y - pointer.y) >= POINTER_GUARD_RADIUS

  const strict = pts.filter(p => clearOthers(p, MIN_WHALE_SPACING) && clearPtr(p))
  let chosen: Point | undefined
  if (strict.length) {
    const pool = zone === 'dock' ? 1 : zone === 'margin' ? Math.min(strict.length, 4) : strict.length
    chosen = strict[Math.floor(hashUnit(key) * pool) % pool]
  } else {
    chosen = pts.find(p => clearOthers(p, MIN_WHALE_SPACING * 0.82))
      ?? pts.reduce((best, p) => {
        const score = (q: Point) => (occupied.length ? Math.min(...occupied.map(o => Math.hypot(q.x - o.x, q.y - o.y))) : 999)
          + (pointer ? Math.min(Math.hypot(q.x - pointer.x, q.y - pointer.y), POINTER_GUARD_RADIUS) * 0.35 : 0)
        return score(p) > score(best) ? p : best
      }, pts[0] ?? { x: geom.safeRight, y: geom.safeBottom })
  }
  return toSlot(chosen.x, chosen.y, geom)
}

export const effectiveMaxVisible = (requested: number, g: PondGeometry) => (g.narrow ? Math.min(2, requested) : requested)
export const buoyPosition = (g: PondGeometry): Point => ({
  x: clamp(g.safeRight + 8, 28, g.width - 28),
  y: clamp(g.safeBottom + 16, g.safeTop, g.height - 28),
})
