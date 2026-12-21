/** Pure whale lifecycle controller: FIFO cap, click guard, receipts, dismiss/recall, Inbox Zero, and casual visits. */

import type { ActivityFeedSnapshot, ActivityRow } from './hub-client.js'
import {
  allocateWhaleSlot, clampWhalePosition, effectiveMaxVisible, findReturnTarget, isAllowedRestPoint, toSlot,
  type Point, type PondGeometry, type WhaleAnchor, type WhaleSlot,
} from './pond-layout.js'
import {
  CASUAL_VISIT_RANGES_MS,
  type ActiveCasualVisitCadence,
  type WhalePreferences,
} from './preferences.js'
import type { SoundCue } from './sound.js'

export const VISITOR_WHALE_KEY = 'dsh-whale-post:visitor'
export const PHRASES_WHALE_KEY = 'dsh-whale-post:phrases'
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

interface PlayfulWhaleBase extends WhaleEntityBase {
  readonly petCount: number
  readonly patCount: number
  readonly interactionTick: number
  readonly lastInteraction: VisitorInteractionKind | null
  readonly pettedOnExit: boolean
}

export interface VisitorWhaleEntity extends PlayfulWhaleBase {
  readonly kind: 'visitor'
}

export interface PhrasesWhaleEntity extends PlayfulWhaleBase {
  readonly kind: 'phrases'
}

export type PlayfulWhaleEntity = VisitorWhaleEntity | PhrasesWhaleEntity
export type WhaleEntity = RequestWhaleEntity | PlayfulWhaleEntity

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
  readonly phrasesEnabled?: boolean
}

export interface WhaleLifecycleController {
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
  dismissVisitor(key: string): void
  summonVisitor(): void
  summonPhrases(hint?: Point): void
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

interface LivePlayfulWhale extends LiveWhaleBase {
  readonly kind: 'visitor' | 'phrases'
  petCount: number
  patCount: number
  interactionTick: number
  lastInteraction: VisitorInteractionKind | null
  pettedOnExit: boolean
}

type LiveWhale = LiveRequestWhale | LivePlayfulWhale

const isExiting = (p: WhalePhase) =>
  p === 'feedback-ok' || p === 'feedback-reject' || p === 'feedback-external' || p === 'feedback-petted' || p === 'diving'

const isEligible = (row: ActivityRow, onlyOther: boolean, currentSessionId: string | undefined): boolean =>
  row.item.urgency === 'attention' && row.item.navigation !== true
  && !(onlyOther && currentSessionId && row.item.sessionId === currentSessionId)

export function createWhaleLifecycle(options: {
  readonly now?: () => number
  readonly random?: () => number
  readonly timings?: Partial<LifecycleTimings>
  readonly onSound?: (cue: SoundCue) => void
} = {}): WhaleLifecycleController {
  const now = options.now ?? (() => Date.now())
  const random = options.random ?? Math.random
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
        kind: w.kind,
        key: w.key,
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
  const liveRequestCount = () => [...whales.values()].filter(w => w.kind === 'request' && !isExiting(w.phase)).length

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

  const remainingPending = () => {
    if (!lastSync?.feed) return 0
    const { feed, prefs, currentSessionId } = lastSync
    return feed.rows.filter(r => isEligible(r, prefs.onlyOtherSessions, currentSessionId) && r.item.interactive === true && !r.item.receipt).length
  }

  const scheduleRefill = () => {
    if (disposed || refillTimer !== undefined) return
    refillTimer = setTimeout(() => { refillTimer = undefined; if (lastSync) reconcile(lastSync, false) }, t.refillDelayMs)
  }

  const startDive = (w: LiveWhale, celebratory: boolean, playSound: boolean) => {
    if (disposed || !whales.has(w.key)) return
    clearTimer(w)
    w.phase = 'diving'
    if (w.kind !== 'request' && w.pettedOnExit) {
      spawnRipple('happy-dive', w.slot.x, w.slot.y)
      if (playSound) onSound?.('happy-dive')
    } else {
      const inboxZero = w.kind === 'request' && celebratory && w.interactedViaPond
        && remainingPending() === 0 && liveRequestCount() === 0 && dismissed.size === 0
      spawnRipple(inboxZero ? 'inbox-zero' : 'dive', w.slot.x, w.slot.y)
      if (inboxZero) onSound?.('clear')
      else if (playSound) onSound?.('dive')
    }
    w.timer = setTimeout(() => {
      w.timer = undefined
      if (disposed) return
      whales.delete(w.key)
      if (lastSync) {
        if (w.kind === 'request') scheduleRefill()
        else if (w.kind === 'visitor') syncVisitorSchedule(lastSync)
      }
      publish()
    }, t.diveDurationMs)
    publish()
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
  }

  const spawnPlayfulWhale = (kind: 'visitor' | 'phrases', key: string, slot: WhaleSlot, scale: number, spacing: number) => {
    recordSpawn(slot)
    const entity: LivePlayfulWhale = {
      kind,
      key,
      phase: 'emerging',
      slot,
      scale,
      spacing,
      emergedAt: now(),
      pinnedByUser: false,
      tapTick: 0,
      petCount: 0,
      patCount: 0,
      interactionTick: 0,
      lastInteraction: null,
      pettedOnExit: false,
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

  const syncVisitorSchedule = (params: SyncInput): boolean => {
    if (disposed) return false
    const { prefs, geom } = params
    const cadence = prefs.casualVisit
    const single = prefs.singleVisitor
    const switchedOff = cadence === 'off' && lastCadence !== 'off'
    lastCadence = cadence
    const surfaceReady = params.surfaceReady !== false
    const cap = effectiveMaxVisible(prefs.maxVisible, geom)
    const requests = liveRequestCount()
    const visitors = [...whales.values()].filter((w): w is LivePlayfulWhale => w.kind === 'visitor')
    const liveVisitors = visitors.filter(w => !isExiting(w.phase))

    const diveVisitors = (list: readonly LivePlayfulWhale[]) => {
      for (const v of list) { v.pettedOnExit = false; beginExit(v, 'feedback-external', false) }
      return list.length > 0
    }

    if (switchedOff) {
      clearVisitorTimer()
      visitorDue = false
      visitorSummoned = false
      return diveVisitors(liveVisitors)
    }

    const keepLimit = single
      ? (cap === 1 && requests > 0 ? 0 : 1)
      : Math.max(0, cap - requests)

    let changed = liveVisitors.length > keepLimit && diveVisitors(liveVisitors.slice(keepLimit).reverse())

    let visitorCount = visitors.length
    if (visitorCount >= keepLimit) {
      clearVisitorTimer()
      visitorDue = false
      if (liveVisitors.length >= keepLimit && liveVisitors.length > 0) visitorSummoned = false
      return changed
    }

    if (visitorSummoned || (cadence !== 'off' && visitorDue)) {
      if (!surfaceReady || (single && requests >= cap && !visitorSummoned)) {
        clearVisitorTimer()
        return changed
      }
      clearVisitorTimer()
      visitorDue = false
      visitorSummoned = false
      const key = single && !whales.has(VISITOR_WHALE_KEY)
        ? VISITOR_WHALE_KEY
        : `${VISITOR_WHALE_KEY}:${nextVisitorSeq++}`
      const scale = prefs.sizeJitter ? rollScale() : 1
      const spacing = prefs.sizeJitter ? rollSpacing() : 1
      const occupied = [...whales.values()].map(toAnchor)
      const slot = allocateWhaleSlot({
        key, zone: prefs.zone, geom, occupied, pointer, recent: recentSpawns, spacing, random,
      })
      spawnPlayfulWhale('visitor', key, slot, scale, spacing)
      visitorCount += 1
      changed = true
    }

    if (cadence === 'off' || visitorCount >= keepLimit) {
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
        if (syncVisitorSchedule(lastSync)) publish()
      }, delay)
    }
    return changed
  }

  const reconcile = (params: SyncInput, isInitialBatch: boolean) => {
    if (disposed) return
    const { feed, prefs, geom, currentSessionId } = params
    const byKey = new Map<string, ActivityRow>()
    const eligible: ActivityRow[] = []
    for (const row of feed?.rows ?? []) {
      byKey.set(row.key, row)
      if (isEligible(row, prefs.onlyOtherSessions, currentSessionId) && row.item.interactive === true && !row.item.receipt) {
        eligible.push(row)
      }
    }

    for (const key of [...dismissed]) {
      const r = byKey.get(key)
      if (!r || !isEligible(r, prefs.onlyOtherSessions, currentSessionId) || r.item.receipt) dismissed.delete(key)
    }

    for (const w of [...whales.values()]) {
      if (w.kind !== 'request' || isExiting(w.phase)) continue
      const latest = byKey.get(w.key)
      if (!latest) {
        const recentlyActive = w.interactedViaPond && (now() - w.lastActiveAt) <= 2500
        beginExit(w, w.hadActiveDialog || w.phase === 'active' || recentlyActive ? 'feedback-ok' : 'feedback-external',
          w.hadActiveDialog || w.phase === 'active' || recentlyActive)
        continue
      }
      w.row = latest
      if (latest.item.receipt === 'success') { beginExit(w, 'feedback-ok', true); continue }
      if (latest.item.receipt === 'error') { beginExit(w, 'feedback-reject', true); continue }
      if (!isEligible(latest, prefs.onlyOtherSessions, currentSessionId) || latest.item.interactive !== true) {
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
        w.slot = toSlot(w.slot.x, w.slot.y, geom, prefs.dragOverridesZone && w.pinnedByUser)
      }
    }

    const cap = effectiveMaxVisible(prefs.maxVisible, geom)
    // Trim excess non-active request whales gracefully when cap shrinks (e.g. narrow resize or maxVisible lowered).
    const liveRequests = [...whales.values()].filter((w): w is LiveRequestWhale => w.kind === 'request' && !isExiting(w.phase))
    if (liveRequests.length > cap) {
      let excess = liveRequests.length - cap
      for (const w of liveRequests.reverse()) {
        if (excess <= 0) break
        if (w.phase === 'active') continue
        beginExit(w, 'feedback-external', false)
        excess -= 1
      }
    }
    const waiting = eligible.filter(r => !dismissed.has(r.key))
    let spawned = false
    for (const row of waiting) {
      if (whales.has(row.key) || liveRequestCount() >= cap) continue
      const scale = prefs.sizeJitter ? rollScale() : 1
      const spacing = prefs.sizeJitter ? rollSpacing() : 1
      const occupied = [...whales.values()].map(toAnchor)
      const slot = allocateWhaleSlot({ key: row.key, zone: prefs.zone, geom, occupied, pointer, recent: recentSpawns, spacing, random })
      recordSpawn(slot)
      const active = row.item.active === true
      const entity: LiveRequestWhale = {
        kind: 'request',
        key: row.key, sourceId: row.sourceId, row, slot, scale, spacing, emergedAt: now(),
        phase: active ? 'active' : 'emerging', pinnedByUser: false, interactedViaPond: false,
        hadActiveDialog: active, lastActiveAt: active ? now() : -Infinity, tapTick: 0,
      }
      if (!active) {
        entity.timer = setTimeout(() => {
          entity.timer = undefined
          if (!disposed && whales.has(entity.key) && entity.phase === 'emerging') {
            entity.phase = entity.row.item.active === true ? 'active' : 'floating'
            publish()
          }
        }, t.emergeSettleMs)
      }
      whales.set(entity.key, entity)
      spawnRipple('emerge', slot.x, slot.y)
      spawned = true
    }
    if (spawned && !isInitialBatch) onSound?.('emerge')

    syncVisitorSchedule(params)

    if (params.phrasesEnabled === false) {
      const phrasesWhale = whales.get(PHRASES_WHALE_KEY)
      if (phrasesWhale && phrasesWhale.kind === 'phrases' && !isExiting(phrasesWhale.phase)) {
        phrasesWhale.pettedOnExit = false
        beginExit(phrasesWhale, 'feedback-external', false)
      }
    }

    queuedCount = waiting.filter(r => { const w = whales.get(r.key); return !w || isExiting(w.phase) }).length
    dismissedCount = dismissed.size
    publish()
  }

  const isFixed = (w: LiveWhale, override: boolean) => w.phase === 'active' || isExiting(w.phase) || (override && w.pinnedByUser)

  return {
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
          occupied.push(toAnchor(w))
        }
      }
      if (jitterChanged) {
        for (const w of whales.values()) {
          w.scale = params.prefs.sizeJitter ? rollScale() : 1
          w.spacing = params.prefs.sizeJitter ? rollSpacing() : 1
        }
      }
      reconcile(params, isInitial)
    },
    setPointer(p) { pointer = p },
    relayout(geom, zone, dragOverridesZone = lastSync?.prefs.dragOverridesZone ?? false) {
      if (disposed || whales.size === 0) return
      const occupied = [...whales.values()].filter(w => isFixed(w, dragOverridesZone)).map(toAnchor)
      let changed = false
      for (const w of whales.values()) {
        if (w.phase === 'active' || isExiting(w.phase)) continue
        const prev = w.slot
        const pinnedFree = dragOverridesZone && w.pinnedByUser
        const next = pinnedFree
          ? toSlot(w.slot.x, w.slot.y, geom, true)
          : zone === 'dock' && !w.pinnedByUser
            ? allocateWhaleSlot({ key: w.key, zone: 'dock', geom, occupied, pointer: null, spacing: w.spacing })
            : clampWhalePosition(w.slot, geom, occupied, zone, w.spacing)
        if (next.x !== prev.x || next.y !== prev.y || next.facing !== prev.facing) {
          w.slot = next
          changed = true
          if (Math.hypot(next.x - prev.x, next.y - prev.y) >= 24) spawnRipple('wake', prev.x, prev.y)
        } else if (!pinnedFree && next.offsetX !== prev.offsetX) {
          w.slot = next
        }
        if (!pinnedFree) occupied.push(toAnchor(w))
      }
      if (changed) publish()
    },
    moveWhale(key, pt, geom, emitWake, dragOverridesZone = lastSync?.prefs.dragOverridesZone ?? false) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase)) return
      w.slot = toSlot(pt.x, pt.y, geom, dragOverridesZone)
      w.pinnedByUser = true
      if (emitWake) spawnRipple('wake', w.slot.x, w.slot.y)
      publish()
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
        if (w.key === excludeKey || w.phase === 'diving') continue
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
      publish()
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
      publish()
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
      publish()
      return true
    },
    dismissVisitor(key) {
      const w = whales.get(key)
      if (disposed || !w || w.kind === 'request' || isExiting(w.phase)) return
      const happy = (w.petCount + w.patCount) > 0
      w.pettedOnExit = happy
      beginExit(w, happy ? 'feedback-petted' : 'feedback-external', true)
      publish()
    },
    summonVisitor() {
      if (disposed) return
      visitorSummoned = true
      if (lastSync && syncVisitorSchedule(lastSync)) publish()
    },
    summonPhrases(hint) {
      if (disposed || !lastSync || lastSync.phrasesEnabled === false || lastSync.surfaceReady === false) return
      const existing = whales.get(PHRASES_WHALE_KEY)
      if (existing) {
        if (!isExiting(existing.phase)) {
          spawnRipple('hover', existing.slot.x, existing.slot.y)
          publish()
          return
        }
        clearTimer(existing)
        whales.delete(PHRASES_WHALE_KEY)
      }
      const { prefs, geom } = lastSync
      const scale = prefs.sizeJitter ? rollScale() : 1
      const spacing = prefs.sizeJitter ? rollSpacing() : 1
      const occupied = [...whales.values()].map(toAnchor)
      const slot = hint
        ? findReturnTarget(hint, geom, occupied, prefs.zone, false, spacing)
        : allocateWhaleSlot({ key: PHRASES_WHALE_KEY, zone: prefs.zone, geom, occupied, pointer, recent: recentSpawns, spacing, random })
      spawnPlayfulWhale('phrases', PHRASES_WHALE_KEY, slot, scale, spacing)
      publish()
    },
    dismissWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase)) return
      if (w.kind !== 'request') {
        const happy = (w.petCount + w.patCount) > 0
        w.pettedOnExit = happy
        beginExit(w, happy ? 'feedback-petted' : 'feedback-external', true)
        publish()
        return
      }
      dismissed.add(key)
      dismissedCount = dismissed.size
      startDive(w, false, true)
    },
    recallDismissed() {
      if (disposed || dismissed.size === 0) return
      dismissed.clear()
      dismissedCount = 0
      if (lastSync) reconcile(lastSync, false)
      else publish()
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
      listeners.clear()
    },
  }
}
