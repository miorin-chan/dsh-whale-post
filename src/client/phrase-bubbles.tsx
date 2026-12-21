/** Hover/focus popup for `kind: 'phrases'` whales: 1–4 circular icon bubbles with thought dots. */

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locale.js'
import { MAX_SHORE_BUBBLES, type CompatibleQuickPhrases } from './phrases-client.js'

const POP_MS = 230
const LEAVE_GRACE_MS = 180
const ARCH_Y: Record<number, readonly number[]> = {
  1: [-4],
  2: [-2, -8],
  3: [0, -9, -4],
  4: [3, -6, -10, -3],
}

export function PhraseThoughtBubbles({ service, open, suppressed, below, style, onApplied, t }: {
  readonly service: CompatibleQuickPhrases
  readonly open: boolean
  readonly suppressed: boolean
  readonly below: boolean
  readonly style: CSSProperties
  readonly onApplied: () => void
  readonly t: PropsLocale<typeof NS>['t']
}) {
  const phraseState = useSyncExternalStore(service.state.subscribe, service.state.getSnapshot)
  const composer = useSyncExternalStore(service.composer.subscribe, service.composer.getSnapshot)
  const [latched, setLatched] = useState(open && !suppressed)
  const [popping, setPopping] = useState<ReadonlySet<string>>(() => new Set())
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const popTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (suppressed) {
      setLatched(false)
      return
    }
    if (open) {
      setLatched(true)
      return
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      setLatched(false)
    }, LEAVE_GRACE_MS)
  }, [open, suppressed])

  useEffect(() => () => {
    if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current)
    for (const timer of popTimersRef.current.values()) clearTimeout(timer)
    popTimersRef.current.clear()
  }, [])

  if (!latched || suppressed || !phraseState.handoffEnabled || composer.menuOpen) return null

  const applied = new Set(composer.appliedIds)
  const topPhrases = phraseState.phrases.slice(0, MAX_SHORE_BUBBLES)
  const visibleBubbles = topPhrases.filter(phrase => !applied.has(phrase.id) || popping.has(phrase.id))
  if (visibleBubbles.length === 0) return null

  const archOffsets = ARCH_Y[visibleBubbles.length] ?? ARCH_Y[4]

  const onBubbleClick = (phraseId: string) => {
    if (popping.has(phraseId)) return
    if (service.applyPhrase(phraseId) !== 'added') return
    onApplied()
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

  return (
    <div
      className="dwp-phrase-bubbles"
      role="group"
      aria-label={t('shoreAriaLabel')}
      data-dsh-whale-phrase-bubbles=""
      data-below={below || undefined}
      style={style}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation() }}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      <div className="dwp-phrase-row">
        {visibleBubbles.map((phrase, index) => {
          const isPopping = popping.has(phrase.id)
          const fullAria = phrase.label && phrase.label !== phrase.text
            ? `${phrase.label} · ${phrase.text}`
            : phrase.text
          return (
            <Tooltip key={phrase.id} label={phrase.displayLabel} side={below ? 'bottom' : 'top'} delayMs={140} disabled={isPopping} portal>
              <span
                className="dwp-phrase-slot"
                style={{
                  ['--dwp-arch' as string]: `${below ? -(archOffsets[index] ?? 0) : (archOffsets[index] ?? 0)}px`,
                  ['--dwp-stagger' as string]: `${index * 42}ms`,
                  ['--dwp-bob-dur' as string]: `${3.1 + (index % 3) * 0.45}s`,
                  ['--dwp-bob-delay' as string]: `${-index * 0.75}s`,
                }}
              >
                <button
                  type="button"
                  className="dwp-phrase-bubble"
                  data-phrase-id={phrase.id}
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
      <span className="dwp-peek-dots" aria-hidden="true">
        <span className="dwp-peek-dot-lg" />
        <span className="dwp-peek-dot-sm" />
      </span>
    </div>
  )
}
