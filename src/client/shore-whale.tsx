/** Persistent on-duty composer-shore whale with hover-triggered 1–4 circular icon bubbles inside `PondOverlay`. */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locale.js'
import { MAX_SHORE_BUBBLES, type CompatibleQuickPhrases, type PhrasesBridge } from './phrases-client.js'
import type { WhalePreferences } from './preferences.js'
import { createShoreWhaleController } from './shore-whale-controller.js'
import type { SoundEngine } from './sound.js'
import { EYE_PATCH_ENTRIES, resolveWhaleSprite } from './sprites.js'
import { createEyeBlinkController, type EyeBlinkController } from './whale-blink.js'

const POP_MS = 230
const LEAVE_GRACE_MS = 240
const ARCH_Y: Record<number, readonly number[]> = {
  1: [-4],
  2: [-2, -8],
  3: [0, -9, -4],
  4: [3, -6, -10, -3],
}

interface ShoreAnchorGeometry {
  readonly whaleX: number
  readonly whaleY: number
}

function measureVisibleDockTop(card: HTMLElement, cardTop: number): number {
  const stack = card.parentElement?.parentElement ?? card.parentElement
  const dock = stack?.querySelector<HTMLElement>('[data-slot="conversation.input.dock"]')
  if (!dock) return cardTop
  let minTop = cardTop
  for (const el of [dock, ...Array.from(dock.children)]) {
    const r = el.getBoundingClientRect()
    if (r.height > 2 && r.top < minTop) minTop = r.top
  }
  return minTop
}

function measureShoreAnchor(card: HTMLElement | null): ShoreAnchorGeometry | null {
  if (!card || !card.isConnected) return null
  const rect = card.getBoundingClientRect()
  if (rect.width < 120 || rect.height < 24) return null
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const topEdge = measureVisibleDockTop(card, rect.top)
  // Perch cleanly left of the glowing upper-right corner arc (24px hitbox) without overlapping it.
  const whaleX = Math.max(44, Math.min(vw - 36, Math.round(rect.right - 56)))
  const whaleY = Math.max(54, Math.round(topEdge - 20))
  return { whaleX, whaleY }
}

const sameAnchor = (a: ShoreAnchorGeometry | null, b: ShoreAnchorGeometry | null) =>
  a === b || (!!a && !!b && a.whaleX === b.whaleX && a.whaleY === b.whaleY)

export function ShoreWhale({ service, bridge, prefs, sound, inConversation, t }: {
  readonly service: CompatibleQuickPhrases
  readonly bridge: PhrasesBridge
  readonly prefs: WhalePreferences
  readonly sound: SoundEngine
  readonly inConversation: boolean
  readonly t: PropsLocale<typeof NS>['t']
}) {
  const phraseState = useSyncExternalStore(service.state.subscribe, service.state.getSnapshot)
  const composer = useSyncExternalStore(service.composer.subscribe, service.composer.getSnapshot)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  const controller = useMemo(() => createShoreWhaleController({
    onSound: cue => sound.play(cue, prefsRef.current.soundEnabled),
  }), [sound])
  useEffect(() => () => controller.dispose(), [controller])

  const shore = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const [bubblesOpen, setBubblesOpen] = useState(false)
  const [popping, setPopping] = useState<ReadonlySet<string>>(() => new Set())
  const [reacting, setReacting] = useState<'a' | 'b' | null>(null)
  const [anchor, setAnchor] = useState<ShoreAnchorGeometry | null>(() => measureShoreAnchor(composer.cardElement))
  const rootRef = useRef<HTMLDivElement | null>(null)
  const eyeBoxRef = useRef<HTMLDivElement | null>(null)
  const blinkRef = useRef<EyeBlinkController | null>(null)
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const enabled = phraseState.handoffEnabled
  const hasPhrases = phraseState.phrases.length > 0

  useEffect(() => {
    const syncNow = () => {
      controller.sync({
        enabled,
        surfaceReady: inConversation && !(typeof document !== 'undefined' && document.hidden),
        hasPhrases,
        menuOpen: composer.menuOpen,
        hasComposer: composer.sessionId !== null,
      })
    }
    syncNow()
    document.addEventListener('visibilitychange', syncNow)
    return () => { document.removeEventListener('visibilitychange', syncNow) }
  }, [controller, enabled, hasPhrases, inConversation, composer.menuOpen, composer.sessionId])

  useEffect(() => bridge.onSummon(() => controller.summon()), [bridge, controller])

  useEffect(() => {
    if (shore.phase !== 'emerging' && shore.phase !== 'floating') setBubblesOpen(false)
  }, [shore.phase])

  useEffect(() => () => {
    if (leaveTimerRef.current !== null) clearTimeout(leaveTimerRef.current)
    for (const timer of popTimersRef.current.values()) clearTimeout(timer)
    popTimersRef.current.clear()
  }, [])

  // Keep shore coordinates aligned with the composer card across resizing and dock changes.
  useEffect(() => {
    const card = composer.cardElement
    const update = () => {
      const next = measureShoreAnchor(card)
      setAnchor(prev => (sameAnchor(prev, next) ? prev : next))
    }
    update()
    if (!card || shore.phase === 'hidden') return
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    ro?.observe(card)
    if (card.parentElement) ro?.observe(card.parentElement)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [composer.cardElement, shore.phase, composer.draftRev])

  const sprite = resolveWhaleSprite(prefs)

  useEffect(() => {
    if (!sprite.blinkable || shore.phase === 'hidden') return
    const ctrl = createEyeBlinkController({
      onChange(eye) {
        const el = eyeBoxRef.current
        if (!el) return
        if (eye === 'open') el.removeAttribute('data-eye')
        else el.setAttribute('data-eye', eye)
      },
    })
    blinkRef.current = ctrl
    return () => {
      ctrl.dispose()
      if (blinkRef.current === ctrl) blinkRef.current = null
    }
  }, [sprite.blinkable, shore.phase === 'hidden'])

  useEffect(() => {
    blinkRef.current?.setIdle(shore.phase === 'floating')
  }, [sprite.blinkable, shore.phase])

  useEffect(() => {
    if (shore.reactTick === 0) return
    setReacting(shore.reactTick % 2 === 1 ? 'a' : 'b')
    if (shore.lastAction === 'added' || shore.lastAction === 'pet') blinkRef.current?.maybeHappy('brief')
    const timer = setTimeout(() => setReacting(null), 340)
    return () => clearTimeout(timer)
  }, [shore.reactTick, shore.lastAction])

  if (shore.phase === 'hidden' || !anchor || !enabled || !hasPhrases) return null

  const clearLeave = () => {
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
  }
  const openBubbles = () => {
    clearLeave()
    setBubblesOpen(true)
  }
  const scheduleCloseBubbles = () => {
    clearLeave()
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null
      setBubblesOpen(false)
    }, LEAVE_GRACE_MS)
  }

  const onBubbleClick = (phraseId: string) => {
    if (popping.has(phraseId)) return
    const outcome = service.applyPhrase(phraseId)
    if (outcome !== 'added') return
    controller.recordApply(outcome)
    setPopping(prev => new Set([...prev, phraseId]))
    const prevTimer = popTimersRef.current.get(phraseId)
    if (prevTimer) clearTimeout(prevTimer)
    popTimersRef.current.set(phraseId, setTimeout(() => {
      popTimersRef.current.delete(phraseId)
      setPopping(prev => {
        if (!prev.has(phraseId)) return prev
        const next = new Set(prev)
        next.delete(phraseId)
        return next
      })
    }, POP_MS))
  }

  const appliedSet = new Set(composer.appliedIds)
  const topPhrases = phraseState.phrases.slice(0, MAX_SHORE_BUBBLES)
  const visibleBubbles = bubblesOpen && (shore.phase === 'emerging' || shore.phase === 'floating')
    ? topPhrases.filter(phrase => !appliedSet.has(phrase.id) || popping.has(phrase.id))
    : []
  const archOffsets = ARCH_Y[visibleBubbles.length] ?? ARCH_Y[4]

  return (
    <div
      ref={rootRef}
      className="dwp-shore"
      data-dsh-whale-shore=""
      data-phase={shore.phase}
      data-bubbles={visibleBubbles.length > 0 ? 'open' : undefined}
      style={{ left: `${anchor.whaleX}px`, top: `${anchor.whaleY}px` }}
      onPointerEnter={openBubbles}
      onPointerLeave={scheduleCloseBubbles}
      onFocus={openBubbles}
      onBlur={event => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) scheduleCloseBubbles()
      }}
      onContextMenu={event => {
        event.preventDefault()
        controller.dismiss()
      }}
    >
      {shore.rippleKind && (
        <div key={shore.rippleTick} className="dwp-shore-ripple" data-kind={shore.rippleKind} aria-hidden="true">
          <span className="dwp-shore-ring" />
        </div>
      )}

      {visibleBubbles.length > 0 && (
        <>
          <div
            className="dwp-shore-bubbles"
            role="group"
            aria-label={t('shoreAriaLabel')}
            data-dsh-whale-shore-bubbles=""
            onMouseDown={e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() }}
          >
            {visibleBubbles.map((phrase, index) => {
              const isPopping = popping.has(phrase.id)
              const tip = phrase.displayLabel
              const fullAria = phrase.label && phrase.label !== phrase.text
                ? `${phrase.label} · ${phrase.text}`
                : phrase.text
              return (
                <Tooltip key={phrase.id} label={tip} side="top" delayMs={140} disabled={isPopping} portal>
                  <span
                    className="dwp-shore-bubble-slot"
                    style={{
                      ['--dwp-arch' as string]: `${archOffsets[index] ?? 0}px`,
                      ['--dwp-stagger' as string]: `${index * 42}ms`,
                      ['--dwp-bob-dur' as string]: `${3.1 + (index % 3) * 0.45}s`,
                      ['--dwp-bob-delay' as string]: `${-index * 0.75}s`,
                    }}
                  >
                    <button
                      type="button"
                      className="dwp-shore-bubble"
                      data-shore-phrase={phrase.id}
                      data-icon={phrase.icon}
                      data-popping={isPopping || undefined}
                      aria-label={fullAria}
                      disabled={!composer.editable || isPopping}
                      onClick={() => onBubbleClick(phrase.id)}
                    >
                      <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        {phrase.iconPaths.map((d, i) => <path key={i} d={d} />)}
                      </svg>
                    </button>
                  </span>
                </Tooltip>
              )
            })}
          </div>
          <span className="dwp-shore-dots" aria-hidden="true">
            <span className="dwp-shore-dot-lg" />
            <span className="dwp-shore-dot-sm" />
          </span>
        </>
      )}

      <button
        type="button"
        className="dwp-shore-avatar"
        aria-label={t('shoreWhaleAria')}
        title={t('shoreWhaleHint')}
        onMouseDown={e => e.preventDefault()}
        onClick={() => controller.pet()}
      >
        <svg className="dwp-shore-water-back" viewBox="0 0 68 28" fill="none" aria-hidden="true">
          <ellipse cx="34" cy="14" rx="23" ry="8" fill="url(#dwp-well-grad)" />
          <path d="M16 12.5Q34 8 52 12.5" stroke="var(--dwp-back-lip)" strokeWidth="1" strokeLinecap="round" />
        </svg>
        <div className="dwp-shore-clip">
          <div className="dwp-shore-body" data-react={reacting ?? undefined}>
            {sprite.blinkable ? (
              <div ref={eyeBoxRef} className="dwp-sprite-box dwp-shore-sprite-box">
                <img className="dwp-shore-sprite" src={sprite.src} alt="" draggable={false} />
                {EYE_PATCH_ENTRIES.map(([frame, src]) => (
                  <img key={frame} className="dwp-eye-patch" data-eye-frame={frame} src={src} alt="" draggable={false} aria-hidden="true" />
                ))}
              </div>
            ) : (
              <img className={sprite.custom ? 'dwp-shore-sprite dwp-shore-sprite-custom' : 'dwp-shore-sprite'} src={sprite.src} alt="" draggable={false} />
            )}
          </div>
        </div>
        <svg className="dwp-shore-water-front" viewBox="0 0 68 28" fill="none" aria-hidden="true">
          <path d="M14 12.5Q34 19 54 12.5 34 22.5 14 12.5Z" fill="var(--dwp-front-water)" />
          <path d="M17 13.2C23 16 29 17 34 17 40 17 46 16 51 13.2" stroke="var(--dwp-foam-main)" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}
