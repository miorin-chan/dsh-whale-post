/** Hover/focus popup for normal (`visitor`) whales when Quick Phrases handoff is active: 1–4 circular icon bubbles. */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locale.js'
import { fanPoint, hoverWedgePath, isMirrored, outwardSide, phraseFan, type FanPoint } from './phrase-fan.js'
import { MAX_SHORE_BUBBLES, type CompatibleQuickPhrases } from './phrases-client.js'

const POP_MS = 230
const noSubscription = () => () => {}
/** Thought dots climbing from the ahoge to the bubbles: distance inside the ring, size, and offset from the fan axis. */
const THOUGHT_DOTS = [
  { inset: 31, size: 4, offset: -9 },
  { inset: 23, size: 6, offset: -3 },
] as const

export function PhraseThoughtBubbles({ service, active, slot, scale, viewport, onApplied, t }: {
  readonly service: CompatibleQuickPhrases
  readonly active: boolean
  readonly slot: FanPoint
  readonly scale: number
  readonly viewport: { readonly width: number; readonly height: number }
  readonly onApplied: () => void
  readonly t: PropsLocale<typeof NS>['t']
}) {
  const phraseState = useSyncExternalStore(active ? service.state.subscribe : noSubscription, service.state.getSnapshot)
  const composer = useSyncExternalStore(active ? service.composer.subscribe : noSubscription, service.composer.getSnapshot)
  const [popping, setPopping] = useState<ReadonlySet<string>>(() => new Set())
  const popTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => () => {
    for (const timer of popTimersRef.current.values()) clearTimeout(timer)
    popTimersRef.current.clear()
  }, [])

  if (!phraseState.handoffEnabled || composer.menuOpen) return null

  const applied = new Set(composer.appliedIds)
  const topPhrases = phraseState.phrases.slice(0, MAX_SHORE_BUBBLES)
  const visibleBubbles = topPhrases
    .filter(phrase => !applied.has(phrase.id) || popping.has(phrase.id))
  if (visibleBubbles.length === 0) return null

  const fan = phraseFan(visibleBubbles.length, slot, scale, viewport)
  const middle = (visibleBubbles.length - 1) / 2

  const onBubbleClick = (phraseId: string) => {
    if (popping.has(phraseId) || service.applyPhrase(phraseId) !== 'added') return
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
      className="dwp-popup dwp-phrase-bubbles"
      role="group"
      aria-label={t('shoreAriaLabel')}
      aria-hidden={!active || undefined}
      data-dsh-whale-phrase-bubbles=""
      data-fan-axis={fan.axis}
      style={{
        ['--dwp-fan-y' as string]: `${fan.centerY}px`,
        ['--dwp-fan-r' as string]: `${fan.radius}px`,
      }}
      onMouseDown={e => { e.preventDefault(); e.stopPropagation() }}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      <svg className="dwp-fan-hover" width="1" height="1" aria-hidden="true"><path d={hoverWedgePath(fan, topPhrases.length)} /></svg>
      {!isMirrored(fan.axis) && THOUGHT_DOTS.map(({ inset, size, offset }) => {
        const p = fanPoint(fan.axis + offset, fan.radius - inset)
        return (
          <span
            key={inset}
            className="dwp-fan-dot"
            aria-hidden="true"
            style={{ width: size, height: size, left: p.x - size / 2, top: p.y - size / 2 }}
          />
        )
      })}
      {visibleBubbles.map((phrase, index) => {
        const isPopping = popping.has(phrase.id)
        const angle = fan.angles[index]
        const outward = fanPoint(angle, 1)
        const fullAria = phrase.label && phrase.label !== phrase.text
          ? `${phrase.label} · ${phrase.text}`
          : phrase.text
        return (
          <Tooltip key={phrase.id} label={phrase.displayLabel} side={outwardSide(angle)} delayMs={140} disabled={!active || isPopping} portal>
            <span
              className="dwp-phrase-slot"
              style={{
                ['--dwp-angle' as string]: `${angle}deg`,
                ['--dwp-out-x' as string]: outward.x.toFixed(3),
                ['--dwp-out-y' as string]: outward.y.toFixed(3),
                ['--dwp-stagger' as string]: `${Math.round(Math.abs(index - middle) * 45)}ms`,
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
  )
}
