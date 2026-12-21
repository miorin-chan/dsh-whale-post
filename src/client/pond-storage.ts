/** Validated browser localStorage persistence for pond whale positions, physical properties, and in-flight motion. */

import type { Point, WhaleSlot } from './pond-layout.js'

export const POND_STATE_STORAGE_KEY = 'dsh.whale-post.pond-state.v1'
export const POND_STATE_VERSION = 1
export const MAX_PERSISTED_WHALES = 64
export const MAX_PERSISTED_DISMISSED = 64
export const MAX_PERSISTED_RECENT_SPAWNS = 3

export type PersistedWhaleKind = 'request' | 'visitor' | 'phrases'
export type PersistedInteractionKind = 'pet' | 'pat'

export interface PersistedSwimPlan {
  readonly sx: number
  readonly sy: number
  readonly tx: number
  readonly ty: number
  readonly m0x: number
  readonly m0y: number
  readonly pause: number
  readonly dur: number
  readonly cycles: number
  readonly amp: number
  readonly sideSign: 1 | -1
  readonly elapsed: number
}

export interface PersistedWhaleMotion {
  readonly phase: 'coasting' | 'swimming'
  readonly x: number
  readonly y: number
  readonly vx: number
  readonly vy: number
  readonly rot: number
  readonly vrot: number
  readonly lift: number
  readonly vlift: number
  readonly sx: number
  readonly sy: number
  readonly facing: 'left' | 'right' | null
  readonly coastElapsed: number
  readonly swim: PersistedSwimPlan | null
  readonly savedAt: number
}

interface PersistedWhaleBase {
  readonly key: string
  readonly slot: WhaleSlot
  readonly scale: number
  readonly spacing: number
  readonly emergedAt: number
  readonly pinnedByUser: boolean
  readonly motion?: PersistedWhaleMotion
}

export interface PersistedRequestWhale extends PersistedWhaleBase {
  readonly kind: 'request'
  readonly interactedViaPond: boolean
}

interface PersistedPlayfulBase extends PersistedWhaleBase {
  readonly petCount: number
  readonly patCount: number
  readonly lastInteraction: PersistedInteractionKind | null
}

export interface PersistedVisitorWhale extends PersistedPlayfulBase {
  readonly kind: 'visitor'
}

export interface PersistedPhrasesWhale extends PersistedPlayfulBase {
  readonly kind: 'phrases'
}

export type PersistedPlayfulWhale = PersistedVisitorWhale | PersistedPhrasesWhale
export type PersistedWhaleRecord = PersistedRequestWhale | PersistedPlayfulWhale

export interface PersistedPondState {
  readonly version: typeof POND_STATE_VERSION
  readonly savedAt: number
  readonly nextVisitorSeq: number
  readonly recentSpawns: readonly Point[]
  readonly dismissed: readonly string[]
  readonly whales: readonly PersistedWhaleRecord[]
}

export interface PondStateStore {
  load(): PersistedPondState | null
  save(state: PersistedPondState): boolean
  clear(): boolean
}

const PHRASES_KEY = 'dsh-whale-post:phrases'
const MIN_SCALE = 0.5
const MAX_SCALE = 2
const MIN_SPACING = 0.5
const MAX_SPACING = 2
const MAX_KEY_LEN = 256
const MAX_ABS_COORD = 100_000
const MAX_ABS_VEL = 50_000

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isCoord = (v: unknown): v is number => isFiniteNum(v) && Math.abs(v) <= MAX_ABS_COORD
const isVel = (v: unknown): v is number => isFiniteNum(v) && Math.abs(v) <= MAX_ABS_VEL
const isFacing = (v: unknown): v is 'left' | 'right' => v === 'left' || v === 'right'
const isNonNegInt = (v: unknown): v is number => isFiniteNum(v) && Number.isInteger(v) && v >= 0 && v <= 1_000_000_000

function parsePoint(raw: unknown): Point | null {
  if (!isRecord(raw) || !isCoord(raw.x) || !isCoord(raw.y)) return null
  return { x: Math.round(raw.x), y: Math.round(raw.y) }
}

function parseSlot(raw: unknown): WhaleSlot | null {
  if (!isRecord(raw) || !isCoord(raw.x) || !isCoord(raw.y) || !isCoord(raw.offsetX) || !isFacing(raw.facing)) return null
  return {
    x: Math.round(raw.x),
    y: Math.round(raw.y),
    offsetX: Math.round(raw.offsetX),
    facing: raw.facing,
  }
}

function parseSwimPlan(raw: unknown): PersistedSwimPlan | null {
  if (!isRecord(raw)) return null
  if (
    !isCoord(raw.sx) || !isCoord(raw.sy) || !isCoord(raw.tx) || !isCoord(raw.ty)
    || !isVel(raw.m0x) || !isVel(raw.m0y)
    || !isFiniteNum(raw.pause) || raw.pause < 0 || raw.pause > 10
    || !isFiniteNum(raw.dur) || raw.dur <= 0 || raw.dur > 30
    || !isFiniteNum(raw.cycles) || raw.cycles < 1 || raw.cycles > 16
    || !isFiniteNum(raw.amp) || raw.amp < 0 || raw.amp > 200
    || (raw.sideSign !== 1 && raw.sideSign !== -1)
    || !isFiniteNum(raw.elapsed) || raw.elapsed < 0 || raw.elapsed > 60
  ) return null
  return {
    sx: raw.sx,
    sy: raw.sy,
    tx: raw.tx,
    ty: raw.ty,
    m0x: raw.m0x,
    m0y: raw.m0y,
    pause: raw.pause,
    dur: raw.dur,
    cycles: raw.cycles,
    amp: raw.amp,
    sideSign: raw.sideSign,
    elapsed: raw.elapsed,
  }
}

export function parsePersistedMotion(raw: unknown): PersistedWhaleMotion | undefined {
  if (!isRecord(raw)) return undefined
  if (raw.phase !== 'coasting' && raw.phase !== 'swimming') return undefined
  if (
    !isCoord(raw.x) || !isCoord(raw.y)
    || !isVel(raw.vx) || !isVel(raw.vy)
    || !isFiniteNum(raw.rot) || Math.abs(raw.rot) > 360
    || !isFiniteNum(raw.vrot) || Math.abs(raw.vrot) > 10_000
    || !isFiniteNum(raw.lift) || Math.abs(raw.lift) > 500
    || !isFiniteNum(raw.vlift) || Math.abs(raw.vlift) > 10_000
    || !isFiniteNum(raw.sx) || raw.sx <= 0.4 || raw.sx >= 2.5
    || !isFiniteNum(raw.sy) || raw.sy <= 0.4 || raw.sy >= 2.5
    || (raw.facing !== null && !isFacing(raw.facing))
    || !isFiniteNum(raw.coastElapsed) || raw.coastElapsed < 0 || raw.coastElapsed > 60
    || !isFiniteNum(raw.savedAt) || raw.savedAt < 0
  ) return undefined

  let swim: PersistedSwimPlan | null = null
  if (raw.phase === 'swimming') {
    swim = parseSwimPlan(raw.swim)
    if (!swim) return undefined
  } else if (raw.swim !== null && raw.swim !== undefined) {
    return undefined
  }

  return {
    phase: raw.phase,
    x: raw.x,
    y: raw.y,
    vx: raw.vx,
    vy: raw.vy,
    rot: raw.rot,
    vrot: raw.vrot,
    lift: raw.lift,
    vlift: raw.vlift,
    sx: raw.sx,
    sy: raw.sy,
    facing: raw.facing,
    coastElapsed: raw.coastElapsed,
    swim,
    savedAt: raw.savedAt,
  }
}

function parseWhaleRecord(raw: unknown, fallbackTs: number): PersistedWhaleRecord | null {
  if (!isRecord(raw)) return null
  if (raw.kind !== 'request' && raw.kind !== 'visitor' && raw.kind !== 'phrases') return null
  if (typeof raw.key !== 'string' || raw.key.trim().length === 0 || raw.key.length > MAX_KEY_LEN) return null
  if (raw.kind === 'phrases' && raw.key !== PHRASES_KEY) return null
  const slot = parseSlot(raw.slot)
  if (!slot) return null
  if (!isFiniteNum(raw.scale) || raw.scale < MIN_SCALE || raw.scale > MAX_SCALE) return null
  if (!isFiniteNum(raw.spacing) || raw.spacing < MIN_SPACING || raw.spacing > MAX_SPACING) return null
  if (typeof raw.pinnedByUser !== 'boolean') return null
  const emergedAt = isFiniteNum(raw.emergedAt) && raw.emergedAt >= 0 ? raw.emergedAt : fallbackTs
  const motion = raw.motion === undefined || raw.motion === null ? undefined : parsePersistedMotion(raw.motion)
  const scale = Number(raw.scale.toFixed(3))
  const spacing = Number(raw.spacing.toFixed(3))

  if (raw.kind === 'request') {
    if (typeof raw.interactedViaPond !== 'boolean') return null
    return {
      kind: 'request',
      key: raw.key,
      slot,
      scale,
      spacing,
      emergedAt,
      pinnedByUser: raw.pinnedByUser,
      interactedViaPond: raw.interactedViaPond,
      ...(motion ? { motion } : {}),
    }
  }

  if (!isNonNegInt(raw.petCount) || !isNonNegInt(raw.patCount)) return null
  if (raw.lastInteraction !== null && raw.lastInteraction !== 'pet' && raw.lastInteraction !== 'pat') return null
  return {
    kind: raw.kind,
    key: raw.key,
    slot,
    scale,
    spacing,
    emergedAt,
    pinnedByUser: raw.pinnedByUser,
    petCount: raw.petCount,
    patCount: raw.patCount,
    lastInteraction: raw.lastInteraction,
    ...(motion ? { motion } : {}),
  }
}

export function parsePersistedPondState(raw: unknown): PersistedPondState | null {
  if (!isRecord(raw)) return null
  if (raw.version !== POND_STATE_VERSION) return null
  if (!isFiniteNum(raw.savedAt) || raw.savedAt < 0) return null
  if (!isNonNegInt(raw.nextVisitorSeq) || raw.nextVisitorSeq < 1) return null
  if (!Array.isArray(raw.whales) || !Array.isArray(raw.dismissed) || !Array.isArray(raw.recentSpawns)) return null

  const seenKeys = new Set<string>()
  const whales: PersistedWhaleRecord[] = []
  for (const item of raw.whales) {
    if (whales.length >= MAX_PERSISTED_WHALES) break
    const parsed = parseWhaleRecord(item, raw.savedAt)
    if (!parsed || seenKeys.has(parsed.key)) continue
    seenKeys.add(parsed.key)
    whales.push(parsed)
  }

  const dismissedSet = new Set<string>()
  const dismissed: string[] = []
  for (const key of raw.dismissed) {
    if (dismissed.length >= MAX_PERSISTED_DISMISSED) break
    if (typeof key !== 'string' || key.trim().length === 0 || key.length > MAX_KEY_LEN || dismissedSet.has(key)) continue
    dismissedSet.add(key)
    dismissed.push(key)
  }

  const recentSpawns: Point[] = []
  for (const pt of raw.recentSpawns) {
    if (recentSpawns.length >= MAX_PERSISTED_RECENT_SPAWNS) break
    const parsed = parsePoint(pt)
    if (parsed) recentSpawns.push(parsed)
  }

  return {
    version: POND_STATE_VERSION,
    savedAt: raw.savedAt,
    nextVisitorSeq: raw.nextVisitorSeq,
    recentSpawns,
    dismissed,
    whales,
  }
}

function resolveDefaultStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window && 'localStorage' in window && window.localStorage) {
      return window.localStorage
    }
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function dedupSignature(state: PersistedPondState): string {
  const hasMotion = state.whales.some(w => !!w.motion)
  return hasMotion
    ? JSON.stringify(state)
    : JSON.stringify({
        version: state.version,
        nextVisitorSeq: state.nextVisitorSeq,
        recentSpawns: state.recentSpawns,
        dismissed: state.dismissed,
        whales: state.whales,
      })
}

export function createPondStateStore(storage: Storage | null = resolveDefaultStorage()): PondStateStore {
  let lastSig: string | null = null

  const clear = (): boolean => {
    lastSig = null
    if (!storage) return false
    try {
      storage.removeItem(POND_STATE_STORAGE_KEY)
      return true
    } catch {
      return false
    }
  }

  return {
    load() {
      if (!storage) return null
      try {
        const text = storage.getItem(POND_STATE_STORAGE_KEY)
        if (!text) return null
        const parsed = parsePersistedPondState(JSON.parse(text) as unknown)
        if (parsed) lastSig = dedupSignature(parsed)
        return parsed
      } catch {
        return null
      }
    },
    save(state) {
      const empty = state.whales.length === 0
        && state.dismissed.length === 0
        && state.recentSpawns.length === 0
        && state.nextVisitorSeq <= 1
      if (empty) {
        return lastSig === null ? true : clear()
      }
      const sig = dedupSignature(state)
      if (sig === lastSig) return true
      if (!storage) return false
      try {
        storage.setItem(POND_STATE_STORAGE_KEY, JSON.stringify(state))
        lastSig = sig
        return true
      } catch {
        return false
      }
    },
    clear,
  }
}
