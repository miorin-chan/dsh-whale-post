/** Pure continuous-time water-tether drag, flick glide, and curved swim-back physics. */

import {
  dragBounds, findReturnTarget, isAllowedRestPoint, sameGeometry,
  type Point, type PondGeometry, type WhaleAnchor,
} from './pond-layout.js'
import type { PersistedWhaleMotion } from './pond-storage.js'
import type { WaterZone } from './preferences.js'

export type MotionPhase = 'dragging' | 'coasting' | 'swimming'

export interface SwimPlan {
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
  readonly geom: PondGeometry
  readonly zone?: WaterZone
  readonly override?: boolean
  elapsed: number
}

export interface WhaleMotionState {
  phase: MotionPhase
  x: number
  y: number
  tx: number
  ty: number
  vx: number
  vy: number
  pvx: number
  pvy: number
  lastPointerX: number
  lastPointerY: number
  lastInputTs: number
  rot: number
  vrot: number
  lift: number
  vlift: number
  sx: number
  sy: number
  facing: 'left' | 'right' | null
  lastStepTs: number
  wakeAt: number
  coastElapsed: number
  swim: SwimPlan | null
}

export interface MotionStepResult {
  readonly done: boolean
  readonly emitWake: boolean
  readonly phaseChanged: boolean
  readonly facingChanged: boolean
  readonly finalPoint?: Point
}

const MAX_SUBSTEP_SEC = 0.004
const DRAG_WN = 44
const DRAG_ZETA = 0.78
const ROT_WN = 20
const ROT_ZETA = 0.64
const LIFT_WN = 22
const LIFT_ZETA = 0.56
const MAX_RELEASE_SPEED = 1050
const WATER_DRAG_SAFE = 5.8
const WATER_DRAG_SHALLOW = 7.6
const MAX_MOTION_CATCHUP_MS = 6000
const CATCHUP_STEP_MS = 16

const clamp = (v: number, min: number, max: number) => (max < min ? min : Math.max(min, Math.min(max, v)))
const round3 = (v: number) => Math.round(v * 1000) / 1000

export function createDragMotion(origin: Point, target: Point, nowMs: number): WhaleMotionState {
  return {
    phase: 'dragging',
    x: origin.x,
    y: origin.y,
    tx: target.x,
    ty: target.y,
    vx: 0,
    vy: 0,
    pvx: 0,
    pvy: 0,
    lastPointerX: target.x,
    lastPointerY: target.y,
    lastInputTs: nowMs,
    rot: 0,
    vrot: 0,
    lift: 0,
    vlift: -40,
    sx: 1.02,
    sy: 0.99,
    facing: null,
    lastStepTs: nowMs,
    wakeAt: nowMs,
    coastElapsed: 0,
    swim: null,
  }
}

export function updateDragTarget(state: WhaleMotionState, rawTarget: Point, geom: PondGeometry, nowMs: number): void {
  const b = dragBounds(geom)
  const tx = clamp(rawTarget.x, b.left, b.right)
  const ty = clamp(rawTarget.y, b.top, b.bottom)
  const dtSec = clamp((nowMs - state.lastInputTs) / 1000, 0.004, 0.08)
  const ivx = (tx - state.lastPointerX) / dtSec
  const ivy = (ty - state.lastPointerY) / dtSec
  state.pvx = state.pvx * 0.42 + ivx * 0.58
  state.pvy = state.pvy * 0.42 + ivy * 0.58
  state.lastPointerX = tx
  state.lastPointerY = ty
  state.lastInputTs = nowMs
  state.tx = tx
  state.ty = ty
}

function startSwimPlan(
  state: WhaleMotionState, geom: PondGeometry, occupied: readonly WhaleAnchor[], fromRest: boolean, zone?: WaterZone, override = false,
): void {
  const target = findReturnTarget({ x: state.x, y: state.y }, geom, occupied, zone, override)
  const dx = target.x - state.x
  const dy = target.y - state.y
  const dist = Math.hypot(dx, dy)
  const dur = clamp(0.56 + dist * 0.0016, 0.62, 1.45)
  const rawSpeed = Math.hypot(state.vx, state.vy)
  const tangentScale = rawSpeed > 1 ? Math.min(dur * 0.55, Math.max(24, dist * 0.42) / rawSpeed) : 0
  const m0x = fromRest ? 0 : state.vx * tangentScale
  const m0y = fromRest ? 0 : state.vy * tangentScale
  // Bend the swimming arc naturally with whichever side the whale was already drifting toward.
  const cross = dx * state.vy - dy * state.vx
  const sideSign: 1 | -1 = Math.abs(cross) > 10 ? (cross > 0 ? 1 : -1) : (dx >= 0 ? 1 : -1)
  state.phase = 'swimming'
  state.facing = Math.abs(dx) > 20 ? (dx >= 0 ? 'right' : 'left') : null
  state.swim = {
    sx: state.x,
    sy: state.y,
    tx: target.x,
    ty: target.y,
    m0x,
    m0y,
    pause: fromRest ? 0.075 : 0,
    dur: dist < 2 ? 0.01 : dur,
    cycles: dist > 220 ? 2 : 1,
    amp: dist < 2 ? 0 : Math.min(14, Math.max(4, dist * 0.06)),
    sideSign,
    geom,
    zone,
    override,
    elapsed: 0,
  }
}

export function releaseDragMotion(
  state: WhaleMotionState,
  geom: PondGeometry,
  occupied: readonly WhaleAnchor[],
  nowMs: number,
  zone?: WaterZone,
  override = false,
): { readonly phaseChanged: boolean; readonly facingChanged: boolean } {
  const prevPhase = state.phase
  const prevFacing = state.facing
  const idleMs = Math.max(0, nowMs - state.lastInputTs)
  let rvx: number
  let rvy: number
  if (idleMs > 75) {
    rvx = state.vx * 0.12
    rvy = state.vy * 0.12
  } else {
    const fresh = clamp(1 - idleMs / 95, 0, 1)
    rvx = state.pvx * 0.65 * fresh + state.vx * 0.35
    rvy = state.pvy * 0.65 * fresh + state.vy * 0.35
  }
  const speed = Math.hypot(rvx, rvy)
  if (speed > MAX_RELEASE_SPEED) {
    const k = MAX_RELEASE_SPEED / speed
    rvx *= k
    rvy *= k
  }
  state.vx = rvx
  state.vy = rvy
  state.vlift += 68 // Gentle buoyant dip as she drops back onto the water surface.

  const allowedNow = isAllowedRestPoint({ x: state.x, y: state.y }, geom, occupied, zone, override)
  if (!allowedNow && Math.hypot(rvx, rvy) < 140) {
    startSwimPlan(state, geom, occupied, Math.hypot(rvx, rvy) < 40, zone, override)
  } else {
    state.phase = 'coasting'
    state.coastElapsed = 0
    state.swim = null
  }
  return { phaseChanged: state.phase !== prevPhase, facingChanged: state.facing !== prevFacing }
}

/** Start a gentle swim-back directly from a static point (e.g. if caught/released in an invalid spot). */
export function startSwimBack(
  state: WhaleMotionState,
  geom: PondGeometry,
  occupied: readonly WhaleAnchor[],
  zone?: WaterZone,
  override = false,
): { readonly phaseChanged: boolean; readonly facingChanged: boolean } {
  const prevPhase = state.phase
  const prevFacing = state.facing
  startSwimPlan(state, geom, occupied, true, zone, override)
  return { phaseChanged: state.phase !== prevPhase, facingChanged: state.facing !== prevFacing }
}

function stepScalarSpring(val: number, vel: number, target: number, wn: number, zeta: number, dt: number): [number, number] {
  const acc = wn * wn * (target - val) - 2 * zeta * wn * vel
  const nextVel = vel + acc * dt
  return [val + nextVel * dt, nextVel]
}

export function stepWhaleMotion(
  state: WhaleMotionState,
  nowMs: number,
  geom: PondGeometry,
  occupied: readonly WhaleAnchor[],
  zone?: WaterZone,
  override = false,
): MotionStepResult {
  const prevPhase = state.phase
  const prevFacing = state.facing
  const dtSec = clamp((nowMs - state.lastStepTs) / 1000, 0.001, 0.05)
  state.lastStepTs = nowMs
  const bounds = dragBounds(geom)

  if (state.phase === 'dragging' || state.phase === 'coasting') {
    const steps = Math.max(1, Math.ceil(dtSec / MAX_SUBSTEP_SEC))
    const h = dtSec / steps
    const allowedAtStart = state.phase === 'coasting' ? isAllowedRestPoint({ x: state.x, y: state.y }, geom, occupied, zone, override) : true

    for (let s = 0; s < steps; s++) {
      if (state.phase === 'dragging') {
        const ax = DRAG_WN * DRAG_WN * (state.tx - state.x) - 2 * DRAG_ZETA * DRAG_WN * state.vx
        const ay = DRAG_WN * DRAG_WN * (state.ty - state.y) - 2 * DRAG_ZETA * DRAG_WN * state.vy
        state.vx += ax * h
        state.vy += ay * h
      } else {
        const drag = allowedAtStart ? WATER_DRAG_SAFE : WATER_DRAG_SHALLOW
        const decay = Math.exp(-drag * h)
        state.vx *= decay
        state.vy *= decay
      }
      state.x += state.vx * h
      state.y += state.vy * h

      // Soft outer viewport cushion (never blocks interior areas like sidebar/composer).
      if (state.x < bounds.left) { state.x = bounds.left; state.vx *= -0.24 }
      else if (state.x > bounds.right) { state.x = bounds.right; state.vx *= -0.24 }
      if (state.y < bounds.top) { state.y = bounds.top; state.vy *= -0.24 }
      else if (state.y > bounds.bottom) { state.y = bounds.bottom; state.vy *= -0.24 }

      const targetRot = state.phase === 'dragging'
        ? clamp(state.vx * 0.017 + (state.tx - state.x) * 0.14, -18, 18)
        : clamp(state.vx * 0.015, -16, 16)
      ;[state.rot, state.vrot] = stepScalarSpring(state.rot, state.vrot, targetRot, ROT_WN, ROT_ZETA, h)
      const targetLift = state.phase === 'dragging' ? -5.5 : 0
      ;[state.lift, state.vlift] = stepScalarSpring(state.lift, state.vlift, targetLift, LIFT_WN, LIFT_ZETA, h)
    }

    const speed = Math.hypot(state.vx, state.vy)
    const speedBoost = Math.min(speed / 1600, 0.09)
    const vertBias = state.phase === 'dragging' ? clamp(-state.vy / 2400, -0.045, 0.055) : 0
    const baseScale = state.phase === 'dragging' ? 1.02 : 1
    state.sx = baseScale + speedBoost - vertBias * 0.55
    state.sy = baseScale / Math.sqrt(state.sx / baseScale) + vertBias * 0.45

    let emitWake = false
    if (speed > 135 && nowMs - state.wakeAt >= 95) {
      state.wakeAt = nowMs
      emitWake = true
    }

    if (state.phase === 'coasting') {
      state.coastElapsed += dtSec
      const allowedNow = isAllowedRestPoint({ x: state.x, y: state.y }, geom, occupied, zone, override)
      if (!allowedNow && (speed < 115 || state.coastElapsed > 0.45)) {
        startSwimPlan(state, geom, occupied, false, zone, override)
        return {
          done: false,
          emitWake: true,
          phaseChanged: true,
          facingChanged: state.facing !== prevFacing,
        }
      }
      const settled = (speed < 14 && Math.abs(state.rot) < 0.35 && Math.abs(state.vrot) < 4 && Math.abs(state.lift) < 0.25 && Math.abs(state.vlift) < 6)
        || state.coastElapsed > 1.8
      if (allowedNow && settled) {
        return {
          done: true,
          emitWake: false,
          phaseChanged: false,
          facingChanged: state.facing !== prevFacing,
          finalPoint: { x: state.x, y: state.y },
        }
      }
    }

    return {
      done: false,
      emitWake,
      phaseChanged: state.phase !== prevPhase,
      facingChanged: state.facing !== prevFacing,
    }
  }

  // Swimming-back phase: smooth C1 Hermite arc + organic sinusoidal water sway + rhythmic paddling.
  let swim = state.swim
  if (!swim || !sameGeometry(swim.geom, geom) || swim.zone !== zone || swim.override !== override) {
    startSwimPlan(state, geom, occupied, false, zone, override)
    swim = state.swim!
  }
  swim.elapsed += dtSec

  if (swim.elapsed < swim.pause) {
    // Brief gentle float-and-turn breath before paddling back home.
    const steps = Math.max(1, Math.ceil(dtSec / MAX_SUBSTEP_SEC))
    const h = dtSec / steps
    for (let s = 0; s < steps; s++) {
      ;[state.rot, state.vrot] = stepScalarSpring(state.rot, state.vrot, 0, ROT_WN, ROT_ZETA, h)
      ;[state.lift, state.vlift] = stepScalarSpring(state.lift, state.vlift, -1.5, LIFT_WN, LIFT_ZETA, h)
    }
    state.sx = 1
    state.sy = 1
    return {
      done: false,
      emitWake: false,
      phaseChanged: state.phase !== prevPhase,
      facingChanged: state.facing !== prevFacing,
    }
  }

  const rawT = clamp((swim.elapsed - swim.pause) / swim.dur, 0, 1)
  const u = rawT
  const u2 = u * u
  const u3 = u2 * u
  const h00 = 2 * u3 - 3 * u2 + 1
  const h10 = u3 - 2 * u2 + u
  const h01 = -2 * u3 + 3 * u2

  const bx = h00 * swim.sx + h10 * swim.m0x + h01 * swim.tx
  const by = h00 * swim.sy + h10 * swim.m0y + h01 * swim.ty

  const dx = swim.tx - swim.sx
  const dy = swim.ty - swim.sy
  const dist = Math.max(1, Math.hypot(dx, dy))
  const nx = -dy / dist
  const ny = dx / dist
  const env = Math.sin(u * Math.PI)
  const sway = Math.sin(u * Math.PI * swim.cycles) * env * swim.amp * swim.sideSign

  const prevX = state.x
  const prevY = state.y
  state.x = clamp(bx + nx * sway, bounds.left, bounds.right)
  state.y = clamp(by + ny * sway, bounds.top, bounds.bottom)
  state.vx = (state.x - prevX) / dtSec
  state.vy = (state.y - prevY) / dtSec

  const paddle = Math.sin(u * Math.PI * (swim.cycles * 2 + 1)) * env
  const targetRot = clamp(state.vx * 0.018 + paddle * 4.5, -16, 16)
  const steps = Math.max(1, Math.ceil(dtSec / MAX_SUBSTEP_SEC))
  const h = dtSec / steps
  for (let s = 0; s < steps; s++) {
    ;[state.rot, state.vrot] = stepScalarSpring(state.rot, state.vrot, targetRot, ROT_WN, ROT_ZETA, h)
  }
  state.lift = -2.2 * env + paddle * 2.4
  const speed = Math.hypot(state.vx, state.vy)
  state.sx = 1 + Math.abs(paddle) * 0.035 + Math.min(speed / 2200, 0.04)
  state.sy = 1 / Math.sqrt(state.sx)

  let emitWake = false
  if (rawT < 0.94 && nowMs - state.wakeAt >= 115) {
    state.wakeAt = nowMs
    emitWake = true
  }

  if (rawT >= 1) {
    state.x = swim.tx
    state.y = swim.ty
    state.vx = 0
    state.vy = 0
    state.rot = 0
    state.lift = 0
    state.sx = 1
    state.sy = 1
    state.facing = null
    return {
      done: true,
      emitWake: true,
      phaseChanged: state.phase !== prevPhase,
      facingChanged: prevFacing !== null,
      finalPoint: { x: swim.tx, y: swim.ty },
    }
  }

  return {
    done: false,
    emitWake,
    phaseChanged: state.phase !== prevPhase,
    facingChanged: state.facing !== prevFacing,
  }
}

export function serializeWhaleMotion(state: WhaleMotionState, savedAtMs: number): PersistedWhaleMotion | null {
  if (state.phase === 'dragging') return null
  if (state.phase === 'swimming' && !state.swim) return null
  const swim = state.phase === 'swimming' && state.swim
    ? {
        sx: round3(state.swim.sx),
        sy: round3(state.swim.sy),
        tx: round3(state.swim.tx),
        ty: round3(state.swim.ty),
        m0x: round3(state.swim.m0x),
        m0y: round3(state.swim.m0y),
        pause: round3(state.swim.pause),
        dur: round3(state.swim.dur),
        cycles: state.swim.cycles,
        amp: round3(state.swim.amp),
        sideSign: state.swim.sideSign,
        elapsed: round3(state.swim.elapsed),
      }
    : null
  return {
    phase: state.phase,
    x: round3(state.x),
    y: round3(state.y),
    vx: round3(state.vx),
    vy: round3(state.vy),
    rot: round3(state.rot),
    vrot: round3(state.vrot),
    lift: round3(state.lift),
    vlift: round3(state.vlift),
    sx: round3(state.sx),
    sy: round3(state.sy),
    facing: state.facing,
    coastElapsed: round3(state.coastElapsed),
    swim,
    savedAt: Math.max(0, Math.round(savedAtMs)),
  }
}

/** Snapshot live motion for persistence without mutating an active drag state. */
export function snapshotMotionForPersist(
  state: WhaleMotionState,
  geom: PondGeometry,
  occupied: readonly WhaleAnchor[],
  nowPerfMs: number,
  savedAtMs: number,
  zone?: WaterZone,
  override = false,
): PersistedWhaleMotion {
  if (state.phase === 'dragging') {
    const copy: WhaleMotionState = { ...state, swim: state.swim ? { ...state.swim } : null }
    releaseDragMotion(copy, geom, occupied, nowPerfMs, zone, override)
    return serializeWhaleMotion(copy, savedAtMs)!
  }
  if (state.phase === 'swimming' && !state.swim) {
    const copy: WhaleMotionState = { ...state, swim: null }
    startSwimPlan(copy, geom, occupied, false, zone, override)
    return serializeWhaleMotion(copy, savedAtMs)!
  }
  return serializeWhaleMotion(state, savedAtMs)!
}

function settlePoint(pt: Point, geom: PondGeometry, occupied: readonly WhaleAnchor[], zone?: WaterZone, override = false): Point {
  if (isAllowedRestPoint(pt, geom, occupied, zone, override)) return pt
  const target = findReturnTarget(pt, geom, occupied, zone, override)
  return { x: target.x, y: target.y }
}

/** Reconstruct persisted motion and advance it by real elapsed time (settling cleanly if finished). */
export function restoreWhaleMotion(
  persisted: PersistedWhaleMotion,
  geom: PondGeometry,
  occupied: readonly WhaleAnchor[],
  nowPerfMs: number,
  elapsedMs: number,
  zone?: WaterZone,
  override = false,
  reducedMotion = false,
): { readonly motion: WhaleMotionState | null; readonly finalPoint?: Point } {
  const b = dragBounds(geom)
  const x = clamp(persisted.x, b.left, b.right)
  const y = clamp(persisted.y, b.top, b.bottom)

  if (reducedMotion) {
    return { motion: null, finalPoint: settlePoint({ x, y }, geom, occupied, zone, override) }
  }

  const state: WhaleMotionState = {
    phase: persisted.phase,
    x,
    y,
    tx: x,
    ty: y,
    vx: persisted.vx,
    vy: persisted.vy,
    pvx: 0,
    pvy: 0,
    lastPointerX: x,
    lastPointerY: y,
    lastInputTs: 0,
    rot: persisted.rot,
    vrot: persisted.vrot,
    lift: persisted.lift,
    vlift: persisted.vlift,
    sx: persisted.sx,
    sy: persisted.sy,
    facing: persisted.facing,
    lastStepTs: 0,
    wakeAt: 0,
    coastElapsed: persisted.coastElapsed,
    swim: null,
  }

  if (persisted.phase === 'swimming' && persisted.swim) {
    const target = { x: persisted.swim.tx, y: persisted.swim.ty }
    if (isAllowedRestPoint(target, geom, occupied, zone, override)) {
      if (persisted.swim.elapsed >= persisted.swim.pause + persisted.swim.dur) {
        return { motion: null, finalPoint: target }
      }
      state.swim = { ...persisted.swim, geom, zone, override }
    } else {
      startSwimPlan(state, geom, occupied, false, zone, override)
    }
  }

  const clampedElapsed = Math.min(Math.max(0, elapsedMs), MAX_MOTION_CATCHUP_MS)
  let simTs = 0
  let remaining = clampedElapsed
  while (remaining > 0) {
    const stepMs = Math.min(remaining, CATCHUP_STEP_MS)
    simTs += stepMs
    remaining -= stepMs
    const res = stepWhaleMotion(state, simTs, geom, occupied, zone, override)
    if (res.done) {
      return { motion: null, finalPoint: res.finalPoint ?? { x: state.x, y: state.y } }
    }
  }

  if (elapsedMs >= MAX_MOTION_CATCHUP_MS) {
    return { motion: null, finalPoint: settlePoint({ x: state.x, y: state.y }, geom, occupied, zone, override) }
  }

  state.lastStepTs = nowPerfMs
  state.wakeAt = nowPerfMs
  state.lastInputTs = nowPerfMs
  return { motion: state }
}
