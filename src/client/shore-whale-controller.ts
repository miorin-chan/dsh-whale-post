/** Pure timing & lifecycle controller for the composer-shore quick-phrase whale. */

import type { ActiveComposerSnapshot } from './phrases-client.js'
import type { SoundCue } from './sound.js'

export type ShoreWhalePhase = 'hidden' | 'emerging' | 'floating' | 'diving'
export type ShoreWhaleMode = 'auto' | 'manual' | null

export interface ShoreWhaleState {
  readonly phase: ShoreWhalePhase
  readonly mode: ShoreWhaleMode
  readonly reactTick: number
  readonly lastAction: 'added' | 'removed' | 'pet' | null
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
  pet(): void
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

type Rect = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export function isPointerNearSendArea(
  pointer: { readonly x: number; readonly y: number },
  cardRect: Rect,
  sendRect?: Rect | null,
): boolean {
  if (sendRect && sendRect.right > sendRect.left && sendRect.bottom > sendRect.top) {
    return pointer.x >= sendRect.left - 56 && pointer.x <= sendRect.right + 32
      && pointer.y >= sendRect.top - 48 && pointer.y <= sendRect.bottom + 24
  }
  const zoneLeft = Math.max(cardRect.left, cardRect.right - Math.max(120, (cardRect.right - cardRect.left) * 0.28))
  const zoneTop = Math.max(cardRect.top, cardRect.bottom - Math.max(58, (cardRect.bottom - cardRect.top) * 0.55))
  return pointer.x >= zoneLeft && pointer.x <= cardRect.right + 28
    && pointer.y >= zoneTop && pointer.y <= cardRect.bottom + 24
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

  // `triggerTimer` covers mutually exclusive pause/approach delays; `phaseTimer` covers emerge/dive transitions.
  let triggerTimer: ReturnType<typeof setTimeout> | null = null
  let phaseTimer: ReturnType<typeof setTimeout> | null = null

  const listeners = new Set<() => void>()
  const patch = (next: Partial<ShoreWhaleState>) => {
    const merged = { ...state, ...next }
    if (
      state.phase === merged.phase && state.mode === merged.mode
      && state.reactTick === merged.reactTick && state.lastAction === merged.lastAction
      && state.rippleTick === merged.rippleTick && state.rippleKind === merged.rippleKind
    ) return
    state = merged
    for (const listener of [...listeners]) listener()
  }

  const clearTrigger = () => { if (triggerTimer !== null) { clearTimer(triggerTimer); triggerTimer = null } }
  const clearPhase = () => { if (phaseTimer !== null) { clearTimer(phaseTimer); phaseTimer = null } }
  const isVisiblePhase = () => state.phase === 'emerging' || state.phase === 'floating'

  const canRender = (input: ShoreSyncInput | null): boolean =>
    !!input && input.enabled && input.surfaceReady && input.hasPhrases
    && input.composer.sessionId !== null && input.composer.editable && !input.composer.menuOpen

  const canAutoSurface = (input: ShoreSyncInput | null, allowShortDraft: boolean): boolean => {
    if (!input || !canRender(input) || dismissedForDraft || !input.composer.hasDraft) return false
    return allowShortDraft
      || (input.composer.lastEditAt > 0 && input.composer.draft.trim().length >= SHORE_MIN_AUTO_CHARS)
  }

  const startEmerge = (mode: 'auto' | 'manual', playSound: boolean) => {
    if (disposed) return
    clearTrigger()
    clearPhase()
    if (playSound) onSound?.('emerge')
    patch({ phase: 'emerging', mode, rippleTick: state.rippleTick + 1, rippleKind: 'emerge' })
    phaseTimer = setTimer(() => {
      phaseTimer = null
      if (!disposed && state.phase === 'emerging') patch({ phase: 'floating' })
    }, SHORE_EMERGE_MS)
  }

  const startDive = (playSound: boolean, immediate = false) => {
    if (disposed) return
    clearTrigger()
    clearPhase()
    if (state.phase === 'hidden' || immediate) {
      patch({ phase: 'hidden', mode: null })
      return
    }
    if (playSound) onSound?.('dive')
    patch({ phase: 'diving', mode: null, rippleTick: state.rippleTick + 1, rippleKind: 'dive' })
    phaseTimer = setTimer(() => {
      phaseTimer = null
      if (!disposed && state.phase === 'diving') patch({ phase: 'hidden', mode: null })
    }, SHORE_DIVE_MS)
  }

  const scheduleAutoTriggers = (input: ShoreSyncInput) => {
    clearTrigger()
    if (isVisiblePhase()) return
    const approach = pointerNearSend && canAutoSurface(input, true)
    if (!approach && !canAutoSurface(input, false)) return
    const wait = approach
      ? SHORE_APPROACH_MS
      : Math.max(40, SHORE_PAUSE_MS - Math.max(0, now() - input.composer.lastEditAt))
    triggerTimer = setTimer(() => {
      triggerTimer = null
      if (disposed || isVisiblePhase()) return
      if (approach ? (pointerNearSend && canAutoSurface(lastInput, true)) : canAutoSurface(lastInput, false)) {
        startEmerge('auto', true)
      }
    }, wait)
  }

  const react = (action: 'added' | 'removed' | 'pet', cue: SoundCue) => {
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
      const { composer } = input
      const sessionChanged = composer.sessionId !== prevSessionId
      const draftChanged = !sessionChanged && composer.draftRev !== prevDraftRev
      const clearedAfterDraft = !sessionChanged && prevHasDraft && !composer.hasDraft

      prevSessionId = composer.sessionId
      prevDraftRev = composer.draftRev
      prevHasDraft = composer.hasDraft

      if (sessionChanged || !composer.hasDraft) dismissedForDraft = false
      if (!canRender(input)) {
        startDive(false, !input.surfaceReady || !input.enabled || !input.hasPhrases)
        return
      }
      if (sessionChanged || clearedAfterDraft) {
        if (isVisiblePhase()) startDive(false)
        else clearTrigger()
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
        if (state.mode === 'auto' && !interactiveHover && isVisiblePhase()) startDive(false)
      }
      if (!isVisiblePhase()) scheduleAutoTriggers(input)
    },
    summon() {
      if (disposed || !canRender(lastInput)) return
      if (isVisiblePhase()) return startDive(true)
      dismissedForDraft = false
      startEmerge('manual', true)
    },
    dismiss(suppressCurrentDraft = true) {
      if (disposed) return
      if (suppressCurrentDraft && lastInput?.composer.hasDraft) dismissedForDraft = true
      startDive(true)
    },
    pet() {
      if (!disposed && isVisiblePhase()) react('pet', 'pet')
    },
    setPointerNearSend(near) {
      if (disposed || pointerNearSend === near) return
      pointerNearSend = near
      if (lastInput && !isVisiblePhase()) scheduleAutoTriggers(lastInput)
    },
    setInteractiveHover(hovered) {
      interactiveHover = hovered
    },
    recordToggle(outcome, expectedNextRev) {
      if (disposed || outcome === 'noop') return
      ignoredToggleRev = expectedNextRev ?? null
      ignoreToggleUntil = now() + 260
      react(outcome, outcome === 'added' ? 'tap' : 'pet')
    },
    dispose() {
      if (disposed) return
      disposed = true
      clearTrigger()
      clearPhase()
      listeners.clear()
    },
  }
}
