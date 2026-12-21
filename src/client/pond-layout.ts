/** Safe water-zone geometry, spacing-aware random slot allocation, drag bounds, and swim-back math. */

import type { MaxVisibleCount, WaterZone } from './preferences.js'

export interface Point { readonly x: number; readonly y: number }
export interface WhaleAnchor extends Point { readonly spacing?: number }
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
  /** Optional 2D obstacle box for the conversation chat aside (e.g. Session Panel / Forge). */
  readonly asideObstacle?: Box
}

export interface WhaleSlot {
  readonly x: number
  readonly y: number
  /** Signed horizontal pixel offset from `contentCenterX(geom)` (negative = left, positive = right). */
  readonly offsetX: number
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
    && a.narrow === b.narrow && sameBox(a.obstacle, b.obstacle) && sameBox(a.asideObstacle, b.asideObstacle)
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

function isHiddenBox(el: Element): boolean {
  if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) return true
  const cs = el.ownerDocument?.defaultView?.getComputedStyle?.(el)
  return !!cs && (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0')
}

/** Walk past `display: contents` wrappers (0x0 rect) to find real rendered boxes. */
function visibleBoxesOf(el: Element | null): Element[] {
  if (!el || isHiddenBox(el)) return []
  const own = el.getBoundingClientRect()
  if (own.width > 1 && own.height > 1) return [el]
  const boxes: Element[] = []
  const walk = (parent: Element, depth: number) => {
    for (const child of Array.from(parent.children)) {
      if (isHiddenBox(child)) continue
      const r = child.getBoundingClientRect()
      if (r.width > 1 && r.height > 1) boxes.push(child)
      else if (depth < 8) walk(child, depth + 1)
    }
  }
  walk(el, 0)
  return boxes
}

function isTransparentColor(color: string | undefined): boolean {
  if (!color) return true
  const c = color.trim().toLowerCase()
  if (c === 'transparent' || c === 'rgba(0, 0, 0, 0)') return true
  const alpha = /[,/]\s*([\d.]+%?)\s*\)$/.exec(c)
  return !!alpha && Number.parseFloat(alpha[1]) === 0
}

function hasPaintedSurface(el: Element): boolean {
  const cs = el.ownerDocument?.defaultView?.getComputedStyle?.(el)
  if (!cs) return false
  if (!isTransparentColor(cs.backgroundColor)) return true
  if (cs.backgroundImage && cs.backgroundImage !== 'none') return true
  if (cs.boxShadow && cs.boxShadow !== 'none') return true
  const sides = [
    [cs.borderTopWidth, cs.borderTopStyle],
    [cs.borderRightWidth, cs.borderRightStyle],
    [cs.borderBottomWidth, cs.borderBottomStyle],
    [cs.borderLeftWidth, cs.borderLeftStyle],
  ] as const
  return sides.some(([w, s]) => !!w && Number.parseFloat(w) > 0 && !!s && s !== 'none' && s !== 'hidden')
}

function hasDirectText(el: Element): boolean {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3 && (node.textContent?.trim().length ?? 0) > 0) return true
  }
  return false
}

function unionRect(boxes: readonly Element[]): Box | null {
  if (boxes.length === 0) return null
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const box of boxes) {
    const r = box.getBoundingClientRect()
    if (r.left < left) left = r.left
    if (r.top < top) top = r.top
    if (r.right > right) right = r.right
    if (r.bottom > bottom) bottom = r.bottom
  }
  return left < right && top < bottom ? { left, top, right, bottom } : null
}

/**
 * Resolve the actual visible cards inside `conversation.composer`.
 * In active conversations DSH's `.composerStack`, `InputBar` `.root`, and takeover `.root`/`.frame`
 * are full-width transparent flex containers centering narrower cards (`[data-composer-card]`,
 * dock panels, or takeover `.card`). Unwrapping transparent wrappers whose visible children span a
 * narrower horizontal footprint keeps open side wings usable beside the bottom-docked composer.
 */
function visibleComposerBoxes(el: Element | null, depth = 0): Element[] {
  if (!el || isHiddenBox(el)) return []
  const own = el.getBoundingClientRect()
  if (own.width <= 1 || own.height <= 1) {
    if (depth >= 10) return []
    const boxes: Element[] = []
    for (const child of Array.from(el.children)) boxes.push(...visibleComposerBoxes(child, depth + 1))
    return boxes
  }
  if (
    depth >= 10
    || el.hasAttribute('data-composer-card')
    || el.hasAttribute('data-composer-dock')
    || el.children.length === 0
    || hasDirectText(el)
    || hasPaintedSurface(el)
  ) {
    return [el]
  }
  const childBoxes: Element[] = []
  for (const child of Array.from(el.children)) childBoxes.push(...visibleComposerBoxes(child, depth + 1))
  const childUnion = unionRect(childBoxes)
  if (childUnion && (childUnion.right - childUnion.left) < own.width - 16) return childBoxes
  return [el]
}

/** Measure an element even when DSH wraps it in nested `display: contents` anchors (0x0 rect). */
const measureElementBox = (el: Element | null): Box | null => unionRect(visibleBoxesOf(el))

const measureSlotBox = (doc: Document, selector: string): Box | null => measureElementBox(doc.querySelector(selector))

function findMainConversationElement(doc: Document, selector: string): HTMLElement | null {
  const direct = doc.querySelector<HTMLElement>(`[data-conversation-content][data-conversation-variant="main"] ${selector}`)
  if (direct) return direct
  const matches = Array.from(doc.querySelectorAll<HTMLElement>(selector))
    .filter(el => !el.closest('[data-conversation-variant="embedded"]') && !el.closest('[data-slot="rightbar"]'))
  return matches.find(el => !!el.closest('[data-slot="main"]')) ?? matches[0] ?? null
}

/** Locate the main conversation's `conversation.chat.aside` slot, ignoring embedded views and rightbars. */
export const findMainChatAsideSlot = (doc: Document): HTMLElement | null =>
  findMainConversationElement(doc, '[data-slot="conversation.chat.aside"]')

/** Locate the main conversation's `conversation.composer` slot, ignoring embedded views and rightbars. */
export const findMainComposerSlot = (doc: Document): HTMLElement | null =>
  findMainConversationElement(doc, '[data-slot="conversation.composer"]')

/** Find real layout-box elements to watch with ResizeObserver (since `display: contents` never fires it). */
export function collectObservableLayoutBoxes(doc: Document): Element[] {
  const targets = new Set<Element>()
  if (doc.documentElement) targets.add(doc.documentElement)

  const addElement = (el: Element | null, preferParent = false) => {
    if (!el) return
    const boxes = visibleBoxesOf(el)
    if (preferParent && boxes[0] !== el && el.parentElement) {
      const pr = el.parentElement.getBoundingClientRect()
      if (pr.width > 1 && pr.height > 1) targets.add(el.parentElement)
    }
    for (const box of boxes) targets.add(box)
  }

  addElement(doc.querySelector('[data-slot="sidebar"]'), true)
  addElement(doc.querySelector('[data-slot="main"]'), true)
  addElement(doc.querySelector('[data-slot="rightbar"]'), true)
  addElement(findMainChatAsideSlot(doc))
  addElement(findMainConversationElement(doc, '[data-chat-flow]'))
  const seat = findMainConversationElement(doc, '[data-composer-seat]')
  if (seat) targets.add(seat)
  for (const box of visibleComposerBoxes(findMainComposerSlot(doc))) targets.add(box)
  return [...targets]
}

const activeObstacles = (g: PondGeometry, zone?: WaterZone): readonly Box[] =>
  [g.obstacle, zone !== 'free' ? g.asideObstacle : undefined].filter((box): box is Box => !!box)

export function insideObstacle(p: Point, box: Box | undefined): boolean {
  if (!box) return false
  return p.x + WHALE_HALF_W > box.left && p.x - WHALE_HALF_W < box.right
    && p.y + WHALE_HALF_H > box.top && p.y - WHALE_HALF_H < box.bottom
}

const insideAnyObstacle = (p: Point, obstacles: readonly Box[]): boolean =>
  obstacles.some(box => insideObstacle(p, box))

export function measurePondGeometry(doc: Document | null = typeof document === 'undefined' ? null : document): PondGeometry {
  const width = doc?.defaultView?.innerWidth ?? 1280
  const height = doc?.defaultView?.innerHeight ?? 800
  const narrow = width < NARROW_VIEWPORT_PX
  let left = 14
  let right = width - 14
  let bottom = height - 136
  let obstacle: Box | undefined
  let asideObstacle: Box | undefined
  let measuredFlow: Box | null = null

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

    const aside = measureElementBox(findMainChatAsideSlot(doc))
    if (
      aside
      && aside.right - aside.left >= 40 && aside.right - aside.left < width * 0.85
      && aside.bottom - aside.top >= 24
      && aside.right > left && aside.left < right && aside.bottom > 0 && aside.top < height
    ) {
      asideObstacle = {
        left: Math.round(aside.left) - 14,
        top: Math.round(aside.top) - 14,
        right: Math.round(aside.right) + 14,
        bottom: Math.round(aside.bottom) + 14,
      }
    }

    const flow = measureElementBox(findMainConversationElement(doc, '[data-chat-flow]'))
    if (flow && flow.right - flow.left >= 200 && flow.right - flow.left <= right - left + 40) {
      measuredFlow = flow
    }

    const comp = unionRect(visibleComposerBoxes(findMainComposerSlot(doc)))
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
        bottom = height - 14
        obstacle = bottomDocked ? { ...compBox, bottom: height } : compBox
      }
    }
  }

  const mainW = Math.max(220, right - left)
  const colW = narrow ? mainW : Math.min(mainW, Math.max(680, Math.min(880, Math.round(mainW * 0.64))))
  const fallbackLeft = Math.round(left + (mainW - colW) / 2)
  const contentLeft = !narrow && measuredFlow ? clamp(Math.round(measuredFlow.left), left, right) : fallbackLeft
  const contentRight = !narrow && measuredFlow ? clamp(Math.round(measuredFlow.right), contentLeft, right) : fallbackLeft + colW
  const safeTop = 56 + WHALE_HALF_H
  const safeLeft = Math.min(right - WHALE_HALF_W, left + WHALE_HALF_W)
  return {
    width, height, narrow, contentLeft, contentRight, safeTop,
    safeLeft,
    safeRight: Math.max(safeLeft + 20, right - WHALE_HALF_W),
    safeBottom: Math.max(safeTop + 20, bottom - WHALE_HALF_H),
    ...(obstacle ? { obstacle } : {}),
    ...(asideObstacle ? { asideObstacle } : {}),
  }
}

/** Horizontal center of the conversation column, used as the origin for outward absolute pixel offsets. */
export const contentCenterX = (g: PondGeometry): number =>
  Math.round((g.contentLeft + g.contentRight) / 2)

export function facingForPosition(x: number, g: PondGeometry): 'left' | 'right' {
  return x >= contentCenterX(g) ? 'left' : 'right'
}

export function toSlot(x: number, y: number, g: PondGeometry, free = false): WhaleSlot {
  const b = free ? dragBounds(g) : { left: g.safeLeft, right: g.safeRight, top: g.safeTop, bottom: g.safeBottom }
  const cx = clamp(Math.round(x), b.left, b.right)
  const cy = clamp(Math.round(y), b.top, b.bottom)
  return {
    x: cx,
    y: cy,
    offsetX: cx - contentCenterX(g),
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

const MARGIN_INSET = WHALE_HALF_W * 0.55

const isMarginClear = (p: Point, g: PondGeometry): boolean =>
  p.x + MARGIN_INSET <= g.contentLeft || p.x - MARGIN_INSET >= g.contentRight

const hasOpenMargin = (g: PondGeometry): boolean =>
  !g.narrow && ((g.safeRight - (g.contentRight + MARGIN_INSET)) >= 20 || ((g.contentLeft - MARGIN_INSET) - g.safeLeft) >= 20)

function dockBounds(g: PondGeometry, count = 0): Box {
  const top = Math.max(g.safeTop, g.safeBottom - 160)
  const aside = g.asideObstacle
  const asideBlocksBottom = !!aside && aside.bottom + WHALE_HALF_H > g.safeBottom - 16 && aside.left - WHALE_HALF_W < g.safeRight
  const right = asideBlocksBottom ? clamp(aside.left - WHALE_HALF_W - 10, g.safeLeft, g.safeRight) : g.safeRight
  const width = Math.max(320, count * 86 + 160)
  return { left: Math.max(g.safeLeft, right - width), top, right, bottom: g.safeBottom }
}

const pairSpacing = (base: number, other: WhaleAnchor, self?: number): number =>
  base * (self === undefined ? (other.spacing ?? 1) : (self + (other.spacing ?? 1)) / 2)

/** True when a resting whale at `p` is within the allowed safe water and clear of obstacles/siblings. */
export function isAllowedRestPoint(
  p: Point, g: PondGeometry, occupied: readonly WhaleAnchor[] = [], zone?: WaterZone, override = false, selfSpacing?: number,
): boolean {
  if (override) {
    const b = dragBounds(g)
    return p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom
  }
  if (p.x < g.safeLeft || p.x > g.safeRight || p.y < g.safeTop || p.y > g.safeBottom) return false
  if (insideAnyObstacle(p, activeObstacles(g, zone))) return false
  if (zone === 'margin' && hasOpenMargin(g) && !isMarginClear(p, g)) return false
  if (zone === 'dock') {
    const d = dockBounds(g, occupied.length)
    if (p.x < d.left || p.x > d.right || p.y < d.top || p.y > d.bottom) return false
  }
  const minSep = MIN_WHALE_SPACING * 0.92
  return occupied.every(o => Math.hypot(p.x - o.x, p.y - o.y) >= pairSpacing(minSep, o, selfSpacing))
}

function pickClosest(points: readonly Point[], ref: Point, g: PondGeometry, zone?: WaterZone, occupiedCount = 0): Point {
  const clear = zone === 'margin' && hasOpenMargin(g)
    ? points.filter(q => isMarginClear(q, g))
    : zone === 'dock'
      ? (() => { const d = dockBounds(g, occupiedCount); return points.filter(q => q.x >= d.left && q.x <= d.right && q.y >= d.top && q.y <= d.bottom) })()
      : []
  return (clear.length ? clear : points).reduce((best, q) =>
    (Math.hypot(q.x - ref.x, q.y - ref.y) < Math.hypot(best.x - ref.x, best.y - ref.y) ? q : best))
}

function escapeObstacles(
  x: number, y: number, ref: Point, g: PondGeometry, obstacles: readonly Box[], zone?: WaterZone,
): Point {
  if (!insideAnyObstacle({ x, y }, obstacles)) return { x, y }
  const exits: Point[] = []
  for (const obs of obstacles) {
    if (!insideObstacle({ x, y }, obs)) continue
    exits.push(
      { x: clamp(x, g.safeLeft, g.safeRight), y: obs.top - WHALE_HALF_H - 10 },
      { x: clamp(x, g.safeLeft, g.safeRight), y: obs.bottom + WHALE_HALF_H + 10 },
      { x: obs.left - WHALE_HALF_W - 10, y: clamp(y, g.safeTop, g.safeBottom) },
      { x: obs.right + WHALE_HALF_W + 10, y: clamp(y, g.safeTop, g.safeBottom) },
    )
  }
  const validExits = exits.filter(q =>
    q.x >= g.safeLeft && q.x <= g.safeRight
    && q.y >= g.safeTop && q.y <= g.safeBottom
    && !insideAnyObstacle(q, obstacles),
  )
  if (validExits.length > 0) return pickClosest(validExits, ref, g, zone)

  const fallback = gridFallback(g).filter(q => !insideAnyObstacle(q, obstacles))
  if (fallback.length > 0) return pickClosest(fallback, ref, g, zone)

  const first = obstacles.find(obs => insideObstacle({ x, y }, obs))!
  const below = first.bottom + WHALE_HALF_H + 4
  const above = first.top - WHALE_HALF_H - 4
  return { x, y: below <= g.safeBottom ? below : above >= g.safeTop ? above : g.safeBottom }
}

function enforceZoneBounds(pt: Point, ref: Point, g: PondGeometry, obstacles: readonly Box[], occupiedCount: number, zone?: WaterZone): Point {
  let { x, y } = pt
  if (zone === 'dock') {
    const d = dockBounds(g, occupiedCount)
    x = clamp(x, d.left, d.right)
    y = clamp(y, d.top, d.bottom)
  }
  ;({ x, y } = escapeObstacles(x, y, ref, g, obstacles, zone))
  if (zone === 'margin' && hasOpenMargin(g) && !isMarginClear({ x, y }, g)) {
    const leftMax = g.contentLeft - MARGIN_INSET - 4
    const rightMin = g.contentRight + MARGIN_INSET + 4
    const sides: Point[] = []
    if (leftMax >= g.safeLeft) sides.push(escapeObstacles(clamp(Math.round(leftMax), g.safeLeft, g.safeRight), y, ref, g, obstacles, zone))
    if (rightMin <= g.safeRight) sides.push(escapeObstacles(clamp(Math.round(rightMin), g.safeLeft, g.safeRight), y, ref, g, obstacles, zone))
    if (sides.length > 0) return pickClosest(sides, ref, g, zone)
  }
  return { x, y }
}

function resolveCrowding(
  start: Point, ref: Point, g: PondGeometry, occupied: readonly WhaleAnchor[], zone?: WaterZone, selfSpacing?: number,
): Point {
  const obstacles = activeObstacles(g, zone)
  let { x, y } = enforceZoneBounds(start, ref, g, obstacles, occupied.length, zone)
  for (let pass = 0; pass < 6; pass++) {
    let pushed = false
    for (const o of occupied) {
      const targetDist = pairSpacing(MIN_WHALE_SPACING, o, selfSpacing)
      const dist = Math.hypot(x - o.x, y - o.y)
      if (dist >= targetDist) continue
      const angle = dist > 1 ? Math.atan2(y - o.y, x - o.x) : -Math.PI / 2
      const step = (targetDist - dist) + 4
      x = clamp(Math.round(x + Math.cos(angle) * step), g.safeLeft, g.safeRight)
      y = clamp(Math.round(y + Math.sin(angle) * step), g.safeTop, g.safeBottom)
      const escaped = enforceZoneBounds({ x, y }, ref, g, obstacles, occupied.length, zone)
      x = escaped.x
      y = escaped.y
      pushed = true
    }
    if (!pushed) break
  }
  if (occupied.some(o => Math.hypot(x - o.x, y - o.y) < pairSpacing(MIN_WHALE_SPACING * 0.85, o, selfSpacing))) {
    const clear = gridFallback(g).filter(q =>
      !insideAnyObstacle(q, obstacles)
      && occupied.every(o => Math.hypot(q.x - o.x, q.y - o.y) >= pairSpacing(MIN_WHALE_SPACING, o, selfSpacing)),
    )
    if (clear.length > 0) return pickClosest(clear, ref, g, zone, occupied.length)
  }
  return { x, y }
}

/** Find the nearest graceful allowed landing spot when a whale is released outside safe water. */
export function findReturnTarget(
  p: Point, g: PondGeometry, occupied: readonly WhaleAnchor[] = [], zone?: WaterZone, override = false, selfSpacing?: number,
): WhaleSlot {
  if (override) return toSlot(p.x, p.y, g, true)
  const insetX = Math.min(16, Math.round((g.safeRight - g.safeLeft) * 0.1))
  const insetY = Math.min(14, Math.round((g.safeBottom - g.safeTop) * 0.1))
  const cx = p.x < g.safeLeft ? g.safeLeft + insetX
    : p.x > g.safeRight ? g.safeRight - insetX
      : Math.round(p.x)
  const cy = p.y < g.safeTop ? g.safeTop + insetY
    : p.y > g.safeBottom ? g.safeBottom - insetY
      : Math.round(p.y)
  const settled = resolveCrowding({ x: clamp(cx, g.safeLeft, g.safeRight), y: clamp(cy, g.safeTop, g.safeBottom) }, p, g, occupied, zone, selfSpacing)
  return toSlot(settled.x, settled.y, g)
}

export function clampWhalePosition(
  anchor: { readonly offsetX: number; readonly y: number }, g: PondGeometry, occupied: readonly WhaleAnchor[] = [], zone?: WaterZone, selfSpacing?: number,
): WhaleSlot {
  const x = clamp(Math.round(contentCenterX(g) + anchor.offsetX), g.safeLeft, g.safeRight)
  const y = clamp(Math.round(anchor.y), g.safeTop, g.safeBottom)
  const settled = resolveCrowding({ x, y }, { x, y }, g, occupied, zone, selfSpacing)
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

function minDist(p: Point, list: readonly WhaleAnchor[], self?: number): number {
  let best = Infinity
  for (const o of list) {
    const d = Math.hypot(p.x - o.x, p.y - o.y) / pairSpacing(1, o, self)
    if (d < best) best = d
  }
  return best
}

function pickWeighted(
  candidates: readonly Point[], occupied: readonly WhaleAnchor[], recent: readonly Point[], rng: () => number, self?: number,
): Point {
  if (candidates.length === 1) return candidates[0]
  const weights = candidates.map(p => {
    const dOcc = occupied.length ? Math.min(minDist(p, occupied, self), 280) : 220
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

export function allocateWhaleSlot({ key, zone, geom, occupied, pointer, recent = [], spacing = 1, random = Math.random }: {
  readonly key: string
  readonly zone: WaterZone
  readonly geom: PondGeometry
  readonly occupied: readonly WhaleAnchor[]
  readonly pointer: Point | null
  readonly recent?: readonly Point[]
  readonly spacing?: number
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

  const obstacles = activeObstacles(geom, zone)
  const clearOthers = (p: Point, d: number) => occupied.every(o => Math.hypot(p.x - o.x, p.y - o.y) >= pairSpacing(d, o, spacing))
  const clearPtr = (p: Point) => !pointer || Math.hypot(p.x - pointer.x, p.y - pointer.y) >= POINTER_GUARD_RADIUS
  const clearObs = (p: Point) => !insideAnyObstacle(p, obstacles)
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
      chosen = pickWeighted(tier, occupied, recent, rng, spacing)
    }
  } else {
    const relaxedObs = allPts.filter(p => clearObs(p) && clearOthers(p, MIN_WHALE_SPACING * 0.82))
    const relaxed = relaxedObs.length ? relaxedObs : allPts.filter(p => clearOthers(p, MIN_WHALE_SPACING * 0.82))
    if (relaxed.length) {
      chosen = zone === 'dock' ? relaxed[0] : pickWeighted(relaxed, occupied, recent, rng, spacing)
    } else {
      chosen = allPts.reduce((best, p) => {
        const score = (q: Point) => (occupied.length ? minDist(q, occupied, spacing) : 999)
          + (pointer ? Math.min(Math.hypot(q.x - pointer.x, q.y - pointer.y), POINTER_GUARD_RADIUS) * 0.35 : 0)
          - (clearObs(q) ? 0 : 200)
        return score(p) > score(best) ? p : best
      }, allPts[0] ?? { x: geom.safeRight, y: geom.safeBottom })
    }
  }
  return toSlot(chosen.x, chosen.y, geom)
}

export const UNLIMITED_MAX_VISIBLE = 16

export const effectiveMaxVisible = (requested: MaxVisibleCount, g: PondGeometry): number =>
  requested === 'unlimited' ? UNLIMITED_MAX_VISIBLE : (g.narrow ? Math.min(2, requested) : requested)

export const buoyPosition = (g: PondGeometry, zone?: WaterZone): Point => {
  const obstacles = activeObstacles(g, zone)
  const hits = (px: number, py: number, box: Box) =>
    px + 26 > box.left && px - 26 < box.right && py + 16 > box.top && py - 16 < box.bottom
  const x = clamp(g.safeRight + 8, 28, g.width - 28)
  const y = clamp(g.safeBottom + 16, g.safeTop, g.height - 28)
  const hit = obstacles.find(box => hits(x, y, box))
  if (!hit) return { x, y }
  const candidates: Point[] = [
    { x, y: clamp(hit.top - 18, g.safeTop, g.height - 28) },
    { x: clamp(hit.left - 30, 28, g.width - 28), y },
  ]
  return candidates.find(c => obstacles.every(box => !hits(c.x, c.y, box))) ?? candidates[0]
}
