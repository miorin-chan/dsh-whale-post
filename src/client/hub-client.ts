/** Structural runtime bridge to optional `sidebarActivityHub` v1 (no static package dependency). */

export const ACTIVITY_HUB_SERVICE = 'sidebarActivityHub'

export interface ActivityItem {
  readonly id: string
  readonly title: string
  readonly kindLabel: string
  readonly subtitle?: string
  readonly meta?: string
  readonly timestamp: number
  readonly urgency: 'attention' | 'active' | 'warning' | 'info'
  readonly tone?: 'brand' | 'warn' | 'error' | 'muted'
  readonly interactive?: boolean
  readonly active?: boolean
  readonly receipt?: 'success' | 'error'
  readonly tooltip?: string
  readonly ariaHasPopup?: 'dialog' | 'menu'
  readonly navigation?: boolean
  readonly current?: boolean
  readonly sessionId?: string
}

export interface ActivityRow {
  readonly key: string
  readonly sourceId: string
  readonly item: ActivityItem
}

export interface ActivityFeedSnapshot {
  readonly rows: readonly ActivityRow[]
  readonly attentionKeys: readonly string[]
  readonly attentionRevision: number
}

export interface ReadableSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface CompatibleActivityHub {
  readonly version: 1
  readonly surface: ReadableSource<{ readonly wide: boolean; readonly listVisible: boolean }>
  readonly feed: ReadableSource<ActivityFeedSnapshot>
  activate(
    sourceId: string,
    itemId: string,
    context: {
      readonly rowElement: HTMLButtonElement
      readonly event: MouseEvent
      readonly surface: 'sidebar' | 'popover' | 'overlay'
      readonly closePopover?: () => void
      readonly focusFallback?: () => void
    },
    expected?: ActivityItem,
  ): void
  suppressAutoExpand?(): () => void
}

export type HubStatus = 'missing' | 'upgrade' | 'connected'
export interface HubConnection { readonly status: HubStatus; readonly hub: CompatibleActivityHub | null }

export interface HubBridge {
  readonly connection: ReadableSource<HubConnection>
  attach(candidate: unknown): () => void
  dispose(): void
}

export function isReadable(v: unknown): v is ReadableSource<unknown> {
  return typeof v === 'object' && v !== null
    && typeof (v as Record<string, unknown>).getSnapshot === 'function'
    && typeof (v as Record<string, unknown>).subscribe === 'function'
}

export function isCompatibleHub(value: unknown): value is CompatibleActivityHub {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return r.version === 1 && isReadable(r.surface) && isReadable(r.feed) && typeof r.activate === 'function'
}

export function createHubBridge(): HubBridge {
  let state: HubConnection = { status: 'missing', hub: null }
  let token = 0
  let disposed = false
  const listeners = new Set<() => void>()

  const emit = (next: HubConnection) => {
    if (state.status === next.status && state.hub === next.hub) return
    state = next
    for (const l of [...listeners]) l()
  }

  return {
    connection: {
      getSnapshot: () => state,
      subscribe: (l) => {
        if (disposed) return () => {}
        listeners.add(l)
        return () => { listeners.delete(l) }
      },
    },
    attach(candidate) {
      if (disposed) return () => {}
      const id = ++token
      emit(isCompatibleHub(candidate) ? { status: 'connected', hub: candidate } : { status: 'upgrade', hub: null })
      return () => { if (!disposed && token === id) emit({ status: 'missing', hub: null }) }
    },
    dispose() {
      if (disposed) return
      disposed = true
      token += 1
      state = { status: 'missing', hub: null }
      listeners.clear()
    },
  }
}
