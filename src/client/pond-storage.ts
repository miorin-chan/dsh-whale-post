/** Validated browser localStorage persistence for pond whale positions, physical properties, and interactions. */

import type { Point, WhaleSlot } from './pond-layout.js'

export const POND_STATE_STORAGE_KEY = 'dsh.whale-post.pond-state.v1'
export const POND_STATE_VERSION = 1
export const MAX_PERSISTED_WHALES = 64
export const MAX_PERSISTED_DISMISSED = 64
export const MAX_PERSISTED_RECENT_SPAWNS = 3

interface PersistedWhaleBase {
  readonly key: string
  readonly slot: WhaleSlot
  readonly scale: number
  readonly spacing: number
  readonly pinnedByUser: boolean
}

export type PersistedWhale =
  | (PersistedWhaleBase & {
      readonly kind: 'request'
      readonly interactedViaPond: boolean
    })
  | (PersistedWhaleBase & {
      readonly kind: 'visitor'
      readonly summoned?: boolean
      readonly petCount: number
      readonly patCount: number
    })

export interface PersistedPondState {
  readonly version: typeof POND_STATE_VERSION
  readonly recentSpawns: readonly Point[]
  readonly dismissed: readonly string[]
  readonly whales: readonly PersistedWhale[]
}

export interface PondStateStore {
  load(): PersistedPondState | null
  save(state: PersistedPondState): boolean
  clear(): boolean
}

const MAX_KEY_LEN = 256
const MAX_ABS_COORD = 100_000

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFiniteIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const isCoord = (v: unknown): v is number => isFiniteIn(v, -MAX_ABS_COORD, MAX_ABS_COORD)
const isNonNegInt = (v: unknown): v is number => isFiniteIn(v, 0, 1_000_000_000) && Number.isInteger(v)
const isValidKey = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_KEY_LEN

function parsePoint(raw: unknown): Point | null {
  return isRecord(raw) && isCoord(raw.x) && isCoord(raw.y)
    ? { x: Math.round(raw.x), y: Math.round(raw.y) }
    : null
}

function parseSlot(raw: unknown): WhaleSlot | null {
  if (!isRecord(raw) || !isCoord(raw.x) || !isCoord(raw.y) || !isCoord(raw.offsetX)) return null
  if (raw.facing !== 'left' && raw.facing !== 'right') return null
  return { x: Math.round(raw.x), y: Math.round(raw.y), offsetX: Math.round(raw.offsetX), facing: raw.facing }
}

function parseWhale(raw: unknown): PersistedWhale | null {
  if (!isRecord(raw) || !isValidKey(raw.key) || typeof raw.pinnedByUser !== 'boolean') return null
  if (raw.kind !== 'request' && raw.kind !== 'visitor') return null
  const slot = parseSlot(raw.slot)
  if (!slot || !isFiniteIn(raw.scale, 0.5, 2) || !isFiniteIn(raw.spacing, 0.5, 2)) return null
  const base: PersistedWhaleBase = {
    key: raw.key,
    slot,
    scale: Number(raw.scale.toFixed(3)),
    spacing: Number(raw.spacing.toFixed(3)),
    pinnedByUser: raw.pinnedByUser,
  }
  if (raw.kind === 'request') {
    return typeof raw.interactedViaPond === 'boolean'
      ? { ...base, kind: 'request', interactedViaPond: raw.interactedViaPond }
      : null
  }
  if (raw.summoned !== undefined && typeof raw.summoned !== 'boolean') return null
  return isNonNegInt(raw.petCount) && isNonNegInt(raw.patCount)
    ? { ...base, kind: 'visitor', ...(raw.summoned ? { summoned: true } : {}), petCount: raw.petCount, patCount: raw.patCount }
    : null
}

export function parsePersistedPondState(raw: unknown): PersistedPondState | null {
  if (!isRecord(raw) || raw.version !== POND_STATE_VERSION) return null
  if (!Array.isArray(raw.whales) || !Array.isArray(raw.dismissed) || !Array.isArray(raw.recentSpawns)) return null

  const seenWhales = new Set<string>()
  const whales: PersistedWhale[] = []
  for (const item of raw.whales) {
    if (whales.length >= MAX_PERSISTED_WHALES) break
    const parsed = parseWhale(item)
    if (parsed && !seenWhales.has(parsed.key)) { seenWhales.add(parsed.key); whales.push(parsed) }
  }

  const seenDismissed = new Set<string>()
  const dismissed: string[] = []
  for (const key of raw.dismissed) {
    if (dismissed.length >= MAX_PERSISTED_DISMISSED) break
    if (isValidKey(key) && !seenDismissed.has(key)) { seenDismissed.add(key); dismissed.push(key) }
  }

  const recentSpawns: Point[] = []
  for (const pt of raw.recentSpawns) {
    if (recentSpawns.length >= MAX_PERSISTED_RECENT_SPAWNS) break
    const parsed = parsePoint(pt)
    if (parsed) recentSpawns.push(parsed)
  }

  return { version: POND_STATE_VERSION, recentSpawns, dismissed, whales }
}

function resolveDefaultStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window && 'localStorage' in window && window.localStorage) {
      return window.localStorage
    }
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch { return null }
}

export function createPondStateStore(storage: Storage | null = resolveDefaultStorage()): PondStateStore {
  let lastJson: string | null = null

  const clear = (): boolean => {
    lastJson = null
    if (!storage) return false
    try { storage.removeItem(POND_STATE_STORAGE_KEY); return true } catch { return false }
  }

  return {
    load() {
      if (!storage) return null
      try {
        const text = storage.getItem(POND_STATE_STORAGE_KEY)
        if (!text) return null
        const parsed = parsePersistedPondState(JSON.parse(text) as unknown)
        if (parsed) lastJson = JSON.stringify(parsed)
        return parsed
      } catch { return null }
    },
    save(state) {
      if (state.whales.length === 0 && state.dismissed.length === 0 && state.recentSpawns.length === 0) {
        return lastJson === null ? true : clear()
      }
      const json = JSON.stringify(state)
      if (json === lastJson) return true
      if (!storage) return false
      try { storage.setItem(POND_STATE_STORAGE_KEY, json); lastJson = json; return true } catch { return false }
    },
    clear,
  }
}
