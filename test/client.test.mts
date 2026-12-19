import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { ActivityFeedSnapshot, ActivityItem, ActivityRow, CompatibleActivityHub } from '../src/client/hub-client.js'
import type { PondGeometry } from '../src/client/pond-layout.js'
import type { SoundCue } from '../src/client/sound.js'

const require = createRequire(import.meta.url)

type Client = typeof import('../src/client/index.js')
type Registration = { id: string; factory: (req: (id: string) => unknown) => Client }
let registration: Registration | undefined
;(globalThis as Record<string, unknown>).window = {
  __ModuleLoader__: {
    load(entry: Registration) { registration = entry },
  },
}
const bundle = '../client.js'
await import(bundle)
assert.ok(registration)
assert.equal(registration.id, '@miorin/dsh-whale-post')

const noopIcon = () => null
const stubPrimitives = {
  Button: ({ children, ...props }: Record<string, unknown>) => React.createElement('button', { type: 'button', ...props }, children as React.ReactNode),
  IconCloseOutlineRegular: noopIcon,
  IconEyeOutlineMedium: noopIcon,
  IconLayersOutlineMedium: noopIcon,
  IconPanelLeftOutlineMedium: noopIcon,
  IconPlayOutlineRegular: noopIcon,
  IconRefreshOutlineRegular: noopIcon,
  IconSparkleMedium: noopIcon,
  IconSpeakerOutlineMedium: noopIcon,
  IconUploadOutlineMedium: noopIcon,
  IconUsersOutlineMedium: noopIcon,
  SegmentedControl: ({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) =>
    React.createElement('div', { id, role: 'tablist', 'aria-label': label, 'data-value': value },
      options.map(o => React.createElement('button', { key: o.value, type: 'button', role: 'tab', 'aria-selected': o.value === value, onClick: () => onChange(o.value) }, o.label))),
  StateDot: ({ state }: { state: string }) => React.createElement('span', { 'data-state-dot': state }),
  Switch: ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) =>
    React.createElement('button', { type: 'button', role: 'switch', 'aria-label': label, 'aria-checked': checked, onClick: () => onChange(!checked) }),
}

const plugin = registration.factory((id) => {
  if (id === '@deepseek-ai/dsh-client-ui-primitives') return stubPrimitives
  return require(id)
})

function makeMemoryStorage(throwOnSet = false): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear() { map.clear() },
    getItem(k: string) { return map.get(k) ?? null },
    key(i: number) { return [...map.keys()][i] ?? null },
    removeItem(k: string) { map.delete(k) },
    setItem(k: string, v: string) {
      if (throwOnSet) throw new Error('QuotaExceededError')
      map.set(k, v)
    },
  }
}

function makeRow(id: string, overrides: Partial<ActivityItem> = {}, sourceId = 'approvals'): ActivityRow {
  return {
    key: `${sourceId}:${id}`,
    sourceId,
    item: {
      id,
      title: `Item ${id}`,
      kindLabel: 'Approval',
      subtitle: 'Session A',
      timestamp: 1000,
      urgency: 'attention',
      tone: 'warn',
      interactive: true,
      ariaHasPopup: 'dialog',
      sessionId: 'sess-1',
      ...overrides,
    },
  }
}

function makeFeed(rows: readonly ActivityRow[]): ActivityFeedSnapshot {
  return {
    rows,
    attentionKeys: rows.filter(r => r.item.urgency === 'attention' && !r.item.receipt).map(r => r.key),
    attentionRevision: 1,
  }
}

const WIDE_GEOM: PondGeometry = {
  width: 1440,
  height: 900,
  safeLeft: 320,
  safeRight: 1386,
  safeTop: 94,
  safeBottom: 726,
  contentLeft: 460,
  contentRight: 1240,
  narrow: false,
}

const NARROW_GEOM: PondGeometry = {
  width: 640,
  height: 760,
  safeLeft: 54,
  safeRight: 586,
  safeTop: 94,
  safeBottom: 586,
  contentLeft: 54,
  contentRight: 586,
  narrow: true,
}

test('registers locale (8 languages with key parity), settings, overlay, weak hub bridge, and disposes cleanly', () => {
  assert.deepEqual(plugin.inject, ['locale', 'slots', 'layout'])
  const locales = Object.keys(plugin.LABELS)
  assert.deepEqual(locales.sort(), ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh'])
  const enKeys = Object.keys(plugin.LABELS.en).sort()
  for (const code of locales) {
    assert.deepEqual(Object.keys(plugin.LABELS[code as keyof typeof plugin.LABELS]).sort(), enKeys, `locale ${code} matches en keys`)
  }

  const effects: (() => void)[] = []
  const registeredLocale = new Map<string, unknown>()
  const registeredSlots = new Map<string, { name: string; order?: number }>()
  let hubScopeFn: ((scope: unknown) => void) | undefined

  const ctx = {
    effect(fn: () => (() => void) | void) {
      const dispose = fn()
      if (typeof dispose === 'function') effects.push(dispose)
      return dispose
    },
    locale: {
      register(ns: string, labels: unknown) {
        registeredLocale.set(ns, labels)
        return () => { registeredLocale.delete(ns) }
      },
    },
    slots: {
      inject(_name: string, mount: () => () => void) { return mount() },
      register(opts: { name: string; id?: string; key?: string; order?: number }) {
        const k = `${opts.name}:${opts.id ?? opts.key}`
        registeredSlots.set(k, opts)
        return () => { registeredSlots.delete(k) }
      },
    },
    layout: { toggleSidebar() {} },
    inject(deps: string[], fn: (scope: unknown) => void) {
      if (deps.includes('sidebarActivityHub')) hubScopeFn = fn
    },
  }

  plugin.apply(ctx as never)
  assert.ok(registeredLocale.has('dsh-whale-post'))
  assert.ok(registeredSlots.has('plugins.bundle.config:@miorin/dsh-whale-post'))
  assert.equal(registeredSlots.get('shell.overlay:dsh-whale-post')?.order, 95)
  assert.equal(typeof hubScopeFn, 'function')

  for (const dispose of effects) dispose()
  assert.equal(registeredLocale.size, 0)
  assert.equal(registeredSlots.size, 0)
})

test('hub bridge distinguishes compatible v1 hub, legacy/incompatible hub, and detach', () => {
  const bridge = plugin.createHubBridge()
  assert.equal(bridge.connection.getSnapshot().status, 'missing')

  const releaseLegacy = bridge.attach({ version: 1, registerSource: () => () => {} })
  assert.equal(bridge.connection.getSnapshot().status, 'upgrade')
  releaseLegacy()
  assert.equal(bridge.connection.getSnapshot().status, 'missing')

  const hub: CompatibleActivityHub = {
    version: 1,
    surface: { getSnapshot: () => ({ wide: true, listVisible: false }), subscribe: () => () => {} },
    feed: { getSnapshot: () => makeFeed([]), subscribe: () => () => {} },
    activate() {},
    suppressAutoExpand: () => () => {},
  }
  const releaseValid = bridge.attach(hub)
  assert.equal(bridge.connection.getSnapshot().status, 'connected')
  assert.equal(bridge.connection.getSnapshot().hub, hub)

  releaseValid()
  assert.equal(bridge.connection.getSnapshot().status, 'missing')
  bridge.dispose()
})

test('preferences persist, sync across tabs, handle storage failure, and validate/reject custom images', async () => {
  const storage = makeMemoryStorage()
  const listeners = new Set<(e: Event) => void>()
  const win = {
    addEventListener(_type: string, fn: (e: Event) => void) { listeners.add(fn) },
    removeEventListener(_type: string, fn: (e: Event) => void) { listeners.delete(fn) },
  }
  const store = plugin.createPreferencesStore(storage, win as never)
  assert.deepEqual(store.getSnapshot(), plugin.DEFAULT_PREFERENCES)

  assert.equal(store.set('skin', 'sticker-whale'), true)
  assert.equal(store.set('zone', 'dock'), true)
  assert.equal(store.set('maxVisible', 8), true)
  assert.equal(storage.getItem(plugin.PREF_KEYS.maxVisible), '8')
  assert.equal(store.set('maxVisible', 'unlimited'), true)
  assert.equal(storage.getItem(plugin.PREF_KEYS.maxVisible), 'unlimited')
  assert.equal(store.set('soundEnabled', false), true)
  assert.equal(storage.getItem(plugin.PREF_KEYS.skin), 'sticker-whale')

  // Simulate cross-tab update
  storage.setItem(plugin.PREF_KEYS.zone, 'free')
  for (const l of listeners) l({ key: plugin.PREF_KEYS.zone } as StorageEvent)
  assert.equal(store.getSnapshot().zone, 'free')

  // Reject malformed customImage payload in store.set
  assert.equal(store.set('customImage', { dataUrl: 'javascript:alert(1)', name: 'bad.png' }), false)
  assert.equal(store.getSnapshot().customImage, null)

  // Storage failure updates live memory state but returns false
  const failing = plugin.createPreferencesStore(makeMemoryStorage(true), null)
  assert.equal(failing.set('soundEnabled', false), false)
  assert.equal(failing.getSnapshot().soundEnabled, false)
  failing.dispose()

  // Valid PNG, GIF, and clean SVG succeed
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
  const okPng = await plugin.prepareCustomImage({
    name: 'orca.png', type: 'image/png', size: pngBytes.byteLength,
    arrayBuffer: async () => pngBytes.buffer,
  })
  assert.equal(okPng.ok, true)

  const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  const okGif = await plugin.prepareCustomImage({
    name: 'dance.gif', type: 'image/gif', size: gifBytes.byteLength,
    arrayBuffer: async () => gifBytes.buffer,
  })
  assert.equal(okGif.ok, true)
  if (okGif.ok) assert.ok(okGif.asset.dataUrl.startsWith('data:image/gif;base64,'))

  const cleanSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/></svg>')
  const okSvg = await plugin.prepareCustomImage({
    name: 'whale.svg', type: 'image/svg+xml', size: cleanSvg.byteLength,
    arrayBuffer: async () => cleanSvg.buffer,
  })
  assert.equal(okSvg.ok, true)

  // Rejected cases: unsupported format, empty file, oversized file, unsafe SVGs
  const badFmt = await plugin.prepareCustomImage({
    name: 'notes.txt', type: 'text/plain', size: 12,
    arrayBuffer: async () => new Uint8Array([1]).buffer,
  })
  assert.deepEqual(badFmt, { ok: false, error: 'invalidFormat' })

  const emptyFile = await plugin.prepareCustomImage({
    name: 'empty.png', type: 'image/png', size: 0,
    arrayBuffer: async () => new ArrayBuffer(0),
  })
  assert.deepEqual(emptyFile, { ok: false, error: 'readFailed' })

  const hugeFile = await plugin.prepareCustomImage({
    name: 'huge.png', type: 'image/png', size: 3 * 1024 * 1024,
    arrayBuffer: async () => new ArrayBuffer(8),
  })
  assert.deepEqual(hugeFile, { ok: false, error: 'tooLarge' })

  for (const badMarkup of [
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"><circle r="5"/></svg>',
    '<svg><a href="javascript:alert(1)"></a></svg>',
    '<svg><foreignObject><div>x</div></foreignObject></svg>',
  ]) {
    const bytes = new TextEncoder().encode(badMarkup)
    const res = await plugin.prepareCustomImage({
      name: 'evil.svg', type: 'image/svg+xml', size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer,
    })
    assert.deepEqual(res, { ok: false, error: 'unsafeSvg' })
  }

  store.dispose()
  assert.equal(listeners.size, 0)
})

test('layout respects pointer guard, inward facing, narrow cap, and resize clamping', () => {
  const ptr = { x: 1320, y: 620 }
  const slot = plugin.allocateWhaleSlot({
    key: 'approvals:1', zone: 'margin', geom: WIDE_GEOM, occupied: [], pointer: ptr,
  })
  assert.ok(slot.x >= WIDE_GEOM.safeLeft && slot.x <= WIDE_GEOM.safeRight)
  assert.ok(slot.y >= WIDE_GEOM.safeTop && slot.y <= WIDE_GEOM.safeBottom)
  assert.ok(Math.hypot(slot.x - ptr.x, slot.y - ptr.y) >= plugin.POINTER_GUARD_RADIUS)
  assert.equal(plugin.facingForPosition(WIDE_GEOM.safeRight - 10, WIDE_GEOM), 'left')
  assert.equal(plugin.facingForPosition(WIDE_GEOM.safeLeft + 10, WIDE_GEOM), 'right')

  assert.equal(plugin.effectiveMaxVisible(8, WIDE_GEOM), 8)
  assert.equal(plugin.effectiveMaxVisible(8, NARROW_GEOM), 2)
  assert.equal(plugin.effectiveMaxVisible('unlimited', WIDE_GEOM), Infinity)
  assert.equal(plugin.effectiveMaxVisible('unlimited', NARROW_GEOM), Infinity)

  // Expanding past fixed margin slots uses spaced grid fallback cleanly for 8 / unlimited whales
  const crowd: { x: number; y: number }[] = []
  for (let i = 0; i < 12; i++) {
    const s = plugin.allocateWhaleSlot({ key: `crowd:${i}`, zone: 'margin', geom: WIDE_GEOM, occupied: crowd, pointer: null })
    assert.ok(s.x >= WIDE_GEOM.safeLeft && s.x <= WIDE_GEOM.safeRight)
    assert.ok(s.y >= WIDE_GEOM.safeTop && s.y <= WIDE_GEOM.safeBottom)
    crowd.push({ x: s.x, y: s.y })
  }

  const clamped = plugin.clampWhalePosition({ nx: 1, ny: 1 }, NARROW_GEOM, [{ x: NARROW_GEOM.safeRight, y: NARROW_GEOM.safeBottom }])
  assert.ok(clamped.x >= NARROW_GEOM.safeLeft && clamped.x <= NARROW_GEOM.safeRight)
  assert.ok(clamped.y >= NARROW_GEOM.safeTop && clamped.y <= NARROW_GEOM.safeBottom)

  // Regression: display:contents slot wrappers (0x0 rect) fall through to child box & avoid centered composer obstacle
  const dom = new JSDOM('<!doctype html><html><body><div data-slot="main"><div id="main-inner"></div></div><div data-slot="conversation.composer"><div id="comp-inner"></div></div></body></html>')
  Object.defineProperty(dom.window, 'innerWidth', { value: 1440 })
  Object.defineProperty(dom.window, 'innerHeight', { value: 900 })
  const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
  dom.window.document.querySelector('[data-slot="main"]')!.getBoundingClientRect = zero as never
  dom.window.document.getElementById('main-inner')!.getBoundingClientRect = () => ({ left: 280, top: 0, right: 1440, bottom: 900, width: 1160, height: 900 }) as never
  dom.window.document.querySelector('[data-slot="conversation.composer"]')!.getBoundingClientRect = zero as never
  dom.window.document.getElementById('comp-inner')!.getBoundingClientRect = () => ({ left: 480, top: 420, right: 1240, bottom: 560, width: 760, height: 140 }) as never
  const measured = plugin.measurePondGeometry(dom.window.document)
  assert.ok(measured.safeLeft >= 280 + 14 + plugin.WHALE_HALF_W, `safeLeft stays inside main column (got ${measured.safeLeft})`)
  assert.ok(measured.obstacle && measured.obstacle.top <= 400 && measured.obstacle.bottom >= 580)
  const avoidSlot = plugin.allocateWhaleSlot({ key: 'obs:1', zone: 'free', geom: measured, occupied: [], pointer: null })
  assert.ok(avoidSlot.x >= measured.safeLeft)
  dom.window.close()
})

test('lifecycle filters non-attention/navigation rows, enforces FIFO cap, click guard, dismiss/recall, and Inbox Zero', async () => {
  let clock = 1000
  const sounds: SoundCue[] = []
  const life = plugin.createWhaleLifecycle({
    now: () => clock,
    timings: {
      emergeSettleMs: 15, clickGuardMs: 180, feedbackHoldMs: 15, externalHoldMs: 15,
      diveDurationMs: 25, refillDelayMs: 15,
      rippleDurations: { emerge: 80, hover: 80, tap: 80, dive: 80, wake: 80, 'inbox-zero': 120 },
    },
    onSound: (cue) => sounds.push(cue),
  })

  const basePrefs = { ...plugin.DEFAULT_PREFERENCES, maxVisible: 2 as const }
  const rows: ActivityRow[] = [
    makeRow('1', { sessionId: 'sess-current' }),
    makeRow('2', { sessionId: 'sess-bg' }),
    makeRow('3', { sessionId: undefined }), // legacy / ACP source without sessionId
    makeRow('nav', { urgency: 'attention', navigation: true }),
    makeRow('job', { urgency: 'active' }),
    makeRow('ro', { urgency: 'attention', interactive: false }),
  ]

  // Initial backlog emerges silently (no emerge sound burst) and caps at 2 with 1 queued
  life.sync({ feed: makeFeed(rows), prefs: basePrefs, geom: WIDE_GEOM, currentSessionId: 'sess-current' })
  let snap = life.getSnapshot()
  assert.deepEqual(snap.whales.map(w => w.key), ['approvals:1', 'approvals:2'])
  assert.equal(snap.queuedCount, 1)
  assert.equal(sounds.length, 0)

  // Click guard blocks activation during first 180ms while emerging
  assert.equal(life.canActivate('approvals:1'), false)
  assert.equal(life.markActivated('approvals:1'), null)

  clock += 200
  assert.equal(life.canActivate('approvals:1'), true)
  const activated = life.markActivated('approvals:1')
  assert.equal(activated?.key, 'approvals:1')
  assert.deepEqual(sounds, ['tap'])

  // Dismissing whale 2 hides it without rejecting and exposes buoy count
  life.dismissWhale('approvals:2')
  assert.equal(life.getSnapshot().dismissedCount, 1)
  assert.equal(sounds.at(-1), 'dive')
  await new Promise(r => setTimeout(r, 60))

  // Staggered refill spawns queued whale 3 (with emerge sound)
  assert.ok(life.getSnapshot().whales.some(w => w.key === 'approvals:3'))
  assert.ok(sounds.includes('emerge'))

  // Recalling restores dismissed whale 2 when capacity permits
  life.recallDismissed()
  assert.equal(life.getSnapshot().dismissedCount, 0)

  // `onlyOtherSessions` skips current session's row (1) while keeping rows without sessionId (3)
  life.sync({
    feed: makeFeed([makeRow('1', { sessionId: 'sess-current' }), makeRow('3', { sessionId: undefined })]),
    prefs: { ...basePrefs, onlyOtherSessions: true },
    geom: WIDE_GEOM,
    currentSessionId: 'sess-current',
  })
  await new Promise(r => setTimeout(r, 60))
  assert.deepEqual(life.getSnapshot().whales.map(w => w.key), ['approvals:3'])

  // Shrinking maxVisible / narrow viewport trims excess non-active whales back into the queue
  life.sync({
    feed: makeFeed([makeRow('a', { sessionId: 'bg' }), makeRow('b', { sessionId: 'bg' }), makeRow('c', { sessionId: 'bg' })]),
    prefs: { ...basePrefs, maxVisible: 4, onlyOtherSessions: true },
    geom: WIDE_GEOM,
    currentSessionId: 'sess-current',
  })
  await new Promise(r => setTimeout(r, 60))
  assert.equal(life.getSnapshot().whales.length, 3)
  life.sync({
    feed: makeFeed([makeRow('a', { sessionId: 'bg' }), makeRow('b', { sessionId: 'bg' }), makeRow('c', { sessionId: 'bg' })]),
    prefs: { ...basePrefs, maxVisible: 4, onlyOtherSessions: true },
    geom: NARROW_GEOM,
    currentSessionId: 'sess-current',
  })
  await new Promise(r => setTimeout(r, 60))
  assert.equal(life.getSnapshot().whales.length, 2)
  assert.equal(life.getSnapshot().queuedCount, 1)

  // Restore single whale 3 and let user handle it with receipt='success' -> Inbox Zero ripple + clear sound!
  life.sync({
    feed: makeFeed([makeRow('3', { sessionId: undefined })]),
    prefs: { ...basePrefs, onlyOtherSessions: true },
    geom: WIDE_GEOM,
    currentSessionId: 'sess-current',
  })
  await new Promise(r => setTimeout(r, 60))
  clock += 300
  assert.ok(life.markActivated('approvals:3'))
  life.sync({
    feed: makeFeed([makeRow('3', { sessionId: undefined, receipt: 'success', interactive: false })]),
    prefs: { ...basePrefs, onlyOtherSessions: true },
    geom: WIDE_GEOM,
    currentSessionId: 'sess-current',
  })
  assert.equal(life.getSnapshot().whales[0]?.phase, 'feedback-ok')
  await new Promise(r => setTimeout(r, 30))
  snap = life.getSnapshot()
  assert.ok(snap.ripples.some(r => r.kind === 'inbox-zero'), 'Inbox Zero double-ring shimmer triggered')
  assert.equal(sounds.at(-1), 'clear', 'Inbox Zero plays twin harmonic clear cue instead of plain dive')

  life.dispose()
})

test('sound engine unlocks lazily, throttles emerge, respects mute/hidden, and disposes cleanly', () => {
  let clock = 1000
  let hidden = false
  let closed = false
  let created = 0
  let notes = 0

  const makeAudioCtx = () => {
    created += 1
    return {
      state: 'running',
      currentTime: 0,
      destination: {} as AudioNode,
      resume() {},
      close() { closed = true },
      createOscillator() {
        notes += 1
        return {
          type: 'sine',
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {}, start() {}, stop() {},
        } as unknown as OscillatorNode
      },
      createBiquadFilter() {
        return { type: 'lowpass', frequency: { setValueAtTime() {} }, Q: { setValueAtTime() {} }, connect() {} } as unknown as BiquadFilterNode
      },
      createGain() {
        return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } as unknown as GainNode
      },
    }
  }

  const engine = plugin.createSoundEngine({ now: () => clock, isDocumentHidden: () => hidden, createContext: makeAudioCtx })
  // Before user gesture unlock, emerge does not create AudioContext
  engine.play('emerge', true)
  assert.equal(created, 0)

  // Unlock + emerge plays once and throttles within 350ms
  engine.unlock()
  assert.equal(created, 1)
  engine.play('emerge', true)
  engine.play('emerge', true)
  assert.equal(notes, 1)

  clock += 400
  engine.play('emerge', false) // muted
  assert.equal(notes, 1)

  hidden = true
  engine.play('dive', true) // document hidden
  assert.equal(notes, 1)

  hidden = false
  engine.play('clear', true) // twin harmonic notes
  assert.equal(notes, 3)

  engine.play('preview', false) // preview still works when testing in settings
  assert.equal(notes, 4)

  engine.dispose()
  assert.equal(closed, true)
})

test('PondOverlay and WhaleSettings render in React, suppress auto-expand, forward clicks, and hide off conversation', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as Record<string, unknown>).window = dom.window
  ;(globalThis as Record<string, unknown>).document = dom.window.document
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

  let feed = makeFeed([makeRow('42', { title: 'Run tests', subtitle: 'Auth refactor' })])
  const feedListeners = new Set<() => void>()
  let suppressedCount = 0
  const activations: { sourceId: string; itemId: string; surface: string; hasFallback: boolean }[] = []

  const hub: CompatibleActivityHub = {
    version: 1,
    surface: { getSnapshot: () => ({ wide: true, listVisible: false }), subscribe: () => () => {} },
    feed: {
      getSnapshot: () => feed,
      subscribe: (l) => { feedListeners.add(l); return () => { feedListeners.delete(l) } },
    },
    activate(sourceId, itemId, context) {
      activations.push({ sourceId, itemId, surface: context.surface, hasFallback: typeof context.focusFallback === 'function' })
    },
    suppressAutoExpand() {
      suppressedCount += 1
      return () => { suppressedCount -= 1 }
    },
  }

  let overlayRender: ((props: Record<string, unknown>) => React.ReactNode) | undefined
  let settingsRender: ((props: Record<string, unknown>) => React.ReactNode) | undefined
  let hubScopeFn: ((scope: unknown) => void) | undefined
  const effects: (() => void)[] = []

  plugin.apply({
    effect(fn: () => (() => void) | void) { const d = fn(); if (typeof d === 'function') effects.push(d); return d },
    locale: { register: () => () => {} },
    slots: {
      inject: (_n: string, m: () => () => void) => m(),
      register(opts: { name: string }, comp: (props: Record<string, unknown>) => React.ReactNode) {
        if (opts.name === 'shell.overlay') overlayRender = comp
        if (opts.name === 'plugins.bundle.config') settingsRender = comp
        return () => {}
      },
    },
    layout: { toggleSidebar() {} },
    inject(deps: string[], fn: (scope: unknown) => void) { if (deps.includes('sidebarActivityHub')) hubScopeFn = fn },
  } as never)

  assert.ok(overlayRender && settingsRender && hubScopeFn)
  const t = (k: keyof typeof plugin.LABELS.en) => plugin.LABELS.en[k]
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  let activePanelId: string | null = null

  const renderBoth = (view: 'summary' | 'page' = 'page') => act(async () => {
    root.render(React.createElement(React.Fragment, null,
      overlayRender!({
        t,
        usePanelInfo: (sel: (s: { activePanelId: string | null }) => unknown) => sel({ activePanelId }),
        useSessions: (sel: (s: { byId: Record<string, { id: string; retainedBy: { mainView?: number } }> }) => unknown) =>
          sel({ byId: { 'sess-1': { id: 'sess-1', retainedBy: { mainView: 1 } } } }),
      }),
      settingsRender!({ view, t }),
    ))
  })

  try {
    // Summary view renders nothing; page view shows hub-missing warning before hub connects
    await renderBoth('summary')
    assert.equal(container.querySelector('[data-knobs-scope]'), null)
    await renderBoth('page')
    assert.equal(container.querySelector('[data-dsh-whale-hub-notice="missing"]') !== null, true)
    assert.equal(container.querySelector('[data-dsh-whale-post]'), null)

    // Attach compatible hub -> warning disappears, whale emerges, auto-expand is suppressed
    let detachHub: (() => void) | undefined
    await act(async () => {
      hubScopeFn!({
        get: () => hub,
        effect(fn: () => (() => void) | void) { const d = fn(); if (typeof d === 'function') detachHub = d },
      })
    })
    assert.equal(container.querySelector('[data-dsh-whale-hub-notice]'), null)
    assert.equal(suppressedCount, 1)
    const whaleBtn = container.querySelector<HTMLButtonElement>('.dwp-btn')
    assert.ok(whaleBtn, 'whale button rendered in overlay')

    // Wait past 180ms click guard and click -> forwards to hub.activate with surface:'overlay'
    await new Promise(r => setTimeout(r, 200))
    await act(async () => { whaleBtn.click() })
    assert.equal(activations.length, 1)
    assert.deepEqual(activations[0], { sourceId: 'approvals', itemId: '42', surface: 'overlay', hasFallback: true })

    // Navigating away from conversation hides overlay and releases auto-expand suppression
    activePanelId = 'plugins'
    await renderBoth('page')
    assert.equal(container.querySelector('[data-dsh-whale-post]'), null)
    assert.equal(suppressedCount, 0)

    await act(async () => { detachHub?.() })
  } finally {
    await act(async () => { root.unmount() })
    for (const d of effects) d()
    ;(globalThis as Record<string, unknown>).window = prevWin
    ;(globalThis as Record<string, unknown>).document = prevDoc
    ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct
    dom.window.close()
  }
})
