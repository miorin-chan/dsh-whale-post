/** Pure whale lifecycle controller: FIFO cap, click guard, receipts, dismiss/recall, Inbox Zero, and casual visits. */

import type { ActivityFeedSnapshot, ActivityRow } from './hub-client.js'
import {
  allocateWhaleSlot, clampWhalePosition, contentCenterX, effectiveMaxVisible, findReturnTarget, isAllowedRestPoint,
  MIN_WHALE_SPACING, toSlot,
  type Point, type PondGeometry, type WhaleAnchor, type WhaleSlot,
} from './pond-layout.js'
import {
  MAX_PERSISTED_DISMISSED, MAX_PERSISTED_WHALES, POND_STATE_VERSION,
  type PersistedWhale, type PondStateStore,
} from './pond-storage.js'
import {
  CASUAL_VISIT_RANGES_MS,
  type ActiveCasualVisitCadence,
  type WhalePreferences,
} from './preferences.js'
import type { SoundCue } from './sound.js'

export const VISITOR_WHALE_KEY = 'dsh-whale-post:visitor'
export const WHALE_SIZE_JITTER = 0.18
export const WHALE_SPACING_JITTER = 0.2

export type WhalePhase =
  | 'emerging'
  | 'floating'
  | 'active'
  | 'feedback-ok'
  | 'feedback-reject'
  | 'feedback-external'
  | 'feedback-petted'
  | 'diving'
export type RippleKind = 'emerge' | 'hover' | 'tap' | 'pet' | 'pat' | 'dive' | 'happy-dive' | 'wake' | 'inbox-zero'
export type VisitorInteractionKind = 'pet' | 'pat'
export interface PondRipple { readonly id: number; readonly kind: RippleKind; readonly x: number; readonly y: number }

interface WhaleEntityBase {
  readonly key: string
  readonly phase: WhalePhase
  readonly slot: WhaleSlot
  readonly scale: number
  readonly spacing: number
  readonly emergedAt: number
  readonly pinnedByUser: boolean
  readonly tapTick: number
}

export interface RequestWhaleEntity extends WhaleEntityBase {
  readonly kind: 'request'
  readonly sourceId: string
  readonly row: ActivityRow
  readonly interactedViaPond: boolean
}

export interface VisitorWhaleEntity extends WhaleEntityBase {
  readonly kind: 'visitor'
  readonly summoned: boolean
  readonly petCount: number
  readonly patCount: number
  readonly interactionTick: number
  readonly lastInteraction: VisitorInteractionKind | null
  readonly pettedOnExit: boolean
}

export type WhaleEntity = RequestWhaleEntity | VisitorWhaleEntity

export interface PondSnapshot {
  readonly whales: readonly WhaleEntity[]
  readonly ripples: readonly PondRipple[]
  readonly queuedCount: number
  readonly dismissedCount: number
}

export interface LifecycleTimings {
  readonly emergeSettleMs: number
  readonly clickGuardMs: number
  readonly feedbackHoldMs: number
  readonly externalHoldMs: number
  readonly pettedHoldMs: number
  readonly diveDurationMs: number
  readonly refillDelayMs: number
  readonly rippleDurations: Record<RippleKind, number>
  readonly casualVisitRangesMs: Record<ActiveCasualVisitCadence, readonly [number, number]>
}

export const DEFAULT_TIMINGS: LifecycleTimings = {
  emergeSettleMs: 360, clickGuardMs: 180, feedbackHoldMs: 240, externalHoldMs: 130, pettedHoldMs: 440,
  diveDurationMs: 660, refillDelayMs: 200,
  rippleDurations: {
    emerge: 540, hover: 440, tap: 380, pet: 460, pat: 560, dive: 740, 'happy-dive': 960, wake: 420, 'inbox-zero': 980,
  },
  casualVisitRangesMs: CASUAL_VISIT_RANGES_MS,
}

export interface SyncInput {
  readonly feed: ActivityFeedSnapshot | null
  readonly prefs: WhalePreferences
  readonly geom: PondGeometry
  readonly currentSessionId: string | undefined
  readonly surfaceReady?: boolean
  readonly conversationActive?: boolean
}

export interface WhaleLifecycleController {
  readonly awaitingRestore: boolean
  getSnapshot(): PondSnapshot
  subscribe(listener: () => void): () => void
  sync(params: SyncInput): void
  setPointer(point: Point | null): void
  relayout(geom: PondGeometry, zone: WhalePreferences['zone'], dragOverridesZone?: boolean): void
  moveWhale(key: string, point: Point, geom: PondGeometry, emitWake: boolean, dragOverridesZone?: boolean): void
  emitWake(point: Point): void
  occupiedAnchors(excludeKey?: string): WhaleAnchor[]
  hoverWhale(key: string): void
  tapWhale(key: string): void
  canActivate(key: string): boolean
  markActivated(key: string): ActivityRow | null
  canPet(key: string): boolean
  petWhale(key: string): boolean
  patWhale(key: string): boolean
  summonVisitor(hint?: Point): boolean
  /** Dive the visitor resting where `summonVisitor(hint)` would put one; returns false when none is there. */
  dismissVisitorNear(hint: Point): boolean
  dismissWhale(key: string): void
  recallDismissed(): void
  dispose(): void
}

export interface VisitorSignal {
  isQueued(): boolean
  subscribe(listener: () => void): () => void
  request(): void
  consume(): boolean
  clear(): void
  dispose(): void
}

export function createVisitorSignal(): VisitorSignal {
  let queued = false
  let disposed = false
  const listeners = new Set<() => void>()
  const emit = () => { for (const l of [...listeners]) l() }
  return {
    isQueued: () => queued,
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    request() {
      if (disposed || queued) return
      queued = true
      emit()
    },
    consume() {
      if (disposed || !queued) return false
      queued = false
      emit()
      return true
    },
    clear() {
      if (disposed || !queued) return
      queued = false
      emit()
    },
    dispose() {
      if (disposed) return
      disposed = true
      queued = false
      listeners.clear()
    },
  }
}

interface LiveWhaleBase {
  readonly key: string
  phase: WhalePhase
  /** Only deliberate placement changes the saved anchor. The visible slot may yield temporarily. */
  preferredSlot: WhaleSlot
  slot: WhaleSlot
  scale: number
  spacing: number
  emergedAt: number
  pinnedByUser: boolean
  tapTick: number
  timer?: ReturnType<typeof setTimeout>
}

interface LiveRequestWhale extends LiveWhaleBase {
  readonly kind: 'request'
  readonly sourceId: string
  row: ActivityRow
  interactedViaPond: boolean
  hadActiveDialog: boolean
  lastActiveAt: number
}

interface LiveVisitorWhale extends LiveWhaleBase {
  readonly kind: 'visitor'
  summoned: boolean
  petCount: number
  patCount: number
  interactionTick: number
  lastInteraction: VisitorInteractionKind | null
  pettedOnExit: boolean
}

type LiveWhale = LiveRequestWhale | LiveVisitorWhale

const isExiting = (p: WhalePhase) =>
  p === 'feedback-ok' || p === 'feedback-reject' || p === 'feedback-external' || p === 'feedback-petted' || p === 'diving'

const isEligible = (row: ActivityRow, onlyOther: boolean, currentSessionId: string | undefined): boolean =>
  row.item.urgency === 'attention' && row.item.navigation !== true
  && !(onlyOther && currentSessionId && row.item.sessionId === currentSessionId)

const VISITOR_SEQ_PREFIX = `${VISITOR_WHALE_KEY}:`
const DEFAULT_REQUEST_GRACE_MS = 15_000

const parseVisitorSeq = (key: string): number => {
  if (!key.startsWith(VISITOR_SEQ_PREFIX)) return 0
  const n = Number(key.slice(VISITOR_SEQ_PREFIX.length))
  return Number.isInteger(n) && n > 0 ? n : 0
}

const clampJitter = (val: number, jitter: number): number =>
  Number(Math.max(1 - jitter, Math.min(1 + jitter, val)).toFixed(3))

export function createWhaleLifecycle(options: {
  readonly now?: () => number
  readonly random?: () => number
  readonly timings?: Partial<LifecycleTimings>
  readonly onSound?: (cue: SoundCue) => void
  readonly persistence?: PondStateStore | null
  readonly requestGraceMs?: number
} = {}): WhaleLifecycleController {
  const now = options.now ?? (() => Date.now())
  const random = options.random ?? Math.random
  const persistence = options.persistence ?? null
  const requestGraceMs = options.requestGraceMs ?? DEFAULT_REQUEST_GRACE_MS
  const t: LifecycleTimings = {
    ...DEFAULT_TIMINGS, ...options.timings,
    rippleDurations: { ...DEFAULT_TIMINGS.rippleDurations, ...options.timings?.rippleDurations },
    casualVisitRangesMs: { ...DEFAULT_TIMINGS.casualVisitRangesMs, ...options.timings?.casualVisitRangesMs },
  }
  const onSound = options.onSound

  const whales = new Map<string, LiveWhale>()
  const dismissed = new Set<string>()
  const ripples: PondRipple[] = []
  const recentSpawns: Point[] = []
  const rippleTimers = new Map<number, ReturnType<typeof setTimeout>>()
  const listeners = new Set<() => void>()
  const pending = new Map<string, PersistedWhale>()
  const silentKeys = new Set<string>()
  const pendingDismissed = new Set<string>()
  let firstFeedAt: number | null = null

  const recordSpawn = (pt: Point) => {
    recentSpawns.push({ x: pt.x, y: pt.y })
    if (recentSpawns.length > 3) recentSpawns.shift()
  }
  const randomUnit = () => {
    const raw = random()
    return Number.isFinite(raw) ? Math.max(0, Math.min(0.9999999, raw)) : 0.5
  }
  const rollScale = () => Number((1 + (randomUnit() * 2 - 1) * WHALE_SIZE_JITTER).toFixed(3))
  const rollSpacing = () => Number((1 + (randomUnit() * 2 - 1) * WHALE_SPACING_JITTER).toFixed(3))
  const toAnchor = (w: LiveWhale): WhaleAnchor => ({ x: w.slot.x, y: w.slot.y, spacing: w.spacing })

  let nextRippleId = 1
  let nextVisitorSeq = 1
  let pointer: Point | null = null
  let refillTimer: ReturnType<typeof setTimeout> | undefined
  let visitorTimer: ReturnType<typeof setTimeout> | undefined
  let visitorScheduledCadence: ActiveCasualVisitCadence | null = null
  let lastCadence: WhalePreferences['casualVisit'] = 'off'
  let visitorDue = false
  let visitorSummoned = false
  let lastSync: SyncInput | null = null
  let initialFeedSeen = false
  let disposed = false
  let queuedCount = 0
  let dismissedCount = 0
  let snapshot: PondSnapshot = { whales: [], ripples: [], queuedCount: 0, dismissedCount: 0 }
  // Batch changes until reconciliation finishes. A rejected save stays pending for the next sync.
  let savePending = false

  const loadedState = persistence?.load() ?? null
  if (loadedState) {
    recentSpawns.push(...loadedState.recentSpawns.slice(-3))
    for (const key of loadedState.dismissed) pendingDismissed.add(key)
    for (const rec of loadedState.whales) {
      pending.set(rec.key, rec)
      if (!pendingDismissed.has(rec.key)) silentKeys.add(rec.key)
      if (rec.kind === 'visitor') nextVisitorSeq = Math.max(nextVisitorSeq, parseVisitorSeq(rec.key) + 1)
    }
  }

  const toPersisted = (w: LiveWhale): PersistedWhale => (w.kind === 'request'
    ? {
        kind: 'request', key: w.key, slot: w.preferredSlot, scale: w.scale, spacing: w.spacing,
        pinnedByUser: w.pinnedByUser, interactedViaPond: w.interactedViaPond,
      }
    : {
        kind: 'visitor', key: w.key, slot: w.preferredSlot, scale: w.scale, spacing: w.spacing,
        pinnedByUser: w.pinnedByUser, ...(w.summoned ? { summoned: true } : {}), petCount: w.petCount, patCount: w.patCount,
      })

  const dropPending = (key: string) => {
    if (pending.delete(key)) savePending = true
    silentKeys.delete(key)
  }

  const stashRequest = (w: LiveRequestWhale) => {
    silentKeys.delete(w.key)
    pending.set(w.key, toPersisted(w))
    if (pending.size > MAX_PERSISTED_WHALES) {
      for (const [k, rec] of pending) {
        if (rec.kind === 'request') { dropPending(k); break }
      }
    }
  }

  const persistNow = () => {
    if (!persistence || disposed) return
    const out = new Map<string, PersistedWhale>()
    for (const w of whales.values()) if (!isExiting(w.phase)) out.set(w.key, toPersisted(w))
    for (const [k, rec] of pending) if (!out.has(k) && out.size < MAX_PERSISTED_WHALES) out.set(k, rec)
    savePending = !persistence.save({
      version: POND_STATE_VERSION,
      recentSpawns: recentSpawns.map(({ x, y }) => ({ x, y })),
      dismissed: [...new Set([...dismissed, ...pendingDismissed])].slice(0, MAX_PERSISTED_DISMISSED),
      whales: [...out.values()].slice(0, MAX_PERSISTED_WHALES),
    })
  }

  const preferredPoint = (preferred: WhaleSlot, geom: PondGeometry) => ({
    x: contentCenterX(geom) + preferred.offsetX, y: preferred.y,
  })
  const projectSlot = (
    w: Pick<LiveWhaleBase, 'key' | 'pinnedByUser' | 'preferredSlot' | 'spacing'>,
    geom: PondGeometry, occupied: readonly WhaleAnchor[],
    zone: WhalePreferences['zone'], override: boolean,
  ): WhaleSlot => {
    const { preferredSlot: preferred, spacing } = w
    if (override && w.pinnedByUser) return toSlot(preferred.x, preferred.y, geom, true)
    const target = preferredPoint(preferred, geom)
    if (isAllowedRestPoint(target, geom, occupied, zone, false, spacing)) return toSlot(target.x, target.y, geom)
    if (zone === 'dock' && !w.pinnedByUser) {
      return allocateWhaleSlot({ key: w.key, zone, geom, occupied, pointer: null, spacing })
    }
    return clampWhalePosition(preferred, geom, occupied, zone, spacing)
  }

  const projectRestored = (rec: PersistedWhale, geom: PondGeometry, occupied: readonly WhaleAnchor[], prefs: WhalePreferences) => {
    const scale = prefs.sizeJitter ? clampJitter(rec.scale, WHALE_SIZE_JITTER) : 1
    const spacing = prefs.sizeJitter ? clampJitter(rec.spacing, WHALE_SPACING_JITTER) : 1
    const slot = projectSlot({ ...rec, preferredSlot: rec.slot, spacing }, geom, occupied, prefs.zone, prefs.dragOverridesZone)
    return { slot, scale, spacing }
  }

  const toPublicEntity = (w: LiveWhale): WhaleEntity => (w.kind === 'request'
    ? {
        kind: 'request',
        key: w.key,
        sourceId: w.sourceId,
        row: w.row,
        phase: w.phase,
        slot: w.slot,
        scale: w.scale,
        spacing: w.spacing,
        emergedAt: w.emergedAt,
        pinnedByUser: w.pinnedByUser,
        interactedViaPond: w.interactedViaPond,
        tapTick: w.tapTick,
      }
    : {
        kind: 'visitor',
        key: w.key,
        summoned: w.summoned,
        phase: w.phase,
        slot: w.slot,
        scale: w.scale,
        spacing: w.spacing,
        emergedAt: w.emergedAt,
        pinnedByUser: w.pinnedByUser,
        tapTick: w.tapTick,
        petCount: w.petCount,
        patCount: w.patCount,
        interactionTick: w.interactionTick,
        lastInteraction: w.lastInteraction,
        pettedOnExit: w.pettedOnExit,
      })

  const publish = () => {
    snapshot = {
      whales: [...whales.values()].map(toPublicEntity),
      ripples: [...ripples],
      queuedCount,
      dismissedCount,
    }
    for (const l of [...listeners]) l()
  }

  const clearTimer = (w: LiveWhale) => { if (w.timer !== undefined) { clearTimeout(w.timer); w.timer = undefined } }
  const clearVisitorTimer = () => {
    if (visitorTimer !== undefined) { clearTimeout(visitorTimer); visitorTimer = undefined }
    visitorScheduledCadence = null
  }
  const isLive = (w: LiveWhale) => !isExiting(w.phase)
  const liveWhales = () => [...whales.values()].filter(isLive)
  const liveRequestCount = () => liveWhales().filter(w => w.kind === 'request').length
  const liveVisitorCount = () => liveWhales().filter(w => w.kind === 'visitor').length
  const totalVisitorCount = () => [...whales.values()].filter(w => w.kind === 'visitor').length
  const liveOccupied = (excludeKey?: string): WhaleAnchor[] =>
    liveWhales().filter(w => w.key !== excludeKey).map(toAnchor)
  // Eviction priority: 0 = casual visitor, 1 = floating request (FIFO tail first), 2 = summoned visitor, ∞ = active dialog.
  const evictRank = (w: LiveWhale): number =>
    w.kind === 'request' ? (w.phase === 'active' ? Infinity : 1) : (w.summoned ? 2 : 0)
  const feedOrderOf = (feed: ActivityFeedSnapshot | null) =>
    new Map((feed?.rows ?? []).map((r, i) => [r.key, i]))

  const spawnRipple = (kind: RippleKind, x: number, y: number) => {
    if (disposed) return
    const id = nextRippleId++
    ripples.push({ id, kind, x, y })
    rippleTimers.set(id, setTimeout(() => {
      rippleTimers.delete(id)
      const i = ripples.findIndex(r => r.id === id)
      if (i !== -1) { ripples.splice(i, 1); publish() }
    }, t.rippleDurations[kind]))
  }

  const displayAt = (w: LiveWhale, next: WhaleSlot): boolean => {
    const prev = w.slot
    if (next.x === prev.x && next.y === prev.y && next.facing === prev.facing && next.offsetX === prev.offsetX) return false
    w.slot = next
    if (Math.hypot(next.x - prev.x, next.y - prev.y) >= 24) spawnRipple('wake', prev.x, prev.y)
    return true
  }

  const isFixed = (w: LiveWhale, override: boolean) => w.phase === 'active' || isExiting(w.phase) || (override && w.pinnedByUser)
  const displaced = (w: LiveWhale) => w.slot.offsetX !== w.preferredSlot.offsetX || w.slot.y !== w.preferredSlot.y

  // A neighbour may vacate a preferred spot without triggering a layout event.
  const returnDisplaced = (geom: PondGeometry, prefs: WhalePreferences) => {
    for (const w of whales.values()) {
      if (!displaced(w) || isFixed(w, prefs.dragOverridesZone)) continue
      const target = preferredPoint(w.preferredSlot, geom)
      if (isAllowedRestPoint(target, geom, liveOccupied(w.key), prefs.zone, false, w.spacing)) {
        displayAt(w, toSlot(target.x, target.y, geom))
      }
    }
  }

  const syncCounts = (params: SyncInput | null) => {
    if (!params?.feed) { queuedCount = 0; dismissedCount = 0; return }
    const { feed, prefs, currentSessionId } = params
    let waiting = 0
    for (const r of feed.rows) {
      if (!isEligible(r, prefs.onlyOtherSessions, currentSessionId) || r.item.interactive !== true || r.item.receipt || dismissed.has(r.key)) continue
      const w = whales.get(r.key)
      if (!w || isExiting(w.phase)) waiting += 1
    }
    queuedCount = waiting
    dismissedCount = dismissed.size
  }

  const scheduleRefill = () => {
    if (disposed || refillTimer !== undefined) return
    refillTimer = setTimeout(() => { refillTimer = undefined; if (lastSync) reconcile(lastSync, false) }, t.refillDelayMs)
  }

  const commit = () => { syncCounts(lastSync); persistNow(); publish() }

  const startDive = (w: LiveWhale, celebratory: boolean, playSound: boolean) => {
    if (disposed || !whales.has(w.key)) return
    clearTimer(w)
    w.phase = 'diving'
    if (w.kind === 'visitor' && w.pettedOnExit) {
      spawnRipple('happy-dive', w.slot.x, w.slot.y)
      if (playSound) onSound?.('happy-dive')
    } else {
      syncCounts(lastSync)
      const inboxZero = w.kind === 'request' && celebratory && w.interactedViaPond
        && queuedCount === 0 && liveRequestCount() === 0 && dismissed.size === 0
      spawnRipple(inboxZero ? 'inbox-zero' : 'dive', w.slot.x, w.slot.y)
      if (inboxZero) onSound?.('clear')
      else if (playSound) onSound?.('dive')
    }
    w.timer = setTimeout(() => {
      w.timer = undefined
      if (disposed) return
      whales.delete(w.key)
      if (lastSync) {
        returnDisplaced(lastSync.geom, lastSync.prefs)
        scheduleRefill()
        syncVisitorSchedule(lastSync)
      }
      commit()
    }, t.diveDurationMs)
    commit()
  }

  const beginExit = (
    w: LiveWhale,
    phase: 'feedback-ok' | 'feedback-reject' | 'feedback-external' | 'feedback-petted',
    playSound: boolean,
  ) => {
    if (isExiting(w.phase)) return
    clearTimer(w)
    w.phase = phase
    const holdMs = phase === 'feedback-external'
      ? t.externalHoldMs
      : phase === 'feedback-petted'
        ? t.pettedHoldMs
        : t.feedbackHoldMs
    w.timer = setTimeout(() => {
      w.timer = undefined
      startDive(w, phase !== 'feedback-external', playSound)
    }, holdMs)
    savePending = true
  }

  const evictOne = (
    maxRank: number,
    options: { readonly visitorsOnly?: boolean; readonly feedOrder?: ReadonlyMap<string, number>; readonly farFrom?: Point | null } = {},
  ): boolean => {
    let victim: LiveWhale | null = null
    let bestRank = Infinity
    let bestTie = -Infinity
    for (const w of whales.values()) {
      if (!isLive(w) || (options.visitorsOnly && w.kind !== 'visitor')) continue
      const rank = evictRank(w)
      if (rank > maxRank) continue
      const tie = w.kind === 'request'
        ? (options.feedOrder?.get(w.key) ?? w.emergedAt)
        : options.farFrom
          ? Math.hypot(w.slot.x - options.farFrom.x, w.slot.y - options.farFrom.y)
          : -w.emergedAt
      if (rank < bestRank || (rank === bestRank && tie > bestTie)) {
        victim = w; bestRank = rank; bestTie = tie
      }
    }
    if (!victim) return false
    if (victim.kind === 'request') stashRequest(victim)
    else victim.pettedOnExit = false
    beginExit(victim, 'feedback-external', false)
    return true
  }

  const spawnVisitor = (summoned: boolean, hint: Point | null, prefs: WhalePreferences, geom: PondGeometry) => {
    const key = prefs.singleVisitor && !whales.has(VISITOR_WHALE_KEY)
      ? VISITOR_WHALE_KEY
      : `${VISITOR_WHALE_KEY}:${nextVisitorSeq++}`
    const scale = prefs.sizeJitter ? rollScale() : 1
    const spacing = prefs.sizeJitter ? rollSpacing() : 1
    const occupied = liveOccupied()
    const slot = hint
      ? findReturnTarget(hint, geom, occupied, prefs.zone, false, spacing)
      : allocateWhaleSlot({ key, zone: prefs.zone, geom, occupied, pointer, recent: recentSpawns, spacing, random })
    recordSpawn(slot)
    const entity: LiveVisitorWhale = {
      kind: 'visitor', key, summoned, phase: 'emerging', slot, scale, spacing, emergedAt: now(),
      preferredSlot: slot,
      pinnedByUser: false, tapTick: 0, petCount: 0, patCount: 0,
      interactionTick: 0, lastInteraction: null, pettedOnExit: false,
    }
    entity.timer = setTimeout(() => {
      entity.timer = undefined
      if (!disposed && whales.has(entity.key) && entity.phase === 'emerging') {
        entity.phase = 'floating'
        publish()
      }
    }, t.emergeSettleMs)
    whales.set(entity.key, entity)
    spawnRipple('emerge', slot.x, slot.y)
    onSound?.('emerge')
  }

  const visitorNear = (hint: Point, { prefs, geom }: SyncInput): LiveVisitorWhale | null => {
    let nearest: LiveVisitorWhale | null = null
    let bestDist = Infinity
    for (const w of whales.values()) {
      if (w.kind !== 'visitor' || !isLive(w)) continue
      const target = findReturnTarget(hint, geom, liveOccupied(w.key), prefs.zone, false, w.spacing)
      const dist = Math.hypot(w.slot.x - target.x, w.slot.y - target.y)
      if (dist <= MIN_WHALE_SPACING && dist < bestDist) { nearest = w; bestDist = dist }
    }
    return nearest
  }

  const summonNow = (hint: Point | null, params: SyncInput): boolean => {
    const { prefs, geom } = params
    if (hint) {
      const nearest = visitorNear(hint, params)
      if (nearest) {
        nearest.summoned = true
        spawnRipple('hover', nearest.slot.x, nearest.slot.y)
        return true
      }
    }
    const cap = effectiveMaxVisible(prefs.maxVisible, geom)
    const visitorCap = prefs.singleVisitor ? 1 : cap
    const feedOrder = feedOrderOf(params.feed)
    if (liveVisitorCount() >= visitorCap && !evictOne(2, { visitorsOnly: true, farFrom: hint })) return false
    while (liveWhales().length >= cap) {
      if (!evictOne(2, { feedOrder, farFrom: hint })) return false
    }
    clearVisitorTimer()
    visitorDue = false
    spawnVisitor(true, hint, prefs, geom)
    return true
  }

  const restoreVisitor = (
    rec: Extract<PersistedWhale, { readonly kind: 'visitor' }>,
    geom: PondGeometry,
    occupied: readonly WhaleAnchor[],
    prefs: WhalePreferences,
  ) => {
    const { slot, scale, spacing } = projectRestored(rec, geom, occupied, prefs)
    whales.set(rec.key, {
      kind: 'visitor', key: rec.key, summoned: rec.summoned === true, phase: 'floating', slot, scale, spacing, emergedAt: 0,
      preferredSlot: rec.slot,
      pinnedByUser: rec.pinnedByUser, tapTick: 0, petCount: rec.petCount, patCount: rec.patCount,
      interactionTick: 0, lastInteraction: null, pettedOnExit: false,
    })
    return { x: slot.x, y: slot.y, spacing }
  }

  const syncVisitorSchedule = (params: SyncInput): boolean => {
    if (disposed) return false
    const { prefs, geom } = params
    const cadence = prefs.casualVisit
    const switchedOff = cadence === 'off' && lastCadence !== 'off'
    lastCadence = cadence
    const surfaceReady = params.surfaceReady !== false
    const conversationActive = params.conversationActive ?? surfaceReady
    const cap = effectiveMaxVisible(prefs.maxVisible, geom)
    const visitorCap = prefs.singleVisitor ? 1 : cap
    const feedOrder = feedOrderOf(params.feed)
    let changed = false

    if (switchedOff) {
      clearVisitorTimer()
      visitorDue = false
      for (const [key, rec] of [...pending]) if (rec.kind === 'visitor' && !rec.summoned) dropPending(key)
      while (evictOne(0)) changed = true
    }

    const pendingVisitors = [...pending.values()].filter(
      (rec): rec is Extract<PersistedWhale, { readonly kind: 'visitor' }> => rec.kind === 'visitor',
    )
    if (pendingVisitors.length > 0) {
      if (!conversationActive) {
        clearVisitorTimer()
        visitorDue = false
        return changed
      }
      pendingVisitors.sort((a, b) =>
        Number(!!b.summoned) - Number(!!a.summoned)
        || Number(prefs.dragOverridesZone && b.pinnedByUser) - Number(prefs.dragOverridesZone && a.pinnedByUser),
      )
      for (const v of pendingVisitors) dropPending(v.key)
      const occupied = liveOccupied()
      for (const rec of pendingVisitors) {
        if (whales.has(rec.key) || liveVisitorCount() >= visitorCap) continue
        if (liveWhales().length >= cap && (!rec.summoned || !evictOne(1, { feedOrder }))) continue
        occupied.push(restoreVisitor(rec, geom, occupied, prefs))
        changed = true
      }
    }

    if (visitorSummoned && surfaceReady) {
      if (summonNow(null, params)) { visitorSummoned = false; changed = true }
    }

    const hasCasualRoom = () => whales.size < cap && totalVisitorCount() < visitorCap
    if (cadence !== 'off' && visitorDue && hasCasualRoom()) {
      if (!surfaceReady) { clearVisitorTimer(); return changed }
      clearVisitorTimer()
      visitorDue = false
      spawnVisitor(false, null, prefs, geom)
      changed = true
    }

    if (cadence === 'off' || !hasCasualRoom()) {
      clearVisitorTimer()
      visitorDue = false
      return changed
    }

    if (visitorTimer === undefined || visitorScheduledCadence !== cadence) {
      clearVisitorTimer()
      visitorScheduledCadence = cadence
      const [minMs, maxMs] = t.casualVisitRangesMs[cadence]
      const delay = Math.max(0, Math.round(minMs + randomUnit() * Math.max(0, maxMs - minMs)))
      visitorTimer = setTimeout(() => {
        visitorTimer = undefined
        visitorScheduledCadence = null
        if (disposed || !lastSync || lastSync.prefs.casualVisit === 'off') return
        visitorDue = true
        if (syncVisitorSchedule(lastSync)) commit()
      }, delay)
    }
    return changed
  }

  const presentationChanged = (prev: WhaleEntity): boolean => {
    const w = whales.get(prev.key)
    return !w || w.phase !== prev.phase || w.slot !== prev.slot || w.pinnedByUser !== prev.pinnedByUser
      || w.scale !== prev.scale || w.spacing !== prev.spacing
      || (w.kind === 'request' && (prev.kind !== 'request' || w.row !== prev.row))
  }

  const reconcile = (params: SyncInput, isInitialBatch: boolean) => {
    if (disposed) return
    const { feed, prefs, geom, currentSessionId } = params
    const conversationActive = params.conversationActive ?? (params.surfaceReady !== false)
    const byKey = new Map<string, ActivityRow>()
    const eligible: ActivityRow[] = []
    for (const row of feed?.rows ?? []) {
      byKey.set(row.key, row)
      if (isEligible(row, prefs.onlyOtherSessions, currentSessionId) && row.item.interactive === true && !row.item.receipt) {
        eligible.push(row)
      }
    }

    if (feed !== null) {
      firstFeedAt ??= now()
      for (const key of [...pendingDismissed]) {
        const r = byKey.get(key)
        if (!r) continue
        pendingDismissed.delete(key)
        savePending = true
        if (isEligible(r, prefs.onlyOtherSessions, currentSessionId) && !r.item.receipt) dismissed.add(key)
      }
      for (const [key, rec] of [...pending]) {
        if (rec.kind !== 'request') continue
        const r = byKey.get(key)
        if (r?.item.receipt || (silentKeys.has(key) && !r && now() - firstFeedAt >= requestGraceMs)) dropPending(key)
      }
      if (pendingDismissed.size && now() - firstFeedAt >= requestGraceMs) {
        pendingDismissed.clear()
        savePending = true
      }
      for (const key of [...dismissed]) {
        const r = byKey.get(key)
        if (!r || !isEligible(r, prefs.onlyOtherSessions, currentSessionId) || r.item.receipt) {
          dismissed.delete(key)
          savePending = true
          if (!r || r.item.receipt) dropPending(key)
        }
      }
    }

    for (const w of [...whales.values()]) {
      if (w.kind !== 'request' || isExiting(w.phase)) continue
      const latest = byKey.get(w.key)
      if (!latest) {
        dropPending(w.key)
        const recentlyActive = w.interactedViaPond && (now() - w.lastActiveAt) <= 2500
        beginExit(w, w.hadActiveDialog || w.phase === 'active' || recentlyActive ? 'feedback-ok' : 'feedback-external',
          w.hadActiveDialog || w.phase === 'active' || recentlyActive)
        continue
      }
      // A rebuilt feed can wrap an unchanged item. Clicks must still see same-key replacements.
      if (w.row.item !== latest.item || w.row.sourceId !== latest.sourceId || w.row.sourceOrder !== latest.sourceOrder) {
        w.row = latest
      }
      if (latest.item.receipt === 'success') { dropPending(w.key); beginExit(w, 'feedback-ok', true); continue }
      if (latest.item.receipt === 'error') { dropPending(w.key); beginExit(w, 'feedback-reject', true); continue }
      if (!isEligible(latest, prefs.onlyOtherSessions, currentSessionId) || latest.item.interactive !== true) {
        if (latest.item.interactive === true && !latest.item.receipt) stashRequest(w)
        else dropPending(w.key)
        beginExit(w, 'feedback-external', false)
        continue
      }
      if (latest.item.active === true) {
        w.hadActiveDialog = true
        w.lastActiveAt = now()
        if (w.phase === 'emerging' || w.phase === 'floating') { clearTimer(w); w.phase = 'active' }
      } else if (w.phase === 'active') {
        w.phase = 'floating'
        w.hadActiveDialog = false
        w.lastActiveAt = now()
        if (displayAt(w, projectSlot(w, geom, liveOccupied(w.key), prefs.zone, prefs.dragOverridesZone))) {
          returnDisplaced(geom, prefs)
        }
      }
    }

    const cap = effectiveMaxVisible(prefs.maxVisible, geom)
    const visitorCap = prefs.singleVisitor ? 1 : cap
    const feedOrder = feedOrderOf(feed)
    while (liveVisitorCount() > visitorCap && evictOne(2, { visitorsOnly: true })) {}
    while (liveWhales().length > cap && evictOne(2, { feedOrder })) {}

    const waiting = eligible.filter(r => !dismissed.has(r.key))
    let spawned = false
    for (const row of waiting) {
      if (whales.has(row.key)) continue
      if (liveWhales().length >= cap && !evictOne(0)) break
      const cached = pending.get(row.key)
      const rec = cached?.kind === 'request' ? cached : null
      if (rec) pending.delete(row.key)
      const silent = !!rec && silentKeys.delete(row.key)
      const active = row.item.active === true
      const occupied = liveOccupied()
      let slot: WhaleSlot
      let scale: number
      let spacing: number
      if (rec) {
        if (silent && !conversationActive) {
          slot = rec.slot
          scale = prefs.sizeJitter ? clampJitter(rec.scale, WHALE_SIZE_JITTER) : 1
          spacing = prefs.sizeJitter ? clampJitter(rec.spacing, WHALE_SPACING_JITTER) : 1
        } else {
          ;({ slot, scale, spacing } = projectRestored(rec, geom, occupied, prefs))
        }
      } else {
        scale = prefs.sizeJitter ? rollScale() : 1
        spacing = prefs.sizeJitter ? rollSpacing() : 1
        slot = allocateWhaleSlot({ key: row.key, zone: prefs.zone, geom, occupied, pointer, recent: recentSpawns, spacing, random })
        recordSpawn(slot)
      }
      const entity: LiveRequestWhale = {
        kind: 'request', key: row.key, sourceId: row.sourceId, row, slot, scale, spacing,
        preferredSlot: rec?.slot ?? slot,
        emergedAt: silent ? 0 : now(),
        phase: active ? 'active' : silent ? 'floating' : 'emerging',
        pinnedByUser: rec?.pinnedByUser ?? false,
        interactedViaPond: rec?.interactedViaPond ?? false,
        hadActiveDialog: active, lastActiveAt: active ? now() : -Infinity, tapTick: 0,
      }
      if (!active && !silent) {
        entity.timer = setTimeout(() => {
          entity.timer = undefined
          if (!disposed && whales.has(entity.key) && entity.phase === 'emerging') {
            entity.phase = entity.row.item.active === true ? 'active' : 'floating'
            publish()
          }
        }, t.emergeSettleMs)
        spawnRipple('emerge', slot.x, slot.y)
        spawned = true
      }
      whales.set(entity.key, entity)
    }
    if (spawned && !isInitialBatch) onSound?.('emerge')

    const visitorsChanged = syncVisitorSchedule(params)
    syncCounts(params)
    const populationChanged = visitorsChanged || whales.size !== snapshot.whales.length
    if (persistence && (savePending || populationChanged)) persistNow()

    // A feed can change presentation without changing any saved field, or expire a
    // pending restore without changing the visible pond. Keep those effects independent.
    if (populationChanged || queuedCount !== snapshot.queuedCount || dismissedCount !== snapshot.dismissedCount
      || snapshot.whales.some(presentationChanged)) publish()
  }

  const exitVisitor = (w: LiveVisitorWhale) => {
    const happy = (w.petCount + w.patCount) > 0
    w.pettedOnExit = happy
    beginExit(w, happy ? 'feedback-petted' : 'feedback-external', true)
    commit()
  }

  return {
    get awaitingRestore() { return lastSync === null && pending.size > 0 },
    getSnapshot: () => snapshot,
    subscribe: (l) => { if (disposed) return () => {}; listeners.add(l); return () => { listeners.delete(l) } },
    sync(params) {
      if (disposed) return
      const isInitial = !initialFeedSeen && params.feed !== null
      if (params.feed !== null) initialFeedSeen = true
      const zoneChanged = lastSync !== null && lastSync.prefs.zone !== params.prefs.zone
      const overrideTurnedOff = lastSync !== null && lastSync.prefs.dragOverridesZone && !params.prefs.dragOverridesZone
      const jitterChanged = lastSync !== null && lastSync.prefs.sizeJitter !== params.prefs.sizeJitter
      lastSync = params
      if (zoneChanged || overrideTurnedOff) {
        const override = params.prefs.dragOverridesZone
        const occupied = [...whales.values()].filter(w => isFixed(w, override)).map(toAnchor)
        for (const w of whales.values()) {
          if (isFixed(w, override)) continue
          w.pinnedByUser = false
          if (overrideTurnedOff && !zoneChanged) {
            if (!isAllowedRestPoint(w.slot, params.geom, occupied, params.prefs.zone, false, w.spacing)) {
              const prev = w.slot
              w.slot = findReturnTarget(w.slot, params.geom, occupied, params.prefs.zone, false, w.spacing)
              if (Math.hypot(w.slot.x - prev.x, w.slot.y - prev.y) >= 24) spawnRipple('wake', prev.x, prev.y)
            } else {
              w.slot = toSlot(w.slot.x, w.slot.y, params.geom)
            }
          } else {
            w.slot = allocateWhaleSlot({ key: w.key, zone: params.prefs.zone, geom: params.geom, occupied, pointer, spacing: w.spacing, random })
          }
          w.preferredSlot = w.slot
          savePending = true
          occupied.push(toAnchor(w))
        }
      }
      if (jitterChanged) {
        for (const w of whales.values()) {
          w.scale = params.prefs.sizeJitter ? rollScale() : 1
          w.spacing = params.prefs.sizeJitter ? rollSpacing() : 1
          savePending = true
        }
      }
      reconcile(params, isInitial)
    },
    setPointer(p) { pointer = p },
    relayout(geom, zone, dragOverridesZone = lastSync?.prefs.dragOverridesZone ?? false) {
      if (disposed || whales.size === 0) return
      if (lastSync) lastSync = { ...lastSync, geom }
      const occupied: WhaleAnchor[] = []
      const movable: LiveWhale[] = []
      let changed = false
      for (const w of whales.values()) {
        if (!isFixed(w, dragOverridesZone)) { movable.push(w); continue }
        if (w.phase !== 'active' && !isExiting(w.phase)) {
          const { x, y } = w.preferredSlot
          if (displayAt(w, toSlot(x, y, geom, true))) changed = true
        }
        occupied.push(toAnchor(w))
      }
      // Keep an occupied home before trying to return a displaced whale to the same spot.
      movable.sort((a, b) => Number(displaced(a)) - Number(displaced(b)))
      for (const w of movable) {
        const next = projectSlot(w, geom, occupied, zone, dragOverridesZone)
        if (displayAt(w, next)) changed = true
        occupied.push(toAnchor(w))
      }
      if (changed) publish()
    },
    moveWhale(key, pt, geom, emitWake, dragOverridesZone = lastSync?.prefs.dragOverridesZone ?? false) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase)) return
      w.slot = toSlot(pt.x, pt.y, geom, dragOverridesZone)
      w.preferredSlot = w.slot
      w.pinnedByUser = true
      if (lastSync) returnDisplaced(geom, lastSync.prefs)
      if (emitWake) spawnRipple('wake', w.slot.x, w.slot.y)
      commit()
    },
    emitWake(pt) {
      if (disposed) return
      spawnRipple('wake', Math.round(pt.x), Math.round(pt.y))
      publish()
    },
    occupiedAnchors(excludeKey) {
      const selfSpacing = excludeKey ? whales.get(excludeKey)?.spacing ?? 1 : 1
      const pts: WhaleAnchor[] = []
      for (const w of whales.values()) {
        if (w.key === excludeKey || isExiting(w.phase)) continue
        pts.push({ x: w.slot.x, y: w.slot.y, spacing: (selfSpacing + w.spacing) / 2 })
      }
      return pts
    },
    hoverWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase) || w.phase === 'active') return
      spawnRipple('hover', w.slot.x, w.slot.y)
      publish()
    },
    tapWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase)) return
      w.tapTick += 1
      spawnRipple('tap', w.slot.x, w.slot.y)
      onSound?.('tap')
      publish()
    },
    canActivate(key) {
      const w = whales.get(key)
      return !!w && w.kind === 'request' && !isExiting(w.phase) && w.row.item.interactive === true
        && !(w.phase === 'emerging' && now() - w.emergedAt < t.clickGuardMs)
    },
    markActivated(key) {
      const w = whales.get(key)
      if (!w || w.kind !== 'request' || isExiting(w.phase) || (w.phase === 'emerging' && now() - w.emergedAt < t.clickGuardMs)) return null
      w.interactedViaPond = true
      w.tapTick += 1
      if (w.row.item.ariaHasPopup === 'dialog') { w.hadActiveDialog = true; w.lastActiveAt = now() }
      spawnRipple('tap', w.slot.x, w.slot.y)
      onSound?.('tap')
      commit()
      return w.row
    },
    canPet(key) {
      const w = whales.get(key)
      return !!w && w.kind !== 'request' && !isExiting(w.phase)
        && !(w.phase === 'emerging' && now() - w.emergedAt < t.clickGuardMs)
    },
    petWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || w.kind === 'request' || isExiting(w.phase)) return false
      if (w.phase === 'emerging' && now() - w.emergedAt < t.clickGuardMs) return false
      w.petCount += 1
      w.interactionTick += 1
      w.lastInteraction = 'pet'
      spawnRipple('pet', w.slot.x, w.slot.y)
      onSound?.('pet')
      commit()
      return true
    },
    patWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || w.kind === 'request' || isExiting(w.phase)) return false
      if (w.phase === 'emerging' && now() - w.emergedAt < t.clickGuardMs) return false
      w.patCount += 1
      w.interactionTick += 1
      w.lastInteraction = 'pat'
      spawnRipple('pat', w.slot.x, w.slot.y)
      onSound?.('pat')
      commit()
      return true
    },
    summonVisitor(hint) {
      if (disposed) return false
      if (!lastSync || lastSync.surfaceReady === false) {
        if (hint) return false
        visitorSummoned = true
        return true
      }
      if (!summonNow(hint ?? null, lastSync)) return false
      visitorSummoned = false
      syncVisitorSchedule(lastSync)
      commit()
      return true
    },
    dismissVisitorNear(hint) {
      if (disposed || !lastSync || lastSync.surfaceReady === false) return false
      const w = visitorNear(hint, lastSync)
      if (!w) return false
      // Reaching the corner already summons, so a click landing on a whale still surfacing must not undo it
      if (w.phase !== 'emerging') exitVisitor(w)
      return true
    },
    dismissWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase)) return
      if (w.kind === 'visitor') { exitVisitor(w); return }
      stashRequest(w)
      dismissed.add(key)
      pendingDismissed.delete(key)
      startDive(w, false, true)
    },
    recallDismissed() {
      if (disposed || (dismissed.size === 0 && pendingDismissed.size === 0)) return
      dismissed.clear()
      pendingDismissed.clear()
      savePending = true
      if (lastSync) reconcile(lastSync, false)
      else commit()
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (refillTimer !== undefined) { clearTimeout(refillTimer); refillTimer = undefined }
      clearVisitorTimer()
      for (const w of whales.values()) clearTimer(w)
      whales.clear()
      for (const timer of rippleTimers.values()) clearTimeout(timer)
      rippleTimers.clear()
      ripples.length = 0
      recentSpawns.length = 0
      dismissed.clear()
      pending.clear()
      silentKeys.clear()
      pendingDismissed.clear()
      listeners.clear()
    },
  }
}
