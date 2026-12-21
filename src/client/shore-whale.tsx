/** Composer-shore companion whale and airy phrase thought-bubbles rendered inside `PondOverlay`. */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { IconCheckOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locale.js'
import type { CompatibleQuickPhrases, PhrasesBridge } from './phrases-client.js'
import type { WhalePreferences } from './preferences.js'
import { createShoreWhaleController, isPointerNearSendArea } from './shore-whale-controller.js'
import type { SoundEngine } from './sound.js'
import { STICKER_WHALE_SPRITE, WHALE_GIRL_EYES, WHALE_GIRL_SPRITE } from './sprites.js'
import { createEyeBlinkController, type EyeBlinkController } from './whale-blink.js'

const MAX_COLLAPSED_BUBBLES = 5
const EYE_PATCH_ENTRIES = Object.entries(WHALE_GIRL_EYES)

interface ShoreAnchorGeometry {
  readonly whaleX: number
  readonly whaleY: number
  readonly maxBubblesWidth: number
  readonly viewportWidth: number
}

function resolveSprite(prefs: WhalePreferences): { src: string; custom: boolean; blinkable: boolean } {
  if (prefs.skin === 'sticker-whale') return { src: STICKER_WHALE_SPRITE, custom: false, blinkable: false }
  if (prefs.skin === 'custom' && prefs.customImage) return { src: prefs.customImage.dataUrl, custom: true, blinkable: false }
  return { src: WHALE_GIRL_SPRITE, custom: false, blinkable: true }
}

function measureVisibleDockTop(card: HTMLElement): number {
  const stack = card.parentElement?.parentElement ?? card.parentElement
  const dock = stack?.querySelector<HTMLElement>('[data-slot="conversation.input.dock"]')
  if (!dock) return card.getBoundingClientRect().top
  const own = dock.getBoundingClientRect()
  let minTop = own.height > 2 ? own.top : Infinity
  if (!Number.isFinite(minTop)) {
    for (const child of Array.from(dock.children)) {
      const r = child.getBoundingClientRect()
      if (r.height > 2 && r.top < minTop) minTop = r.top
    }
  }
  const cardTop = card.getBoundingClientRect().top
  return Number.isFinite(minTop) ? Math.min(cardTop, minTop) : cardTop
}

function measureShoreAnchor(card: HTMLElement | null): ShoreAnchorGeometry | null {
  if (!card || !card.isConnected) return null
  const rect = card.getBoundingClientRect()
  if (rect.width < 120 || rect.height < 24) return null
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const topEdge = measureVisibleDockTop(card)
  // Sit cleanly left of the corner waterdrop (even when expanded with an applied count badge)
  // and perch right above the composer stack's upper hairline.
  const whaleX = Math.max(44, Math.min(vw - 36, Math.round(rect.right - 74)))
  const whaleY = Math.max(54, Math.round(topEdge - 19))
  const maxBubblesWidth = Math.max(150, Math.min(540, Math.round(whaleX - Math.max(12, rect.left) - 28)))
  return { whaleX, whaleY, maxBubblesWidth, viewportWidth: vw }
}

function sameAnchor(a: ShoreAnchorGeometry | null, b: ShoreAnchorGeometry | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.whaleX === b.whaleX && a.whaleY === b.whaleY
    && a.maxBubblesWidth === b.maxBubblesWidth && a.viewportWidth === b.viewportWidth
}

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
  const [expanded, setExpanded] = useState(false)
  const [reacting, setReacting] = useState<'a' | 'b' | null>(null)
  const [anchor, setAnchor] = useState<ShoreAnchorGeometry | null>(() => measureShoreAnchor(composer.cardElement))
  const rootRef = useRef<HTMLDivElement | null>(null)
  const eyeBoxRef = useRef<HTMLDivElement | null>(null)
  const blinkRef = useRef<EyeBlinkController | null>(null)

  const enabled = phraseState.handoffEnabled
  const hasPhrases = phraseState.phrases.length > 0

  useEffect(() => {
    const syncNow = () => {
      const surfaceReady = inConversation && !(typeof document !== 'undefined' && document.hidden)
      controller.sync({ enabled, surfaceReady, hasPhrases, composer })
    }
    syncNow()
    document.addEventListener('visibilitychange', syncNow)
    return () => { document.removeEventListener('visibilitychange', syncNow) }
  }, [controller, enabled, hasPhrases, inConversation, composer])

  useEffect(() => bridge.onSummon(() => {
    setExpanded(false)
    controller.summon()
  }), [bridge, controller])

  useEffect(() => {
    if (shore.phase === 'hidden') setExpanded(false)
  }, [shore.phase])

  // Track pointer approaching the Send button on the active composer card.
  useEffect(() => {
    const card = composer.cardElement
    if (!inConversation || !enabled || !hasPhrases || !card) {
      controller.setPointerNearSend(false)
      return
    }
    const onPointerMove = (event: PointerEvent) => {
      if (!card.isConnected) {
        controller.setPointerNearSend(false)
        return
      }
      const cardRect = card.getBoundingClientRect()
      const sendBtn = card.querySelector<HTMLElement>('button[aria-busy]')
      const sendRect = sendBtn?.getBoundingClientRect() ?? null
      controller.setPointerNearSend(isPointerNearSendArea({ x: event.clientX, y: event.clientY }, cardRect, sendRect))
    }
    const onLeave = () => controller.setPointerNearSend(false)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('blur', onLeave)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('blur', onLeave)
    }
  }, [controller, composer.cardElement, enabled, hasPhrases, inConversation])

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

  // Dismiss gently on Escape when visible.
  useEffect(() => {
    if (shore.phase !== 'emerging' && shore.phase !== 'floating') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      controller.dismiss(true)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (shore.mode !== 'manual') return
      const target = event.target as HTMLElement | null
      if (!target) return
      if (rootRef.current?.contains(target)) return
      if (target.closest('[data-dsh-quick-phrases-anchor]') || target.closest('[data-composer-input]')) return
      controller.dismiss(false)
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [controller, shore.phase, shore.mode])

  const sprite = resolveSprite(prefs)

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
    ctrl.setIdle(shore.phase === 'floating')
    return () => {
      ctrl.dispose()
      if (blinkRef.current === ctrl) blinkRef.current = null
    }
  }, [sprite.blinkable, shore.phase === 'hidden'])

  useEffect(() => {
    blinkRef.current?.setIdle(shore.phase === 'floating')
  }, [shore.phase])

  useEffect(() => {
    if (shore.reactTick === 0) return
    setReacting(shore.reactTick % 2 === 1 ? 'a' : 'b')
    if (shore.lastAction === 'added') blinkRef.current?.maybeHappy('brief')
    const timer = setTimeout(() => setReacting(null), 340)
    return () => clearTimeout(timer)
  }, [shore.reactTick, shore.lastAction])

  if (shore.phase === 'hidden' || !anchor || !enabled || !hasPhrases) return null

  const appliedSet = new Set(composer.appliedIds)
  const visiblePhrases = expanded || phraseState.phrases.length <= MAX_COLLAPSED_BUBBLES
    ? phraseState.phrases
    : phraseState.phrases.slice(0, MAX_COLLAPSED_BUBBLES)
  const overflowCount = phraseState.phrases.length - visiblePhrases.length

  const onPhraseClick = (phraseId: string) => {
    const outcome = service.togglePhrase(phraseId)
    controller.recordToggle(outcome, composer.draftRev + 1)
  }

  return (
    <div
      ref={rootRef}
      className="dwp-shore"
      data-dsh-whale-shore=""
      data-phase={shore.phase}
      data-mode={shore.mode ?? undefined}
      style={{ left: `${anchor.whaleX}px`, top: `${anchor.whaleY}px` }}
      onPointerEnter={() => controller.setInteractiveHover(true)}
      onPointerLeave={() => controller.setInteractiveHover(false)}
      onContextMenu={(event) => {
        event.preventDefault()
        controller.dismiss(true)
      }}
    >
      {shore.rippleKind && (
        <div key={shore.rippleTick} className="dwp-shore-ripple" data-kind={shore.rippleKind} aria-hidden="true">
          <span className="dwp-shore-ring" />
        </div>
      )}

      <div
        className="dwp-shore-bubbles"
        role="group"
        aria-label={t('shoreAriaLabel')}
        style={{ maxWidth: `${anchor.maxBubblesWidth}px` }}
      >
        <button
          type="button"
          className="dwp-shore-pill dwp-shore-manage"
          aria-label={t('shoreManagePhrases')}
          title={t('shoreManagePhrases')}
          onMouseDown={e => e.preventDefault()}
          onClick={() => service.openManager({ start: 'list' })}
        >
          <IconPlusOutlineRegular size={11} aria-hidden="true" />
        </button>
        {overflowCount > 0 && (
          <button
            type="button"
            className="dwp-shore-pill dwp-shore-more"
            aria-label={t('shoreMorePhrases')}
            onMouseDown={e => e.preventDefault()}
            onClick={() => setExpanded(true)}
          >
            +{overflowCount}
          </button>
        )}
        {visiblePhrases.map((phrase, idx) => {
          const isApplied = appliedSet.has(phrase.id)
          return (
            <button
              key={phrase.id}
              type="button"
              className="dwp-shore-pill"
              data-shore-phrase={phrase.id}
              data-applied={isApplied || undefined}
              aria-pressed={isApplied}
              title={phrase.text}
              style={{ ['--dwp-stagger' as string]: `${Math.min(idx, 6) * 28}ms` }}
              onMouseDown={e => e.preventDefault()}
              onClick={() => onPhraseClick(phrase.id)}
            >
              {isApplied && <IconCheckOutlineRegular size={11} aria-hidden="true" />}
              <span className="dwp-shore-pill-label">{phrase.displayLabel}</span>
            </button>
          )
        })}
      </div>

      <span className="dwp-shore-dots" aria-hidden="true">
        <span className="dwp-shore-dot-lg" />
        <span className="dwp-shore-dot-sm" />
      </span>

      <button
        type="button"
        className="dwp-shore-avatar"
        aria-label={t('shoreWhaleAria')}
        title={t('shoreWhaleHint')}
        onMouseDown={e => e.preventDefault()}
        onClick={() => {
          sound.play('pet', prefs.soundEnabled)
          blinkRef.current?.maybeHappy('brief')
          setReacting(cur => (cur === 'a' ? 'b' : 'a'))
        }}
      >
        <svg className="dwp-shore-water-back" viewBox="0 0 68 28" fill="none" aria-hidden="true">
          <ellipse cx="34" cy="14" rx="23" ry="8" fill="url(#dwp-well-grad)" />
          <path d="M16 12.5Q34 8 52 12.5" stroke="var(--dwp-back-lip)" strokeWidth="1" strokeLinecap="round" />
        </svg>
        <div className="dwp-shore-clip">
          <div className="dwp-shore-body" data-react={reacting ?? undefined}>
            {sprite.blinkable ? (
              <div ref={eyeBoxRef} className="dwp-shore-sprite-box">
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
