/** Zero-asset Web Audio API waterdrop synthesizer with gesture unlock and safe silent fallback. */

export type SoundCue = 'emerge' | 'tap' | 'dive' | 'clear' | 'preview' | 'pet' | 'pat' | 'happy-dive'
export interface SoundEngine {
  /** Whether a gesture still has to call `unlock()` before the whales can be heard. */
  needsUnlock(): boolean
  unlock(): void
  play(cue: SoundCue, enabled: boolean): void
  dispose(): void
}

interface AudioContextLike {
  readonly state: string
  readonly currentTime: number
  readonly destination: AudioNode
  resume(): Promise<void> | void
  close(): Promise<void> | void
  createOscillator(): OscillatorNode
  createGain(): GainNode
  createBiquadFilter(): BiquadFilterNode
}

// Each note tuple: [offsetSec, startHz, endHz, durationSec, peakGain]
const CUES: Record<SoundCue, readonly (readonly [number, number, number, number, number])[]> = {
  emerge: [[0, 480, 860, 0.075, 0.075]],
  tap: [[0, 620, 980, 0.048, 0.068]],
  dive: [[0, 680, 410, 0.095, 0.072]],
  clear: [[0, 587, 784, 0.09, 0.07], [0.09, 880, 1140, 0.11, 0.068]],
  preview: [[0, 520, 900, 0.08, 0.08]],
  pet: [[0, 540, 780, 0.065, 0.055], [0.062, 680, 940, 0.07, 0.05]],
  pat: [[0, 520, 980, 0.045, 0.068], [0.055, 780, 1260, 0.055, 0.062]],
  'happy-dive': [[0, 587, 740, 0.065, 0.065], [0.068, 784, 988, 0.07, 0.066], [0.14, 988, 1280, 0.095, 0.062]],
}

function defaultCreateContext(): AudioContextLike | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: new () => AudioContextLike; webkitAudioContext?: new () => AudioContextLike }
  const Ctor = w.AudioContext ?? w.webkitAudioContext
  if (!Ctor) return null
  try { return new Ctor() } catch { return null }
}

/**
 * The page's gesture record, where a gesture at any earlier time lets a context start.
 * WebKit, the only engine with `GestureEvent`, forgets a gesture within seconds and gives `undefined` here.
 */
function lastingActivation(): Pick<UserActivation, 'hasBeenActive'> | undefined {
  return typeof window === 'undefined' || 'GestureEvent' in window ? undefined : navigator.userActivation
}

export function createSoundEngine(options: {
  readonly now?: () => number
  readonly isDocumentHidden?: () => boolean
  readonly createContext?: () => AudioContextLike | null
} = {}): SoundEngine {
  const now = options.now ?? (() => Date.now())
  const isHidden = options.isDocumentHidden ?? (() => typeof document !== 'undefined' && document.hidden)
  const createCtx = options.createContext ?? defaultCreateContext
  // Opening the audio device blocks Chromium's main thread for over 100 ms.
  // With a lasting record that happens on the first cue, not on the first click anywhere on the page.
  const activation = lastingActivation()

  let ctx: AudioContextLike | null = null
  let unlocked = false
  let disposed = false
  let lastEmergeAt = -Infinity
  let resuming: Promise<void> | null = null
  let resumeBlocked = false
  let pendingCue: { readonly cue: SoundCue; readonly at: number } | null = null

  const schedule = (audio: AudioContextLike, cue: SoundCue): void => {
    try {
      for (const [offset, startHz, endHz, dur, peak] of CUES[cue]) {
        const start = audio.currentTime + offset
        const osc = audio.createOscillator()
        const filter = audio.createBiquadFilter()
        const gain = audio.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(startHz, start)
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endHz), start + dur)
        filter.type = 'lowpass'
        filter.frequency.setValueAtTime(2400, start)
        filter.Q.setValueAtTime(1.2, start)
        gain.gain.setValueAtTime(0.0001, start)
        gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.012, dur * 0.25))
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)
        osc.connect(filter)
        filter.connect(gain)
        gain.connect(audio.destination)
        osc.start(start)
        osc.stop(start + dur + 0.015)
      }
    } catch {}
  }

  const requestResume = (audio: AudioContextLike): void => {
    if (resuming || audio.state === 'running') return
    let result: Promise<void> | void
    try {
      result = audio.resume()
    } catch {
      resumeBlocked = true
      pendingCue = null
      return
    }
    if (audio.state === 'running') {
      resumeBlocked = false
      const next = pendingCue
      pendingCue = null
      if (next && now() - next.at <= 250) schedule(audio, next.cue)
      return
    }
    const current = Promise.resolve(result).then(() => {
      if (resuming === current) resuming = null
      if (disposed || ctx !== audio) return
      if (audio.state === 'running') {
        resumeBlocked = false
        const next = pendingCue
        pendingCue = null
        if (next && now() - next.at <= 250) schedule(audio, next.cue)
      } else {
        resumeBlocked = true
        pendingCue = null
      }
    }, () => {
      if (resuming === current) resuming = null
      if (disposed || ctx !== audio) return
      resumeBlocked = true
      pendingCue = null
    })
    resuming = current
  }

  const ensure = (mayStart: boolean, resume = mayStart): AudioContextLike | null => {
    if (disposed) return null
    if (!ctx && (mayStart || unlocked)) ctx = createCtx()
    if (!ctx) return null
    if (resume && ctx.state === 'suspended' && mayStart) requestResume(ctx)
    return ctx
  }

  return {
    needsUnlock: () => !activation && !unlocked,
    unlock() {
      if (disposed || activation) return
      resumeBlocked = false
      unlocked = true
      ensure(true)
    },
    play(cue, enabled) {
      if (disposed || (cue !== 'preview' && (!enabled || isHidden()))) return
      const isGestureCue = cue === 'tap' || cue === 'preview' || cue === 'pet' || cue === 'pat' || cue === 'happy-dive'
      if (isGestureCue) resumeBlocked = false
      const mayStart = Boolean((activation?.hasBeenActive && !resumeBlocked) || isGestureCue)
      if (mayStart) unlocked = true
      const audio = ensure(mayStart, false)
      if (!audio) return
      if (audio.state !== 'running') {
        if (!mayStart) return
        if (cue === 'emerge') {
          const ts = now()
          if (ts - lastEmergeAt < 350) return
          lastEmergeAt = ts
        }
        pendingCue = { cue, at: now() }
        if (!resuming) requestResume(audio)
        return
      }
      if (cue === 'emerge') {
        const ts = now()
        if (ts - lastEmergeAt < 350) return
        lastEmergeAt = ts
      }
      schedule(audio, cue)
    },
    dispose() {
      if (disposed) return
      disposed = true
      pendingCue = null
      resuming = null
      const current = ctx
      ctx = null
      if (current) try { void Promise.resolve(current.close()).catch(() => {}) } catch {}
    },
  }
}
