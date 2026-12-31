/** `shell.overlay` water surface: ripples, upright micro-badges, breaching whales, peek bubble, drag, and buoy. */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ActivityItem, HubBridge } from './hub-client.js'
import type { NS } from './locale.js'
import { PhraseThoughtBubbles } from './phrase-bubbles.js'
import type { CompatibleQuickPhrases, PhrasesBridge } from './phrases-client.js'
import {
  buoyPosition, collectObservableLayoutBoxes, dragBounds, findMainChatAsideSlot, findMainComposerSlot,
  findReturnTarget, isAllowedRestPoint, isRightbarFullscreen, measurePondGeometry, sameGeometry,
  type Point, type PondGeometry,
} from './pond-layout.js'
import type { PondStateStore } from './pond-storage.js'
import type { PreferencesStore, WhalePreferences } from './preferences.js'
import type { SoundEngine } from './sound.js'
import { EYE_PATCH_ENTRIES, resolveWhaleSprite } from './sprites.js'
import { OVERLAY_STYLES } from './styles.js'
import { createEyeBlinkController, type EyeBlinkController } from './whale-blink.js'
import {
  createWhaleLifecycle,
  type PondRipple,
  type RequestWhaleEntity,
  type RippleKind,
  type VisitorInteractionKind,
  type VisitorSignal,
  type VisitorWhaleEntity,
  type WhaleEntity,
  type WhaleLifecycleController,
  type WhalePhase,
} from './whale-lifecycle.js'
import {
  createDragMotion, projectedRestPoint, releaseDragMotion, startSwimBack, stepWhaleMotion, updateDragTarget,
  type MotionPhase, type WhaleMotionState,
} from './whale-motion.js'

const noSubscription = () => () => {}
const NO_PHRASES_CONN = { status: 'missing' as const, service: null }
const DRAG_THRESHOLD_PX = 6
const LEFT_PET_DELAY_MS = 210
const HOVER_HINT_DELAY_MS = 2000
const HOVER_STILL_PX = 3
const HEART_PATH = 'M0 3.2C-.4 2.7-5.2-.3-5.2-3.1-5.2-4.9-3.8-6.1-2.2-6.1-1.1-6.1-.3-5.5 0-4.7.3-5.5 1.1-6.1 2.2-6.1 3.8-6.1 5.2-4.9 5.2-3.1 5.2-.3.4 2.7 0 3.2Z'
const raf = (fn: FrameRequestCallback): number =>
  typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
    ? window.requestAnimationFrame(fn)
    : (setTimeout(() => fn(performance.now()), 16) as unknown as number)
const caf = (id: number): void => {
  if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(id)
  else clearTimeout(id as unknown as ReturnType<typeof setTimeout>)
}

const selectMainSessionId = (state: SessionListState): string | undefined =>
  Object.values(state.byId).find(s => (s.retainedBy.mainView ?? 0) > 0)?.id

function StarSparkle({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M6 .8 7.3 4.7 11.2 6 7.3 7.3 6 11.2 4.7 7.3 .8 6 4.7 4.7Z" fill="#f0b429" stroke="#fff" strokeWidth=".9" strokeLinejoin="round" />
    </svg>
  )
}

function HeartSparkle({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="-6.5 -7.5 13 12" fill="none" aria-hidden="true">
      <path d={HEART_PATH} fill="#fb7185" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  )
}

const SIDE_DROPS = <><span className="dwp-drop dwp-drop-1" /><span className="dwp-drop dwp-drop-2" /></>

/** Rings lie on the water and pass behind the whale. */
const RIPPLE_RINGS: Record<RippleKind, ReactNode> = {
  emerge: <span className="dwp-ring dwp-ring-emerge" />,
  hover: <span className="dwp-ring dwp-ring-hover" />,
  tap: <span className="dwp-ring dwp-ring-tap" />,
  pet: <span className="dwp-ring dwp-ring-pet" />,
  pat: <><span className="dwp-ring dwp-ring-pat-a" /><span className="dwp-ring dwp-ring-pat-b" /></>,
  dive: <><span className="dwp-ring dwp-ring-dive-a" /><span className="dwp-ring dwp-ring-dive-b" /></>,
  'happy-dive': <><span className="dwp-ring dwp-ring-happy-outer" /><span className="dwp-ring dwp-ring-happy-inner" /></>,
  wake: <span className="dwp-ring dwp-ring-wake" />,
  'inbox-zero': <><span className="dwp-ring dwp-ring-iz-outer" /><span className="dwp-ring dwp-ring-iz-inner" /></>,
}

/** Drops, hearts, and stars fly off the surface in front of the whale. */
const RIPPLE_SPLASHES: Partial<Record<RippleKind, ReactNode>> = {
  emerge: SIDE_DROPS,
  pat: SIDE_DROPS,
  'happy-dive': <>
    <HeartSparkle className="dwp-happy-heart dwp-happy-heart-1" />
    <HeartSparkle className="dwp-happy-heart dwp-happy-heart-2" />
    <StarSparkle className="dwp-iz-star dwp-iz-star-3" />
    {SIDE_DROPS}
  </>,
  'inbox-zero': <>
    <StarSparkle className="dwp-iz-star dwp-iz-star-1" />
    <StarSparkle className="dwp-iz-star dwp-iz-star-2" />
    <StarSparkle className="dwp-iz-star dwp-iz-star-3" />
  </>,
}

function WaterRippleLayer({ ripples }: { readonly ripples: readonly PondRipple[] }) {
  if (ripples.length === 0) return null
  return (
    <div aria-hidden="true">
      {ripples.map(r => (
        <div key={r.id} className="dwp-ripple-anchor" style={{ left: `${r.x}px`, top: `${r.y}px` }} data-ripple-kind={r.kind}>
          {RIPPLE_RINGS[r.kind]}
        </div>
      ))}
    </div>
  )
}

function WaterSplashLayer({ ripples }: { readonly ripples: readonly PondRipple[] }) {
  const splashes = ripples.filter(r => RIPPLE_SPLASHES[r.kind])
  if (splashes.length === 0) return null
  return (
    <div className="dwp-splash-layer" aria-hidden="true">
      {splashes.map(r => (
        <div key={r.id} className="dwp-ripple-anchor" style={{ left: `${r.x}px`, top: `${r.y}px` }} data-splash-kind={r.kind}>
          {RIPPLE_SPLASHES[r.kind]}
        </div>
      ))}
    </div>
  )
}

function VisitorInteractionOverlay({ whale, facing, burst }: {
  readonly whale: VisitorWhaleEntity
  readonly facing: 'left' | 'right'
  readonly burst: { readonly tick: number; readonly kind: VisitorInteractionKind } | null
}) {
  if (whale.phase === 'feedback-petted') {
    return (
      <div className="dwp-overlay-slot" aria-hidden="true">
        <svg className="dwp-badge-svg" viewBox="0 0 78 74" fill="none">
          <g transform="translate(18 16)"><g className="dwp-exit-heart-l">
            <path d={HEART_PATH} fill="#fb7185" stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" />
          </g></g>
          <g transform="translate(61 18)"><g className="dwp-exit-heart-r">
            <g transform="scale(0.84)"><path d={HEART_PATH} fill="#f472b6" stroke="#fff" strokeWidth="1.35" strokeLinejoin="round" /></g>
          </g></g>
          <g transform="translate(30 9)"><g className="dwp-spark-pop">
            <path d="M0 -6.4 1.7 -1.7 6.4 0 1.7 1.7 0 6.4 -1.7 1.7 -6.4 0 -1.7 -1.7Z" fill="#f0b429" stroke="#fff" strokeWidth="1.15" strokeLinejoin="round" />
          </g></g>
          <g transform="translate(52 10)"><g className="dwp-spark-pop">
            <path d="M0 -4.8 1.3 -1.3 4.8 0 1.3 1.3 0 4.8 -1.3 1.3 -4.8 0 -1.3 -1.3Z" fill="#5da9ff" stroke="#fff" strokeWidth="1.05" strokeLinejoin="round" />
          </g></g>
          <g className="dwp-spark-pop" stroke="#5da9ff" strokeWidth="2" strokeLinecap="round">
            <path d="M35 8 33 1M40 7 41 0M45 9 48 3" />
          </g>
        </svg>
      </div>
    )
  }
  if (whale.phase === 'diving' || whale.phase === 'feedback-external' || !burst) return null
  if (burst.kind === 'pat') {
    return (
      <div key={burst.tick} className="dwp-overlay-slot" data-burst-kind="pat" aria-hidden="true">
        <svg className="dwp-badge-svg" viewBox="0 0 78 74" fill="none">
          <g className="dwp-pat-splash" stroke="#38bdf8" strokeWidth="2.1" strokeLinecap="round">
            <path d="M27 12 22 4M39 9 39 1M51 12 56 4" />
          </g>
          <g transform="translate(17 20)"><g className="dwp-pat-drop-l">
            <circle cx="0" cy="0" r="3.4" fill="#38bdf8" stroke="#fff" strokeWidth="1.15" />
          </g></g>
          <g transform="translate(61 19)"><g className="dwp-pat-drop-r">
            <circle cx="0" cy="0" r="3" fill="#4D6BFE" stroke="#fff" strokeWidth="1.1" />
          </g></g>
          <g transform="translate(26 11)"><g className="dwp-spark-pop">
            <path d="M0 -5.4 1.4 -1.4 5.4 0 1.4 1.4 0 5.4 -1.4 1.4 -5.4 0 -1.4 -1.4Z" fill="#f0b429" stroke="#fff" strokeWidth="1.1" strokeLinejoin="round" />
          </g></g>
          <g transform="translate(55 12)"><g className="dwp-spark-pop">
            <path d="M0 -4.2 1.1 -1.1 4.2 0 1.1 1.1 0 4.2 -1.1 1.1 -4.2 0 -1.1 -1.1Z" fill="#38bdf8" stroke="#fff" strokeWidth="1.05" strokeLinejoin="round" />
          </g></g>
        </svg>
      </div>
    )
  }
  const mainX = facing === 'left' ? 18 : 60
  const subX = facing === 'left' ? 58 : 20
  return (
    <div key={burst.tick} className="dwp-overlay-slot" data-burst-kind="pet" aria-hidden="true">
      <svg className="dwp-badge-svg" viewBox="0 0 78 74" fill="none">
        <g transform={`translate(${mainX} 17)`}><g className="dwp-pet-heart-main">
          <path d={HEART_PATH} fill="#fb7185" stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" />
        </g></g>
        <g transform={`translate(${subX} 21)`}><g className="dwp-pet-heart-sub">
          <g transform="scale(0.68)"><path d={HEART_PATH} fill="#fda4af" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" /></g>
        </g></g>
        {(whale.petCount + whale.patCount) >= 2 && (
          <g transform="translate(39 10)"><g className="dwp-spark-pop">
            <path d="M0 -4.6 1.2 -1.2 4.6 0 1.2 1.2 0 4.6 -1.2 1.2 -4.6 0 -1.2 -1.2Z" fill="#f0b429" stroke="#fff" strokeWidth="1.1" strokeLinejoin="round" />
          </g></g>
        )}
      </svg>
    </div>
  )
}

function WhaleBadgeOverlay({ item, phase, facing }: { readonly item: ActivityItem; readonly phase: WhalePhase; readonly facing: 'left' | 'right' }) {
  if (phase === 'diving' || phase === 'feedback-external') return null
  const badgeX = facing === 'left' ? 12 : 66
  if (phase === 'feedback-ok') {
    return (
      <div className="dwp-overlay-slot" aria-hidden="true">
        <svg className="dwp-badge-svg" viewBox="0 0 78 74" fill="none">
          <g transform="translate(15 11)"><g className="dwp-spark-pop"><path d="M0 -7 1.9 -1.9 7 0 1.9 1.9 0 7 -1.9 1.9 -7 0 -1.9 -1.9Z" fill="#f0b429" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" /></g></g>
          <g transform="translate(62 14)"><g className="dwp-spark-pop"><path d="M0 -5.2 1.4 -1.4 5.2 0 1.4 1.4 0 5.2 -1.4 1.4 -5.2 0 -1.4 -1.4Z" fill="#5da9ff" stroke="#fff" strokeWidth="1.1" strokeLinejoin="round" /></g></g>
          <g className="dwp-spark-pop" stroke="#5da9ff" strokeWidth="2" strokeLinecap="round"><path d="M35 8 33 1M40 7 41 0M45 9 48 3" /></g>
        </svg>
      </div>
    )
  }
  if (phase === 'feedback-reject') {
    return (
      <div className="dwp-overlay-slot" aria-hidden="true">
        <svg className="dwp-badge-svg" viewBox="0 0 78 74" fill="none">
          <g transform={`translate(${badgeX} 18)`}><g className="dwp-bubble-rise">
            <circle cx="0" cy="0" r="4.5" fill="rgba(255,255,255,.82)" stroke="#5b78c7" strokeWidth="1.4" />
            <circle cx="7" cy="-8" r="3" fill="rgba(255,255,255,.82)" stroke="#5b78c7" strokeWidth="1.2" />
            <circle cx="-5" cy="-11" r="2.2" fill="rgba(255,255,255,.82)" stroke="#5b78c7" strokeWidth="1.1" />
          </g></g>
        </svg>
      </div>
    )
  }
  const isQuestion = item.tone === 'brand' && item.ariaHasPopup === 'dialog'
  return (
    <div className="dwp-overlay-slot dwp-badge-idle" aria-hidden="true">
      <svg className="dwp-badge-svg" viewBox="0 0 78 74" fill="none">
        <g transform={`translate(${badgeX} 14)`}><g className="dwp-badge-bob">
          <circle cx="0" cy="0" r="9.5" fill={isQuestion ? '#4D6BFE' : '#E08B22'} stroke="#fff" strokeWidth="2.2" />
          {isQuestion
            ? <><path d="M-2.2 -2.2C-2.2 -3.9 -1.1 -4.9 .3 -4.9 1.8 -4.9 2.8 -3.9 2.8 -2.6 2.8 -1.4 2 -.8 1 -.1 .3 .4 0 .9 0 1.7" stroke="#fff" strokeWidth="1.85" strokeLinecap="round" fill="none" /><circle cx=".1" cy="4.3" r="1.1" fill="#fff" /></>
            : <><path d="M0 -4.6V1.2" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" /><circle cx="0" cy="4.3" r="1.15" fill="#fff" /></>}
        </g></g>
      </svg>
    </div>
  )
}

interface WhalePopupArgs<T extends WhaleEntity = WhaleEntity> {
  readonly whale: T
  readonly scale: number
  readonly headRise: number
  readonly bubbleStyle: CSSProperties
  readonly active: boolean
  readonly viewport: { readonly width: number; readonly height: number }
  readonly phrasesService: CompatibleQuickPhrases | null
  readonly lifecycle: WhaleLifecycleController
  readonly t: PropsLocale<typeof NS>['t']
}

/** Extensible registry of what pops out above/below a whale by `whale.kind`. */
const WHALE_POPUPS: {
  readonly [K in WhaleEntity['kind']]: (args: WhalePopupArgs<Extract<WhaleEntity, { readonly kind: K }>>) => ReactNode
} = {
  request({ whale, headRise, bubbleStyle, t }) {
    const reqItem = whale.row.item
    const subtitle = [reqItem.subtitle, reqItem.meta || (!reqItem.ariaHasPopup ? t('openSessionHint') : '')].filter(Boolean).join(' · ')
    return (
      <div className="dwp-popup dwp-peek" data-below={whale.slot.y < 148 + Math.max(0, headRise) || undefined} style={bubbleStyle} aria-hidden="true">
        <div className="dwp-peek-row">
          <span className="dwp-peek-kind" data-tone={reqItem.tone === 'brand' ? 'brand' : undefined}>{reqItem.kindLabel}</span>
          <bdi className="dwp-peek-title">{reqItem.title || t('pendingFallback')}</bdi>
        </div>
        {subtitle && <div className="dwp-peek-sub">{subtitle}</div>}
        <span className="dwp-peek-dots"><span className="dwp-peek-dot-lg" /><span className="dwp-peek-dot-sm" /></span>
      </div>
    )
  },
  visitor({ whale, scale, headRise, bubbleStyle, active, viewport, phrasesService, lifecycle, t }) {
    if (phrasesService) {
      return (
        <PhraseThoughtBubbles
          service={phrasesService}
          active={active}
          slot={whale.slot}
          scale={scale}
          viewport={viewport}
          onApplied={() => lifecycle.tapWhale(whale.key)}
          t={t}
        />
      )
    }
    return (
      <div className="dwp-popup dwp-visitor-tip" role="tooltip" data-below={whale.slot.y < 120 + Math.max(0, headRise) || undefined} style={bubbleStyle}>
        {t('visitorHoverHint')}
      </div>
    )
  },
}

const renderWhalePopup = (args: WhalePopupArgs): ReactNode =>
  WHALE_POPUPS[args.whale.kind](args as never)

function WhaleAvatar({ whale, prefs, geom, lifecycle, phrasesService, t, onActivate, onRefreshGeom, registerButton, registerSettler }: {
  readonly whale: WhaleEntity
  readonly prefs: WhalePreferences
  readonly geom: PondGeometry
  readonly lifecycle: WhaleLifecycleController
  readonly phrasesService: CompatibleQuickPhrases | null
  readonly t: PropsLocale<typeof NS>['t']
  readonly onActivate: (whale: RequestWhaleEntity, button: HTMLButtonElement, event: MouseEvent, fromKeyboard: boolean) => void
  readonly onRefreshGeom: () => PondGeometry
  readonly registerButton: (key: string, el: HTMLButtonElement | null) => void
  readonly registerSettler: (key: string, fn: (() => void) | null) => void
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [showIdleHint, setShowIdleHint] = useState(false)
  const [motion, setMotion] = useState<'idle' | MotionPhase>('idle')
  const [swimFacing, setSwimFacing] = useState<'left' | 'right' | null>(null)
  const [tapping, setTapping] = useState(false)
  const [reactAnim, setReactAnim] = useState<'pet-a' | 'pet-b' | 'pat-a' | 'pat-b' | null>(null)
  const [burst, setBurst] = useState<{ readonly tick: number; readonly kind: VisitorInteractionKind } | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const eyeBoxRef = useRef<HTMLDivElement | null>(null)
  const blinkRef = useRef<EyeBlinkController | null>(null)
  const geomRef = useRef(geom)
  geomRef.current = geom
  const zoneRef = useRef(prefs.zone)
  zoneRef.current = prefs.zone
  const overrideRef = useRef(prefs.dragOverridesZone)
  overrideRef.current = prefs.dragOverridesZone
  const slotRef = useRef(whale.slot)
  slotRef.current = whale.slot
  const motionRef = useRef<'idle' | MotionPhase>('idle')
  const dragRef = useRef<{
    id: number; sx: number; sy: number; ox: number; oy: number
    moved: boolean; reduced: boolean; lastX: number; lastY: number
  } | null>(null)
  const physRef = useRef<{ raf: number; state: WhaleMotionState } | null>(null)
  const pausedPosRef = useRef<Point | null>(null)
  const releasePointerRef = useRef<Point | null>(null)
  const skipClick = useRef(false)
  const keyboard = useRef(false)
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const petTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const idleHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverStillRef = useRef<Point | null>(null)
  const actedDuringHoverRef = useRef(false)
  const idleHintVisibleRef = useRef(false)
  idleHintVisibleRef.current = showIdleHint

  const clearPendingLeftPet = () => {
    if (petTimerRef.current !== null) { clearTimeout(petTimerRef.current); petTimerRef.current = null }
  }
  const clearIdleHintTimer = () => {
    if (idleHintTimerRef.current !== null) { clearTimeout(idleHintTimerRef.current); idleHintTimerRef.current = null }
  }
  const isVisitor = whale.kind === 'visitor'
  const hasIdleHint = isVisitor && !phrasesService
  const armIdleHint = () => {
    if (!hasIdleHint || actedDuringHoverRef.current || motionRef.current !== 'idle') return
    if (whale.phase === 'diving' || whale.phase.startsWith('feedback-')) return
    clearIdleHintTimer()
    idleHintTimerRef.current = setTimeout(() => {
      idleHintTimerRef.current = null
      if (!actedDuringHoverRef.current && motionRef.current === 'idle') setShowIdleHint(true)
    }, HOVER_HINT_DELAY_MS)
  }
  const markHoverActed = () => {
    actedDuringHoverRef.current = true
    clearIdleHintTimer()
    if (idleHintVisibleRef.current) setShowIdleHint(false)
  }
  const triggerTapSquish = () => {
    setTapping(true)
    if (tapTimerRef.current !== null) clearTimeout(tapTimerRef.current)
    tapTimerRef.current = setTimeout(() => { tapTimerRef.current = null; setTapping(false) }, 170)
  }

  const clearMotionDom = () => {
    const el = wrapRef.current
    if (!el) return
    el.style.removeProperty('transform')
    el.style.removeProperty('--dwp-drag-lift')
    el.style.removeProperty('--dwp-drag-rot')
    el.style.removeProperty('--dwp-drag-sx')
    el.style.removeProperty('--dwp-drag-sy')
  }

  const applyMotionDom = (state: WhaleMotionState) => {
    const el = wrapRef.current
    if (!el) return
    const ox = state.x - slotRef.current.x
    const oy = state.y - slotRef.current.y
    el.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 0)`
    el.style.setProperty('--dwp-drag-lift', `${state.lift.toFixed(2)}px`)
    el.style.setProperty('--dwp-drag-rot', `${state.rot.toFixed(2)}deg`)
    el.style.setProperty('--dwp-drag-sx', state.sx.toFixed(4))
    el.style.setProperty('--dwp-drag-sy', state.sy.toFixed(4))
  }

  const stopLoop = () => {
    const p = physRef.current
    if (p) { caf(p.raf); physRef.current = null }
  }

  const stopMotion = () => {
    stopLoop()
    pausedPosRef.current = null
    clearMotionDom()
    motionRef.current = 'idle'
  }

  const clearStaleHover = (pt: Point, refPt: Point | null = releasePointerRef.current) => {
    releasePointerRef.current = null
    if (refPt && Math.hypot(refPt.x - pt.x, refPt.y - pt.y) > 48) setHovered(false)
  }

  const settleAt = (pt: Point, g: PondGeometry, emitWake: boolean) => {
    stopLoop()
    pausedPosRef.current = null
    clearStaleHover(pt)
    const el = wrapRef.current
    if (el) {
      el.style.transition = 'none'
      el.style.left = `${Math.round(pt.x)}px`
      el.style.top = `${Math.round(pt.y)}px`
      clearMotionDom()
      raf(() => {
        if (wrapRef.current === el) el.style.removeProperty('transition')
      })
    }
    motionRef.current = 'idle'
    setMotion('idle')
    setSwimFacing(null)
    lifecycle.moveWhale(whale.key, pt, g, emitWake, overrideRef.current)
  }

  const runLoop = (state: WhaleMotionState) => {
    stopLoop()
    const holder = { raf: 0, state }
    physRef.current = holder
    const tick = (ts: number) => {
      if (physRef.current !== holder) return
      const g = geomRef.current
      const occupied = lifecycle.occupiedAnchors(whale.key)
      const res = stepWhaleMotion(state, ts, g, occupied, zoneRef.current, overrideRef.current)
      if (res.done) {
        settleAt(res.finalPoint ?? { x: state.x, y: state.y }, g, res.emitWake)
        return
      }
      applyMotionDom(state)
      if (res.emitWake) lifecycle.emitWake({ x: state.x, y: state.y })
      if (res.phaseChanged) {
        motionRef.current = state.phase
        setMotion(state.phase)
      }
      if (res.facingChanged) setSwimFacing(state.facing)
      holder.raf = raf(tick)
    }
    holder.raf = raf(tick)
  }

  const settlePendingRef = useRef<() => void>(() => {})
  settlePendingRef.current = () => {
    const g = geomRef.current
    const active = physRef.current?.state
    const d = dragRef.current
    const pt = active ? projectedRestPoint(active, g) : d?.moved && d.reduced ? { x: d.lastX, y: d.lastY } : pausedPosRef.current
    if (!pt) return
    const occupied = lifecycle.occupiedAnchors(whale.key)
    const zone = zoneRef.current
    const override = overrideRef.current
    const target = isAllowedRestPoint(pt, g, occupied, zone, override) ? pt : findReturnTarget(pt, g, occupied, zone, override)
    lifecycle.moveWhale(whale.key, target, g, false, override)
  }

  useEffect(() => {
    registerSettler(whale.key, () => settlePendingRef.current())
    return () => {
      registerSettler(whale.key, null)
      settlePendingRef.current()
      stopMotion()
      clearPendingLeftPet()
      clearIdleHintTimer()
      if (tapTimerRef.current !== null) { clearTimeout(tapTimerRef.current); tapTimerRef.current = null }
    }
  }, [registerSettler, whale.key])
  useEffect(() => {
    if (whale.phase === 'active' || whale.phase === 'diving' || whale.phase.startsWith('feedback-')) {
      stopMotion()
      clearPendingLeftPet()
      clearIdleHintTimer()
      setShowIdleHint(false)
      dragRef.current = null
      setMotion('idle')
      setSwimFacing(null)
    }
  }, [whale.phase])

  useEffect(() => {
    if (whale.tapTick === 0) return
    triggerTapSquish()
  }, [whale.tapTick])

  const sprite = resolveWhaleSprite(prefs)

  useEffect(() => {
    if (!sprite.blinkable) return
    const ctrl = createEyeBlinkController({
      onChange(eye) {
        const el = eyeBoxRef.current
        if (!el) return
        if (eye === 'open') el.removeAttribute('data-eye')
        else el.setAttribute('data-eye', eye)
      },
    })
    blinkRef.current = ctrl
    const onVisibility = () => ctrl.refreshVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      ctrl.dispose()
      if (blinkRef.current === ctrl) blinkRef.current = null
    }
  }, [sprite.blinkable])

  useEffect(() => {
    const ctrl = blinkRef.current
    if (!ctrl) return
    if (whale.phase === 'floating' || whale.phase === 'active') {
      ctrl.setIdle(true)
    } else if (whale.phase === 'feedback-ok' || whale.phase === 'feedback-petted') {
      ctrl.setIdle(false)
      ctrl.maybeHappy('exit')
    } else {
      ctrl.setIdle(false)
    }
  }, [sprite.blinkable, whale.phase])

  const interactionTick = whale.kind !== 'request' ? whale.interactionTick : 0
  const lastInteraction = whale.kind !== 'request' ? whale.lastInteraction : null
  useEffect(() => {
    if (interactionTick === 0 || !lastInteraction) return
    const variant = interactionTick % 2 === 1 ? 'a' : 'b'
    setReactAnim(`${lastInteraction}-${variant}`)
    setBurst({ tick: interactionTick, kind: lastInteraction })
    blinkRef.current?.maybeHappy('brief')
    const animTimer = setTimeout(() => setReactAnim(null), lastInteraction === 'pat' ? 430 : 390)
    const burstTimer = setTimeout(() => setBurst(cur => (cur?.tick === interactionTick ? null : cur)), 720)
    return () => { clearTimeout(animTimer); clearTimeout(burstTimer) }
  }, [interactionTick, lastInteraction])

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
    }

    const g = onRefreshGeom()
    geomRef.current = g
    const occupied = lifecycle.occupiedAnchors(whale.key)
    const zone = zoneRef.current
    const override = overrideRef.current
    const releasePt = { x: e.clientX, y: e.clientY }

    if (!d.moved) {
      const paused = pausedPosRef.current
      if (!paused) return
      pausedPosRef.current = null
      if (isAllowedRestPoint(paused, g, occupied, zone, override)) {
        settleAt(paused, g, false)
      } else if (d.reduced) {
        const target = findReturnTarget(paused, g, occupied, zone, override)
        clearStaleHover(target, releasePt)
        clearMotionDom()
        motionRef.current = 'idle'
        setMotion('idle')
        setSwimFacing(null)
        lifecycle.moveWhale(whale.key, target, g, false, override)
      } else {
        releasePointerRef.current = releasePt
        const state = createDragMotion(paused, paused, performance.now())
        startSwimBack(state, g, occupied, zone, override)
        motionRef.current = 'swimming'
        setMotion('swimming')
        setSwimFacing(state.facing)
        runLoop(state)
      }
      return
    }

    skipClick.current = true
    if (d.reduced) {
      const pt = { x: d.lastX, y: d.lastY }
      if (isAllowedRestPoint(pt, g, occupied, zone, override)) {
        settleAt(pt, g, false)
      } else {
        // In reduced-motion mode, slide cleanly from the release point to the safe spot via CSS transition.
        const el = wrapRef.current
        if (el) {
          el.style.transition = 'none'
          el.style.left = `${Math.round(pt.x)}px`
          el.style.top = `${Math.round(pt.y)}px`
          clearMotionDom()
          void el.offsetWidth
          el.style.removeProperty('transition')
        }
        const target = findReturnTarget(pt, g, occupied, zone, override)
        clearStaleHover(target, releasePt)
        motionRef.current = 'idle'
        setMotion('idle')
        setSwimFacing(null)
        lifecycle.moveWhale(whale.key, target, g, false, override)
      }
      return
    }

    const active = physRef.current
    if (!active) return
    releasePointerRef.current = releasePt
    if (cancelled) {
      const pt = { x: active.state.x, y: active.state.y }
      if (isAllowedRestPoint(pt, g, occupied, zone, override)) {
        settleAt(pt, g, false)
      } else {
        startSwimBack(active.state, g, occupied, zone, override)
        motionRef.current = 'swimming'
        setMotion('swimming')
        setSwimFacing(active.state.facing)
      }
      return
    }

    const res = releaseDragMotion(active.state, g, occupied, performance.now(), zone, override)
    if (res.phaseChanged) {
      motionRef.current = active.state.phase
      setMotion(active.state.phase)
    }
    if (res.facingChanged) setSwimFacing(active.state.facing)
  }

  const facing = swimFacing ?? whale.slot.facing
  const visitorInteracted = isVisitor && (whale.petCount + whale.patCount) > 0
  const reqItem = whale.kind === 'request' ? whale.row.item : null
  const peekShift = Math.max(0, 140 - whale.slot.x) - Math.max(0, (whale.slot.x + 140) - geom.width)
  const scale = whale.scale * (prefs.sizePercent / 100)
  const scaleDelta = scale - 1
  const headRise = Math.round(scaleDelta * 56)
  const footDrop = Math.round(scaleDelta * 18)
  const sideExpand = Math.round(scaleDelta * 33)
  const bubbleStyle: CSSProperties = {
    ['--dwp-peek-shift' as string]: `${Math.round(peekShift)}px`,
    ...(headRise ? { ['--dwp-head-rise' as string]: `${headRise}px` } : {}),
    ...(footDrop ? { ['--dwp-foot-drop' as string]: `${footDrop}px` } : {}),
  }
  const dismissStyle = headRise || sideExpand
    ? { ['--dwp-head-rise' as string]: `${headRise}px`, ['--dwp-side-expand' as string]: `${sideExpand}px` }
    : undefined
  const ariaLabel = reqItem
    ? [`${reqItem.kindLabel}: ${reqItem.title || t('pendingFallback')}`, reqItem.subtitle ? `${t('fromSession')} ${reqItem.subtitle}` : ''].filter(Boolean).join(', ')
    : phrasesService ? t('shoreWhaleAria') : t('visitorAriaLabel')

  return (
    <div
      ref={wrapRef}
      className="dwp-whale"
      data-whale-key={whale.key}
      data-whale-kind={whale.kind}
      data-phase={whale.phase}
      data-facing={facing}
      data-petted={visitorInteracted || undefined}
      data-pet-count={isVisitor ? whale.petCount : undefined}
      data-pat-count={isVisitor ? whale.patCount : undefined}
      data-petted-exit={(isVisitor && whale.pettedOnExit) || undefined}
      data-idle-hint={(hasIdleHint && showIdleHint) || undefined}
      data-hovered={hovered || undefined}
      data-focused={focused || undefined}
      data-dragging={motion === 'dragging' || undefined}
      data-coasting={motion === 'coasting' || undefined}
      data-swimming={motion === 'swimming' || undefined}
      style={{ left: `${whale.slot.x}px`, top: `${whale.slot.y}px` }}
      onPointerEnter={(e) => {
        releasePointerRef.current = null
        setHovered(true)
        if (motionRef.current === 'idle') lifecycle.hoverWhale(whale.key)
        if (hasIdleHint) {
          actedDuringHoverRef.current = false
          hoverStillRef.current = { x: e.clientX, y: e.clientY }
          armIdleHint()
        }
      }}
      onPointerMove={(e) => {
        if (!hasIdleHint || actedDuringHoverRef.current || idleHintVisibleRef.current || motionRef.current !== 'idle') return
        const prev = hoverStillRef.current
        if (!prev || Math.hypot(e.clientX - prev.x, e.clientY - prev.y) >= HOVER_STILL_PX) {
          hoverStillRef.current = { x: e.clientX, y: e.clientY }
          armIdleHint()
        }
      }}
      onPointerLeave={() => {
        releasePointerRef.current = null
        setHovered(false)
        clearIdleHintTimer()
        hoverStillRef.current = null
        actedDuringHoverRef.current = false
        setShowIdleHint(false)
      }}
      onFocus={() => {
        setFocused(true)
        if (hasIdleHint) {
          actedDuringHoverRef.current = false
          armIdleHint()
        }
      }}
      onBlur={(e) => {
        if (wrapRef.current?.contains(e.relatedTarget as Node | null)) return
        setFocused(false)
        clearIdleHintTimer()
        setShowIdleHint(false)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        if (isVisitor) {
          if (motionRef.current !== 'idle') return
          markHoverActed()
          clearPendingLeftPet()
        }
        lifecycle.dismissWhale(whale.key)
      }}
    >
      <button
        ref={el => registerButton(whale.key, el)}
        type="button"
        className="dwp-btn"
        style={scale !== 1 ? { ['--dwp-scale' as string]: String(scale) } : undefined}
        aria-label={ariaLabel}
        aria-haspopup={reqItem?.ariaHasPopup}
        aria-expanded={reqItem?.ariaHasPopup ? reqItem.active === true : undefined}
        onMouseDown={e => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') keyboard.current = true
          else if (isVisitor && (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace')) {
            e.preventDefault()
            markHoverActed()
            clearPendingLeftPet()
            lifecycle.dismissWhale(whale.key)
          }
        }}
        onPointerDown={(e) => {
          keyboard.current = false
          if (e.button !== 0 || whale.phase === 'active' || whale.phase === 'diving' || whale.phase.startsWith('feedback-')) return
          const g = onRefreshGeom()
          geomRef.current = g
          const cur = physRef.current?.state
          const ox = cur ? cur.x : pausedPosRef.current?.x ?? whale.slot.x
          const oy = cur ? cur.y : pausedPosRef.current?.y ?? whale.slot.y
          if (cur) {
            stopLoop()
            pausedPosRef.current = { x: ox, y: oy }
          }
          const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox, oy, moved: false, reduced, lastX: ox, lastY: oy }
          e.currentTarget.setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = dragRef.current
          if (!d || d.id !== e.pointerId) return
          const dx = e.clientX - d.sx
          const dy = e.clientY - d.sy
          if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
          const g = geomRef.current
          const b = dragBounds(g)
          const tx = Math.max(b.left, Math.min(b.right, d.ox + dx))
          const ty = Math.max(b.top, Math.min(b.bottom, d.oy + dy))
          d.lastX = tx
          d.lastY = ty
          if (!d.moved) {
            d.moved = true
            markHoverActed()
            clearPendingLeftPet()
            pausedPosRef.current = null
            releasePointerRef.current = null
            const activeEl = document.activeElement as HTMLElement | null
            if (activeEl && wrapRef.current?.contains(activeEl)) activeEl.blur?.()
            motionRef.current = 'dragging'
            setMotion('dragging')
            setSwimFacing(null)
            if (!d.reduced) {
              const state = createDragMotion({ x: d.ox, y: d.oy }, { x: tx, y: ty }, performance.now())
              runLoop(state)
            }
          }
          if (d.reduced) {
            const el = wrapRef.current
            if (el) el.style.transform = `translate3d(${(tx - slotRef.current.x).toFixed(2)}px, ${(ty - slotRef.current.y).toFixed(2)}px, 0)`
          } else if (physRef.current) {
            updateDragTarget(physRef.current.state, { x: tx, y: ty }, g, performance.now())
          }
        }}
        onPointerUp={e => finishDrag(e, false)}
        onPointerCancel={e => finishDrag(e, true)}
        onLostPointerCapture={e => finishDrag(e, true)}
        onClick={(e) => {
          if (skipClick.current) { skipClick.current = false; return }
          const fromKeyboard = keyboard.current || (e.clientX === 0 && e.clientY === 0)
          keyboard.current = false
          if (isVisitor) {
            markHoverActed()
            if (fromKeyboard) {
              clearPendingLeftPet()
              lifecycle.petWhale(whale.key)
              return
            }
            if (e.detail >= 2) {
              clearPendingLeftPet()
              return
            }
            if (!lifecycle.canPet(whale.key)) return
            triggerTapSquish()
            clearPendingLeftPet()
            petTimerRef.current = setTimeout(() => {
              petTimerRef.current = null
              lifecycle.petWhale(whale.key)
            }, LEFT_PET_DELAY_MS)
            return
          }
          if (e.detail > 1) return
          onActivate(whale, e.currentTarget, e.nativeEvent, fromKeyboard)
        }}
        onDoubleClick={(e) => {
          if (!isVisitor || motionRef.current !== 'idle') return
          e.preventDefault()
          markHoverActed()
          clearPendingLeftPet()
          lifecycle.patWhale(whale.key)
        }}
      >
        <span className="dwp-active-halo" aria-hidden="true" />
        <svg className="dwp-water-back" viewBox="0 0 104 48" fill="none" aria-hidden="true">
          <g className="dwp-breathe-ring" stroke="url(#dwp-ring-grad)">
            <ellipse cx="52" cy="22" rx="45" ry="13.5" />
            <ellipse cx="52" cy="22" rx="38" ry="10.5" strokeWidth=".9" opacity=".7" />
          </g>
          <ellipse cx="52" cy="21" rx="33" ry="12" fill="url(#dwp-well-grad)" />
        </svg>
        <div className="dwp-submerged" aria-hidden="true">
          <div className="dwp-sub-refract">
            <div className="dwp-body">
              <div className="dwp-hover-layer">
                <div className="dwp-tap-layer" data-tapping={tapping || undefined} data-react={reactAnim ?? undefined}>
                  <div className="dwp-flip">
                    <img className="dwp-sub-body" src={sprite.submergedSrc} alt="" draggable={false} />
                    <img className="dwp-sub-refl" src={sprite.submergedSrc} alt="" draggable={false} />
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="dwp-sub-tint" />
        </div>
        <div className="dwp-clip">
          <div className="dwp-body">
            <div className="dwp-hover-layer">
              <div className="dwp-tap-layer" data-tapping={tapping || undefined} data-react={reactAnim ?? undefined}>
                <div className="dwp-flip">
                  {sprite.blinkable ? (
                    <div ref={eyeBoxRef} className="dwp-sprite-box">
                      <img className="dwp-sprite" src={sprite.src} alt="" draggable={false} />
                      {EYE_PATCH_ENTRIES.map(([frame, src]) => (
                        <img key={frame} className="dwp-eye-patch" data-eye-frame={frame} src={src} alt="" draggable={false} aria-hidden="true" />
                      ))}
                    </div>
                  ) : (
                    <img className={sprite.custom ? 'dwp-sprite dwp-sprite-custom' : 'dwp-sprite'} src={sprite.src} alt="" draggable={false} />
                  )}
                </div>
                {whale.kind !== 'request'
                  ? <VisitorInteractionOverlay whale={whale} facing={facing} burst={burst} />
                  : <WhaleBadgeOverlay item={whale.row.item} phase={whale.phase} facing={facing} />}
              </div>
            </div>
          </div>
        </div>
        <svg className="dwp-water-front" viewBox="0 0 104 48" fill="none" aria-hidden="true">
          <path d="M20 20Q52 26.4 84 20 52 35 20 20Z" fill="var(--dwp-front-water)" opacity=".8" />
          <path d="M20 20Q52 26 84 20 52 28.8 20 20Z" fill="var(--dwp-foam)" />
          <path d="M39 30.6Q52 32.4 65 30.6" stroke="var(--dwp-shimmer)" strokeLinecap="round" />
        </svg>
      </button>

      {renderWhalePopup({ whale, scale, headRise, bubbleStyle, active: hovered || focused, viewport: geom, phrasesService, lifecycle, t })}

      {!isVisitor && (
        <button
          type="button"
          className="dwp-dismiss"
          style={dismissStyle}
          aria-label={t('dismissWhale')}
          title={t('dismissWhale')}
          tabIndex={hovered || focused ? 0 : -1}
          onClick={(e) => { e.stopPropagation(); lifecycle.dismissWhale(whale.key) }}
        >
          <IconCloseOutlineRegular size={11} />
        </button>
      )}
    </div>
  )
}

export function PondOverlay({ ctx, bridge, phrasesBridge, prefsStore, pondStorage, sound, visitorSignal, t, usePanelInfo }: PropsLocale<typeof NS>
  & Pick<PropsRuntime<'shell.overlay'>, 'usePanelInfo'>
  & {
    readonly ctx: Pick<Context, 'layout' | 'sessions'>
    readonly bridge: HubBridge
    readonly phrasesBridge?: PhrasesBridge
    readonly prefsStore: PreferencesStore
    readonly pondStorage?: PondStateStore | null
    readonly sound: SoundEngine
    readonly visitorSignal: VisitorSignal
  }) {
  const { hub } = useSyncExternalStore(bridge.connection.subscribe, bridge.connection.getSnapshot)
  const phrasesConn = useSyncExternalStore(
    phrasesBridge ? phrasesBridge.connection.subscribe : noSubscription,
    () => (phrasesBridge ? phrasesBridge.connection.getSnapshot() : NO_PHRASES_CONN),
  )
  const inConversation = usePanelInfo((state: PanelInfo) => state.activePanelId === null)
  const phrasesService = phrasesBridge ? phrasesConn.service : null
  const settlersRef = useRef(new Map<string, () => void>())
  const registerSettler = useCallback((key: string, fn: (() => void) | null) => {
    if (fn) settlersRef.current.set(key, fn)
    else settlersRef.current.delete(key)
  }, [])
  const settleAll = useCallback(() => {
    for (const fn of [...settlersRef.current.values()]) fn()
  }, [])
  const lifecycle = useMemo(() => createWhaleLifecycle({
    persistence: pondStorage ?? null,
    onSound: cue => sound.play(cue, prefsStore.getSnapshot().soundEnabled),
  }), [sound, prefsStore, pondStorage])
  useEffect(() => () => { settleAll(); lifecycle.dispose() }, [settleAll, lifecycle])
  useEffect(() => {
    window.addEventListener('pagehide', settleAll)
    return () => window.removeEventListener('pagehide', settleAll)
  }, [settleAll])
  useEffect(() => {
    let armed = false
    const detach = () => {
      if (!armed) return
      armed = false
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
    }
    const onGesture = () => { detach(); sound.unlock() }
    const sync = () => {
      if (!sound.needsUnlock() || !prefsStore.getSnapshot().soundEnabled) detach()
      else if (!armed) {
        armed = true
        window.addEventListener('pointerdown', onGesture, { passive: true })
        window.addEventListener('keydown', onGesture, { passive: true })
      }
    }
    const stop = prefsStore.subscribe(sync)
    sync()
    return () => { stop(); detach() }
  }, [prefsStore, sound])

  const subscribeNoHubVisitor = useCallback((listener: () => void) => {
    if (!inConversation || hub) return () => {}
    const stopPrefs = prefsStore.subscribe(listener)
    const stopSignal = visitorSignal.subscribe(listener)
    const stopPond = lifecycle.subscribe(listener)
    return () => { stopPrefs(); stopSignal(); stopPond() }
  }, [inConversation, hub, prefsStore, visitorSignal, lifecycle])
  const visitorActiveWhenNoHub = useSyncExternalStore(
    subscribeNoHubVisitor,
    () => {
      if (!inConversation || hub) return false
      if (prefsStore.getSnapshot().casualVisit !== 'off' || visitorSignal.isQueued()) return true
      const state = lifecycle.getSnapshot()
      return state.whales.length > 0 || state.ripples.length > 0
    },
  )
  const visible = inConversation && (!!hub || visitorActiveWhenNoHub)
  const prefs = useSyncExternalStore(visible ? prefsStore.subscribe : noSubscription,
    () => visible ? prefsStore.getSnapshot() : null)
  const phrasesState = useSyncExternalStore(
    visible && phrasesService ? phrasesService.state.subscribe : noSubscription,
    () => (visible && phrasesService ? phrasesService.state.getSnapshot() : null),
  )
  const activePhrasesService = phrasesState && phrasesState.handoffEnabled && phrasesState.phrases.length > 0
    ? phrasesService
    : null

  const pond = useSyncExternalStore(visible ? lifecycle.subscribe : noSubscription, () => {
    if (!visible) return null
    const state = lifecycle.getSnapshot()
    return state.whales.length || state.ripples.length || state.queuedCount || state.dismissedCount ? state : null
  })
  const [geom, setGeom] = useState<PondGeometry>()
  const buttonsRef = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    if (!hub?.suppressAutoExpand || !prefs?.suppressAutoExpand) return
    return hub.suppressAutoExpand()
  }, [hub, prefs?.suppressAutoExpand])

  const requestSync = useRef<() => void>(null)
  const refreshGeomRef = useRef<() => PondGeometry>(() => measurePondGeometry())
  useEffect(() => { requestSync.current?.() }, [prefs])

  // The temporary single-visitor default would discard saved whales before their profile arrives.
  const awaitingRestore = useSyncExternalStore(prefsStore.subscribe,
    () => lifecycle.awaitingRestore && prefsStore.status() === 'loading')
  useEffect(() => {
    if (awaitingRestore) return
    // The first feed, sound cues and timers belong to the pond even when no surface is visible.
    // Sample once per synchronous burst so a transient removal cannot start an irreversible dive.
    let active = true
    let queued = false
    let layout: PondGeometry | undefined
    let layoutObscured = false
    let rebindNeeded = true
    let currentSessionId: string | undefined
    let mainSessionId: string | undefined
    let layoutFrame: number | undefined
    const readMainSession = () => selectMainSessionId(ctx.sessions.list.getSnapshot())
    const readFilterSession = () => prefsStore.getSnapshot().onlyOtherSessions ? readMainSession() : undefined

    const applyLayout = (obscured: boolean): PondGeometry => {
      if (layoutFrame !== undefined) { caf(layoutFrame); layoutFrame = undefined }
      if (rebindNeeded || [observedAside, observedContent, observedComposer, observedFrame].some(el => el && !el.isConnected)) {
        rebindNeeded = false
        rebindObservers()
      }
      const uncovering = layoutObscured && !obscured
      layoutObscured = obscured
      if (layout && obscured) return layout
      const snap = prefsStore.getSnapshot()
      const next = measurePondGeometry(document, snap.sizePercent)
      if (!uncovering && layout && layout.sizePercent === next.sizePercent && sameGeometry(layout, next)) return layout
      layout = next
      if (visible) setGeom(next)
      lifecycle.relayout(next, snap.zone, snap.dragOverridesZone)
      return next
    }

    const ResizeObs = document.defaultView?.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined)
    const MutationObs = document.defaultView?.MutationObserver ?? (typeof MutationObserver !== 'undefined' ? MutationObserver : undefined)
    const observedBoxes = new Set<Element>()
    let observedAside: Element | null = null
    let observedContent: Element | null = null
    let observedComposer: Element | null = null
    let observedFrame: Element | null = null

    const sync = (forceReady = false) => {
      queued = false
      if (!active || bridge.connection.getSnapshot().hub !== hub) return
      const prefs = prefsStore.getSnapshot()
      const obscured = isRightbarFullscreen(document)
      const geom = !layout || forceReady || layout.sizePercent !== prefs.sizePercent ? applyLayout(obscured) : layout
      // A session switch and its pending requests can arrive in either order in one turn.
      currentSessionId = readFilterSession()
      mainSessionId = readMainSession()
      const surfaceReady = (forceReady || visible) && !obscured && !(typeof document !== 'undefined' && document.hidden)
      lifecycle.sync({
        feed: hub?.feed.getSnapshot() ?? null,
        prefs,
        geom,
        currentSessionId,
        surfaceReady,
        conversationActive: inConversation && !obscured,
      })
      if (surfaceReady && visitorSignal.consume()) lifecycle.summonVisitor()
    }
    const schedule = () => {
      if (!active || queued) return
      queued = true
      queueMicrotask(() => { if (queued) sync() })
    }
    requestSync.current = schedule

    // Keep feed sampling on the microtask queue. Layout notifications share one frame,
    // and a drag boundary can consume the pending measurement synchronously.
    const refreshLayout = (): PondGeometry => {
      if (!active) return layout ?? measurePondGeometry()
      const prev = layout
      const wasObscured = layoutObscured
      const next = applyLayout(isRightbarFullscreen(document))
      if (prev !== next || wasObscured !== layoutObscured) schedule()
      return next
    }
    refreshGeomRef.current = refreshLayout
    const updateGeom = () => {
      if (!active || layoutFrame !== undefined) return
      layoutFrame = raf(() => {
        layoutFrame = undefined
        if (active) refreshLayout()
      })
    }
    const layoutStructureChanged = () => { rebindNeeded = true; updateGeom() }
    const onAsideAnimationEnd = (e: Event) => {
      if (e.target instanceof Element && e.target.parentElement === observedAside) updateGeom()
    }
    const ro = ResizeObs ? new ResizeObs(updateGeom) : undefined
    const mo = MutationObs ? new MutationObs(layoutStructureChanged) : undefined
    const rebindObservers = () => {
      if (ro) {
        const next = new Set(collectObservableLayoutBoxes(document))
        for (const el of observedBoxes) if (!next.has(el)) { ro.unobserve(el); observedBoxes.delete(el) }
        for (const el of next) if (!observedBoxes.has(el)) { ro.observe(el); observedBoxes.add(el) }
      }
      const aside = findMainChatAsideSlot(document)
      const composer = findMainComposerSlot(document)
      const content = aside?.closest('[data-conversation-content]')
        ?? document.querySelector('[data-conversation-content][data-conversation-variant="main"]')
        ?? document.querySelector('[data-conversation-content]')
      const frame = document.querySelector('[data-rightbar-col]')?.parentElement ?? null
      if (aside !== observedAside) {
        observedAside?.removeEventListener('animationend', onAsideAnimationEnd)
        aside?.addEventListener('animationend', onAsideAnimationEnd)
      }
      if (mo && (aside !== observedAside || content !== observedContent || composer !== observedComposer || frame !== observedFrame)) {
        mo.disconnect()
        if (aside) mo.observe(aside, { childList: true })
        if (composer) mo.observe(composer, { childList: true })
        if (content) mo.observe(content, { attributes: true, attributeFilter: ['data-content-phase', 'data-conversation-session'] })
        if (frame) mo.observe(frame, { attributes: true, attributeFilter: ['data-rightbar-fullscreen'] })
      }
      observedAside = aside
      observedContent = content
      observedComposer = composer
      observedFrame = frame
    }
    const stopFeed = hub?.feed.subscribe(schedule)
    const stopSessions = ctx.sessions.list.subscribe(() => {
      const nextMain = readMainSession()
      const nextFilter = readFilterSession()
      const sessionChanged = nextMain !== mainSessionId
      mainSessionId = nextMain
      if (hub && !queued && nextFilter !== currentSessionId) schedule()
      if (sessionChanged && visible) layoutStructureChanged()
    })
    // While visible the React preference subscription already requests a sync.
    const stopPrefs = visible ? undefined : prefsStore.subscribe(schedule)
    const stopSummon = visitorSignal.subscribe(schedule)
    /** Refresh the pond for a corner signal; false while the phrases handoff cannot act on this page. */
    const syncForCorner = (): boolean => {
      const phrasesSnap = phrasesService?.state.getSnapshot()
      if (!active || !inConversation || isRightbarFullscreen(document) || (typeof document !== 'undefined' && document.hidden)
        || !phrasesSnap?.handoffEnabled || phrasesSnap.phrases.length === 0) return false
      sync(true)
      return true
    }
    const cornerHint = (): Point | undefined => {
      const card = phrasesService?.composer.getSnapshot().cardElement
      if (!card?.isConnected) return undefined
      const r = card.getBoundingClientRect()
      return r.width >= 120 && r.height >= 24 ? { x: r.right + 28, y: r.top - 22 } : undefined
    }
    const stopPhrasesSummon = phrasesBridge?.onSummon(() => syncForCorner() && lifecycle.summonVisitor(cornerHint()))
    const stopPhrasesDismiss = phrasesBridge?.onDismiss(() => {
      if (!syncForCorner()) return false
      const hint = cornerHint()
      return hint !== undefined && lifecycle.dismissVisitorNear(hint)
    })
    const onPointer = (e: PointerEvent) => lifecycle.setPointer({ x: e.clientX, y: e.clientY })
    window.addEventListener('resize', layoutStructureChanged)
    window.addEventListener('pointermove', onPointer, { passive: true })
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      active = false
      requestSync.current = null
      if (layoutFrame !== undefined) caf(layoutFrame)
      stopFeed?.()
      stopSessions?.()
      stopPrefs?.()
      stopSummon()
      stopPhrasesSummon?.()
      stopPhrasesDismiss?.()
      window.removeEventListener('resize', layoutStructureChanged)
      window.removeEventListener('pointermove', onPointer)
      document.removeEventListener('visibilitychange', schedule)
      observedAside?.removeEventListener('animationend', onAsideAnimationEnd)
      observedBoxes.clear()
      mo?.disconnect()
      ro?.disconnect()
    }
  }, [ctx, lifecycle, bridge, hub, phrasesBridge, phrasesService, inConversation, prefsStore, visitorSignal, visible, awaitingRestore])

  if (!prefs || !pond || !geom) return null
  const hasBuoy = pond.queuedCount > 0 || pond.dismissedCount > 0

  const registerButton = (key: string, el: HTMLButtonElement | null) => {
    if (el) buttonsRef.current.set(key, el)
    else buttonsRef.current.delete(key)
  }

  const handleActivate = (whale: RequestWhaleEntity, button: HTMLButtonElement, event: MouseEvent, fromKeyboard: boolean) => {
    if (!hub || bridge.connection.getSnapshot().hub !== hub || !lifecycle.canActivate(whale.key)) return
    // A replacement can arrive between rendering this button and flushing the feed batch.
    if (!hub.feed.getSnapshot().rows.some(row => row.key === whale.key && row.item === whale.row.item)) return
    const row = lifecycle.markActivated(whale.key)
    if (!row) return
    hub.activate(row.sourceId, row.item.id, {
      rowElement: button, event, surface: 'overlay',
      focusFallback: () => {
        if (!fromKeyboard) return
        const next = lifecycle.getSnapshot().whales.find(
          w => w.kind === 'request' && w.key !== whale.key && (w.phase === 'floating' || w.phase === 'emerging'),
        )
        if (next) buttonsRef.current.get(next.key)?.focus({ preventScroll: true })
      },
    }, row.item)
  }

  const buoy = buoyPosition(geom, prefs.zone)
  const buoyCount = pond.queuedCount + pond.dismissedCount
  const buoyLabel = pond.dismissedCount > 0
    ? `${pond.dismissedCount} ${t('buoyHidden')} · ${t('buoyRecall')}`
    : `+${pond.queuedCount} ${t('buoyMore')} · ${t('buoyOpenHub')}`

  return (
    <div className="dwp-layer" data-dsh-whale-post="">
      <style>{OVERLAY_STYLES}</style>
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <defs>
          <filter id="dwp-refract" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.06 0.22" numOctaves="1" seed="3" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="3.2" xChannelSelector="R" yChannelSelector="G" />
          </filter>
          <radialGradient id="dwp-well-grad" cx="50%" cy="46%" r="50%">
            <stop offset="0%" stopColor="var(--dwp-well-core)" />
            <stop offset="52%" stopColor="var(--dwp-well-mid)" />
            <stop offset="84%" stopColor="var(--dwp-well-edge)" />
            <stop offset="100%" stopColor="transparent" />
          </radialGradient>
          <linearGradient id="dwp-ring-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--dwp-outer-ring)" stopOpacity=".25" />
            <stop offset="100%" stopColor="var(--dwp-outer-ring)" />
          </linearGradient>
        </defs>
      </svg>
      <WaterRippleLayer ripples={pond.ripples} />
      {pond.whales.map(whale => (
        <WhaleAvatar
          key={whale.key}
          whale={whale}
          prefs={prefs}
          geom={geom}
          lifecycle={lifecycle}
          phrasesService={activePhrasesService}
          t={t}
          onActivate={handleActivate}
          onRefreshGeom={() => refreshGeomRef.current()}
          registerButton={registerButton}
          registerSettler={registerSettler}
        />
      ))}
      <WaterSplashLayer ripples={pond.ripples} />
      {hasBuoy && (
        <button
          type="button"
          className="dwp-buoy"
          style={{ left: `${buoy.x}px`, top: `${buoy.y}px` }}
          aria-label={buoyLabel}
          title={buoyLabel}
          onClick={() => {
            if (pond.dismissedCount > 0) lifecycle.recallDismissed()
            else if (hub && !hub.surface.getSnapshot().wide) ctx.layout.toggleSidebar()
          }}
        >
          <span className="dwp-buoy-dot" aria-hidden="true" />
          +{buoyCount}
        </button>
      )}
    </div>
  )
}
