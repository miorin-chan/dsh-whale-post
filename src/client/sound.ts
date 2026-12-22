/** Zero-asset Web Audio API waterdrop synthesizer with gesture unlock and safe silent fallback. */

export type SoundCue = 'emerge' | 'tap' | 'dive' | 'clear' | 'preview' | 'pet' | 'pat' | 'happy-dive'
export interface SoundEngine { isUnlocked(): boolean; unlock(): void; play(cue: SoundCue, enabled: boolean): void; dispose(): void }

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

export function createSoundEngine(options: {
  readonly now?: () => number
  readonly isDocumentHidden?: () => boolean
  readonly createContext?: () => AudioContextLike | null
} = {}): SoundEngine {
  const now = options.now ?? (() => Date.now())
  const isHidden = options.isDocumentHidden ?? (() => typeof document !== 'undefined' && document.hidden)
  const createCtx = options.createContext ?? defaultCreateContext

  let ctx: AudioContextLike | null = null
  let unlocked = false
  let disposed = false
  let lastEmergeAt = -Infinity

  const ensure = (fromGesture: boolean): AudioContextLike | null => {
    if (disposed) return null
    if (!ctx && (fromGesture || unlocked)) ctx = createCtx()
    if (!ctx) return null
    if (ctx.state === 'suspended' && fromGesture) {
      try { void Promise.resolve(ctx.resume()).catch(() => {}) } catch {}
    }
    return ctx
  }

  return {
    isUnlocked: () => unlocked,
    unlock() { if (!disposed) { unlocked = true; ensure(true) } },
    play(cue, enabled) {
      if (disposed || (cue !== 'preview' && (!enabled || isHidden()))) return
      const fromGesture = cue === 'tap' || cue === 'preview' || cue === 'pet' || cue === 'pat' || cue === 'happy-dive'
      if (fromGesture) unlocked = true
      const audio = ensure(fromGesture)
      if (!audio || (!fromGesture && audio.state === 'suspended')) return
      if (cue === 'emerge') {
        const ts = now()
        if (ts - lastEmergeAt < 350) return
        lastEmergeAt = ts
      }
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
    },
    dispose() {
      if (disposed) return
      disposed = true
      const current = ctx
      ctx = null
      if (current) try { void Promise.resolve(current.close()).catch(() => {}) } catch {}
    },
  }
}
