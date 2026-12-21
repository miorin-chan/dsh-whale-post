/** Structural runtime bridge to optional `quickPhrases` v1 service (no static package dependency). */

import type { ReadableSource } from './hub-client.js'

export const QUICK_PHRASES_SERVICE = 'quickPhrases'

export interface QuickPhraseItem {
  readonly id: string
  readonly label: string
  readonly displayLabel: string
  readonly text: string
}

export interface QuickPhrasesStateSnapshot {
  readonly phrases: readonly QuickPhraseItem[]
  readonly handoffEnabled: boolean
  readonly writable: boolean
  readonly presenterCount: number
}

export interface ActiveComposerSnapshot {
  readonly sessionId: string | null
  readonly hasDraft: boolean
  readonly draft: string
  readonly draftRev: number
  readonly lastEditAt: number
  readonly editable: boolean
  readonly menuOpen: boolean
  readonly appliedIds: readonly string[]
  readonly cardElement: HTMLElement | null
}

export interface CompatibleQuickPhrases {
  readonly version: 1
  readonly state: ReadableSource<QuickPhrasesStateSnapshot>
  readonly composer: ReadableSource<ActiveComposerSnapshot>
  togglePhrase(phraseId: string): 'added' | 'removed' | 'noop'
  openManager(options?: { readonly start?: 'list' | 'add'; readonly initialText?: string }): void
  registerPresenter(presenter: { readonly id: string; onSummon(): void }): () => void
}

export type PhrasesStatus = 'missing' | 'upgrade' | 'connected'
export interface PhrasesConnection {
  readonly status: PhrasesStatus
  readonly service: CompatibleQuickPhrases | null
}

export interface PhrasesBridge {
  readonly connection: ReadableSource<PhrasesConnection>
  attach(candidate: unknown): () => void
  onSummon(listener: () => void): () => void
  dispose(): void
}

function isReadable(value: unknown): value is ReadableSource<unknown> {
  return typeof value === 'object' && value !== null
    && typeof (value as Record<string, unknown>).getSnapshot === 'function'
    && typeof (value as Record<string, unknown>).subscribe === 'function'
}

export function isCompatibleQuickPhrases(value: unknown): value is CompatibleQuickPhrases {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return record.version === 1
    && isReadable(record.state)
    && isReadable(record.composer)
    && typeof record.togglePhrase === 'function'
    && typeof record.openManager === 'function'
    && typeof record.registerPresenter === 'function'
}

export function createPhrasesBridge(): PhrasesBridge {
  let state: PhrasesConnection = { status: 'missing', service: null }
  let token = 0
  let disposed = false
  let unregisterPresenter: (() => void) | null = null
  const listeners = new Set<() => void>()
  const summonListeners = new Set<() => void>()

  const emit = (next: PhrasesConnection) => {
    if (state.status === next.status && state.service === next.service) return
    state = next
    for (const listener of [...listeners]) listener()
  }

  const clearPresenter = () => {
    const fn = unregisterPresenter
    unregisterPresenter = null
    try { fn?.() } catch {}
  }

  return {
    connection: {
      getSnapshot: () => state,
      subscribe(listener) {
        if (disposed) return () => {}
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    attach(candidate) {
      if (disposed) return () => {}
      const id = ++token
      clearPresenter()
      if (isCompatibleQuickPhrases(candidate)) {
        unregisterPresenter = candidate.registerPresenter({
          id: 'dsh-whale-post',
          onSummon() {
            if (disposed) return
            for (const listener of [...summonListeners]) listener()
          },
        })
        emit({ status: 'connected', service: candidate })
      } else {
        emit({ status: 'upgrade', service: null })
      }
      return () => {
        if (disposed || token !== id) return
        clearPresenter()
        emit({ status: 'missing', service: null })
      }
    },
    onSummon(listener) {
      if (disposed) return () => {}
      summonListeners.add(listener)
      return () => { summonListeners.delete(listener) }
    },
    dispose() {
      if (disposed) return
      disposed = true
      token += 1
      clearPresenter()
      state = { status: 'missing', service: null }
      listeners.clear()
      summonListeners.clear()
    },
  }
}
