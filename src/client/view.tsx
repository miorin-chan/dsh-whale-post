/** `shell.overlay` water surface: ripples, upright micro-badges, breaching whales, peek bubble, drag, and buoy. */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ActivityItem, HubBridge } from './hub-client.js'
import type { NS } from './locale.js'
import {
  buoyPosition, collectObservableLayoutBoxes, dragBounds, findReturnTarget,
  isAllowedRestPoint, measurePondGeometry, sameGeometry,
  type Point, type PondGeometry,
} from './pond-layout.js'
import type { PreferencesStore, WhalePreferences } from './preferences.js'
import type { SoundEngine } from './sound.js'
import { STICKER_WHALE_SPRITE, WHALE_GIRL_SPRITE } from './sprites.js'
import { OVERLAY_STYLES } from './styles.js'
import {
  createWhaleLifecycle,
  type PondRipple,
  type RequestWhaleEntity,
  type VisitorSignal,
  type VisitorWhaleEntity,
  type WhaleEntity,
  type WhaleLifecycleController,
  type WhalePhase,
} from './whale-lifecycle.js'
import {
  createDragMotion, releaseDragMotion, startSwimBack, stepWhaleMotion, updateDragTarget,
  type MotionPhase, type WhaleMotionState,
} from './whale-motion.js'

const noSubscription = () => () => {}
const DRAG_THRESHOLD_PX = 6
const LEFT_PET_DELAY_MS = 210
const SLOW_DBLCLICK_GRACE_MS = 400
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

function resolveSprite(prefs: WhalePreferences): { src: string; custom: boolean } {
  if (prefs.skin === 'sticker-whale') return { src: STICKER_WHALE_SPRITE, custom: false }
  if (prefs.skin === 'custom' && prefs.customImage) return { src: prefs.customImage.dataUrl, custom: true }
  return { src: WHALE_GIRL_SPRITE, custom: false }
}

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

function WaterRippleLayer({ ripples }: { readonly ripples: readonly PondRipple[] }) {
  if (ripples.length === 0) return null
  return (
    <div aria-hidden="true">
      {ripples.map(r => (
        <div key={r.id} className="dwp-ripple-anchor" style={{ left: `${r.x}px`, top: `${r.y}px` }} data-ripple-kind={r.kind}>
          {r.kind === 'emerge' && <><span className="dwp-ring dwp-ring-emerge" /><span className="dwp-drop dwp-drop-1" /><span className="dwp-drop dwp-drop-2" /><span className="dwp-drop dwp-drop-3" /></>}
          {r.kind === 'hover' && <span className="dwp-ring dwp-ring-hover" />}
          {r.kind === 'tap' && <span className="dwp-ring dwp-ring-tap" />}
          {r.kind === 'pet' && <span className="dwp-ring dwp-ring-pet" />}
          {r.kind === 'dive' && <><span className="dwp-ring dwp-ring-dive-a" /><span className="dwp-ring dwp-ring-dive-b" /></>}
          {r.kind === 'happy-dive' && <>
            <span className="dwp-ring dwp-ring-happy-outer" />
            <span className="dwp-ring dwp-ring-happy-inner" />
            <HeartSparkle className="dwp-happy-heart dwp-happy-heart-1" />
            <HeartSparkle className="dwp-happy-heart dwp-happy-heart-2" />
            <StarSparkle className="dwp-iz-star dwp-iz-star-3" />
            <span className="dwp-drop dwp-drop-1" />
            <span className="dwp-drop dwp-drop-2" />
          </>}
          {r.kind === 'wake' && <span className="dwp-ring dwp-ring-wake" />}
          {r.kind === 'inbox-zero' && <><span className="dwp-ring dwp-ring-iz-outer" /><span className="dwp-ring dwp-ring-iz-inner" /><StarSparkle className="dwp-iz-star dwp-iz-star-1" /><StarSparkle className="dwp-iz-star dwp-iz-star-2" /><StarSparkle className="dwp-iz-star dwp-iz-star-3" /></>}
        </div>
      ))}
    </div>
  )
}

function VisitorPetOverlay({ whale, facing, petBurstTick }: {
  readonly whale: VisitorWhaleEntity
  readonly facing: 'left' | 'right'
  readonly petBurstTick: number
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
  if (whale.phase === 'diving' || whale.phase === 'feedback-external' || petBurstTick === 0) return null
  const mainX = facing === 'left' ? 18 : 60
  const subX = facing === 'left' ? 58 : 20
  return (
    <div key={petBurstTick} className="dwp-overlay-slot" aria-hidden="true">
      <svg className="dwp-badge-svg" viewBox="0 0 78 74" fill="none">
        <g transform={`translate(${mainX} 17)`}><g className="dwp-pet-heart-main">
          <path d={HEART_PATH} fill="#fb7185" stroke="#fff" strokeWidth="1.3" strokeLinejoin="round" />
        </g></g>
        <g transform={`translate(${subX} 21)`}><g className="dwp-pet-heart-sub">
          <g transform="scale(0.68)"><path d={HEART_PATH} fill="#fda4af" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" /></g>
        </g></g>
        {whale.petCount >= 2 && (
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

function WhaleAvatar({ whale, prefs, geom, lifecycle, t, onActivate, onRefreshGeom, registerButton }: {
  readonly whale: WhaleEntity
  readonly prefs: WhalePreferences
  readonly geom: PondGeometry
  readonly lifecycle: WhaleLifecycleController
  readonly t: PropsLocale<typeof NS>['t']
  readonly onActivate: (whale: RequestWhaleEntity, button: HTMLButtonElement, event: MouseEvent, fromKeyboard: boolean) => void
  readonly onRefreshGeom: () => PondGeometry
  readonly registerButton: (key: string, el: HTMLButtonElement | null) => void
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [motion, setMotion] = useState<'idle' | MotionPhase>('idle')
  const [swimFacing, setSwimFacing] = useState<'left' | 'right' | null>(null)
  const [tapping, setTapping] = useState(false)
  const [petAnim, setPetAnim] = useState<'a' | 'b' | null>(null)
  const [petBurstTick, setPetBurstTick] = useState(0)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const geomRef = useRef(geom)
  geomRef.current = geom
  const slotRef = useRef(whale.slot)
  slotRef.current = whale.slot
  const motionRef = useRef<'idle' | MotionPhase>('idle')
  const dragRef = useRef<{
    id: number; sx: number; sy: number; ox: number; oy: number
    moved: boolean; reduced: boolean; lastX: number; lastY: number
  } | null>(null)
  const physRef = useRef<{ raf: number; state: WhaleMotionState } | null>(null)
  const pausedPosRef = useRef<Point | null>(null)
  const skipClick = useRef(false)
  const keyboard = useRef(false)
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const petTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastLeftPetRef = useRef<{ readonly at: number; readonly hadPetBefore: boolean } | null>(null)

  const clearPendingLeftPet = () => {
    if (petTimerRef.current !== null) { clearTimeout(petTimerRef.current); petTimerRef.current = null }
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

  const settleAt = (pt: Point, g: PondGeometry, emitWake: boolean) => {
    stopLoop()
    pausedPosRef.current = null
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
    lifecycle.moveWhale(whale.key, pt, g, emitWake)
  }

  const runLoop = (state: WhaleMotionState) => {
    stopLoop()
    const holder = { raf: 0, state }
    physRef.current = holder
    const tick = (ts: number) => {
      if (physRef.current !== holder) return
      const g = geomRef.current
      const occupied = lifecycle.occupiedAnchors(whale.key)
      const res = stepWhaleMotion(state, ts, g, occupied)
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

  useEffect(() => () => {
    stopMotion()
    clearPendingLeftPet()
    if (tapTimerRef.current !== null) { clearTimeout(tapTimerRef.current); tapTimerRef.current = null }
  }, [])
  useEffect(() => {
    if (whale.phase === 'active' || whale.phase === 'diving' || whale.phase.startsWith('feedback-')) {
      stopMotion()
      clearPendingLeftPet()
      dragRef.current = null
      setMotion('idle')
      setSwimFacing(null)
    }
  }, [whale.phase])

  useEffect(() => {
    if (whale.tapTick === 0) return
    triggerTapSquish()
  }, [whale.tapTick])

  const petTick = whale.kind === 'visitor' ? whale.petTick : 0
  useEffect(() => {
    if (petTick === 0) return
    setPetAnim(petTick % 2 === 1 ? 'a' : 'b')
    setPetBurstTick(petTick)
    const animTimer = setTimeout(() => setPetAnim(null), 350)
    const burstTimer = setTimeout(() => setPetBurstTick(cur => (cur === petTick ? 0 : cur)), 720)
    return () => { clearTimeout(animTimer); clearTimeout(burstTimer) }
  }, [petTick])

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

    if (!d.moved) {
      const paused = pausedPosRef.current
      if (!paused) return
      pausedPosRef.current = null
      if (isAllowedRestPoint(paused, g, occupied)) {
        settleAt(paused, g, false)
      } else if (d.reduced) {
        clearMotionDom()
        motionRef.current = 'idle'
        setMotion('idle')
        setSwimFacing(null)
        lifecycle.moveWhale(whale.key, findReturnTarget(paused, g, occupied), g, false)
      } else {
        const state = createDragMotion(paused, paused, performance.now())
        startSwimBack(state, g, occupied)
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
      if (isAllowedRestPoint(pt, g, occupied)) {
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
        motionRef.current = 'idle'
        setMotion('idle')
        setSwimFacing(null)
        lifecycle.moveWhale(whale.key, findReturnTarget(pt, g, occupied), g, false)
      }
      return
    }

    const active = physRef.current
    if (!active) return
    if (cancelled) {
      const pt = { x: active.state.x, y: active.state.y }
      if (isAllowedRestPoint(pt, g, occupied)) {
        settleAt(pt, g, false)
      } else {
        startSwimBack(active.state, g, occupied)
        motionRef.current = 'swimming'
        setMotion('swimming')
        setSwimFacing(active.state.facing)
      }
      return
    }

    const res = releaseDragMotion(active.state, g, occupied, performance.now())
    if (res.phaseChanged) {
      motionRef.current = active.state.phase
      setMotion(active.state.phase)
    }
    if (res.facingChanged) setSwimFacing(active.state.facing)
  }

  const sprite = resolveSprite(prefs)
  const facing = swimFacing ?? whale.slot.facing
  const peekShift = Math.max(0, 140 - whale.slot.x) - Math.max(0, (whale.slot.x + 140) - geom.width)
  const isVisitor = whale.kind === 'visitor'
  const visitorPetted = isVisitor && whale.petCount > 0
  const peekKindLabel = isVisitor ? t(visitorPetted ? 'visitorTagHappy' : 'visitorTag') : whale.row.item.kindLabel
  const peekTone = isVisitor
    ? (visitorPetted ? 'happy' : 'visitor')
    : (whale.row.item.tone === 'brand' ? 'brand' : undefined)
  const peekTitle = isVisitor
    ? t(visitorPetted ? 'visitorTitleHappy' : 'visitorTitle')
    : (whale.row.item.title || t('pendingFallback'))
  const subtitle = isVisitor
    ? t('visitorHint')
    : [whale.row.item.subtitle, whale.row.item.meta || (!whale.row.item.ariaHasPopup ? t('openSessionHint') : '')].filter(Boolean).join(' · ')
  const ariaLabel = isVisitor
    ? `${peekTitle}, ${subtitle}`
    : [`${whale.row.item.kindLabel}: ${whale.row.item.title || t('pendingFallback')}`, whale.row.item.subtitle ? `${t('fromSession')} ${whale.row.item.subtitle}` : ''].filter(Boolean).join(', ')
  const ariaHasPopup = isVisitor ? undefined : whale.row.item.ariaHasPopup
  const ariaExpanded = isVisitor ? undefined : (whale.row.item.ariaHasPopup ? whale.row.item.active === true : undefined)

  return (
    <div
      ref={wrapRef}
      className="dwp-whale"
      data-whale-key={whale.key}
      data-whale-kind={whale.kind}
      data-phase={whale.phase}
      data-facing={facing}
      data-petted={visitorPetted || undefined}
      data-pet-count={isVisitor ? whale.petCount : undefined}
      data-petted-exit={(isVisitor && whale.pettedOnExit) || undefined}
      data-hovered={hovered || undefined}
      data-focused={focused || undefined}
      data-dragging={motion === 'dragging' || undefined}
      data-coasting={motion === 'coasting' || undefined}
      data-swimming={motion === 'swimming' || undefined}
      style={{ left: `${whale.slot.x}px`, top: `${whale.slot.y}px` }}
      onPointerEnter={() => {
        setHovered(true)
        if (motionRef.current === 'idle') lifecycle.hoverWhale(whale.key)
      }}
      onPointerLeave={() => setHovered(false)}
      onContextMenu={(e) => {
        e.preventDefault()
        if (whale.kind === 'visitor') {
          if (motionRef.current !== 'idle') return
          clearPendingLeftPet()
          lifecycle.petWhale(whale.key)
        } else {
          lifecycle.dismissWhale(whale.key)
        }
      }}
    >
      <div className="dwp-peek" data-below={whale.slot.y < 148 || undefined} style={{ ['--dwp-peek-shift' as string]: `${Math.round(peekShift)}px` }} aria-hidden="true">
        <div className="dwp-peek-row">
          <span className="dwp-peek-kind" data-tone={peekTone}>{peekKindLabel}</span>
          <bdi className="dwp-peek-title">{peekTitle}</bdi>
        </div>
        {subtitle && <div className="dwp-peek-sub">{subtitle}</div>}
        <span className="dwp-peek-dots"><span className="dwp-peek-dot-lg" /><span className="dwp-peek-dot-sm" /></span>
      </div>

      <button
        ref={el => registerButton(whale.key, el)}
        type="button"
        className="dwp-btn"
        aria-label={ariaLabel}
        aria-haspopup={ariaHasPopup}
        aria-expanded={ariaExpanded}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') keyboard.current = true
          else if (whale.kind === 'visitor' && (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace')) {
            e.preventDefault()
            clearPendingLeftPet()
            lifecycle.dismissVisitor(whale.key)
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
            clearPendingLeftPet()
            pausedPosRef.current = null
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
          if (whale.kind === 'visitor') {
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
            const hadPetBefore = whale.petCount > 0
            clearPendingLeftPet()
            petTimerRef.current = setTimeout(() => {
              petTimerRef.current = null
              if (lifecycle.petWhale(whale.key)) {
                lastLeftPetRef.current = { at: Date.now(), hadPetBefore }
              }
            }, LEFT_PET_DELAY_MS)
            return
          }
          if (e.detail > 1) return
          onActivate(whale, e.currentTarget, e.nativeEvent, fromKeyboard)
        }}
        onDoubleClick={(e) => {
          if (whale.kind !== 'visitor' || motionRef.current !== 'idle') return
          e.preventDefault()
          clearPendingLeftPet()
          const recentFirstClickOnly = lastLeftPetRef.current !== null
            && !lastLeftPetRef.current.hadPetBefore
            && (Date.now() - lastLeftPetRef.current.at) <= SLOW_DBLCLICK_GRACE_MS
          lastLeftPetRef.current = null
          lifecycle.dismissVisitor(whale.key, { forceUnpetted: recentFirstClickOnly })
        }}
      >
        <span className="dwp-active-halo" aria-hidden="true" />
        <svg className="dwp-water-back" viewBox="0 0 104 48" fill="none" aria-hidden="true">
          <ellipse className="dwp-breathe-ring" cx="52" cy="21" rx="45" ry="14" stroke="var(--dwp-outer-ring)" strokeWidth="1" strokeDasharray="20 8 11 7 28 9" />
          <ellipse cx="52" cy="21" rx="33" ry="12" fill="url(#dwp-well-grad)" />
          <path d="M24 18.5Q52 11.5 80 18.5" stroke="var(--dwp-back-lip)" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
        <div className="dwp-submerged" aria-hidden="true">
          <div className="dwp-sub-refract">
            <div className="dwp-body">
              <div className="dwp-tap-layer" data-tapping={tapping || undefined} data-petting={petAnim ?? undefined}>
                <div className="dwp-flip">
                  <img className="dwp-sub-body" src={sprite.src} alt="" draggable={false} />
                  <img className="dwp-sub-refl" src={sprite.src} alt="" draggable={false} />
                </div>
              </div>
            </div>
          </div>
          <div className="dwp-sub-tint" />
        </div>
        <div className="dwp-clip">
          <div className="dwp-body">
            <div className="dwp-tap-layer" data-tapping={tapping || undefined} data-petting={petAnim ?? undefined}>
              <div className="dwp-flip">
                <img className={sprite.custom ? 'dwp-sprite dwp-sprite-custom' : 'dwp-sprite'} src={sprite.src} alt="" draggable={false} />
              </div>
              {whale.kind === 'visitor'
                ? <VisitorPetOverlay whale={whale} facing={facing} petBurstTick={petBurstTick} />
                : <WhaleBadgeOverlay item={whale.row.item} phase={whale.phase} facing={facing} />}
            </div>
          </div>
        </div>
        <svg className="dwp-water-front" viewBox="0 0 104 48" fill="none" aria-hidden="true">
          <path d="M21 18.5Q52 27.5 83 18.5 52 33.5 21 18.5Z" fill="var(--dwp-front-water)" />
          <path d="M24 19.2C33 23.6 42 25.2 52 25.2 62 25.2 71 23.5 80 19.2" stroke="var(--dwp-foam-main)" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M31 23.2C40 26 48 26.8 58 26.2" stroke="var(--dwp-foam-soft)" strokeWidth="1.15" strokeLinecap="round" />
          <circle cx="26.5" cy="21.4" r="1.35" fill="var(--dwp-foam-main)" />
          <circle cx="76.5" cy="21.5" r="1.2" fill="var(--dwp-foam-main)" />
          <path d="M36 30.2Q52 33 68 30.2" stroke="var(--dwp-shimmer)" strokeWidth="1.05" strokeLinecap="round" />
          <path d="M44 34Q52 35.4 60 34" stroke="var(--dwp-shimmer)" strokeWidth=".9" strokeLinecap="round" opacity=".6" />
        </svg>
      </button>

      <button
        type="button"
        className="dwp-dismiss"
        aria-label={isVisitor ? t('visitorDismiss') : t('dismissWhale')}
        title={isVisitor ? t('visitorDismiss') : t('dismissWhale')}
        tabIndex={hovered || focused ? 0 : -1}
        onClick={(e) => {
          e.stopPropagation()
          clearPendingLeftPet()
          if (whale.kind === 'visitor') lifecycle.dismissVisitor(whale.key)
          else lifecycle.dismissWhale(whale.key)
        }}
      >
        <IconCloseOutlineRegular size={11} />
      </button>
    </div>
  )
}

export function PondOverlay({ ctx, bridge, prefsStore, sound, visitorSignal, t, usePanelInfo }: PropsLocale<typeof NS>
  & Pick<PropsRuntime<'shell.overlay'>, 'usePanelInfo'>
  & {
    readonly ctx: Context
    readonly bridge: HubBridge
    readonly prefsStore: PreferencesStore
    readonly sound: SoundEngine
    readonly visitorSignal: VisitorSignal
  }) {
  const { hub } = useSyncExternalStore(bridge.connection.subscribe, bridge.connection.getSnapshot)
  const inConversation = usePanelInfo((state: PanelInfo) => state.activePanelId === null)
  const casualVisitWhenNoHub = useSyncExternalStore(
    inConversation && !hub ? prefsStore.subscribe : noSubscription,
    () => (inConversation && !hub ? prefsStore.getSnapshot().casualVisitEnabled : false),
  )
  const visible = inConversation && (!!hub || casualVisitWhenNoHub)
  const prefs = useSyncExternalStore(visible ? prefsStore.subscribe : noSubscription,
    () => visible ? prefsStore.getSnapshot() : null)
  const lifecycle = useMemo(() => createWhaleLifecycle({
    onSound: cue => sound.play(cue, prefsStore.getSnapshot().soundEnabled),
  }), [sound, prefsStore])
  useEffect(() => () => lifecycle.dispose(), [lifecycle])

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

  useEffect(() => {
    // The first feed, sound cues and timers belong to the pond even when no surface is visible.
    // Sample once per synchronous burst so a transient removal cannot start an irreversible dive.
    let active = true
    let queued = false
    let layout: PondGeometry | undefined
    let layoutDirty = true
    let currentSessionId: string | undefined
    let mainSessionId: string | undefined
    let rebindRaf: number | undefined
    const readMainSession = () => selectMainSessionId(ctx.sessions.list.getSnapshot())
    const readFilterSession = () => prefsStore.getSnapshot().onlyOtherSessions ? readMainSession() : undefined

    const applyLayout = (): PondGeometry => {
      const next = measurePondGeometry()
      const changed = !sameGeometry(layout, next)
      layout = next
      layoutDirty = false
      if (changed) {
        if (visible) setGeom(next)
        lifecycle.relayout(next, prefsStore.getSnapshot().zone)
      }
      return next
    }
    refreshGeomRef.current = () => {
      if (!active) return layout ?? measurePondGeometry()
      return applyLayout()
    }

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      layoutDirty = true
      schedule()
    }) : undefined
    const rebindObservers = () => {
      if (!ro) return
      ro.disconnect()
      for (const target of collectObservableLayoutBoxes(document)) ro.observe(target)
    }

    const sync = () => {
      queued = false
      if (!active || bridge.connection.getSnapshot().hub !== hub) return
      const prefs = prefsStore.getSnapshot()
      if (layoutDirty || !layout) applyLayout()
      // A session switch and its pending requests can arrive in either order in one turn.
      currentSessionId = readFilterSession()
      mainSessionId = readMainSession()
      const surfaceReady = visible && !(typeof document !== 'undefined' && document.hidden)
      lifecycle.sync({ feed: hub?.feed.getSnapshot() ?? null, prefs, geom: layout!, currentSessionId, surfaceReady })
      if (surfaceReady && prefs.casualVisitEnabled && visitorSignal.consume()) {
        lifecycle.summonVisitor()
      }
    }
    const schedule = () => {
      if (!active || queued) return
      queued = true
      queueMicrotask(sync)
    }
    requestSync.current = schedule
    const updateGeom = () => { layoutDirty = true; schedule() }
    const stopFeed = hub?.feed.subscribe(schedule)
    const stopSessions = hub && ctx.sessions.list.subscribe(() => {
      const nextMain = readMainSession()
      const nextFilter = readFilterSession()
      const sessionChanged = nextMain !== mainSessionId
      mainSessionId = nextMain
      if (!queued && nextFilter !== currentSessionId) schedule()
      if (sessionChanged && visible) {
        // Switching between blank/hero and active conversations mounts a new composer box.
        if (rebindRaf !== undefined) caf(rebindRaf)
        rebindRaf = raf(() => {
          rebindRaf = undefined
          if (!active) return
          rebindObservers()
          applyLayout()
        })
      }
    })
    // While visible the React preference subscription already requests a sync.
    const stopPrefs = visible ? undefined : prefsStore.subscribe(schedule)
    const stopSummon = visitorSignal.subscribe(schedule)
    const onPointer = (e: PointerEvent) => lifecycle.setPointer({ x: e.clientX, y: e.clientY })
    const onGesture = () => sound.unlock()
    window.addEventListener('resize', updateGeom)
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onGesture, { passive: true, once: true })
    window.addEventListener('keydown', onGesture, { passive: true, once: true })
    document.addEventListener('visibilitychange', schedule)
    rebindObservers()
    schedule()
    return () => {
      active = false
      requestSync.current = null
      if (rebindRaf !== undefined) caf(rebindRaf)
      stopFeed?.()
      stopSessions?.()
      stopPrefs?.()
      stopSummon()
      window.removeEventListener('resize', updateGeom)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
      document.removeEventListener('visibilitychange', schedule)
      ro?.disconnect()
    }
  }, [ctx, lifecycle, bridge, hub, prefsStore, sound, visitorSignal, visible])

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

  const buoy = buoyPosition(geom)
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
          t={t}
          onActivate={handleActivate}
          onRefreshGeom={() => refreshGeomRef.current()}
          registerButton={registerButton}
        />
      ))}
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
