/** Pure whale lifecycle controller: FIFO cap, click guard, receipts, dismiss/recall, and Inbox Zero. */

import type { ActivityFeedSnapshot, ActivityRow } from './hub-client.js'
import {
  allocateWhaleSlot, clampWhalePosition, effectiveMaxVisible, toSlot,
  type Point, type PondGeometry, type WhaleSlot,
} from './pond-layout.js'
import type { WhalePreferences } from './preferences.js'
import type { SoundCue } from './sound.js'

export type WhalePhase = 'emerging' | 'floating' | 'active' | 'feedback-ok' | 'feedback-reject' | 'feedback-external' | 'diving'
export type RippleKind = 'emerge' | 'hover' | 'tap' | 'dive' | 'wake' | 'inbox-zero'
export interface PondRipple { readonly id: number; readonly kind: RippleKind; readonly x: number; readonly y: number }

export interface WhaleEntity {
  readonly key: string
  readonly sourceId: string
  readonly row: ActivityRow
  readonly phase: WhalePhase
  readonly slot: WhaleSlot
  readonly emergedAt: number
  readonly pinnedByUser: boolean
  readonly interactedViaPond: boolean
  readonly tapTick: number
}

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
  readonly diveDurationMs: number
  readonly refillDelayMs: number
  readonly rippleDurations: Record<RippleKind, number>
}

export const DEFAULT_TIMINGS: LifecycleTimings = {
  emergeSettleMs: 360, clickGuardMs: 180, feedbackHoldMs: 240, externalHoldMs: 130,
  diveDurationMs: 660, refillDelayMs: 200,
  rippleDurations: { emerge: 540, hover: 440, tap: 380, dive: 740, wake: 420, 'inbox-zero': 980 },
}

export interface SyncInput {
  readonly feed: ActivityFeedSnapshot | null
  readonly prefs: WhalePreferences
  readonly geom: PondGeometry
  readonly currentSessionId: string | undefined
}

export interface WhaleLifecycleController {
  getSnapshot(): PondSnapshot
  subscribe(listener: () => void): () => void
  sync(params: SyncInput): void
  setPointer(point: Point | null): void
  relayout(geom: PondGeometry, zone: WhalePreferences['zone']): void
  moveWhale(key: string, point: Point, geom: PondGeometry, emitWake: boolean): void
  emitWake(point: Point): void
  occupiedAnchors(excludeKey?: string): Point[]
  hoverWhale(key: string): void
  canActivate(key: string): boolean
  markActivated(key: string): ActivityRow | null
  dismissWhale(key: string): void
  recallDismissed(): void
  dispose(): void
}

interface LiveWhale {
  readonly key: string
  readonly sourceId: string
  row: ActivityRow
  phase: WhalePhase
  slot: WhaleSlot
  emergedAt: number
  pinnedByUser: boolean
  interactedViaPond: boolean
  hadActiveDialog: boolean
  lastActiveAt: number
  tapTick: number
  timer?: ReturnType<typeof setTimeout>
}

const isExiting = (p: WhalePhase) => p === 'feedback-ok' || p === 'feedback-reject' || p === 'feedback-external' || p === 'diving'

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

  let nextRippleId = 1
  let pointer: Point | null = null
  let refillTimer: ReturnType<typeof setTimeout> | undefined
  let lastSync: SyncInput | null = null
  let initialFeedSeen = false
  let disposed = false
  let queuedCount = 0
  let dismissedCount = 0
  let snapshot: PondSnapshot = { whales: [], ripples: [], queuedCount: 0, dismissedCount: 0 }

  const publish = () => {
    snapshot = {
      whales: [...whales.values()].map(({ key, sourceId, row, phase, slot, emergedAt, pinnedByUser, interactedViaPond, tapTick }) =>
        ({ key, sourceId, row, phase, slot, emergedAt, pinnedByUser, interactedViaPond, tapTick })),
      ripples: [...ripples],
      queuedCount,
      dismissedCount,
    }
    for (const l of [...listeners]) l()
  }

  const clearTimer = (w: LiveWhale) => { if (w.timer !== undefined) { clearTimeout(w.timer); w.timer = undefined } }
  const liveCount = () => [...whales.values()].filter(w => !isExiting(w.phase)).length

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
    const inboxZero = celebratory && w.interactedViaPond && remainingPending() === 0 && liveCount() === 0 && dismissed.size === 0
    spawnRipple(inboxZero ? 'inbox-zero' : 'dive', w.slot.x, w.slot.y)
    if (inboxZero) onSound?.('clear')
    else if (playSound) onSound?.('dive')
    w.timer = setTimeout(() => {
      w.timer = undefined
      if (disposed) return
      whales.delete(w.key)
      publish()
      if (lastSync) scheduleRefill()
    }, t.diveDurationMs)
    publish()
  }

  const beginExit = (w: LiveWhale, phase: 'feedback-ok' | 'feedback-reject' | 'feedback-external', playSound: boolean) => {
    if (isExiting(w.phase)) return
    clearTimer(w)
    w.phase = phase
    w.timer = setTimeout(() => {
      w.timer = undefined
      startDive(w, phase !== 'feedback-external', playSound)
    }, phase === 'feedback-external' ? t.externalHoldMs : t.feedbackHoldMs)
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
      if (isExiting(w.phase)) continue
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
      }
    }

    const cap = effectiveMaxVisible(prefs.maxVisible, geom)
    // Trim excess non-active whales gracefully when cap shrinks (e.g. narrow resize or maxVisible lowered).
    const liveList = [...whales.values()].filter(w => !isExiting(w.phase))
    if (liveList.length > cap) {
      let excess = liveList.length - cap
      for (const w of liveList.reverse()) {
        if (excess <= 0) break
        if (w.phase === 'active') continue
        beginExit(w, 'feedback-external', false)
        excess -= 1
      }
    }
    const waiting = eligible.filter(r => !dismissed.has(r.key))
    let spawned = false
    for (const row of waiting) {
      if (whales.has(row.key) || liveCount() >= cap) continue
      const occupied = [...whales.values()].map(w => ({ x: w.slot.x, y: w.slot.y }))
      const slot = allocateWhaleSlot({ key: row.key, zone: prefs.zone, geom, occupied, pointer, recent: recentSpawns, random })
      recordSpawn(slot)
      const active = row.item.active === true
      const entity: LiveWhale = {
        key: row.key, sourceId: row.sourceId, row, slot, emergedAt: now(),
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

    queuedCount = waiting.filter(r => { const w = whales.get(r.key); return !w || isExiting(w.phase) }).length
    dismissedCount = dismissed.size
    publish()
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (l) => { if (disposed) return () => {}; listeners.add(l); return () => { listeners.delete(l) } },
    sync(params) {
      if (disposed) return
      const isInitial = !initialFeedSeen && params.feed !== null
      if (params.feed !== null) initialFeedSeen = true
      const zoneChanged = lastSync !== null && lastSync.prefs.zone !== params.prefs.zone
      lastSync = params
      if (zoneChanged) {
        const occupied = [...whales.values()].filter(w => w.pinnedByUser).map(w => ({ x: w.slot.x, y: w.slot.y }))
        for (const w of whales.values()) {
          if (w.pinnedByUser || isExiting(w.phase)) continue
          w.slot = allocateWhaleSlot({ key: w.key, zone: params.prefs.zone, geom: params.geom, occupied, pointer, random })
          occupied.push({ x: w.slot.x, y: w.slot.y })
        }
      }
      reconcile(params, isInitial)
    },
    setPointer(p) { pointer = p },
    relayout(geom, zone) {
      if (disposed || whales.size === 0) return
      const occupied: Point[] = []
      for (const w of whales.values()) {
        w.slot = zone === 'dock' && !w.pinnedByUser
          ? allocateWhaleSlot({ key: w.key, zone: 'dock', geom, occupied, pointer: null })
          : clampWhalePosition(w.slot, geom, occupied)
        occupied.push({ x: w.slot.x, y: w.slot.y })
      }
      publish()
    },
    moveWhale(key, pt, geom, emitWake) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase)) return
      w.slot = toSlot(pt.x, pt.y, geom)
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
      const pts: Point[] = []
      for (const w of whales.values()) {
        if (w.key === excludeKey || w.phase === 'diving') continue
        pts.push({ x: w.slot.x, y: w.slot.y })
      }
      return pts
    },
    hoverWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase) || w.phase === 'active') return
      spawnRipple('hover', w.slot.x, w.slot.y)
      publish()
    },
    canActivate(key) {
      const w = whales.get(key)
      return !!w && !isExiting(w.phase) && w.row.item.interactive === true
        && !(w.phase === 'emerging' && now() - w.emergedAt < t.clickGuardMs)
    },
    markActivated(key) {
      const w = whales.get(key)
      if (!w || isExiting(w.phase) || (w.phase === 'emerging' && now() - w.emergedAt < t.clickGuardMs)) return null
      w.interactedViaPond = true
      w.tapTick += 1
      if (w.row.item.ariaHasPopup === 'dialog') { w.hadActiveDialog = true; w.lastActiveAt = now() }
      spawnRipple('tap', w.slot.x, w.slot.y)
      onSound?.('tap')
      publish()
      return w.row
    },
    dismissWhale(key) {
      const w = whales.get(key)
      if (disposed || !w || isExiting(w.phase)) return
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
