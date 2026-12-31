import { createProfilePreferences, type ProfileForm } from '@miorin/dsh-client-preferences/profile'
import {
  booleanPreferenceCodec,
  createKeyedPreferencesStore,
  enumPreferenceCodec,
  jsonPreferenceCodec,
  notifyPreferenceListeners,
  resolveLocalStorage,
  type PreferenceCodec,
  type StorageEventTargetLike,
} from '@miorin/dsh-client-preferences/storage'
import { BUILT_IN_SKINS, CADENCES, PROFILE_DEFAULTS, type WhaleProfile } from '../lib/profile.js'

export type WhaleSkin = WhaleProfile['skin'] | 'custom'
export const WHALE_SIZES = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200] as const
export type WhaleSize = typeof WHALE_SIZES[number]
export type WaterZone = 'margin' | 'free' | 'dock'
export type MaxVisibleCount = 1 | 2 | 4 | 6 | 8 | 'unlimited'
export type CasualVisitCadence = WhaleProfile['casualVisit']
export type ActiveCasualVisitCadence = Exclude<CasualVisitCadence, 'off'>
export interface CustomImageAsset { readonly dataUrl: string; readonly name: string }

export const CASUAL_VISIT_RANGES_MS: Record<ActiveCasualVisitCadence, readonly [number, number]> = {
  quick: [5_000, 30_000],
  short: [5 * 60_000, 12 * 60_000],
  medium: [12 * 60_000, 30 * 60_000],
}

export type DevicePreferences = {
  readonly skin: 'custom' | null
  readonly sizePercent: WhaleSize
  readonly customImage: CustomImageAsset | null
  readonly zone: WaterZone
  readonly dragOverridesZone: boolean
  readonly maxVisible: MaxVisibleCount
  readonly soundEnabled: boolean
}

export interface WhalePreferences extends Omit<WhaleProfile, 'skin'>, Omit<DevicePreferences, 'skin'> {
  readonly skin: WhaleSkin
}

export type PreferenceKey = keyof WhalePreferences
export type CustomImageError = 'invalidFormat' | 'tooLarge' | 'unsafeSvg' | 'readFailed' | 'saveFailed'
export type CustomImageResult = { readonly ok: true; readonly asset: CustomImageAsset } | { readonly ok: false; readonly error: CustomImageError }

const DEVICE_KEYS: Record<keyof DevicePreferences, string> = {
  skin: 'dsh.whale-post.skin.v1',
  sizePercent: 'dsh.whale-post.size-percent.v1',
  customImage: 'dsh.whale-post.custom-image.v1',
  zone: 'dsh.whale-post.zone.v1',
  dragOverridesZone: 'dsh.whale-post.drag-overrides-zone.v1',
  maxVisible: 'dsh.whale-post.max-visible.v1',
  soundEnabled: 'dsh.whale-post.sound-enabled.v1',
}

export const PREF_KEYS: Record<PreferenceKey, string> = {
  ...DEVICE_KEYS,
  sizeJitter: 'dsh.whale-post.size-jitter.v1',
  onlyOtherSessions: 'dsh.whale-post.only-other-sessions.v1',
  suppressAutoExpand: 'dsh.whale-post.suppress-auto-expand.v1',
  casualVisit: 'dsh.whale-post.casual-visit.v1',
  singleVisitor: 'dsh.whale-post.single-visitor.v1',
}

export const DEFAULT_PREFERENCES: WhalePreferences = {
  ...PROFILE_DEFAULTS,
  sizePercent: 100,
  customImage: null,
  zone: 'margin',
  dragOverridesZone: false,
  maxVisible: 4,
  soundEnabled: true,
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
}
const ALLOWED_MIMES = new Set(Object.values(MIME_BY_EXT))
const SAFE_DATA_URL_RE = /^data:image\/(?:png|webp|gif|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/
const MAX_RAW_BYTES = 2 * 1024 * 1024
const MAX_DATA_URL_LEN = 560_000
export const MAX_RASTER_EDGE = 512
const FALLBACK_RASTER_EDGE = 256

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

function downscaleRaster(dataUrl: string, maxEdge = MAX_RASTER_EDGE): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width
        const h = img.naturalHeight || img.height
        if (w <= 0 || h <= 0) return resolve(null)
        const scale = Math.min(1, maxEdge / Math.max(w, h))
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
  // Preserve animated GIFs and vector SVGs; downscale large static rasters to 512px (falling back to 256px for localStorage headroom).
  if ((mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp') && dataUrl.length > 160_000) {
    const rawDataUrl = dataUrl
    const shrunk = await downscaleRaster(rawDataUrl, MAX_RASTER_EDGE)
    if (shrunk && shrunk.length < dataUrl.length) dataUrl = shrunk
    if (dataUrl.length > MAX_DATA_URL_LEN) {
      const fallback = await downscaleRaster(rawDataUrl, FALLBACK_RASTER_EDGE)
      if (fallback && fallback.length < dataUrl.length) dataUrl = fallback
    }
  }
  if (dataUrl.length > MAX_DATA_URL_LEN) return { ok: false, error: 'tooLarge' }

  const asset: CustomImageAsset = { dataUrl, name: file.name.trim().slice(0, 120) || 'custom-whale' }
  return isValidCustomImageAsset(asset) ? { ok: true, asset } : { ok: false, error: 'invalidFormat' }
}

export type PreferencesStore = ReturnType<typeof createPreferencesStore>

const MAX_VISIBLE_VALUES = new Set<MaxVisibleCount>([1, 2, 4, 6, 8, 'unlimited'])

const maxVisibleCodec: PreferenceCodec<MaxVisibleCount> = {
  parse(raw) {
    if (raw === '1') return 1
    if (raw === '2') return 2
    if (raw === '6') return 6
    if (raw === '8') return 8
    if (raw === 'unlimited') return 'unlimited'
    return DEFAULT_PREFERENCES.maxVisible
  },
  format: value => String(value),
  validate: value => MAX_VISIBLE_VALUES.has(value),
  equals: Object.is,
}

const customImageCodec: PreferenceCodec<CustomImageAsset | null> = {
  ...jsonPreferenceCodec<CustomImageAsset | null>(
    raw => (isValidCustomImageAsset(raw) ? raw : null),
    { removeWhenNull: true },
  ),
  validate: value => value === null || isValidCustomImageAsset(value),
}

const DEVICE_CODECS = {
  skin: {
    parse: raw => raw === 'custom' ? 'custom' : null,
    format: value => value,
  } satisfies PreferenceCodec<DevicePreferences['skin']>,
  sizePercent: jsonPreferenceCodec(raw => WHALE_SIZES.find(size => size === raw) ?? DEFAULT_PREFERENCES.sizePercent),
  customImage: customImageCodec,
  zone: enumPreferenceCodec(['margin', 'free', 'dock'], DEFAULT_PREFERENCES.zone),
  dragOverridesZone: booleanPreferenceCodec(DEFAULT_PREFERENCES.dragOverridesZone, 'binary'),
  maxVisible: maxVisibleCodec,
  soundEnabled: booleanPreferenceCodec(DEFAULT_PREFERENCES.soundEnabled, 'binary'),
} as const

function binary(raw: string | null) {
  if (raw === '1' || raw === 'true') return true
  if (raw === '0' || raw === 'false') return false
  return undefined
}

export function createPreferencesStore(
  form: ProfileForm<WhaleProfile>,
  storage?: Storage | null,
  target?: StorageEventTargetLike | null,
) {
  function field<K extends keyof WhaleProfile>(
    key: K, validate: (value: unknown) => value is WhaleProfile[K],
  ) {
    const defaultValue = PROFILE_DEFAULTS[key]
    const readLegacy = () => {
      const raw = resolveLocalStorage(storage)?.getItem(PREF_KEYS[key]) ?? null
      const value = typeof defaultValue === 'boolean' ? binary(raw) : raw
      return validate(value) ? value : undefined
    }
    return {
      defaultValue, validate, readLegacy,
      clearLegacy(value: WhaleProfile[K]) {
        if (readLegacy() === value) resolveLocalStorage(storage)?.removeItem?.(PREF_KEYS[key])
      },
    }
  }

  const isBoolean = (value: unknown) => typeof value === 'boolean'
  const profile = createProfilePreferences<WhaleProfile>(form, {
    skin: field('skin', (v): v is WhaleProfile['skin'] => BUILT_IN_SKINS.some(skin => skin === v)),
    sizeJitter: field('sizeJitter', isBoolean),
    onlyOtherSessions: field('onlyOtherSessions', isBoolean),
    suppressAutoExpand: field('suppressAutoExpand', isBoolean),
    casualVisit: field('casualVisit', (v): v is CasualVisitCadence => CADENCES.some(cadence => cadence === v)),
    singleVisitor: field('singleVisitor', isBoolean),
  })
  const device = createKeyedPreferencesStore<DevicePreferences>({
    keys: DEVICE_KEYS, codecs: DEVICE_CODECS, storage, target, onWriteFailure: 'temporary',
  })

  // Keep one stable snapshot for the overlay, including when only the local override changes.
  const merge = (): WhalePreferences => {
    const shared = profile.getSnapshot()
    const local = device.getSnapshot()
    return { ...shared, ...local, skin: local.skin ?? shared.skin }
  }
  const getStatus = () => {
    const { status } = form.getSnapshot()
    return status === 'ready' && !profile.isReady() ? 'loading' : status
  }
  const listeners = new Set<() => void>()
  let current = merge()
  let status = getStatus()
  const refresh = () => {
    current = merge()
    status = getStatus()
    notifyPreferenceListeners(listeners)
  }
  profile.subscribe(refresh)
  device.subscribe(refresh)
  // Loading → unavailable can leave both the values and writability unchanged.
  const stopStatus = form.subscribe(() => { if (getStatus() !== status) refresh() })
  return {
    device, profile,
    status: () => status,
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async saveSkin(next: WhaleSkin) {
      if (next === 'custom') return device.set('skin', next)
      const custom = current.skin === 'custom'
      if (!await profile.set('skin', next)) return false
      return !custom || device.set('skin', null)
    },
    dispose() {
      stopStatus()
      listeners.clear()
      profile.dispose()
      device.dispose()
    },
  }
}
