/** Natural idle eye-blink and rare happy-squint controller for the Whale Girl sprite. */

export type EyeExpression = 'open' | 'half' | 'closed' | 'happy'

export interface EyeBlinkController {
  setIdle(active: boolean): void
  refreshVisibility(): void
  maybeHappy(mode: 'brief' | 'exit'): boolean
  dispose(): void
}

type EyeStep = readonly [EyeExpression, number]

const MIN_IDLE_MS = 2800
const IDLE_SPAN_MS = 3400
const DOUBLE_BLINK_CHANCE = 0.18
const DOUBLE_BLINK_GAP_MS = 150
const HAPPY_INTERACT_CHANCE = 0.25
const HAPPY_EXIT_CHANCE = 0.28
const BLINK_STEPS: readonly EyeStep[] = [['half', 40], ['closed', 95], ['half', 45]]
const HAPPY_STEPS: readonly EyeStep[] = [['half', 35], ['happy', 350], ['half', 35]]
const HAPPY_EXIT_STEPS: readonly EyeStep[] = [['half', 35], ['happy', 0]]

export function createEyeBlinkController(options: {
  readonly onChange: (eye: EyeExpression) => void
  readonly random?: () => number
  readonly isHidden?: () => boolean
  readonly isReducedMotion?: () => boolean
}): EyeBlinkController {
  const random = options.random ?? (() => Math.random())
  const isHidden = options.isHidden ?? (() => typeof document !== 'undefined' && document.hidden)
  const isReducedMotion = options.isReducedMotion
    ?? (() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

  let eye: EyeExpression = 'open'
  let idleActive = false
  let exitHold = false
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const clear = () => { if (timer !== undefined) { clearTimeout(timer); timer = undefined } }
  const setEye = (next: EyeExpression) => { if (eye !== next) { eye = next; options.onChange(next) } }
  const wait = (ms: number, fn: () => void) => {
    clear()
    timer = setTimeout(() => { timer = undefined; if (!disposed) fn() }, ms)
  }
  const canAnimate = () => !disposed && !isHidden() && !isReducedMotion()
  const play = (steps: readonly EyeStep[], onDone?: () => void) => {
    const step = (i: number) => {
      const [next, ms] = steps[i]!
      setEye(next)
      if (ms <= 0) { onDone?.(); return }
      wait(ms, () => (i + 1 < steps.length ? step(i + 1) : onDone?.()))
    }
    step(0)
  }

  const scheduleNext = (delayMs?: number) => {
    if (!idleActive || exitHold || !canAnimate()) return
    const ms = delayMs ?? Math.round(MIN_IDLE_MS + random() * IDLE_SPAN_MS)
    wait(ms, () => {
      if (!idleActive || exitHold || !canAnimate()) { setEye('open'); return }
      play(BLINK_STEPS, () => {
        setEye('open')
        scheduleNext(delayMs === undefined && random() < DOUBLE_BLINK_CHANCE ? DOUBLE_BLINK_GAP_MS : undefined)
      })
    })
  }

  return {
    setIdle(active) {
      if (disposed) return
      if (active) {
        if (exitHold) { exitHold = false; setEye('open') }
        if (idleActive) return
        idleActive = true
        if (timer === undefined) scheduleNext()
        return
      }
      idleActive = false
      if (!exitHold) { clear(); setEye('open') }
    },
    refreshVisibility() {
      if (disposed || exitHold) return
      if (isHidden()) { clear(); setEye('open'); return }
      if (idleActive && timer === undefined) scheduleNext()
    },
    maybeHappy(mode) {
      if (!canAnimate() || random() >= (mode === 'exit' ? HAPPY_EXIT_CHANCE : HAPPY_INTERACT_CHANCE)) return false
      exitHold = mode === 'exit'
      play(exitHold ? HAPPY_EXIT_STEPS : HAPPY_STEPS, exitHold ? undefined : () => { setEye('open'); scheduleNext() })
      return true
    },
    dispose() {
      if (disposed) return
      disposed = true
      idleActive = false
      exitHold = false
      clear()
      setEye('open')
    },
  }
}
