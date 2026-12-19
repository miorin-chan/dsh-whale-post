/** Safe water-zone geometry, pointer-guard slot allocation, and resize clamping. */

import type { MaxVisibleCount, WaterZone } from './preferences.js'

export interface Point { readonly x: number; readonly y: number }
export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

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
  /** Optional 2D obstacle box (e.g. centered composer on a blank session) that slots avoid. */
  readonly obstacle?: Box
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

/** Measure a slot element even when DSH wraps it in `display: contents` (whose own rect is 0x0). */
function measureSlotBox(doc: Document, selector: string): Box | null {
  const el = doc.querySelector<HTMLElement>(selector)
  if (!el) return null
  const own = el.getBoundingClientRect()
  if (own.width > 1 && own.height > 1) return { left: own.left, top: own.top, right: own.right, bottom: own.bottom }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  const walk = (parent: Element, depth: number) => {
    for (const child of Array.from(parent.children)) {
      const r = child.getBoundingClientRect()
      if (r.width > 1 && r.height > 1) {
        if (r.left < left) left = r.left
        if (r.top < top) top = r.top
        if (r.right > right) right = r.right
        if (r.bottom > bottom) bottom = r.bottom
      } else if (depth < 3) {
        walk(child, depth + 1)
      }
    }
  }
  walk(el, 0)
  return left < right && top < bottom ? { left, top, right, bottom } : null
}

function insideObstacle(p: Point, box: Box | undefined): boolean {
  if (!box) return false
  return p.x + WHALE_HALF_W > box.left && p.x - WHALE_HALF_W < box.right
    && p.y + WHALE_HALF_H > box.top && p.y - WHALE_HALF_H < box.bottom
}

export function measurePondGeometry(doc: Document | null = typeof document === 'undefined' ? null : document): PondGeometry {
  const width = doc?.defaultView?.innerWidth ?? 1280
  const height = doc?.defaultView?.innerHeight ?? 800
  const narrow = width < NARROW_VIEWPORT_PX
  let left = 14
  let right = width - 14
  let bottom = height - 136
  let obstacle: Box | undefined

  if (doc) {
    const main = measureSlotBox(doc, '[data-slot="main"]')
    if (main && main.right - main.left >= 220) {
      left = Math.max(left, Math.round(main.left) + 14)
      right = Math.min(right, Math.round(main.right) - 14)
    } else {
      const sb = measureSlotBox(doc, '[data-slot="sidebar"]') ?? measureSlotBox(doc, 'aside')
      if (sb && sb.right - sb.left >= 40 && sb.right - sb.left < width * 0.55 && sb.left <= 8 && sb.right < width - 180) {
        left = Math.max(left, Math.round(sb.right) + 14)
      }
      const rb = measureSlotBox(doc, '[data-slot="rightbar"]')
      if (rb && rb.right - rb.left >= 40 && rb.right - rb.left < width * 0.55 && rb.right >= width - 8 && rb.left > left + 180) {
        right = Math.min(right, Math.round(rb.left) - 14)
      }
    }

    const comp = measureSlotBox(doc, '[data-slot="conversation.composer"]')
    if (comp && comp.bottom - comp.top > 16) {
      if (comp.bottom >= height - 120 && comp.top > 146) {
        bottom = Math.min(height - 14, Math.round(comp.top) - 20)
      } else {
        // Blank/welcome session centers the composer vertically; treat it as a 2D obstacle.
        bottom = height - 24
        obstacle = {
          left: Math.round(comp.left) - 20,
          top: Math.round(comp.top) - 20,
          right: Math.round(comp.right) + 20,
          bottom: Math.round(comp.bottom) + 20,
        }
      }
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
    ...(obstacle ? { obstacle } : {}),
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
  if (insideObstacle({ x, y }, g.obstacle) && g.obstacle) {
    const below = g.obstacle.bottom + WHALE_HALF_H + 4
    const above = g.obstacle.top - WHALE_HALF_H - 4
    y = below <= g.safeBottom ? below : above >= g.safeTop ? above : g.safeBottom
  }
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
    return Array.from({ length: 16 }, (_, i) => ({
      x: clamp(g.safeRight - 8 - Math.floor(i / 2) * 86 - (i % 2) * 18, g.safeLeft, g.safeRight),
      y: clamp(g.safeBottom - (i % 2) * 84 - Math.floor(i / 2) * 10, g.safeTop, g.safeBottom),
    }))
  }
  const hasRight = !g.narrow && (g.safeRight - (g.contentRight + WHALE_HALF_W * 0.5)) >= 32
  const hasLeft = !g.narrow && ((g.contentLeft - WHALE_HALF_W * 0.5) - g.safeLeft) >= 32
  const margin: Point[] = hasRight ? [
    ...[0.84, 0.56, 0.28, 0.08].map(f => ({ x: clamp(Math.round((g.contentRight + g.safeRight + WHALE_HALF_W) / 2), g.safeLeft, g.safeRight), y: yAt(f) })),
    { x: clamp(Math.round((g.contentRight + g.safeRight + WHALE_HALF_W) / 2) - 18, g.safeLeft, g.safeRight), y: yAt(0.96) },
    ...(hasLeft ? [0.78, 0.44, 0.18, 0.96].map(f => ({ x: clamp(Math.round((g.safeLeft + g.contentLeft - WHALE_HALF_W) / 2), g.safeLeft, g.safeRight), y: yAt(f) })) : []),
    { x: clamp(g.safeRight - 80, g.safeLeft, g.safeRight), y: yAt(0.96) },
    { x: clamp(g.safeLeft + 80, g.safeLeft, g.safeRight), y: yAt(0.96) },
  ] : [
    { x: g.safeRight - 6, y: yAt(0.92) }, { x: clamp(g.safeRight - 92, g.safeLeft, g.safeRight), y: yAt(0.96) },
    { x: g.safeRight - 10, y: yAt(0.64) }, { x: g.safeLeft + 10, y: yAt(0.92) },
  ]
  if (zone === 'margin') return margin
  const spanX = Math.max(40, g.safeRight - g.safeLeft)
  const free: [number, number][] = [[0.78, 0.74], [0.24, 0.68], [0.64, 0.88], [0.38, 0.86], [0.72, 0.36], [0.28, 0.3], [0.52, 0.62], [0.5, 0.18], [0.16, 0.48], [0.84, 0.46]]
  return [...margin, ...free.map(([fx, fy]) => ({ x: Math.round(g.safeLeft + spanX * fx), y: yAt(fy) }))]
}

function gridFallback(g: PondGeometry): Point[] {
  const pts: Point[] = []
  for (let y = g.safeBottom; y >= g.safeTop; y -= MIN_WHALE_SPACING) {
    for (let x = g.safeRight; x >= g.safeLeft; x -= MIN_WHALE_SPACING) pts.push({ x, y })
  }
  return pts
}

export function allocateWhaleSlot({ key, zone, geom, occupied, pointer }: {
  readonly key: string
  readonly zone: WaterZone
  readonly geom: PondGeometry
  readonly occupied: readonly Point[]
  readonly pointer: Point | null
}): WhaleSlot {
  const jitter = zone === 'dock' ? 0 : 10
  const rawPts = candidatesFor(zone, geom)
  const pts = (occupied.length >= rawPts.length - 1 ? [...rawPts, ...gridFallback(geom)] : rawPts).map((p, i) => ({
    x: clamp(Math.round(p.x + (hashUnit(`${key}:${i}:x`) - 0.5) * 2 * jitter), geom.safeLeft, geom.safeRight),
    y: clamp(Math.round(p.y + (hashUnit(`${key}:${i}:y`) - 0.5) * 2 * jitter), geom.safeTop, geom.safeBottom),
  }))

  const clearOthers = (p: Point, d: number) => occupied.every(o => Math.hypot(p.x - o.x, p.y - o.y) >= d)
  const clearPtr = (p: Point) => !pointer || Math.hypot(p.x - pointer.x, p.y - pointer.y) >= POINTER_GUARD_RADIUS
  const clearObs = (p: Point) => !insideObstacle(p, geom.obstacle)

  const strict = pts.filter(p => clearObs(p) && clearOthers(p, MIN_WHALE_SPACING) && clearPtr(p))
  let chosen: Point | undefined
  if (strict.length) {
    const pool = zone === 'dock' ? 1 : zone === 'margin' ? Math.min(strict.length, 4) : strict.length
    chosen = strict[Math.floor(hashUnit(key) * pool) % pool]
  } else {
    chosen = pts.find(p => clearObs(p) && clearOthers(p, MIN_WHALE_SPACING * 0.82))
      ?? pts.find(p => clearOthers(p, MIN_WHALE_SPACING * 0.82))
      ?? pts.reduce((best, p) => {
        const score = (q: Point) => (occupied.length ? Math.min(...occupied.map(o => Math.hypot(q.x - o.x, q.y - o.y))) : 999)
          + (pointer ? Math.min(Math.hypot(q.x - pointer.x, q.y - pointer.y), POINTER_GUARD_RADIUS) * 0.35 : 0)
          - (clearObs(q) ? 0 : 200)
        return score(p) > score(best) ? p : best
      }, pts[0] ?? { x: geom.safeRight, y: geom.safeBottom })
  }
  return toSlot(chosen.x, chosen.y, geom)
}

export const effectiveMaxVisible = (requested: MaxVisibleCount, g: PondGeometry): number =>
  requested === 'unlimited' ? Infinity : (g.narrow ? Math.min(2, requested) : requested)
export const buoyPosition = (g: PondGeometry): Point => ({
  x: clamp(g.safeRight + 8, 28, g.width - 28),
  y: clamp(g.safeBottom + 16, g.safeTop, g.height - 28),
})
