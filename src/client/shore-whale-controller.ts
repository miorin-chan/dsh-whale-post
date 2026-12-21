/** Pure lifecycle controller for the persistent on-duty composer-shore quick-phrase whale. */

import type { SoundCue } from './sound.js'

export type ShoreWhalePhase = 'hidden' | 'emerging' | 'floating' | 'diving'

export interface ShoreWhaleState {
  readonly phase: ShoreWhalePhase
  readonly onDuty: boolean
  readonly reactTick: number
  readonly lastAction: 'added' | 'pet' | null
  readonly rippleTick: number
  readonly rippleKind: 'emerge' | 'tap' | 'dive' | null
}

export interface ShoreSyncInput {
  readonly enabled: boolean
  readonly surfaceReady: boolean
  readonly hasPhrases: boolean
  readonly menuOpen: boolean
  readonly hasComposer: boolean
}

export interface ShoreWhaleController {
  getSnapshot(): ShoreWhaleState
  subscribe(listener: () => void): () => void
  sync(input: ShoreSyncInput): void
  summon(): void
  dismiss(): void
  pet(): void
  recordApply(outcome: 'added' | 'noop'): void
  dispose(): void
}

export const SHORE_EMERGE_MS = 340
export const SHORE_DIVE_MS = 460

export function createShoreWhaleController(options: {
  readonly onSound?: (cue: SoundCue) => void
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  readonly clearTimer?: (id: ReturnType<typeof setTimeout>) => void
} = {}): ShoreWhaleController {
  const onSound = options.onSound
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? (id => clearTimeout(id))

  let state: ShoreWhaleState = {
    phase: 'hidden',
    onDuty: false,
    reactTick: 0,
    lastAction: null,
    rippleTick: 0,
    rippleKind: null,
  }
  let disposed = false
  let lastInput: ShoreSyncInput | null = null
  let phaseTimer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()

  const patch = (next: Partial<ShoreWhaleState>) => {
    const merged = { ...state, ...next }
    if (
      state.phase === merged.phase && state.onDuty === merged.onDuty
      && state.reactTick === merged.reactTick && state.lastAction === merged.lastAction
      && state.rippleTick === merged.rippleTick && state.rippleKind === merged.rippleKind
    ) return
    state = merged
    for (const listener of [...listeners]) listener()
  }

  const clearPhase = () => { if (phaseTimer !== null) { clearTimer(phaseTimer); phaseTimer = null } }
  const isVisible = () => state.phase === 'emerging' || state.phase === 'floating'
  const canRender = (input: ShoreSyncInput | null): boolean =>
    !!input && input.enabled && input.surfaceReady && input.hasPhrases && !input.menuOpen && input.hasComposer

  const startEmerge = (playSound: boolean) => {
    if (disposed) return
    clearPhase()
    if (playSound) onSound?.('emerge')
    patch({ phase: 'emerging', onDuty: true, rippleTick: state.rippleTick + 1, rippleKind: 'emerge' })
    phaseTimer = setTimer(() => {
      phaseTimer = null
      if (!disposed && state.phase === 'emerging') patch({ phase: 'floating' })
    }, SHORE_EMERGE_MS)
  }

  const startDive = (playSound: boolean, immediate: boolean, clearDuty: boolean) => {
    if (disposed) return
    clearPhase()
    const dutyPatch = clearDuty ? { onDuty: false } : {}
    if (state.phase === 'hidden' || immediate) {
      patch({ phase: 'hidden', ...dutyPatch })
      return
    }
    if (playSound) onSound?.('dive')
    patch({ phase: 'diving', ...dutyPatch, rippleTick: state.rippleTick + 1, rippleKind: 'dive' })
    phaseTimer = setTimer(() => {
      phaseTimer = null
      if (!disposed && state.phase === 'diving') patch({ phase: 'hidden' })
    }, SHORE_DIVE_MS)
  }

  const react = (action: 'added' | 'pet', cue: SoundCue) => {
    onSound?.(cue)
    patch({
      reactTick: state.reactTick + 1,
      lastAction: action,
      rippleTick: state.rippleTick + 1,
      rippleKind: 'tap',
    })
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    sync(input) {
      if (disposed) return
      lastInput = input
      if (!input.enabled || !input.hasPhrases) {
        startDive(false, true, true)
        return
      }
      if (!canRender(input)) {
        // Temporarily hide off-conversation / when trigger menu opens, keeping `onDuty` intact.
        startDive(false, !input.surfaceReady || !input.hasComposer, false)
        return
      }
      if (state.onDuty && !isVisible()) {
        startEmerge(false)
      }
    },
    summon() {
      if (disposed || !canRender(lastInput)) return
      if (isVisible()) return
      startEmerge(true)
    },
    dismiss() {
      if (disposed) return
      startDive(true, false, true)
    },
    pet() {
      if (!disposed && isVisible()) react('pet', 'pet')
    },
    recordApply(outcome) {
      if (!disposed && outcome === 'added' && isVisible()) react('added', 'tap')
    },
    dispose() {
      if (disposed) return
      disposed = true
      clearPhase()
      listeners.clear()
    },
  }
}
