/** Safe water-zone geometry, spacing-aware random slot allocation, drag bounds, and swim-back math. */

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
  /** Optional 2D obstacle box (e.g. centered or docked composer) that resting whales avoid. */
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
export const COMFORT_WHALE_SPACING = 136
export const RECENT_AVOID_RADIUS = 128
export const POINTER_GUARD_RADIUS = 72
export const NARROW_VIEWPORT_PX = 768
export const DRAG_EDGE_PAD = 30

const clamp = (v: number, min: number, max: number) => (max < min ? min : Math.max(min, Math.min(max, v)))

function sameBox(a: Box | undefined, b: Box | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom
}

export function sameGeometry(a: PondGeometry | undefined, b: PondGeometry): boolean {
  return !!a && a.width === b.width && a.height === b.height
    && a.safeLeft === b.safeLeft && a.safeRight === b.safeRight
    && a.safeTop === b.safeTop && a.safeBottom === b.safeBottom
    && a.contentLeft === b.contentLeft && a.contentRight === b.contentRight
    && a.narrow === b.narrow && sameBox(a.obstacle, b.obstacle)
}

/** Well-avalanched 32-bit hash (FNV-1a + Murmur3 fmix32) in [0, 1). */
export function hashUnit(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619)
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 0x100000000
}

/** Measure a slot element even when DSH wraps it in nested `display: contents` anchors (0x0 rect). */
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
      } else if (depth < 8) {
        walk(child, depth + 1)
      }
    }
  }
  walk(el, 0)
  return left < right && top < bottom ? { left, top, right, bottom } : null
}

/** Find real layout-box elements to watch with ResizeObserver (since `display: contents` never fires it). */
export function collectObservableLayoutBoxes(doc: Document): Element[] {
  const targets = new Set<Element>()
  if (doc.documentElement) targets.add(doc.documentElement)

  const addBoxForSlot = (selector: string, preferParent: boolean) => {
    const el = doc.querySelector<HTMLElement>(selector)
    if (!el) return
    const own = el.getBoundingClientRect()
    if (own.width > 1 && own.height > 1) { targets.add(el); return }
    if (preferParent && el.parentElement) {
      const pr = el.parentElement.getBoundingClientRect()
      if (pr.width > 1 && pr.height > 1) targets.add(el.parentElement)
    }
    const walk = (parent: Element, depth: number) => {
      for (const child of Array.from(parent.children)) {
        const r = child.getBoundingClientRect()
        if (r.width > 1 && r.height > 1) { targets.add(child); continue }
        if (depth < 8) walk(child, depth + 1)
      }
    }
    walk(el, 0)
  }

  addBoxForSlot('[data-slot="main"]', true)
  addBoxForSlot('[data-slot="rightbar"]', true)
  const seat = doc.querySelector('[data-composer-seat]')
  if (seat) targets.add(seat)
  addBoxForSlot('[data-slot="conversation.composer"]', false)
  return [...targets]
}

export function insideObstacle(p: Point, box: Box | undefined): boolean {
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
    }
    // Check rightbar even when `main` exists so overlay-mode rightbars (no grid track) are excluded too.
    const rb = measureSlotBox(doc, '[data-slot="rightbar"]')
    if (rb && rb.right - rb.left >= 40 && rb.right - rb.left < width * 0.55 && rb.right >= width - 8 && rb.left > left + 180) {
      right = Math.min(right, Math.round(rb.left) - 14)
    }

    const comp = measureSlotBox(doc, '[data-slot="conversation.composer"]')
    if (comp && comp.bottom - comp.top > 16) {
      const compBox: Box = {
        left: Math.round(comp.left) - 20,
        top: Math.round(comp.top) - 20,
        right: Math.round(comp.right) + 20,
        bottom: Math.round(comp.bottom) + 20,
      }
      const bottomDocked = comp.bottom >= height - 120 && comp.top > 146
      const hasOpenWing = (compBox.left - left >= WHALE_HALF_W * 2 + 12)
        || (right - compBox.right >= WHALE_HALF_W * 2 + 12)
      if (bottomDocked && !hasOpenWing) {
        bottom = Math.min(height - 14, Math.round(comp.top) - 20)
      } else {
        // Blank/hero centered composer or wide viewport with open wings beside the composer:
        // keep the composer card itself as a 2D obstacle while leaving empty side shores open.
        bottom = height - 24
        obstacle = bottomDocked ? { ...compBox, bottom: height } : compBox
      }
    }
  }

  const mainW = Math.max(220, right - left)
  const colW = narrow ? mainW : Math.min(mainW, Math.max(680, Math.min(880, Math.round(mainW * 0.64))))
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

/** Full-viewport bounds while the user is actively dragging (no internal invisible walls). */
export function dragBounds(g: PondGeometry): Box {
  const padX = Math.min(DRAG_EDGE_PAD, Math.floor(g.width / 4))
  const padY = Math.min(DRAG_EDGE_PAD, Math.floor(g.height / 4))
  return {
    left: padX,
    right: Math.max(padX, g.width - padX),
    top: padY,
    bottom: Math.max(padY, g.height - padY),
  }
}

/** True when a resting whale at `p` is within the allowed safe water and clear of obstacles/siblings. */
export function isAllowedRestPoint(p: Point, g: PondGeometry, occupied: readonly Point[] = []): boolean {
  if (p.x < g.safeLeft || p.x > g.safeRight || p.y < g.safeTop || p.y > g.safeBottom) return false
  if (insideObstacle(p, g.obstacle)) return false
  const minSep = MIN_WHALE_SPACING * 0.92
  return occupied.every(o => Math.hypot(p.x - o.x, p.y - o.y) >= minSep)
}

function escapeObstacle(x: number, y: number, ref: Point, g: PondGeometry): Point {
  const obs = g.obstacle
  if (!obs || !insideObstacle({ x, y }, obs)) return { x, y }
  const exits: Point[] = [
    { x: clamp(x, g.safeLeft, g.safeRight), y: obs.top - WHALE_HALF_H - 10 },
    { x: clamp(x, g.safeLeft, g.safeRight), y: obs.bottom + WHALE_HALF_H + 10 },
    { x: obs.left - WHALE_HALF_W - 10, y: clamp(y, g.safeTop, g.safeBottom) },
    { x: obs.right + WHALE_HALF_W + 10, y: clamp(y, g.safeTop, g.safeBottom) },
  ].filter(q => q.x >= g.safeLeft && q.x <= g.safeRight && q.y >= g.safeTop && q.y <= g.safeBottom && !insideObstacle(q, obs))

  if (exits.length > 0) {
    return exits.reduce((best, q) => (Math.hypot(q.x - ref.x, q.y - ref.y) < Math.hypot(best.x - ref.x, best.y - ref.y) ? q : best))
  }
  const fallback = gridFallback(g).filter(q => !insideObstacle(q, obs))
  if (fallback.length > 0) {
    return fallback.reduce((best, q) => (Math.hypot(q.x - ref.x, q.y - ref.y) < Math.hypot(best.x - ref.x, best.y - ref.y) ? q : best))
  }
  const below = obs.bottom + WHALE_HALF_H + 4
  const above = obs.top - WHALE_HALF_H - 4
  return { x, y: below <= g.safeBottom ? below : above >= g.safeTop ? above : g.safeBottom }
}

function resolveCrowding(start: Point, ref: Point, g: PondGeometry, occupied: readonly Point[]): Point {
  let { x, y } = escapeObstacle(start.x, start.y, ref, g)
  for (let pass = 0; pass < 6; pass++) {
    let pushed = false
    for (const o of occupied) {
      const dist = Math.hypot(x - o.x, y - o.y)
      if (dist >= MIN_WHALE_SPACING) continue
      const angle = dist > 1 ? Math.atan2(y - o.y, x - o.x) : -Math.PI / 2
      const step = (MIN_WHALE_SPACING - dist) + 4
      x = clamp(Math.round(x + Math.cos(angle) * step), g.safeLeft, g.safeRight)
      y = clamp(Math.round(y + Math.sin(angle) * step), g.safeTop, g.safeBottom)
      const escaped = escapeObstacle(x, y, ref, g)
      x = escaped.x
      y = escaped.y
      pushed = true
    }
    if (!pushed) break
  }
  if (occupied.some(o => Math.hypot(x - o.x, y - o.y) < MIN_WHALE_SPACING * 0.85)) {
    const clear = gridFallback(g).filter(q => !insideObstacle(q, g.obstacle) && occupied.every(o => Math.hypot(q.x - o.x, q.y - o.y) >= MIN_WHALE_SPACING))
    if (clear.length > 0) {
      return clear.reduce((best, q) => (Math.hypot(q.x - ref.x, q.y - ref.y) < Math.hypot(best.x - ref.x, best.y - ref.y) ? q : best))
    }
  }
  return { x, y }
}

/** Find the nearest graceful allowed landing spot when a whale is released outside safe water. */
export function findReturnTarget(p: Point, g: PondGeometry, occupied: readonly Point[] = []): WhaleSlot {
  const insetX = Math.min(16, Math.round((g.safeRight - g.safeLeft) * 0.1))
  const insetY = Math.min(14, Math.round((g.safeBottom - g.safeTop) * 0.1))
  const cx = p.x < g.safeLeft ? g.safeLeft + insetX
    : p.x > g.safeRight ? g.safeRight - insetX
      : Math.round(p.x)
  const cy = p.y < g.safeTop ? g.safeTop + insetY
    : p.y > g.safeBottom ? g.safeBottom - insetY
      : Math.round(p.y)
  const settled = resolveCrowding({ x: clamp(cx, g.safeLeft, g.safeRight), y: clamp(cy, g.safeTop, g.safeBottom) }, p, g, occupied)
  return toSlot(settled.x, settled.y, g)
}

export function clampWhalePosition(anchor: { readonly nx: number; readonly ny: number }, g: PondGeometry, occupied: readonly Point[] = []): WhaleSlot {
  const x = clamp(Math.round(g.safeLeft + anchor.nx * (g.safeRight - g.safeLeft)), g.safeLeft, g.safeRight)
  const y = clamp(Math.round(g.safeTop + anchor.ny * (g.safeBottom - g.safeTop)), g.safeTop, g.safeBottom)
  const settled = resolveCrowding({ x, y }, { x, y }, g, occupied)
  return toSlot(settled.x, settled.y, g)
}

function candidatesFor(zone: WaterZone, g: PondGeometry, rng: () => number): Point[] {
  const spanY = Math.max(40, g.safeBottom - g.safeTop)
  const yAt = (f: number) => Math.round(g.safeTop + clamp(f, 0, 1) * spanY)
  if (zone === 'dock') {
    return Array.from({ length: 16 }, (_, i) => ({
      x: clamp(g.safeRight - 8 - Math.floor(i / 2) * 86 - (i % 2) * 18, g.safeLeft, g.safeRight),
      y: clamp(g.safeBottom - (i % 2) * 84 - Math.floor(i / 2) * 10, g.safeTop, g.safeBottom),
    }))
  }

  const rightMin = g.contentRight + WHALE_HALF_W * 0.55
  const leftMax = g.contentLeft - WHALE_HALF_W * 0.55
  const hasRight = !g.narrow && (g.safeRight - rightMin) >= 20
  const hasLeft = !g.narrow && (leftMax - g.safeLeft) >= 20
  const pickIn = (min: number, max: number) => clamp(Math.round(min + rng() * Math.max(0, max - min)), g.safeLeft, g.safeRight)

  const margin: Point[] = []
  if (hasRight) {
    const rxLo = Math.min(g.safeRight, Math.round(rightMin + 4))
    for (const f of [0.10, 0.28, 0.46, 0.64, 0.82, 0.95]) {
      margin.push({ x: pickIn(rxLo, g.safeRight), y: yAt(f) })
    }
  }
  if (hasLeft) {
    const lxHi = Math.max(g.safeLeft, Math.round(leftMax - 4))
    for (const f of [0.12, 0.30, 0.48, 0.66, 0.84, 0.95]) {
      margin.push({ x: pickIn(g.safeLeft, lxHi), y: yAt(f) })
    }
  }
  if (hasRight || hasLeft) {
    margin.push(
      { x: clamp(g.safeRight - 84, g.safeLeft, g.safeRight), y: yAt(0.95) },
      { x: clamp(g.safeLeft + 84, g.safeLeft, g.safeRight), y: yAt(0.95) },
    )
  } else {
    // Medium or narrow viewport without wide side gutters: spread along both edges and corners.
    for (const f of [0.16, 0.42, 0.68, 0.92]) margin.push({ x: g.safeRight - 6, y: yAt(f) })
    for (const f of [0.22, 0.54, 0.88]) margin.push({ x: g.safeLeft + 6, y: yAt(f) })
    margin.push(
      { x: clamp(g.safeRight - 92, g.safeLeft, g.safeRight), y: yAt(0.95) },
      { x: clamp(g.safeLeft + 92, g.safeLeft, g.safeRight), y: yAt(0.95) },
    )
  }
  if (zone === 'margin') return margin

  // Free surface: stratified interior grid + margin water-holes for broad organic coverage.
  const spanX = Math.max(40, g.safeRight - g.safeLeft)
  const interior: Point[] = []
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const fx = (col + 0.18 + rng() * 0.64) / 4
      const fy = (row + 0.16 + rng() * 0.68) / 4
      interior.push({ x: Math.round(g.safeLeft + spanX * fx), y: yAt(fy) })
    }
  }
  return [...margin, ...interior]
}

function gridFallback(g: PondGeometry): Point[] {
  const pts: Point[] = []
  for (let y = g.safeBottom; y >= g.safeTop; y -= MIN_WHALE_SPACING) {
    for (let x = g.safeRight; x >= g.safeLeft; x -= MIN_WHALE_SPACING) pts.push({ x, y })
  }
  return pts
}

function minDist(p: Point, list: readonly Point[]): number {
  let best = Infinity
  for (const o of list) {
    const d = Math.hypot(p.x - o.x, p.y - o.y)
    if (d < best) best = d
  }
  return best
}

function pickWeighted(candidates: readonly Point[], occupied: readonly Point[], recent: readonly Point[], rng: () => number): Point {
  if (candidates.length === 1) return candidates[0]
  const weights = candidates.map(p => {
    const dOcc = occupied.length ? Math.min(minDist(p, occupied), 280) : 220
    const dRec = recent.length ? Math.min(minDist(p, recent), 260) : 220
    const occFactor = Math.max(0.25, dOcc / 140)
    const recFactor = Math.max(0.15, dRec / 140)
    return occFactor * occFactor * recFactor
  })
  const total = weights.reduce((a, b) => a + b, 0)
  let r = rng() * total
  for (let i = 0; i < candidates.length; i++) {
    r -= weights[i]
    if (r <= 0) return candidates[i]
  }
  return candidates[candidates.length - 1]
}

export function allocateWhaleSlot({ key, zone, geom, occupied, pointer, recent = [], random = Math.random }: {
  readonly key: string
  readonly zone: WaterZone
  readonly geom: PondGeometry
  readonly occupied: readonly Point[]
  readonly pointer: Point | null
  readonly recent?: readonly Point[]
  readonly random?: () => number
}): WhaleSlot {
  const rng = () => {
    const v = random()
    return Number.isFinite(v) ? clamp(v, 0, 0.9999999) : hashUnit(key)
  }
  const jitter = zone === 'dock' ? 0 : zone === 'margin' ? 14 : 20
  const rawPts = candidatesFor(zone, geom, rng)
  const jitterPoint = (p: Point): Point => ({
    x: clamp(Math.round(p.x + (rng() - 0.5) * 2 * jitter), geom.safeLeft, geom.safeRight),
    y: clamp(Math.round(p.y + (rng() - 0.5) * 2 * jitter), geom.safeTop, geom.safeBottom),
  })
  const pts = rawPts.map(jitterPoint)

  const clearOthers = (p: Point, d: number) => occupied.every(o => Math.hypot(p.x - o.x, p.y - o.y) >= d)
  const clearPtr = (p: Point) => !pointer || Math.hypot(p.x - pointer.x, p.y - pointer.y) >= POINTER_GUARD_RADIUS
  const clearObs = (p: Point) => !insideObstacle(p, geom.obstacle)
  const clearRecent = (p: Point) => recent.every(r => Math.hypot(p.x - r.x, p.y - r.y) >= RECENT_AVOID_RADIUS)

  let strict = pts.filter(p => clearObs(p) && clearOthers(p, MIN_WHALE_SPACING) && clearPtr(p))
  let allPts = pts
  if (strict.length === 0) {
    const extra = gridFallback(geom).map(jitterPoint)
    allPts = [...pts, ...extra]
    strict = extra.filter(p => clearObs(p) && clearOthers(p, MIN_WHALE_SPACING) && clearPtr(p))
  }
  let chosen: Point | undefined
  if (strict.length) {
    if (zone === 'dock') {
      chosen = strict[0]
    } else {
      const comfyFresh = strict.filter(p => clearOthers(p, COMFORT_WHALE_SPACING) && clearRecent(p))
      const fresh = comfyFresh.length ? comfyFresh : strict.filter(clearRecent)
      const comfy = fresh.length ? fresh : strict.filter(p => clearOthers(p, COMFORT_WHALE_SPACING))
      const tier = comfy.length ? comfy : strict
      chosen = pickWeighted(tier, occupied, recent, rng)
    }
  } else {
    const relaxedObs = allPts.filter(p => clearObs(p) && clearOthers(p, MIN_WHALE_SPACING * 0.82))
    const relaxed = relaxedObs.length ? relaxedObs : allPts.filter(p => clearOthers(p, MIN_WHALE_SPACING * 0.82))
    if (relaxed.length) {
      chosen = zone === 'dock' ? relaxed[0] : pickWeighted(relaxed, occupied, recent, rng)
    } else {
      chosen = allPts.reduce((best, p) => {
        const score = (q: Point) => (occupied.length ? minDist(q, occupied) : 999)
          + (pointer ? Math.min(Math.hypot(q.x - pointer.x, q.y - pointer.y), POINTER_GUARD_RADIUS) * 0.35 : 0)
          - (clearObs(q) ? 0 : 200)
        return score(p) > score(best) ? p : best
      }, allPts[0] ?? { x: geom.safeRight, y: geom.safeBottom })
    }
  }
  return toSlot(chosen.x, chosen.y, geom)
}

export const UNLIMITED_MAX_VISIBLE = 127

export const effectiveMaxVisible = (requested: MaxVisibleCount, g: PondGeometry): number =>
  requested === 'unlimited' ? UNLIMITED_MAX_VISIBLE : (g.narrow ? Math.min(2, requested) : requested)

export const buoyPosition = (g: PondGeometry): Point => {
  const x = clamp(g.safeRight + 8, 28, g.width - 28)
  const y = clamp(g.safeBottom + 16, g.safeTop, g.height - 28)
  if (g.obstacle && x + 26 > g.obstacle.left && x - 26 < g.obstacle.right && y + 16 > g.obstacle.top && y - 16 < g.obstacle.bottom) {
    return { x, y: clamp(g.obstacle.top - 18, g.safeTop, g.height - 28) }
  }
  return { x, y }
}
