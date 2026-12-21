/** Persistent localStorage preferences and validated local custom-avatar import. */

export type WhaleSkin = 'sticker-whale' | 'whale-girl' | 'custom'
export type WaterZone = 'margin' | 'free' | 'dock'
export type MaxVisibleCount = 1 | 2 | 4 | 6 | 8 | 'unlimited'
export type CasualVisitCadence = 'off' | 'quick' | 'short' | 'medium' | 'long'
export type ActiveCasualVisitCadence = Exclude<CasualVisitCadence, 'off'>
export interface CustomImageAsset { readonly dataUrl: string; readonly name: string }

export const CASUAL_VISIT_RANGES_MS: Record<ActiveCasualVisitCadence, readonly [number, number]> = {
  quick: [5_000, 30_000],
  short: [5 * 60_000, 12 * 60_000],
  medium: [12 * 60_000, 30 * 60_000],
  long: [30 * 60_000, 60 * 60_000],
}

export interface WhalePreferences {
  readonly skin: WhaleSkin
  readonly customImage: CustomImageAsset | null
  readonly zone: WaterZone
  readonly dragOverridesZone: boolean
  readonly maxVisible: MaxVisibleCount
  readonly soundEnabled: boolean
  readonly sizeJitter: boolean
  readonly onlyOtherSessions: boolean
  readonly suppressAutoExpand: boolean
  readonly casualVisit: CasualVisitCadence
  readonly singleVisitor: boolean
}

export type PreferenceKey = keyof WhalePreferences
export type CustomImageError = 'invalidFormat' | 'tooLarge' | 'unsafeSvg' | 'readFailed' | 'saveFailed'
export type CustomImageResult = { readonly ok: true; readonly asset: CustomImageAsset } | { readonly ok: false; readonly error: CustomImageError }

export const PREF_KEYS: Record<PreferenceKey, string> = {
  skin: 'dsh.whale-post.skin.v1',
  customImage: 'dsh.whale-post.custom-image.v1',
  zone: 'dsh.whale-post.zone.v1',
  dragOverridesZone: 'dsh.whale-post.drag-overrides-zone.v1',
  maxVisible: 'dsh.whale-post.max-visible.v1',
  soundEnabled: 'dsh.whale-post.sound-enabled.v1',
  sizeJitter: 'dsh.whale-post.size-jitter.v1',
  onlyOtherSessions: 'dsh.whale-post.only-other-sessions.v1',
  suppressAutoExpand: 'dsh.whale-post.suppress-auto-expand.v1',
  casualVisit: 'dsh.whale-post.casual-visit.v1',
  singleVisitor: 'dsh.whale-post.single-visitor.v1',
}

export const DEFAULT_PREFERENCES: WhalePreferences = {
  skin: 'whale-girl',
  customImage: null,
  zone: 'margin',
  dragOverridesZone: false,
  maxVisible: 4,
  soundEnabled: true,
  sizeJitter: false,
  onlyOtherSessions: false,
  suppressAutoExpand: true,
  casualVisit: 'off',
  singleVisitor: true,
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
}
const ALLOWED_MIMES = new Set(Object.values(MIME_BY_EXT))
const SAFE_DATA_URL_RE = /^data:image\/(?:png|webp|gif|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const MAX_RAW_BYTES = 2 * 1024 * 1024
const MAX_DATA_URL_LEN = 560_000
const MAX_RASTER_EDGE = 256

export function isValidCustomImageAsset(v: unknown): v is CustomImageAsset {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return typeof r.name === 'string' && r.name.trim().length > 0 && r.name.length <= 160
    && typeof r.dataUrl === 'string' && r.dataUrl.length <= MAX_DATA_URL_LEN && SAFE_DATA_URL_RE.test(r.dataUrl)
}

export function validateSvgText(svg: string): boolean {
  const s = svg.trim()
  return /<svg[\s>]/i.test(s)
    && !/<(?:script|foreignObject|iframe|object|embed)\b/i.test(s)
    && !/\bon[a-z]+\s*=/i.test(s)
    && !/(?:href|xlink:href)\s*=\s*['"]\s*(?:javascript|data\s*:\s*text\/html)/i.test(s)
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64')
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

function downscaleRaster(dataUrl: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width
        const h = img.naturalHeight || img.height
        if (w <= 0 || h <= 0) return resolve(null)
        const scale = Math.min(1, MAX_RASTER_EDGE / Math.max(w, h))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(w * scale))
        canvas.height = Math.max(1, Math.round(h * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        const webp = canvas.toDataURL('image/webp', 0.9)
        resolve(webp.startsWith('data:image/webp;base64,') ? webp : canvas.toDataURL('image/png'))
      } catch { resolve(null) }
    }
    img.onerror = () => resolve(null)
    img.src = dataUrl
  })
}

export async function prepareCustomImage(
  file: Pick<File, 'name' | 'type' | 'size' | 'arrayBuffer'>,
): Promise<CustomImageResult> {
  const lower = file.name.trim().toLowerCase()
  const mime = ALLOWED_MIMES.has(file.type.trim().toLowerCase())
    ? file.type.trim().toLowerCase()
    : Object.entries(MIME_BY_EXT).find(([ext]) => lower.endsWith(ext))?.[1]
  if (!mime) return { ok: false, error: 'invalidFormat' }
  if (file.size <= 0) return { ok: false, error: 'readFailed' }
  if (file.size > MAX_RAW_BYTES) return { ok: false, error: 'tooLarge' }

  let bytes: Uint8Array
  try { bytes = new Uint8Array(await file.arrayBuffer()) } catch { return { ok: false, error: 'readFailed' } }
  if (bytes.byteLength === 0) return { ok: false, error: 'readFailed' }
  if (mime === 'image/svg+xml' && !validateSvgText(new TextDecoder().decode(bytes))) {
    return { ok: false, error: 'unsafeSvg' }
  }

  let dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`
  // Preserve animated GIFs and vector SVGs; downscale large static rasters for localStorage headroom.
  if ((mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp') && dataUrl.length > 160_000) {
    const shrunk = await downscaleRaster(dataUrl)
    if (shrunk && shrunk.length < dataUrl.length) dataUrl = shrunk
  }
  if (dataUrl.length > MAX_DATA_URL_LEN) return { ok: false, error: 'tooLarge' }

  const asset: CustomImageAsset = { dataUrl, name: file.name.trim().slice(0, 120) || 'custom-whale' }
  return isValidCustomImageAsset(asset) ? { ok: true, asset } : { ok: false, error: 'invalidFormat' }
}

export interface PreferencesStore {
  getSnapshot(): WhalePreferences
  subscribe(listener: () => void): () => void
  set<K extends PreferenceKey>(key: K, value: WhalePreferences[K]): boolean
  dispose(): void
}

function readAll(storage: Storage | null): WhalePreferences {
  if (!storage) return DEFAULT_PREFERENCES
  const get = (k: string) => { try { return storage.getItem(k) } catch { return null } }
  const bool = (k: string, fb: boolean) => { const v = get(k); return v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : fb }
  const skin = get(PREF_KEYS.skin)
  const zone = get(PREF_KEYS.zone)
  const maxRaw = get(PREF_KEYS.maxVisible)
  const casualVisitRaw = get(PREF_KEYS.casualVisit)
  let customImage: CustomImageAsset | null = null
  const imgRaw = get(PREF_KEYS.customImage)
  if (imgRaw) try { const parsed: unknown = JSON.parse(imgRaw); if (isValidCustomImageAsset(parsed)) customImage = parsed } catch {}
  return {
    skin: skin === 'sticker-whale' || skin === 'whale-girl' || skin === 'custom' ? skin : DEFAULT_PREFERENCES.skin,
    customImage,
    zone: zone === 'margin' || zone === 'free' || zone === 'dock' ? zone : DEFAULT_PREFERENCES.zone,
    dragOverridesZone: bool(PREF_KEYS.dragOverridesZone, DEFAULT_PREFERENCES.dragOverridesZone),
    maxVisible: maxRaw === '1' ? 1 : maxRaw === '2' ? 2 : maxRaw === '6' ? 6 : maxRaw === '8' ? 8 : maxRaw === 'unlimited' ? 'unlimited' : 4,
    soundEnabled: bool(PREF_KEYS.soundEnabled, DEFAULT_PREFERENCES.soundEnabled),
    sizeJitter: bool(PREF_KEYS.sizeJitter, DEFAULT_PREFERENCES.sizeJitter),
    onlyOtherSessions: bool(PREF_KEYS.onlyOtherSessions, DEFAULT_PREFERENCES.onlyOtherSessions),
    suppressAutoExpand: bool(PREF_KEYS.suppressAutoExpand, DEFAULT_PREFERENCES.suppressAutoExpand),
    casualVisit: casualVisitRaw === 'quick' || casualVisitRaw === 'short' || casualVisitRaw === 'medium' || casualVisitRaw === 'long' || casualVisitRaw === 'off'
      ? casualVisitRaw
      : DEFAULT_PREFERENCES.casualVisit,
    singleVisitor: bool(PREF_KEYS.singleVisitor, DEFAULT_PREFERENCES.singleVisitor),
  }
}

export function createPreferencesStore(
  storage: Storage | null = (() => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } })(),
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = typeof window === 'undefined' ? null : window,
): PreferencesStore {
  let state = readAll(storage)
  let disposed = false
  const listeners = new Set<() => void>()
  const tracked = new Set<string>(Object.values(PREF_KEYS))
  const emit = () => { for (const l of [...listeners]) l() }

  const onStorage = (event: Event) => {
    if (disposed) return
    const key = (event as StorageEvent).key
    if (key != null && !tracked.has(key)) return
    const next = readAll(storage)
    if (JSON.stringify(state) === JSON.stringify(next)) return
    state = next
    emit()
  }
  if (typeof target?.addEventListener === 'function') target.addEventListener('storage', onStorage)

  return {
    getSnapshot: () => state,
    subscribe: (l) => { if (disposed) return () => {}; listeners.add(l); return () => { listeners.delete(l) } },
    set(key, value) {
      if (disposed || (key === 'customImage' && value !== null && !isValidCustomImageAsset(value))) return false
      const next: WhalePreferences = { ...state, [key]: value }
      if (JSON.stringify(state) !== JSON.stringify(next)) { state = next; emit() }
      if (!storage) return false
      try {
        const sk = PREF_KEYS[key]
        if (key === 'customImage') value === null ? storage.removeItem(sk) : storage.setItem(sk, JSON.stringify(value))
        else storage.setItem(sk, typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
        return true
      } catch { return false }
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (typeof target?.removeEventListener === 'function') target.removeEventListener('storage', onStorage)
      listeners.clear()
    },
  }
}
