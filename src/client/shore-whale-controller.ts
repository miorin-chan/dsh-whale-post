/** Pure timing & lifecycle controller for the composer-shore quick-phrase whale. */

import type { ActiveComposerSnapshot } from './phrases-client.js'
import type { SoundCue } from './sound.js'

export type ShoreWhalePhase = 'hidden' | 'emerging' | 'floating' | 'diving'
export type ShoreWhaleMode = 'auto' | 'manual' | null

export interface ShoreWhaleState {
  readonly phase: ShoreWhalePhase
  readonly mode: ShoreWhaleMode
  readonly reactTick: number
  readonly lastAction: 'added' | 'removed' | null
  readonly rippleTick: number
  readonly rippleKind: 'emerge' | 'tap' | 'dive' | null
}

export interface ShoreSyncInput {
  readonly enabled: boolean
  readonly surfaceReady: boolean
  readonly hasPhrases: boolean
  readonly composer: ActiveComposerSnapshot
}

export interface ShoreWhaleController {
  getSnapshot(): ShoreWhaleState
  subscribe(listener: () => void): () => void
  sync(input: ShoreSyncInput): void
  summon(): void
  dismiss(suppressCurrentDraft?: boolean): void
  setPointerNearSend(near: boolean): void
  setInteractiveHover(hovered: boolean): void
  recordToggle(outcome: 'added' | 'removed' | 'noop', expectedNextRev?: number): void
  dispose(): void
}

export const SHORE_PAUSE_MS = 1050
export const SHORE_APPROACH_MS = 160
export const SHORE_EMERGE_MS = 340
export const SHORE_DIVE_MS = 460
export const SHORE_MIN_AUTO_CHARS = 4

export function isPointerNearSendArea(
  pointer: { readonly x: number; readonly y: number },
  cardRect: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number },
  sendRect?: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null,
): boolean {
  if (sendRect && sendRect.right > sendRect.left && sendRect.bottom > sendRect.top) {
    return pointer.x >= sendRect.left - 56
      && pointer.x <= sendRect.right + 32
      && pointer.y >= sendRect.top - 48
      && pointer.y <= sendRect.bottom + 24
  }
  const width = cardRect.right - cardRect.left
  const height = cardRect.bottom - cardRect.top
  const zoneLeft = Math.max(cardRect.left, cardRect.right - Math.max(120, width * 0.28))
  const zoneTop = Math.max(cardRect.top, cardRect.bottom - Math.max(58, height * 0.55))
  return pointer.x >= zoneLeft
    && pointer.x <= cardRect.right + 28
    && pointer.y >= zoneTop
    && pointer.y <= cardRect.bottom + 24
}

export function createShoreWhaleController(options: {
  readonly onSound?: (cue: SoundCue) => void
  readonly now?: () => number
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  readonly clearTimer?: (id: ReturnType<typeof setTimeout>) => void
} = {}): ShoreWhaleController {
  const onSound = options.onSound
  const now = options.now ?? (() => Date.now())
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? (id => clearTimeout(id))

  let state: ShoreWhaleState = {
    phase: 'hidden',
    mode: null,
    reactTick: 0,
    lastAction: null,
    rippleTick: 0,
    rippleKind: null,
  }
  let disposed = false
  let lastInput: ShoreSyncInput | null = null
  let prevSessionId: string | null = null
  let prevDraftRev = 0
  let prevHasDraft = false
  let dismissedForDraft = false
  let pointerNearSend = false
  let interactiveHover = false
  let ignoredToggleRev: number | null = null
  let ignoreToggleUntil = 0

  let pauseTimer: ReturnType<typeof setTimeout> | null = null
  let approachTimer: ReturnType<typeof setTimeout> | null = null
  let phaseTimer: ReturnType<typeof setTimeout> | null = null

  const listeners = new Set<() => void>()
  const emit = (next: ShoreWhaleState) => {
    if (
      state.phase === next.phase
      && state.mode === next.mode
      && state.reactTick === next.reactTick
      && state.lastAction === next.lastAction
      && state.rippleTick === next.rippleTick
      && state.rippleKind === next.rippleKind
    ) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  const clearPause = () => { if (pauseTimer !== null) { clearTimer(pauseTimer); pauseTimer = null } }
  const clearApproach = () => { if (approachTimer !== null) { clearTimer(approachTimer); approachTimer = null } }
  const clearPhase = () => { if (phaseTimer !== null) { clearTimer(phaseTimer); phaseTimer = null } }

  const canRender = (input: ShoreSyncInput | null): boolean =>
    !!input
    && input.enabled
    && input.surfaceReady
    && input.hasPhrases
    && input.composer.sessionId !== null
    && input.composer.editable
    && !input.composer.menuOpen

  const canAutoSurface = (input: ShoreSyncInput | null, allowShortDraft: boolean): boolean => {
    if (!input || !canRender(input) || dismissedForDraft || !input.composer.hasDraft) return false
    if (allowShortDraft) return true
    return input.composer.lastEditAt > 0 && input.composer.draft.trim().length >= SHORE_MIN_AUTO_CHARS
  }

  const startEmerge = (mode: 'auto' | 'manual', playSound: boolean) => {
    if (disposed) return
    clearPause()
    clearApproach()
    clearPhase()
    if (playSound) onSound?.('emerge')
    emit({
      ...state,
      phase: 'emerging',
      mode,
      rippleTick: state.rippleTick + 1,
      rippleKind: 'emerge',
    })
    phaseTimer = setTimer(() => {
      phaseTimer = null
      if (disposed || state.phase !== 'emerging') return
      emit({ ...state, phase: 'floating' })
    }, SHORE_EMERGE_MS)
  }

  const startDive = (playSound: boolean, immediate = false) => {
    if (disposed) return
    clearPause()
    clearApproach()
    clearPhase()
    if (state.phase === 'hidden') {
      if (state.mode !== null) emit({ ...state, mode: null })
      return
    }
    if (immediate) {
      emit({ ...state, phase: 'hidden', mode: null })
      return
    }
    if (playSound) onSound?.('dive')
    emit({
      ...state,
      phase: 'diving',
      mode: null,
      rippleTick: state.rippleTick + 1,
      rippleKind: 'dive',
    })
    phaseTimer = setTimer(() => {
      phaseTimer = null
      if (disposed || state.phase !== 'diving') return
      emit({ ...state, phase: 'hidden', mode: null })
    }, SHORE_DIVE_MS)
  }

  const scheduleAutoTriggers = (input: ShoreSyncInput) => {
    clearPause()
    clearApproach()
    if (state.phase === 'emerging' || state.phase === 'floating') return
    if (pointerNearSend && canAutoSurface(input, true)) {
      approachTimer = setTimer(() => {
        approachTimer = null
        if (disposed || !pointerNearSend || !canAutoSurface(lastInput, true)) return
        if (state.phase === 'hidden' || state.phase === 'diving') startEmerge('auto', true)
      }, SHORE_APPROACH_MS)
      return
    }
    if (canAutoSurface(input, false)) {
      const elapsed = Math.max(0, now() - input.composer.lastEditAt)
      const wait = Math.max(40, SHORE_PAUSE_MS - elapsed)
      pauseTimer = setTimer(() => {
        pauseTimer = null
        if (disposed || !canAutoSurface(lastInput, false)) return
        if (state.phase === 'hidden' || state.phase === 'diving') startEmerge('auto', true)
      }, wait)
    }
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
      const { composer } = input
      const sessionChanged = composer.sessionId !== prevSessionId
      const draftChanged = !sessionChanged && composer.draftRev !== prevDraftRev
      const clearedAfterDraft = !sessionChanged && prevHasDraft && !composer.hasDraft

      prevSessionId = composer.sessionId
      prevDraftRev = composer.draftRev
      prevHasDraft = composer.hasDraft

      if (sessionChanged || !composer.hasDraft) {
        dismissedForDraft = false
      }

      if (!canRender(input)) {
        startDive(false, !input.surfaceReady || !input.enabled || !input.hasPhrases)
        return
      }

      if (sessionChanged || clearedAfterDraft) {
        if (state.phase === 'emerging' || state.phase === 'floating') {
          startDive(false)
        }
        clearPause()
        clearApproach()
        return
      }

      if (draftChanged) {
        const isOwnToggle = (ignoredToggleRev !== null && composer.draftRev === ignoredToggleRev)
          || now() <= ignoreToggleUntil
        if (isOwnToggle) {
          if (ignoredToggleRev === composer.draftRev) ignoredToggleRev = null
          return
        }
        // User resumed typing while auto-surfaced and not hovering bubbles: gently slip back under.
        if (state.mode === 'auto' && !interactiveHover && (state.phase === 'emerging' || state.phase === 'floating')) {
          startDive(false)
        }
      }

      if (state.phase === 'hidden' || state.phase === 'diving') {
        scheduleAutoTriggers(input)
      }
    },
    summon() {
      if (disposed || !canRender(lastInput)) return
      if (state.phase === 'emerging' || state.phase === 'floating') {
        startDive(true)
        return
      }
      dismissedForDraft = false
      startEmerge('manual', true)
    },
    dismiss(suppressCurrentDraft = true) {
      if (disposed) return
      if (suppressCurrentDraft && lastInput?.composer.hasDraft) {
        dismissedForDraft = true
      }
      startDive(true)
    },
    setPointerNearSend(near) {
      if (disposed || pointerNearSend === near) return
      pointerNearSend = near
      if (!near) {
        clearApproach()
        return
      }
      if (lastInput && (state.phase === 'hidden' || state.phase === 'diving')) {
        scheduleAutoTriggers(lastInput)
      }
    },
    setInteractiveHover(hovered) {
      interactiveHover = hovered
    },
    recordToggle(outcome, expectedNextRev) {
      if (disposed || outcome === 'noop') return
      ignoredToggleRev = expectedNextRev ?? null
      ignoreToggleUntil = now() + 260
      onSound?.(outcome === 'added' ? 'tap' : 'pet')
      emit({
        ...state,
        reactTick: state.reactTick + 1,
        lastAction: outcome,
        rippleTick: state.rippleTick + 1,
        rippleKind: 'tap',
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      clearPause()
      clearApproach()
      clearPhase()
      listeners.clear()
    },
  }
}
