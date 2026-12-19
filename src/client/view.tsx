/** `shell.overlay` water surface: ripples, upright micro-badges, breaching whales, peek bubble, drag, and buoy. */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ActivityItem, HubBridge } from './hub-client.js'
import type { NS } from './locale.js'
import { buoyPosition, measurePondGeometry, type PondGeometry } from './pond-layout.js'
import type { PreferencesStore, WhalePreferences } from './preferences.js'
import type { SoundEngine } from './sound.js'
import { STICKER_WHALE_SPRITE, WHALE_GIRL_SPRITE } from './sprites.js'
import { OVERLAY_STYLES } from './styles.js'
import {
  createWhaleLifecycle,
  type PondRipple,
  type WhaleEntity,
  type WhaleLifecycleController,
  type WhalePhase,
} from './whale-lifecycle.js'

const noSubscription = () => () => {}
const DRAG_THRESHOLD_PX = 6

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

function WaterRippleLayer({ ripples }: { readonly ripples: readonly PondRipple[] }) {
  if (ripples.length === 0) return null
  return (
    <div aria-hidden="true">
      {ripples.map(r => (
        <div key={r.id} className="dwp-ripple-anchor" style={{ left: `${r.x}px`, top: `${r.y}px` }} data-ripple-kind={r.kind}>
          {r.kind === 'emerge' && <><span className="dwp-ring dwp-ring-emerge" /><span className="dwp-drop dwp-drop-1" /><span className="dwp-drop dwp-drop-2" /><span className="dwp-drop dwp-drop-3" /></>}
          {r.kind === 'hover' && <span className="dwp-ring dwp-ring-hover" />}
          {r.kind === 'tap' && <span className="dwp-ring dwp-ring-tap" />}
          {r.kind === 'dive' && <><span className="dwp-ring dwp-ring-dive-a" /><span className="dwp-ring dwp-ring-dive-b" /></>}
          {r.kind === 'wake' && <span className="dwp-ring dwp-ring-wake" />}
          {r.kind === 'inbox-zero' && <><span className="dwp-ring dwp-ring-iz-outer" /><span className="dwp-ring dwp-ring-iz-inner" /><StarSparkle className="dwp-iz-star dwp-iz-star-1" /><StarSparkle className="dwp-iz-star dwp-iz-star-2" /><StarSparkle className="dwp-iz-star dwp-iz-star-3" /></>}
        </div>
      ))}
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

function WhaleAvatar({ whale, prefs, geom, lifecycle, t, onActivate, registerButton }: {
  readonly whale: WhaleEntity
  readonly prefs: WhalePreferences
  readonly geom: PondGeometry
  readonly lifecycle: WhaleLifecycleController
  readonly t: PropsLocale<typeof NS>['t']
  readonly onActivate: (whale: WhaleEntity, button: HTMLButtonElement, event: MouseEvent, fromKeyboard: boolean) => void
  readonly registerButton: (key: string, el: HTMLButtonElement | null) => void
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [coasting, setCoasting] = useState(false)
  const [tapping, setTapping] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const geomRef = useRef(geom)
  geomRef.current = geom
  const dragRef = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null)
  const physRef = useRef<{
    raf: number; dragging: boolean; x: number; y: number; tx: number; ty: number
    vx: number; vy: number; rot: number; vrot: number; lastTs: number; wakeAt: number
  } | null>(null)
  const skipClick = useRef(false)
  const keyboard = useRef(false)

  const stopPhysics = () => {
    const p = physRef.current
    if (p) { cancelAnimationFrame(p.raf); physRef.current = null }
    const el = wrapRef.current
    if (el) {
      el.style.removeProperty('--dwp-drag-rot')
      el.style.removeProperty('--dwp-drag-sx')
      el.style.removeProperty('--dwp-drag-sy')
    }
  }
  useEffect(() => stopPhysics, [])
  useEffect(() => {
    if (whale.phase === 'diving' || whale.phase.startsWith('feedback-')) {
      stopPhysics()
      dragRef.current = null
      setDragging(false)
      setCoasting(false)
    }
  }, [whale.phase])

  const startPhysics = (x: number, y: number, tx: number, ty: number) => {
    stopPhysics()
    const state = { raf: 0, dragging: true, x, y, tx, ty, vx: 0, vy: 0, rot: 0, vrot: 0, lastTs: performance.now(), wakeAt: 0 }
    physRef.current = state
    const step = (ts: number) => {
      const p = physRef.current
      if (!p) return
      const dt = Math.min(2, Math.max(0.4, (ts - p.lastTs) / 16.67))
      p.lastTs = ts
      const g = geomRef.current
      if (p.dragging) {
        p.vx = (p.vx + (p.tx - p.x) * 0.24 * dt) * Math.pow(0.7, dt)
        p.vy = (p.vy + (p.ty - p.y) * 0.24 * dt) * Math.pow(0.7, dt)
      } else {
        p.vx *= Math.pow(0.86, dt)
        p.vy *= Math.pow(0.86, dt)
      }
      p.x += p.vx * dt
      p.y += p.vy * dt
      if (p.x < g.safeLeft) { p.x = g.safeLeft; p.vx *= -0.35 }
      else if (p.x > g.safeRight) { p.x = g.safeRight; p.vx *= -0.35 }
      if (p.y < g.safeTop) { p.y = g.safeTop; p.vy *= -0.35 }
      else if (p.y > g.safeBottom) { p.y = g.safeBottom; p.vy *= -0.35 }

      const speed = Math.hypot(p.vx, p.vy)
      const targetRot = Math.max(-20, Math.min(20, p.vx * (p.dragging ? 1.15 : 0.85)))
      p.vrot = (p.vrot + (targetRot - p.rot) * 0.22 * dt) * Math.pow(0.74, dt)
      p.rot += p.vrot * dt
      const sx = p.dragging ? 1.03 + Math.min(speed * 0.0045, 0.08) : 1 + Math.min(speed * 0.003, 0.05)
      const sy = (p.dragging ? 1.02 : 1) / Math.sqrt(sx)

      const el = wrapRef.current
      if (el) {
        el.style.left = `${Math.round(p.x)}px`
        el.style.top = `${Math.round(p.y)}px`
        el.style.setProperty('--dwp-drag-rot', `${p.rot.toFixed(2)}deg`)
        el.style.setProperty('--dwp-drag-sx', sx.toFixed(3))
        el.style.setProperty('--dwp-drag-sy', sy.toFixed(3))
      }
      if (speed > 1.8 && ts - p.wakeAt >= 90) {
        p.wakeAt = ts
        lifecycle.moveWhale(whale.key, { x: p.x, y: p.y }, g, true)
      }
      if (!p.dragging && speed < 0.22 && Math.abs(p.rot) < 0.25 && Math.abs(p.vrot) < 0.25) {
        const fx = p.x, fy = p.y
        stopPhysics()
        setCoasting(false)
        lifecycle.moveWhale(whale.key, { x: fx, y: fy }, g, false)
        return
      }
      p.raf = requestAnimationFrame(step)
    }
    state.raf = requestAnimationFrame(step)
  }

  useEffect(() => {
    if (whale.tapTick === 0) return
    setTapping(true)
    const timer = setTimeout(() => setTapping(false), 170)
    return () => clearTimeout(timer)
  }, [whale.tapTick])

  const { item } = whale.row
  const sprite = resolveSprite(prefs)
  const peekShift = Math.max(0, 140 - whale.slot.x) - Math.max(0, (whale.slot.x + 140) - geom.width)
  const subtitle = [item.subtitle, item.meta || (!item.ariaHasPopup ? t('openSessionHint') : '')].filter(Boolean).join(' · ')
  const ariaLabel = [`${item.kindLabel}: ${item.title || t('pendingFallback')}`, item.subtitle ? `${t('fromSession')} ${item.subtitle}` : ''].filter(Boolean).join(', ')

  return (
    <div
      ref={wrapRef}
      className="dwp-whale"
      data-whale-key={whale.key}
      data-phase={whale.phase}
      data-facing={whale.slot.facing}
      data-hovered={hovered || undefined}
      data-focused={focused || undefined}
      data-dragging={dragging || undefined}
      data-coasting={coasting || undefined}
      style={{ left: `${physRef.current ? Math.round(physRef.current.x) : whale.slot.x}px`, top: `${physRef.current ? Math.round(physRef.current.y) : whale.slot.y}px` }}
      onPointerEnter={() => { setHovered(true); lifecycle.hoverWhale(whale.key) }}
      onPointerLeave={() => setHovered(false)}
      onContextMenu={(e) => { e.preventDefault(); lifecycle.dismissWhale(whale.key) }}
    >
      <div className="dwp-peek" data-below={whale.slot.y < 148 || undefined} style={{ ['--dwp-peek-shift' as string]: `${Math.round(peekShift)}px` }} aria-hidden="true">
        <div className="dwp-peek-row">
          <span className="dwp-peek-kind" data-tone={item.tone === 'brand' ? 'brand' : undefined}>{item.kindLabel}</span>
          <bdi className="dwp-peek-title">{item.title || t('pendingFallback')}</bdi>
        </div>
        {subtitle && <div className="dwp-peek-sub">{subtitle}</div>}
        <span className="dwp-peek-dots"><span className="dwp-peek-dot-lg" /><span className="dwp-peek-dot-sm" /></span>
      </div>

      <button
        ref={el => registerButton(whale.key, el)}
        type="button"
        className="dwp-btn"
        aria-label={ariaLabel}
        aria-haspopup={item.ariaHasPopup}
        aria-expanded={item.ariaHasPopup ? item.active === true : undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') keyboard.current = true }}
        onPointerDown={(e) => {
          keyboard.current = false
          if (e.button !== 0 || whale.phase === 'active') return
          const cur = physRef.current
          const ox = cur ? cur.x : whale.slot.x
          const oy = cur ? cur.y : whale.slot.y
          if (cur) { stopPhysics(); setCoasting(false) }
          dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox, oy, moved: false }
          e.currentTarget.setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = dragRef.current
          if (!d || d.id !== e.pointerId) return
          const dx = e.clientX - d.sx
          const dy = e.clientY - d.sy
          if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
          const tx = Math.max(geom.safeLeft, Math.min(geom.safeRight, d.ox + dx))
          const ty = Math.max(geom.safeTop, Math.min(geom.safeBottom, d.oy + dy))
          const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          if (!d.moved) {
            d.moved = true
            setDragging(true)
            if (!reduced) startPhysics(d.ox, d.oy, tx, ty)
          }
          if (reduced) {
            lifecycle.moveWhale(whale.key, { x: tx, y: ty }, geom, false)
          } else if (physRef.current) {
            physRef.current.tx = tx
            physRef.current.ty = ty
          }
        }}
        onPointerUp={(e) => {
          const d = dragRef.current
          if (!d || d.id !== e.pointerId) return
          dragRef.current = null
          if (d.moved) {
            skipClick.current = true
            setDragging(false)
            if (physRef.current) {
              physRef.current.dragging = false
              setCoasting(true)
            }
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null
          setDragging(false)
          if (physRef.current) {
            const { x, y } = physRef.current
            stopPhysics()
            setCoasting(false)
            lifecycle.moveWhale(whale.key, { x, y }, geom, false)
          }
        }}
        onClick={(e) => {
          if (skipClick.current) { skipClick.current = false; return }
          if (e.detail > 1) return
          const fromKeyboard = keyboard.current || (e.clientX === 0 && e.clientY === 0)
          keyboard.current = false
          onActivate(whale, e.currentTarget, e.nativeEvent, fromKeyboard)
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
              <div className="dwp-tap-layer" data-tapping={tapping || undefined}>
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
            <div className="dwp-tap-layer" data-tapping={tapping || undefined}>
              <div className="dwp-flip">
                <img className={sprite.custom ? 'dwp-sprite dwp-sprite-custom' : 'dwp-sprite'} src={sprite.src} alt="" draggable={false} />
              </div>
              <WhaleBadgeOverlay item={item} phase={whale.phase} facing={whale.slot.facing} />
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
        aria-label={t('dismissWhale')}
        title={t('dismissWhale')}
        tabIndex={hovered || focused ? 0 : -1}
        onClick={(e) => { e.stopPropagation(); lifecycle.dismissWhale(whale.key) }}
      >
        <IconCloseOutlineRegular size={11} />
      </button>
    </div>
  )
}

export function PondOverlay({ ctx, bridge, prefsStore, sound, t, usePanelInfo }: PropsLocale<typeof NS>
  & Pick<PropsRuntime<'shell.overlay'>, 'usePanelInfo'>
  & { readonly ctx: Context; readonly bridge: HubBridge; readonly prefsStore: PreferencesStore; readonly sound: SoundEngine }) {
  const { hub } = useSyncExternalStore(bridge.connection.subscribe, bridge.connection.getSnapshot)
  const inConversation = usePanelInfo((state: PanelInfo) => state.activePanelId === null)
  const visible = !!hub && inConversation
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
  useEffect(() => { requestSync.current?.() }, [prefs])

  useEffect(() => {
    // The first feed, sound cues and timers belong to the pond even when no surface is visible.
    // Sample once per synchronous burst so a transient removal cannot start an irreversible dive.
    let active = true
    let queued = false
    let layout: PondGeometry | undefined
    let currentSessionId: string | undefined
    const readMainSession = () => prefsStore.getSnapshot().onlyOtherSessions
      ? selectMainSessionId(ctx.sessions.list.getSnapshot()) : undefined
    const sync = () => {
      queued = false
      if (!active || bridge.connection.getSnapshot().hub !== hub) return
      const prefs = prefsStore.getSnapshot()
      if (!layout) {
        layout = measurePondGeometry()
        if (visible) setGeom(layout)
        lifecycle.relayout(layout, prefs.zone)
      }
      // A session switch and its pending requests can arrive in either order in one turn.
      currentSessionId = readMainSession()
      lifecycle.sync({ feed: hub?.feed.getSnapshot() ?? null, prefs, geom: layout, currentSessionId })
    }
    const schedule = () => {
      if (!active || queued) return
      queued = true
      queueMicrotask(sync)
    }
    requestSync.current = schedule
    const updateGeom = () => { layout = undefined; schedule() }
    const stopFeed = hub?.feed.subscribe(schedule)
    const stopSessions = hub && ctx.sessions.list.subscribe(() => {
      if (!queued && readMainSession() !== currentSessionId) schedule()
    })
    // While visible the React preference subscription already requests a sync.
    const stopPrefs = visible ? undefined : prefsStore.subscribe(schedule)
    const onPointer = (e: PointerEvent) => lifecycle.setPointer({ x: e.clientX, y: e.clientY })
    const onGesture = () => sound.unlock()
    window.addEventListener('resize', updateGeom)
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onGesture, { passive: true, once: true })
    window.addEventListener('keydown', onGesture, { passive: true, once: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateGeom) : undefined
    if (ro) {
      ro.observe(document.documentElement)
      const composer = document.querySelector('[data-slot="conversation.composer"]')
      if (composer) ro.observe(composer)
    }
    schedule()
    return () => {
      active = false
      requestSync.current = null
      stopFeed?.()
      stopSessions?.()
      stopPrefs?.()
      window.removeEventListener('resize', updateGeom)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onGesture)
      window.removeEventListener('keydown', onGesture)
      ro?.disconnect()
    }
  }, [ctx, lifecycle, bridge, hub, prefsStore, sound, visible])

  if (!hub || !prefs || !pond || !geom) return null
  const hasBuoy = pond.queuedCount > 0 || pond.dismissedCount > 0

  const registerButton = (key: string, el: HTMLButtonElement | null) => {
    if (el) buttonsRef.current.set(key, el)
    else buttonsRef.current.delete(key)
  }

  const handleActivate = (whale: WhaleEntity, button: HTMLButtonElement, event: MouseEvent, fromKeyboard: boolean) => {
    if (bridge.connection.getSnapshot().hub !== hub || !lifecycle.canActivate(whale.key)) return
    // A replacement can arrive between rendering this button and flushing the feed batch.
    if (!hub.feed.getSnapshot().rows.some(row => row.key === whale.key && row.item === whale.row.item)) return
    const row = lifecycle.markActivated(whale.key)
    if (!row) return
    hub.activate(row.sourceId, row.item.id, {
      rowElement: button, event, surface: 'overlay',
      focusFallback: () => {
        if (!fromKeyboard) return
        const next = lifecycle.getSnapshot().whales.find(w => w.key !== whale.key && (w.phase === 'floating' || w.phase === 'emerging'))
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
        <WhaleAvatar key={whale.key} whale={whale} prefs={prefs} geom={geom} lifecycle={lifecycle} t={t} onActivate={handleActivate} registerButton={registerButton} />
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
            else if (!hub.surface.getSnapshot().wide) ctx.layout.toggleSidebar()
          }}
        >
          <span className="dwp-buoy-dot" aria-hidden="true" />
          +{buoyCount}
        </button>
      )}
    </div>
  )
}
