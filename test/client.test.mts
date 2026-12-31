import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import React, { act } from 'react'
import {
  assertEightLocaleParity,
  createMemoryStorage,
  createTestConfigForm,
  createObservableSource,
  createTestContext,
  installDomEnvironment,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'
import type { ActivityFeedSnapshot, ActivityItem, ActivityRow, CompatibleActivityHub } from '../src/client/hub-client.js'
import type { PondGeometry } from '../src/client/pond-layout.js'
import type { SoundCue } from '../src/client/sound.js'
import { PROFILE_DEFAULTS } from '../lib/profile.js'

type Client = typeof import('../src/client/index.js')

const loaded = loadClientBundle<Client>(new URL('../client.js', import.meta.url), {
  expectedId: '@miorin/dsh-whale-post',
  react: React,
  primitiveOverrides: {
    Tooltip: ({ label, openOnClick, disabled, children }: {
      label?: string | (() => string); openOnClick?: boolean; disabled?: boolean; children: React.ReactElement<{ onClick?: (e: unknown) => void }>
    }) => {
      const [open, setOpen] = React.useState(false)
      const anchor = openOnClick
        ? React.cloneElement(children, {
            onClick: (e: unknown) => {
              children.props.onClick?.(e)
              if (!disabled) setOpen(prev => !prev)
            },
          })
        : children
      const text = open && !disabled ? (typeof label === 'function' ? label() : label) : null
      return React.createElement(React.Fragment, null,
        anchor,
        text ? React.createElement('span', { role: 'tooltip', 'data-stub-tooltip': '' }, text) : null,
      )
    },
  },
})
const plugin = loaded.plugin

function makeMemoryStorage(throwOnSet = false): Storage {
  const storage = createMemoryStorage()
  if (throwOnSet) storage.setBlocked({ write: true })
  return storage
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
  assert.deepEqual(plugin.inject, ['locale', 'slots', 'layout', 'sessions', 'configForms'])
  assertEightLocaleParity(plugin.LABELS)

  let hubScopeFn: ((scope: unknown) => void) | undefined
  const ctx = createTestContext({
    services: {
      layout: { toggleSidebar() {} },
      sessions: { list: createObservableSource({ byId: {} }) },
    },
  })
  const origInject = ctx.inject
  ctx.inject = (deps, fn) => {
    if (Array.isArray(deps) && deps.includes('sidebarActivityHub')) hubScopeFn = fn
    return origInject(deps, fn)
  }

  plugin.apply(ctx as never)
  assert.ok(ctx.locale.hasNamespace('dsh-whale-post'))
  assert.equal(ctx.slots.require('plugins.bundle.config').options.key, '@miorin/dsh-whale-post')
  assert.equal(ctx.slots.require('shell.overlay').options.order, 95)
  assert.equal(typeof hubScopeFn, 'function')

  ctx.disposeSync()
  ctx.assertClean()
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
    surface: { getSnapshot: () => ({ wide: true, popoverOpen: false, dialogOpen: false, listVisible: false }), subscribe: () => () => {} },
    registerSource: () => () => {},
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

test('migrates only decoded legacy choices and never uses old shared keys for subsequent edits', async () => {
  const storage = makeMemoryStorage()
  const keys = plugin.PREF_KEYS
  storage.setItem(keys.skin, 'sticker-whale')
  storage.setItem(keys.sizeJitter, '1')
  storage.setItem(keys.onlyOtherSessions, 'true')
  storage.setItem(keys.suppressAutoExpand, '0')
  storage.setItem(keys.singleVisitor, 'false')
  storage.setItem(keys.casualVisit, 'quick')
  storage.setItem(keys.zone, 'dock')
  const form = createTestConfigForm(PROFILE_DEFAULTS, { revision: 19 })
  const store = plugin.createPreferencesStore(form, storage, null)
  assert.equal(store.getSnapshot().skin, 'sticker-whale')
  assert.equal(store.profile.isWritable(), false)
  storage.setItem(keys.skin, 'custom')
  await new Promise(resolve => setImmediate(resolve))
  const expected = { skin: 'sticker-whale', sizeJitter: true, onlyOtherSessions: true, suppressAutoExpand: false,
    casualVisit: 'quick', singleVisitor: false }
  assert.deepEqual(form.writes, [{
    kind: 'mutate', expectedRevision: 19,
    ops: Object.entries(expected).map(([key, value]) => ({ op: 'set', path: [key], value })),
  }])
  assert.equal(storage.getItem(keys.skin), 'custom')
  assert.equal(storage.getItem(keys.zone), 'dock')
  for (const key of Object.keys(expected).slice(1)) assert.equal(storage.getItem(keys[key]), null)
  assert.equal(await store.profile.set('casualVisit', 'short'), true)
  assert.equal(store.getSnapshot().casualVisit, 'short')
  assert.equal(storage.getItem(keys.casualVisit), null)
  store.dispose()
  assert.equal(form.listenerCount, 0)
})

test('skips corrupt and missing values and respects explicit and inherited Host choices', () => {
  const storage = makeMemoryStorage()
  storage.setItem(plugin.PREF_KEYS.skin, 'sticker-whale')
  storage.setItem(plugin.PREF_KEYS.casualVisit, 'long')
  storage.setItem(plugin.PREF_KEYS.onlyOtherSessions, 'yes')
  storage.setItem(plugin.PREF_KEYS.singleVisitor, '1')
  const inherited = { ...PROFILE_DEFAULTS, singleVisitor: false }
  const form = createTestConfigForm(inherited, { base: inherited, user: { skin: 'whale-girl' } })
  const store = plugin.createPreferencesStore(form, storage, null)
  assert.deepEqual(form.writes, [])
  assert.deepEqual(store.getSnapshot(), { ...plugin.DEFAULT_PREFERENCES, ...inherited })
  store.dispose()
})

test('custom selection and image stay local until a built-in choice succeeds, including on disposal', async () => {
  const storage = makeMemoryStorage()
  const image = { name: 'pet.png', dataUrl: 'data:image/png;base64,AAAA' }
  storage.setItem(plugin.PREF_KEYS.skin, 'custom')
  storage.setItem(plugin.PREF_KEYS.customImage, JSON.stringify(image))
  const form = createTestConfigForm(PROFILE_DEFAULTS)
  const store = plugin.createPreferencesStore(form, storage, null)
  form.replaceValue({ ...PROFILE_DEFAULTS, skin: 'sticker-whale' })
  assert.deepEqual(form.writes, [])
  assert.equal(store.getSnapshot().skin, 'custom')
  form.setRejectWrites(true)
  assert.equal(await store.saveSkin('whale-girl'), false)
  assert.equal(store.getSnapshot().skin, 'custom')
  form.setRejectWrites(false)
  assert.equal(await store.saveSkin('whale-girl'), true)
  assert.equal(store.getSnapshot().skin, 'whale-girl')
  assert.equal(storage.getItem(plugin.PREF_KEYS.skin), null)
  assert.deepEqual(store.getSnapshot().customImage, image)
  assert.equal(await store.saveSkin('custom'), true)
  assert.deepEqual(form.getSnapshot().user, { skin: 'whale-girl' })
  const pending = store.saveSkin('sticker-whale')
  store.dispose()
  assert.equal(await pending, false)
  assert.equal(storage.getItem(plugin.PREF_KEYS.skin), 'custom')
  assert.equal(storage.getItem(plugin.PREF_KEYS.customImage), JSON.stringify(image))
})

test('preferences persist, sync across tabs, handle storage failure, and validate/reject custom images', async () => {
  const storage = makeMemoryStorage()
  const listeners = new Set<(e: Event) => void>()
  const win = {
    addEventListener(_type: string, fn: (e: Event) => void) { listeners.add(fn) },
    removeEventListener(_type: string, fn: (e: Event) => void) { listeners.delete(fn) },
  }
  const store = plugin.createPreferencesStore(createTestConfigForm(PROFILE_DEFAULTS), storage, win as never)
  assert.deepEqual(store.getSnapshot(), plugin.DEFAULT_PREFERENCES)

  assert.equal(store.device.set('zone', 'dock'), true)
  assert.equal(store.device.set('maxVisible', 1), true)
  assert.equal(storage.getItem(plugin.PREF_KEYS.maxVisible), '1')
  assert.equal(store.device.set('maxVisible', 8), true)
  assert.equal(storage.getItem(plugin.PREF_KEYS.maxVisible), '8')
  assert.equal(store.device.set('maxVisible', 'unlimited'), true)
  assert.equal(storage.getItem(plugin.PREF_KEYS.maxVisible), 'unlimited')
  assert.equal(store.device.set('soundEnabled', false), true)

  // Only device fields follow cross-tab storage events.
  storage.setItem(plugin.PREF_KEYS.zone, 'free')
  storage.setItem(plugin.PREF_KEYS.maxVisible, '1')
  storage.setItem(plugin.PREF_KEYS.skin, 'custom')
  storage.setItem(plugin.PREF_KEYS.sizeJitter, '1')
  for (const key of ['zone', 'maxVisible', 'skin', 'sizeJitter'] as const) {
    for (const l of listeners) l({ key: plugin.PREF_KEYS[key] } as StorageEvent)
  }
  assert.equal(store.getSnapshot().zone, 'free')
  assert.equal(store.getSnapshot().maxVisible, 1)
  assert.equal(store.getSnapshot().skin, 'custom')
  assert.equal(store.getSnapshot().sizeJitter, false)

  // Reject malformed customImage payload in store.set
  assert.equal(store.device.set('customImage', { dataUrl: 'javascript:alert(1)', name: 'bad.png' }), false)
  assert.equal(store.getSnapshot().customImage, null)

  // Storage failure updates live memory state but returns false
  const failing = plugin.createPreferencesStore(createTestConfigForm(PROFILE_DEFAULTS), makeMemoryStorage(true), null)
  assert.equal(failing.device.set('soundEnabled', false), false)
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

  assert.equal(plugin.effectiveMaxVisible(1, WIDE_GEOM), 1)
  assert.equal(plugin.effectiveMaxVisible(1, NARROW_GEOM), 1)
  assert.equal(plugin.effectiveMaxVisible(8, WIDE_GEOM), 8)
  assert.equal(plugin.effectiveMaxVisible(8, NARROW_GEOM), 2)
  assert.equal(plugin.UNLIMITED_MAX_VISIBLE, 16)
  assert.equal(plugin.effectiveMaxVisible('unlimited', WIDE_GEOM), 16)
  assert.equal(plugin.effectiveMaxVisible('unlimited', NARROW_GEOM), 16)

  // Expanding past fixed margin slots uses spaced grid fallback cleanly for 8 / unlimited whales
  const crowd: { x: number; y: number }[] = []
  for (let i = 0; i < 12; i++) {
    const s = plugin.allocateWhaleSlot({ key: `crowd:${i}`, zone: 'margin', geom: WIDE_GEOM, occupied: crowd, pointer: null })
    assert.ok(s.x >= WIDE_GEOM.safeLeft && s.x <= WIDE_GEOM.safeRight)
    assert.ok(s.y >= WIDE_GEOM.safeTop && s.y <= WIDE_GEOM.safeBottom)
    crowd.push({ x: s.x, y: s.y })
  }

  const clamped = plugin.clampWhalePosition({ offsetX: 600, y: NARROW_GEOM.safeBottom }, NARROW_GEOM, [{ x: NARROW_GEOM.safeRight, y: NARROW_GEOM.safeBottom }])
  assert.ok(clamped.x >= NARROW_GEOM.safeLeft && clamped.x <= NARROW_GEOM.safeRight)
  assert.ok(clamped.y >= NARROW_GEOM.safeTop && clamped.y <= NARROW_GEOM.safeBottom)

  // Regression: display:contents slot wrappers (0x0 rect) fall through to child box & avoid centered composer obstacle
  const dom = installDomEnvironment({
    fromUrl: import.meta.url,
    html: '<div data-slot="main"><div id="main-inner"></div></div><div data-slot="conversation.composer"><div id="comp-inner"></div></div>',
  })
  try {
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
  } finally {
    dom.restore()
  }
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

function audioContext(note: (hz: number) => void, close = () => {}) {
  const param = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }
  return {
    state: 'suspended', currentTime: 0, destination: {} as AudioNode, resume() { this.state = 'running' }, close,
    createOscillator: () => ({
      frequency: { ...param, setValueAtTime: note }, connect() {}, start() {}, stop() {},
    } as unknown as OscillatorNode),
    createBiquadFilter: () => ({ frequency: param, Q: param, connect() {} } as unknown as BiquadFilterNode),
    createGain: () => ({ gain: param, connect() {} } as unknown as GainNode),
  }
}

test('sound engine unlocks lazily, throttles emerge, respects mute/hidden, and disposes cleanly', () => {
  let clock = 1000
  let hidden = false
  let closed = false
  let created = 0
  let notes = 0

  const makeAudioCtx = () => {
    created += 1
    return audioContext(() => { notes += 1 }, () => { closed = true })
  }

  const engine = plugin.createSoundEngine({ now: () => clock, isDocumentHidden: () => hidden, createContext: makeAudioCtx })
  // Before user gesture unlock, emerge does not create AudioContext
  assert.equal(engine.needsUnlock(), true)
  engine.play('emerge', true)
  assert.equal(created, 0)

  // Unlock + emerge plays once and throttles within 350ms
  engine.unlock()
  assert.equal(engine.needsUnlock(), false)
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

  engine.play('pet', true) // 2-note soft pet chirp
  assert.equal(notes, 6)
  engine.play('pat', true) // 2-note bouncy pat pop
  assert.equal(notes, 8)
  engine.play('happy-dive', true) // 3-note joyful exit chime
  assert.equal(notes, 11)
  engine.play('pet', false) // muted
  assert.equal(notes, 11)

  engine.dispose()
  assert.equal(closed, true)
})

test('sound engine gates rejected Chromium resume until a gesture and drops stale async pending cues', async t => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'navigator', {
    value: { userActivation: { hasBeenActive: true } },
    configurable: true,
    writable: true,
  })
  t.after(() => {
    if (prevWindow !== undefined) Object.defineProperty(globalThis, 'window', prevWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (prevNavigator !== undefined) Object.defineProperty(globalThis, 'navigator', prevNavigator)
    else Reflect.deleteProperty(globalThis, 'navigator')
  })

  // Case 1: rejected resume blocks repeated non-gesture cues until a gesture succeeds.
  let clock = 1000
  const played: number[] = []
  let resumeAttempts = 0
  let allowResume = false
  const blockedCtx = audioContext(hz => { played.push(hz) })
  blockedCtx.resume = () => {
    resumeAttempts += 1
    if (!allowResume) return Promise.reject(new Error('NotAllowedError'))
    return Promise.resolve().then(() => { blockedCtx.state = 'running' })
  }
  const blockedEngine = plugin.createSoundEngine({
    now: () => clock,
    isDocumentHidden: () => false,
    createContext: () => blockedCtx,
  })
  blockedEngine.play('emerge', true)
  await Promise.resolve()
  await Promise.resolve()
  clock = 3000
  blockedEngine.play('emerge', true)
  await Promise.resolve()
  clock = 5000
  blockedEngine.play('emerge', true)
  await Promise.resolve()
  assert.equal(resumeAttempts, 1)
  assert.deepEqual(played, [])

  allowResume = true
  clock = 6000
  blockedEngine.play('tap', true)
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(resumeAttempts, 2)
  assert.deepEqual(played, [620])
  blockedEngine.dispose()

  // Case 2: async resume resolving within 50 ms plays the single pending cue.
  let fastClock = 1000
  const fastPlayed: number[] = []
  const fastDeferred = Promise.withResolvers<void>()
  const fastCtx = audioContext(hz => { fastPlayed.push(hz) })
  fastCtx.resume = () => fastDeferred.promise
  const fastEngine = plugin.createSoundEngine({
    now: () => fastClock,
    isDocumentHidden: () => false,
    createContext: () => fastCtx,
  })
  fastEngine.play('emerge', true)
  assert.deepEqual(fastPlayed, [])
  fastClock = 1050
  fastCtx.state = 'running'
  fastDeferred.resolve()
  await fastDeferred.promise
  await Promise.resolve()
  assert.deepEqual(fastPlayed, [480])
  fastEngine.dispose()

  // Case 3: async resume resolving after 500 ms drops the stale cue.
  let slowClock = 1000
  const slowPlayed: number[] = []
  const slowDeferred = Promise.withResolvers<void>()
  const slowCtx = audioContext(hz => { slowPlayed.push(hz) })
  slowCtx.resume = () => slowDeferred.promise
  const slowEngine = plugin.createSoundEngine({
    now: () => slowClock,
    isDocumentHidden: () => false,
    createContext: () => slowCtx,
  })
  slowEngine.play('emerge', true)
  slowClock = 1500
  slowCtx.state = 'running'
  slowDeferred.resolve()
  await slowDeferred.promise
  await Promise.resolve()
  assert.deepEqual(slowPlayed, [])
  slowEngine.dispose()
})

function mountPond(
  test: TestContext,
  initialRows: ActivityRow[] = [],
  initialStorage?: Record<string, string>,
  browser: 'webkit' | 'chromium' = 'webkit',
  form = createTestConfigForm(PROFILE_DEFAULTS),
) {
  // jsdom drives requestAnimationFrame through setInterval. Advance both on the same clock.
  test.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1000 })
  const dom = installDomEnvironment({
    fromUrl: import.meta.url,
    html: '<div id="root"></div>',
    initialStorage,
  })
  const notes: number[] = []
  let audioContexts = 0
  Object.defineProperty(dom.window, 'AudioContext', {
    value: function () { audioContexts += 1; return audioContext(hz => notes.push(hz)) },
  })
  const activation = { hasBeenActive: false }
  Object.defineProperty(dom.window.navigator, 'userActivation', { value: activation })
  if (browser === 'webkit') Object.defineProperty(dom.window, 'GestureEvent', { value: class {} })

  let feed = makeFeed(initialRows)
  const feedListeners = new Set<() => void>()
  const publish = (...rows: ActivityRow[]) => {
    feed = makeFeed(rows)
    for (const listener of [...feedListeners]) listener()
  }
  let suppressedCount = 0
  const activations: Parameters<CompatibleActivityHub['activate']>[] = []

  const hub: CompatibleActivityHub = {
    version: 1,
    surface: { getSnapshot: () => ({ wide: true, popoverOpen: false, dialogOpen: false, listVisible: false }), subscribe: () => () => {} },
    registerSource: () => () => {},
    feed: {
      getSnapshot: () => feed,
      subscribe: (l) => { feedListeners.add(l); return () => { feedListeners.delete(l) } },
    },
    activate(...args) { activations.push(args) },
    suppressAutoExpand() {
      suppressedCount += 1
      return () => { suppressedCount -= 1 }
    },
  }

  const sessionState = (id: string) => ({ byId: { [id]: { id, retainedBy: { mainView: 1 } } } })
  const list = createObservableSource(sessionState('sess-1'))
  const select = (id: string) => { list.set(sessionState(id)) }
  const ctx = createTestContext({
    activeLocale: 'en',
    services: {
      layout: { toggleSidebar() {} },
      sessions: { list },
    },
  })
  ctx.configForms.register('dsh-whale-post', form)

  plugin.apply(ctx as never)

  const overlayRender = ctx.slots.require('shell.overlay').component
  const settingsRender = ctx.slots.require('plugins.bundle.config').component
  const t = (k: keyof typeof plugin.LABELS.en) => plugin.LABELS.en[k]
  const roots = loaded.createRootManager()
  const mounted = roots.mount(null)
  let commits = 0
  const connect = () => act(async () => {
    ctx.setService('sidebarActivityHub', hub)
  })
  const disconnect = () => {
    ctx.removeService('sidebarActivityHub')
  }

  const render = (activePanelId: string | null, view: 'summary' | 'page' = 'page') => act(async () => {
    mounted.root.render(React.createElement(React.Fragment, null,
      React.createElement(React.Profiler, { id: 'pond', onRender: () => { commits++ } }, overlayRender({
        t,
        usePanelInfo: (sel: (s: { activePanelId: string | null }) => unknown) => sel({ activePanelId }),
      })),
      settingsRender({ view, t }),
    ))
  })

  test.after(async () => {
    await roots.unmountAllAsync()
    ctx.disposeSync()
    ctx.assertClean([list])
    dom.restore()
    assert.equal(feedListeners.size, 0)
    assert.equal(suppressedCount, 0)
  })
  return {
    container: mounted.container, form, render, connect, publish, select, notes, activations, feedListeners,
    audioContexts: () => audioContexts, activation,
    commits: () => commits, suppressed: () => suppressedCount, disconnect,
    tick: (ms: number) => act(async () => { test.mock.timers.tick(ms) }),
  }
}

function trackGestureListeners() {
  const active = { pointerdown: new Set<EventListenerOrEventListenerObject>(), keydown: new Set<EventListenerOrEventListenerObject>() }
  const origAdd = window.addEventListener.bind(window)
  const origRemove = window.removeEventListener.bind(window)
  window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, opts?: boolean | AddEventListenerOptions) => {
    if ((type === 'pointerdown' || type === 'keydown') && listener) active[type].add(listener)
    return origAdd(type, listener, opts)
  }) as typeof window.addEventListener
  window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, opts?: boolean | EventListenerOptions) => {
    if ((type === 'pointerdown' || type === 'keydown') && listener) active[type].delete(listener)
    return origRemove(type, listener, opts)
  }) as typeof window.removeEventListener
  return () => ({ pointerdown: active.pointerdown.size, keydown: active.keydown.size })
}

test('soundEnabled=false skips AudioContext on ordinary gestures while keeping preview working', async test => {
  const { container, render, connect, publish, notes, audioContexts } = mountPond(test, [], { [plugin.PREF_KEYS.soundEnabled]: '0' })
  const listeners = trackGestureListeners()
  await render('plugins')
  await connect()
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 })

  window.dispatchEvent(new window.Event('pointerdown'))
  window.dispatchEvent(new window.Event('keydown'))
  await act(async () => { publish(makeRow('muted-1')) })
  assert.equal(audioContexts(), 0, 'ordinary gestures and muted events do not construct AudioContext')
  assert.deepEqual(notes, [])

  const previewBtn = container.querySelector<HTMLButtonElement>('[data-dsh-whale-sound] button:not([role="switch"])')!
  assert.ok(previewBtn)
  await act(async () => { previewBtn.click() })
  assert.equal(audioContexts(), 1, 'preview constructs AudioContext even while soundEnabled is false')
  assert.deepEqual(notes, [520])

  await act(async () => { publish(makeRow('muted-1'), makeRow('muted-2')) })
  assert.deepEqual(notes, [520], 'non-preview cues remain muted after preview')
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 })
})

test('toggling soundEnabled from false to true via settings switch unlocks inside click gesture', async test => {
  const { container, render, connect, publish, notes, commits, audioContexts } = mountPond(test, [], { [plugin.PREF_KEYS.soundEnabled]: '0' })
  const listeners = trackGestureListeners()
  await render('plugins')
  await connect()
  const hidden = commits()
  window.dispatchEvent(new window.Event('pointerdown'))
  window.dispatchEvent(new window.Event('keydown'))
  assert.equal(audioContexts(), 0)

  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-dsh-whale-sound] [role="switch"]')!.click()
  })
  assert.equal(audioContexts(), 1, 'enabling sound from the switch unlocks inside the click gesture')
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 }, 'no redundant gesture listeners remain after click unlock')
  assert.equal(commits(), hidden, 'toggling sound off-conversation causes zero overlay commits')
  await act(async () => { publish(makeRow('after-switch')) })
  assert.deepEqual(notes, [480])
})

test('re-enabling soundEnabled via storage event arms gesture unlock without premature AudioContext', async test => {
  const { render, connect, publish, notes, audioContexts } = mountPond(test, [], { [plugin.PREF_KEYS.soundEnabled]: '0' })
  const listeners = trackGestureListeners()
  await render('plugins')
  await connect()
  window.dispatchEvent(new window.Event('pointerdown'))
  assert.equal(audioContexts(), 0)

  window.localStorage.setItem(plugin.PREF_KEYS.soundEnabled, '1')
  await act(async () => { window.dispatchEvent(new window.StorageEvent('storage', { key: plugin.PREF_KEYS.soundEnabled })) })
  assert.equal(audioContexts(), 0, 'cross-tab enable waits for a real user gesture before creating AudioContext')
  assert.deepEqual(listeners(), { pointerdown: 1, keydown: 1 })
  await act(async () => { publish(makeRow('before-gesture')) })
  assert.equal(audioContexts(), 0)
  assert.deepEqual(notes, [])

  window.dispatchEvent(new window.Event('keydown'))
  assert.equal(audioContexts(), 1)
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 }, 'first gesture detaches both listeners')
  window.dispatchEvent(new window.Event('pointerdown'))
  assert.equal(audioContexts(), 1)
  await act(async () => { publish(makeRow('before-gesture'), makeRow('after-gesture')) })
  assert.deepEqual(notes, [480])
})

test('soundEnabled=true unlocks once on initial gesture and cleans up both listeners across panel switches', async test => {
  const { render, connect, publish, notes, audioContexts } = mountPond(test, [], { [plugin.PREF_KEYS.soundEnabled]: '1' })
  const listeners = trackGestureListeners()
  await render('plugins')
  await connect()
  assert.equal(audioContexts(), 0)
  assert.deepEqual(listeners(), { pointerdown: 1, keydown: 1 })

  window.dispatchEvent(new window.Event('pointerdown'))
  assert.equal(audioContexts(), 1)
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 })
  window.dispatchEvent(new window.Event('keydown'))
  window.dispatchEvent(new window.Event('pointerdown'))
  assert.equal(audioContexts(), 1)

  await render(null)
  await render('plugins')
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 }, 'panel switches do not re-arm unlocked gesture listeners')
  await act(async () => { publish(makeRow('enabled-1')) })
  assert.deepEqual(notes, [480])
})

test('outside WebKit no click opens the audio device, and the first cue after one does', async test => {
  const { container, render, connect, publish, notes, audioContexts, activation } =
    mountPond(test, [], { [plugin.PREF_KEYS.soundEnabled]: '1' }, 'chromium')
  const listeners = trackGestureListeners()
  await render('plugins')
  await connect()
  await act(async () => { publish(makeRow('before-gesture')) })
  assert.equal(audioContexts(), 0, 'the browser would refuse to start audio on an untouched page')

  activation.hasBeenActive = true
  window.dispatchEvent(new window.Event('pointerdown'))
  const soundSwitch = container.querySelector<HTMLButtonElement>('[data-dsh-whale-sound] [role="switch"]')!
  for (const enabled of ['false', 'true']) {
    await act(async () => { soundSwitch.click() })
    assert.equal(soundSwitch.getAttribute('aria-checked'), enabled)
  }
  assert.equal(audioContexts(), 0)
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 })

  await act(async () => { publish(makeRow('before-gesture'), makeRow('after-gesture')) })
  assert.equal(audioContexts(), 1)
  assert.deepEqual(notes, [480])
})

test('disabling soundEnabled before initial gesture removes armed listeners and skips AudioContext', async test => {
  const { render, connect, audioContexts } = mountPond(test, [], { [plugin.PREF_KEYS.soundEnabled]: '1' })
  const listeners = trackGestureListeners()
  await render('plugins')
  await connect()
  assert.deepEqual(listeners(), { pointerdown: 1, keydown: 1 })

  window.localStorage.setItem(plugin.PREF_KEYS.soundEnabled, '0')
  await act(async () => { window.dispatchEvent(new window.StorageEvent('storage', { key: plugin.PREF_KEYS.soundEnabled })) })
  assert.deepEqual(listeners(), { pointerdown: 0, keydown: 0 })
  window.dispatchEvent(new window.Event('pointerdown'))
  window.dispatchEvent(new window.Event('keydown'))
  assert.equal(audioContexts(), 0)
})

test('late profile updates reach the pond, with inline feedback on rejected changes and local controls still available', async t => {
  const form = createTestConfigForm(PROFILE_DEFAULTS, { status: 'loading' })
  const { container, render, connect, suppressed } = mountPond(t, [], undefined, 'webkit', form)
  await render(null)
  await connect()
  const toggle = container.querySelector<HTMLButtonElement>('[data-dsh-whale-quiet-sidebar] [role="switch"]')!
  const custom = container.querySelector<HTMLButtonElement>('[data-dsh-whale-skin] [id$="-custom"]')!
  const builtIn = container.querySelector<HTMLButtonElement>('[data-dsh-whale-skin] [id$="-whale-girl"]')!
  const cadence = container.querySelector<HTMLButtonElement>('[data-dsh-whale-casual-visit] [id$="-quick"]')!
  assert.ok(toggle.disabled && builtIn.disabled && cadence.disabled)
  await act(async () => { custom.click() })
  assert.equal(window.localStorage.getItem(plugin.PREF_KEYS.skin), 'custom')
  await act(async () => { form.setStatus('unavailable') })
  assert.equal(container.querySelector('[data-dsh-whale-quiet-sidebar] + [role="status"]')?.textContent, plugin.LABELS.en.unavailable)
  await act(async () => {
    form.publish({ status: 'ready', writable: false, value: { ...PROFILE_DEFAULTS, suppressAutoExpand: false } })
  })
  assert.ok(toggle.disabled && builtIn.disabled && cadence.disabled)
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
  assert.equal(suppressed(), 0)
  assert.deepEqual(form.writes, [])
  await act(async () => { form.setWritable(true) })
  assert.ok(!toggle.disabled && !builtIn.disabled && !cadence.disabled)
  form.setRejectWrites(true)
  await act(async () => { toggle.click(); builtIn.click(); cadence.click() })
  assert.equal(suppressed(), 0)
  assert.equal(custom.getAttribute('aria-selected'), 'true')
  for (const row of ['quiet-sidebar', 'skin', 'casual-visit']) {
    assert.equal(container.querySelector(`[data-dsh-whale-${row}] + [role="alert"]`)?.textContent, plugin.LABELS.en.saveFailed)
  }
  form.setRejectWrites(false)
  await act(async () => { toggle.click(); builtIn.click(); cadence.click() })
  assert.equal(suppressed(), 1)
  assert.deepEqual(form.getSnapshot().user, { suppressAutoExpand: true, skin: 'whale-girl', casualVisit: 'quick' })
  assert.equal(window.localStorage.getItem(plugin.PREF_KEYS.skin), null)
  assert.ok(!container.querySelector('[role="alert"]'))
  await act(async () => { form.replaceValue({ ...PROFILE_DEFAULTS, suppressAutoExpand: false }) })
  assert.equal(suppressed(), 0)
})

test('PondOverlay and WhaleSettings render in React, suppress auto-expand, forward clicks, and hide off conversation', async test => {
  const row = makeRow('42', { title: 'Run tests', subtitle: 'Auth refactor' })
  const { container, render, connect, disconnect, tick, activations, suppressed, feedListeners } = mountPond(test, [row])
  await render(null, 'summary')
  assert.ok(!container.querySelector('[data-knobs-scope]'))
  await render(null)
  assert.ok(container.querySelector('[data-dsh-whale-hub-notice="missing"]'))
  assert.ok(!container.querySelector('[data-dsh-whale-post]'))

  await connect()
  assert.ok(!container.querySelector('[data-dsh-whale-hub-notice]'))
  assert.equal(suppressed(), 1)
  const whaleBtn = container.querySelector<HTMLButtonElement>('.dwp-btn')!
  assert.ok(whaleBtn)
  await act(async () => { whaleBtn.click() })
  assert.equal(activations.length, 0, '180ms guard blocks premature clicks')
  await tick(200)
  await act(async () => { whaleBtn.click() })
  assert.equal(activations.length, 1)
  const [sourceId, itemId, context, expected] = activations[0]
  assert.deepEqual([sourceId, itemId, context.surface], ['approvals', '42', 'overlay'])
  assert.equal(typeof context.focusFallback, 'function')
  assert.equal(expected, row.item)

  await render('plugins')
  assert.ok(!container.querySelector('[data-dsh-whale-post]'))
  assert.equal(suppressed(), 0)
  await act(async () => { disconnect() })
  assert.equal(feedListeners.size, 0)
})

test('unchanged sync skips publication and storage but a replacement item stays actionable', t => {
  let saves = 0
  let notifications = 0
  const store = plugin.createPondStateStore(makeMemoryStorage())
  const life = plugin.createWhaleLifecycle({
    persistence: { ...store, save(state) { saves++; return store.save(state) } },
  })
  t.after(() => life.dispose())
  const row = makeRow('steady', { active: true })
  const input = { feed: makeFeed([row]), prefs: plugin.DEFAULT_PREFERENCES, geom: WIDE_GEOM, currentSessionId: undefined }
  life.sync(input)
  assert.equal(saves, 1)
  saves = 0
  life.subscribe(() => { notifications++ })
  const original = life.getSnapshot()
  for (let i = 0; i < 100; i++) life.sync(input)
  life.sync({ ...input, feed: makeFeed([{ ...row }, makeRow('ignored', { urgency: 'info' })]) })
  assert.deepEqual({ notifications, saves }, { notifications: 0, saves: 0 })
  assert.equal(life.getSnapshot(), original)

  const replacement = makeRow('steady', { active: true })
  life.sync({ ...input, feed: makeFeed([replacement]) })
  assert.deepEqual({ notifications, saves }, { notifications: 1, saves: 0 })
  assert.equal(life.markActivated(row.key)?.item, replacement.item)
  assert.equal(saves, 1)
})

test('silent request expiry saves without publishing and a failed save retries on the next sync', t => {
  let now = 0
  const storage = makeMemoryStorage()
  const store = plugin.createPondStateStore(storage)
  const row = makeRow('absent')
  const input = { feed: makeFeed([]), prefs: plugin.DEFAULT_PREFERENCES, geom: WIDE_GEOM, currentSessionId: undefined }
  const first = plugin.createWhaleLifecycle({ persistence: store })
  first.sync({ ...input, feed: makeFeed([row]) })
  first.dispose()
  let attempts = 0
  const life = plugin.createWhaleLifecycle({
    now: () => now, requestGraceMs: 100,
    persistence: { ...store, save(state) { attempts++; return attempts > 1 && store.save(state) } },
  })
  t.after(() => life.dispose())
  const original = life.getSnapshot()
  life.sync(input)
  assert.equal(attempts, 0)
  now = 100
  life.sync(input)
  assert.equal(attempts, 1)
  assert.equal(store.load()?.whales.length, 1)
  life.sync(input)
  life.sync(input)
  assert.equal(attempts, 2)
  assert.equal(store.load()?.whales.length, 0)
  assert.equal(life.getSnapshot(), original)
})

test('off-conversation feed batches, sound, timers and resize stay live without React commits', async test => {
  const { render, connect, disconnect, publish, commits, notes, tick, container, suppressed, activations, feedListeners } = mountPond(test)
  await render('plugins')
  window.dispatchEvent(new window.Event('pointerdown'))
  await connect() // Even an empty feed consumes the silent initial batch.
  const hidden = commits()
  await act(async () => { publish() })
  await act(async () => { publish(makeRow('job', { urgency: 'active' })) })
  await act(async () => { publish(makeRow('transient')); publish() })
  assert.deepEqual(notes, [])
  assert.equal(commits(), hidden, 'no commits for unrelated and transient rows')

  await act(async () => { publish(makeRow('one')) })
  await tick(370)
  await tick(180)
  const latest = makeRow('one')
  await act(async () => { publish(latest) })
  await act(async () => { window.dispatchEvent(new window.Event('resize')) })
  assert.equal(commits(), hidden, 'no commits for new items, timers, replacements or resize')
  assert.equal(feedListeners.size, 1)
  assert.deepEqual(notes, [480])
  await render(null)
  assert.equal(suppressed(), 1)
  assert.equal(container.querySelector('.dwp-whale')?.getAttribute('data-phase'), 'floating')
  assert.deepEqual(notes, [480], 'returning does not replay the cue')
  await act(async () => { container.querySelector<HTMLButtonElement>('.dwp-btn')!.click() })
  assert.equal(activations[0][3], latest.item, 'same-key replacement uses the current hub identity')
  await act(async () => { publish(makeRow('one', { active: true })) })
  assert.ok(container.querySelector('[data-phase="active"]'))
  await act(async () => { publish(latest) })
  assert.ok(container.querySelector('[data-phase="floating"]'), 'closing the dialog restores the whale')

  await render('settings')
  assert.equal(suppressed(), 0)
  const away = commits()
  await act(async () => { publish(makeRow('one', { receipt: 'success', interactive: false })) })
  await tick(250)
  await tick(670)
  await tick(400)
  assert.equal(commits(), away, 'feedback, dive, ripple cleanup and refill stay off React')
  assert.deepEqual(notes, [480, 620, 587, 880], 'emerge, tap and Inbox Zero')
  await render(null)
  assert.ok(!container.querySelector('[data-dsh-whale-post]'))
  const idle = commits()
  await act(async () => { publish(makeRow('info', { urgency: 'info' })) })
  assert.equal(commits(), idle, 'an empty visible pond ignores unrelated rows')
  const [late] = feedListeners
  await act(async () => { publish(makeRow('late')); disconnect() })
  await act(async () => { late() })
  assert.deepEqual(notes, [480, 620, 587, 880], 'a disconnected hub cannot deliver queued or late cues')
})

test('hidden settings update filtering, sound and suppression without rendering the pond', async test => {
  const { container, render, connect, publish, select, notes, suppressed, commits, feedListeners, tick } = mountPond(test)
  const toggle = (name: string) => act(async () => {
    container.querySelector<HTMLButtonElement>(`[data-dsh-whale-${name}] [role="switch"]`)!.click()
  })
  await render('plugins')
  await connect()
  window.dispatchEvent(new window.Event('keydown'))
  const hidden = commits()
  await toggle('quiet-sidebar')
  await toggle('other-sessions')
  const current = makeRow('current')
  await act(async () => { publish(current) })
  await toggle('sound')
  await act(async () => { publish(current, makeRow('other', { sessionId: 'sess-2' })) })
  await tick(550)
  assert.deepEqual(notes, [], 'current session is filtered and background cue is muted')
  await toggle('sound')
  await toggle('other-sessions')
  assert.deepEqual(notes, [480], 'unfiltering the pending request takes effect without a feed update')
  assert.equal(commits(), hidden)
  await render(null)
  assert.equal(suppressed(), 0)
  assert.equal(container.querySelectorAll('.dwp-btn').length, 2)
  await toggle('quiet-sidebar')
  assert.equal(suppressed(), 1)
  const [listener] = feedListeners
  await toggle('other-sessions')
  await act(async () => { select('sess-2') })
  assert.ok(feedListeners.has(listener), 'preference and session changes do not reconnect the feed')
  assert.ok(container.querySelector('[data-whale-key="approvals:other"][data-phase="feedback-external"]'))
})

for (const panel of [null, 'plugins']) {
  test(`only-other-sessions samples the current session and pending row together on ${panel ?? 'conversation'}`, async test => {
    const { container, render, connect, publish, select, notes, commits } = mountPond(test)
    await render(panel)
    await connect()
    window.dispatchEvent(new window.Event('keydown'))
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-dsh-whale-other-sessions] [role="switch"]')!.click()
    })
    const before = commits()
    await act(async () => { publish(makeRow('new', { sessionId: 'sess-2' })); select('sess-2') })
    await act(async () => { select('sess-1'); publish(makeRow('current')) })
    assert.deepEqual(notes, [], 'neither event order announces a request for the main session')
    assert.equal(commits(), before)
    await act(async () => { select('sess-2') })
    assert.deepEqual(notes, [480], 'changing the main session alone can reveal a pending request')
    if (panel) assert.equal(commits(), before)
    await render(null)
    assert.ok(container.querySelector('[data-whale-key="approvals:current"][data-phase="emerging"]'))
    assert.equal(container.querySelectorAll('.dwp-btn').length, 1)
    assert.deepEqual(notes, [480])
  })
}

test('hidden backlog, FIFO cap, dismissal, keyboard focus and stale clicks survive panel changes', async test => {
  const rows = ['a', 'b', 'c'].map(id => makeRow(id))
  const { render, connect, publish, commits, notes, tick, container, activations } = mountPond(test, rows)
  const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('.dwp-btn')]
  await render('settings')
  window.dispatchEvent(new window.Event('keydown'))
  await connect()
  const hidden = commits()
  await tick(550)
  await act(async () => {
    Object.defineProperty(window, 'innerWidth', { value: 640 })
    window.dispatchEvent(new window.Event('resize'))
  })
  await tick(20) // Flush layout before advancing the feedback and dive timers.
  await tick(140)
  await tick(670)
  await tick(250)
  assert.equal(commits(), hidden)
  assert.deepEqual(notes, [], 'initial backlog and cap trim are silent')
  await render(null)
  assert.equal(buttons().length, 2)
  assert.equal(container.querySelector('.dwp-buoy')?.textContent, '+1')
  await act(async () => { container.querySelector<HTMLButtonElement>('.dwp-dismiss')!.click() })
  await render('plugins')
  await tick(670)
  await tick(550)
  await render(null)
  assert.deepEqual([...container.querySelectorAll('.dwp-whale')].map(el => el.getAttribute('data-whale-key')), ['approvals:b', 'approvals:c'])
  assert.equal(container.querySelector('.dwp-buoy')?.textContent, '+1')
  assert.deepEqual(notes, [680, 480], 'dismissal and one refill')

  const replacement = makeRow('b')
  const visible = commits()
  await act(async () => {
    publish(rows[0], rows[2])
    publish(rows[0], replacement, rows[2])
    buttons()[0].click()
  })
  assert.equal(activations.length, 0, 'an old button cannot activate a same-key replacement before commit')
  assert.equal(commits() - visible, 1, 'one update for one visible feed batch')
  await act(async () => { buttons()[0].click() })
  assert.equal(activations[0][3], replacement.item)
  await act(async () => { activations[0][2].focusFallback!() })
  assert.ok(document.activeElement === buttons()[1])
  await act(async () => { publish(rows[0], makeRow('b', { receipt: 'error', interactive: false }), rows[2]) })
  assert.ok(container.querySelector('[data-whale-key="approvals:b"][data-phase="feedback-reject"]'))
})

test('spawning distributes sequential padded keys across both margins, avoids recent spots, and respects live anchors', () => {
  // Deterministic Mulberry32 PRNG for reproducible spread assertions.
  let seed = 0x51a7f3c9
  const rng = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }

  // Regression: hashUnit itself avalanches across sequential zero-padded approval keys
  const buckets = new Set<number>()
  for (let i = 1; i <= 20; i++) {
    const u = plugin.hashUnit(`dsh-approval-inbox.approval:${String(i).padStart(16, '0')}`)
    assert.ok(u >= 0 && u < 1)
    buckets.add(Math.floor(u * 4))
  }
  assert.ok(buckets.size >= 3, `hashUnit should spread across buckets (got ${buckets.size})`)

  // Sequential single approvals should spread across both left and right margins and avoid repeating the last spot
  const life = plugin.createWhaleLifecycle({ random: rng })
  const seen: { x: number; y: number }[] = []
  for (let i = 1; i <= 16; i++) {
    const id = String(i).padStart(16, '0')
    const row = makeRow(id, {}, 'dsh-approval-inbox.approval')
    life.sync({ feed: makeFeed([row]), prefs: { ...plugin.DEFAULT_PREFERENCES, zone: 'margin' }, geom: WIDE_GEOM, currentSessionId: undefined })
    const w = life.getSnapshot().whales.find(e => e.key === row.key)!
    assert.ok(w)
    if (seen.length > 0) {
      const prev = seen[seen.length - 1]
      assert.ok(Math.hypot(w.slot.x - prev.x, w.slot.y - prev.y) >= plugin.RECENT_AVOID_RADIUS * 0.9,
        `consecutive spawns should not repeat the same spot`)
    }
    seen.push({ x: w.slot.x, y: w.slot.y })
    life.sync({ feed: makeFeed([]), prefs: { ...plugin.DEFAULT_PREFERENCES, zone: 'margin' }, geom: WIDE_GEOM, currentSessionId: undefined })
  }
  const midX = (WIDE_GEOM.safeLeft + WIDE_GEOM.safeRight) / 2
  assert.ok(seen.some(p => p.x < midX), 'margin spawns should reach left gutter')
  assert.ok(seen.some(p => p.x > midX), 'margin spawns should reach right gutter')
  life.dispose()

  // Simultaneous spawns + user-moved anchor keep clear spacing from every anchor in the pond
  const anchors: { x: number; y: number }[] = [{ x: 400, y: 360 }]
  for (let i = 0; i < 5; i++) {
    const s = plugin.allocateWhaleSlot({ key: `sim:${i}`, zone: 'margin', geom: WIDE_GEOM, occupied: anchors, pointer: null, random: rng })
    for (const a of anchors) {
      assert.ok(Math.hypot(s.x - a.x, s.y - a.y) >= plugin.MIN_WHALE_SPACING,
        `new whale (${s.x},${s.y}) stays clear of anchor (${a.x},${a.y})`)
    }
    anchors.push({ x: s.x, y: s.y })
  }
})

test('wide bottom composer leaves open side wings, observable boxes skip display:contents, and rightbar overhang trims safeRight', () => {
  const dom = installDomEnvironment({
    fromUrl: import.meta.url,
    html: '<div id="main-panel"><div data-slot="main"><div id="main-inner"></div></div></div>'
      + '<div id="rightbar-col"><div data-slot="rightbar"><div id="rb-inner"></div></div></div>'
      + '<div data-composer-seat=""><div data-slot="conversation.composer"><div id="wrap1"><div id="wrap2"><div id="wrap3"><div id="comp-card"></div></div></div></div></div></div>',
  })
  try {
    Object.defineProperty(dom.window, 'innerWidth', { value: 1440 })
    Object.defineProperty(dom.window, 'innerHeight', { value: 900 })
    const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
    for (const sel of ['[data-slot="main"]', '[data-slot="rightbar"]', '[data-slot="conversation.composer"]', '#wrap1', '#wrap2', '#wrap3']) {
      dom.window.document.querySelector(sel)!.getBoundingClientRect = zero as never
    }
    dom.window.document.getElementById('main-panel')!.getBoundingClientRect = () => ({ left: 280, top: 0, right: 1440, bottom: 900, width: 1160, height: 900 }) as never
    dom.window.document.getElementById('main-inner')!.getBoundingClientRect = () => ({ left: 280, top: 0, right: 1440, bottom: 900, width: 1160, height: 900 }) as never
    dom.window.document.getElementById('rightbar-col')!.getBoundingClientRect = zero as never
    dom.window.document.getElementById('rb-inner')!.getBoundingClientRect = zero as never
    dom.window.document.getElementById('comp-card')!.getBoundingClientRect = () => ({ left: 480, top: 750, right: 1240, bottom: 886, width: 760, height: 136 }) as never

    const wide = plugin.measurePondGeometry(dom.window.document)
    assert.ok(wide.safeBottom > 750, 'wide bottom composer leaves open side wings down to bottom edge')
    assert.ok(wide.obstacle && wide.obstacle.left <= 460 && wide.obstacle.right >= 1260 && wide.obstacle.top <= 730)
    // Empty bottom-right wing beside the composer is allowed; directly over the composer is disallowed.
    assert.equal(plugin.isAllowedRestPoint({ x: 1350, y: 810 }, wide), true)
    assert.equal(plugin.isAllowedRestPoint({ x: 860, y: 810 }, wide), false)

    // collectObservableLayoutBoxes watches real layout boxes rather than 0x0 display:contents wrappers
    const boxes = plugin.collectObservableLayoutBoxes(dom.window.document)
    assert.ok(boxes.includes(dom.window.document.getElementById('main-panel')!))
    assert.ok(boxes.includes(dom.window.document.getElementById('comp-card')!))
    assert.ok(!boxes.includes(dom.window.document.querySelector('[data-slot="conversation.composer"]')!))

    // Overhanging rightbar trims safeRight even when main stretches across full width
    dom.window.document.getElementById('rb-inner')!.getBoundingClientRect = () => ({ left: 1020, top: 0, right: 1440, bottom: 900, width: 420, height: 900 }) as never
    const withRb = plugin.measurePondGeometry(dom.window.document)
    assert.ok(withRb.safeRight <= 1020 - 14 - plugin.WHALE_HALF_W)

    // Closed rightbar drawer (`aria-hidden="true"`) leaves the right margin open
    dom.window.document.getElementById('rb-inner')!.setAttribute('aria-hidden', 'true')
    const closedRb = plugin.measurePondGeometry(dom.window.document)
    assert.ok(closedRb.safeRight >= 1440 - 14 - plugin.WHALE_HALF_W - 2)
  } finally {
    dom.restore()
  }
})

test('active full-width composer wrappers unwrap to centered card/dock/takeover and keep bottom side wings open', () => {
  const dom = installDomEnvironment({
    fromUrl: import.meta.url,
    html: '<div data-conversation-content="" data-conversation-variant="embedded">'
      +   '<div data-composer-seat=""><div data-slot="conversation.composer"><div id="emb-card" data-composer-card=""></div></div></div>'
      + '</div>'
      + '<div id="main-panel"><div data-slot="main"><div id="main-inner">'
      +   '<div data-conversation-content="" data-conversation-variant="main" data-content-phase="active">'
      +     '<div id="chat-flow" data-chat-flow=""></div>'
      +     '<div id="seat" data-composer-seat="">'
      +       '<div data-slot="conversation.composer">'
      +         '<div id="fallback" data-chain-overlay-fallback="conversation.composer">'
      +           '<div id="composer-stack">'
      +             '<div data-slot="conversation.input.dock"><div id="todo-card"></div></div>'
      +             '<div data-slot="conversation.composer.bar">'
      +               '<div id="inputbar-root">'
      +                 '<div id="composer-card" data-composer-card=""><div id="card-inner"></div></div>'
      +                 '<div id="composer-dock" data-composer-dock=""></div>'
      +               '</div>'
      +             '</div>'
      +           '</div>'
      +         '</div>'
      +         '<div id="takeover-root" style="display: none;"><div id="takeover-card" style="background-color: rgb(255, 255, 255);"></div></div>'
      +       '</div>'
      +     '</div>'
      +   '</div>'
      + '</div></div></div>',
  })
  try {
    Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true })
    Object.defineProperty(dom.window, 'innerHeight', { value: 813, configurable: true })
    const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
    const box = (left: number, top: number, right: number, bottom: number) => () => ({ left, top, right, bottom, width: right - left, height: bottom - top })

    for (const sel of [
      '[data-slot="main"]', '[data-slot="conversation.composer"]', '[data-chain-overlay-fallback]',
      '[data-slot="conversation.input.dock"]', '[data-slot="conversation.composer.bar"]',
    ]) {
      for (const el of dom.window.document.querySelectorAll(sel)) el.getBoundingClientRect = zero as never
    }
    dom.window.document.getElementById('emb-card')!.getBoundingClientRect = box(0, 680, 1440, 813) as never
    dom.window.document.getElementById('main-panel')!.getBoundingClientRect = box(280, 0, 1440, 813) as never
    dom.window.document.getElementById('main-inner')!.getBoundingClientRect = box(280, 0, 1440, 813) as never
    dom.window.document.getElementById('chat-flow')!.getBoundingClientRect = box(485, 92, 1228, 300) as never
    // Active-phase `.composerStack` and `InputBar .root` span the full main scrollBody width (1153px)
    dom.window.document.getElementById('seat')!.getBoundingClientRect = box(280, 683, 1433, 813) as never
    dom.window.document.getElementById('composer-stack')!.getBoundingClientRect = box(280, 683, 1433, 813) as never
    dom.window.document.getElementById('inputbar-root')!.getBoundingClientRect = box(280, 683, 1433, 813) as never
    dom.window.document.getElementById('todo-card')!.getBoundingClientRect = zero as never
    dom.window.document.getElementById('composer-card')!.getBoundingClientRect = box(469, 683, 1244, 783) as never
    // Narrow inner child inside card must never shrink the measured card box
    dom.window.document.getElementById('card-inner')!.getBoundingClientRect = box(520, 690, 900, 740) as never
    dom.window.document.getElementById('composer-dock')!.getBoundingClientRect = box(696, 783, 1017, 809) as never

    const active = plugin.measurePondGeometry(dom.window.document)
    assert.equal(active.safeBottom, 813 - 14 - plugin.WHALE_HALF_H, 'unwrapping full-width stack keeps bottom wings open')
    assert.deepEqual(active.obstacle, { left: 449, top: 663, right: 1264, bottom: 813 })
    // Bottom-left & bottom-right wings beside the input box are allowed in margin, free, and dock
    assert.equal(plugin.isAllowedRestPoint({ x: 365, y: 745 }, active, [], 'margin'), true)
    assert.equal(plugin.isAllowedRestPoint({ x: 1355, y: 745 }, active, [], 'margin'), true)
    assert.equal(plugin.isAllowedRestPoint({ x: 1355, y: 745 }, active, [], 'free'), true)
    assert.equal(plugin.isAllowedRestPoint({ x: 1355, y: 745 }, active, [], 'dock'), true)
    // Directly over the composer card or context-meter dock remains disallowed
    assert.equal(plugin.isAllowedRestPoint({ x: 856, y: 745 }, active, [], 'free'), false)
    assert.equal(plugin.isAllowedRestPoint({ x: 856, y: 795 }, active, [], 'free'), false)

    // collectObservableLayoutBoxes watches the real card & dock inside the main conversation
    const boxes = plugin.collectObservableLayoutBoxes(dom.window.document)
    assert.ok(boxes.includes(dom.window.document.getElementById('composer-card')!))
    assert.ok(boxes.includes(dom.window.document.getElementById('composer-dock')!))
    assert.ok(!boxes.includes(dom.window.document.getElementById('emb-card')!))

    // Docked panel (e.g. TodoPanel/QueueDock) above the input card lifts obstacle.top while preserving side wings
    dom.window.document.getElementById('todo-card')!.style.backgroundColor = 'rgb(255, 255, 255)'
    dom.window.document.getElementById('todo-card')!.getBoundingClientRect = box(485, 620, 1228, 677) as never
    dom.window.document.getElementById('composer-stack')!.getBoundingClientRect = box(280, 620, 1433, 813) as never
    const withDock = plugin.measurePondGeometry(dom.window.document)
    assert.equal(withDock.safeBottom, 813 - 14 - plugin.WHALE_HALF_H)
    assert.equal(withDock.obstacle?.top, 600)
    assert.equal(plugin.isAllowedRestPoint({ x: 1355, y: 745 }, withDock, [], 'margin'), true)
    assert.equal(plugin.isAllowedRestPoint({ x: 856, y: 640 }, withDock, [], 'free'), false)

    // Takeover overlay (Approval/Question panel): hidden fallback is skipped and full-width wrapper unwraps to centered card
    dom.window.document.getElementById('fallback')!.style.display = 'none'
    const takeoverRoot = dom.window.document.getElementById('takeover-root')!
    takeoverRoot.style.display = 'flex'
    takeoverRoot.getBoundingClientRect = box(280, 560, 1433, 813) as never
    dom.window.document.getElementById('takeover-card')!.getBoundingClientRect = box(485, 568, 1228, 801) as never
    const takeover = plugin.measurePondGeometry(dom.window.document)
    assert.equal(takeover.safeBottom, 813 - 14 - plugin.WHALE_HALF_H)
    assert.deepEqual(takeover.obstacle, { left: 465, top: 548, right: 1248, bottom: 813 })
    assert.equal(plugin.isAllowedRestPoint({ x: 1355, y: 745 }, takeover, [], 'margin'), true)
    assert.equal(plugin.isAllowedRestPoint({ x: 856, y: 700 }, takeover, [], 'free'), false)

    // Opaque full-width banner (even with a 0 blue channel like rgb(255, 255, 0)) is treated as painted and NOT unwrapped
    takeoverRoot.style.backgroundColor = 'rgb(255, 255, 0)'
    const paintedFull = plugin.measurePondGeometry(dom.window.document)
    assert.equal(paintedFull.safeBottom, 560 - 20 - plugin.WHALE_HALF_H)
    assert.equal(paintedFull.obstacle, undefined)
    takeoverRoot.style.backgroundColor = 'rgba(0, 0, 0, 0)'

    // Narrow main column where side wings truly cannot fit a whale retreats safeBottom above the composer
    dom.window.document.getElementById('fallback')!.style.display = 'contents'
    takeoverRoot.style.display = 'none'
    dom.window.document.getElementById('todo-card')!.getBoundingClientRect = zero as never
    Object.defineProperty(dom.window, 'innerWidth', { value: 960, configurable: true })
    dom.window.document.getElementById('main-panel')!.getBoundingClientRect = box(200, 0, 960, 813) as never
    dom.window.document.getElementById('main-inner')!.getBoundingClientRect = box(200, 0, 960, 813) as never
    dom.window.document.getElementById('composer-stack')!.getBoundingClientRect = box(200, 683, 952, 813) as never
    dom.window.document.getElementById('inputbar-root')!.getBoundingClientRect = box(200, 683, 952, 813) as never
    dom.window.document.getElementById('composer-card')!.getBoundingClientRect = box(216, 683, 936, 783) as never
    const narrowMain = plugin.measurePondGeometry(dom.window.document)
    assert.equal(narrowMain.safeBottom, 683 - 20 - plugin.WHALE_HALF_H)
    assert.equal(narrowMain.obstacle, undefined)
  } finally {
    dom.restore()
  }
})

test('drag spans full viewport and releasing in a disallowed zone swims back organically into safe water', () => {
  const geom: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 334, safeRight: 1386, safeTop: 94, safeBottom: 838,
    contentLeft: 498, contentRight: 1222, narrow: false,
    obstacle: { left: 460, top: 720, right: 1260, bottom: 900 },
  }

  // Full viewport drag bounds reach over the sidebar, header, and composer
  const bounds = plugin.dragBounds(geom)
  assert.ok(bounds.left < 60 && bounds.top < 60 && bounds.right > 1380 && bounds.bottom > 840)

  // Dragging onto the left sidebar works freely without hitting safeLeft as a wall
  const drag = plugin.createDragMotion({ x: 420, y: 420 }, { x: 110, y: 420 }, 0)
  let t = 0
  for (let i = 0; i < 20; i++) {
    t += 16.67
    plugin.updateDragTarget(drag, { x: 110, y: 420 }, geom, t)
    plugin.stepWhaleMotion(drag, t, geom, [])
  }
  assert.ok(drag.x < 140, `whale follows drag freely into sidebar (got x=${drag.x.toFixed(1)})`)

  // Releasing while paused over the sidebar transitions into curved swim-back facing right
  t += 90
  plugin.releaseDragMotion(drag, geom, [], t)
  assert.equal(drag.phase, 'swimming')
  assert.equal(drag.facing, 'right')

  let maxSway = 0
  let wakes = 0
  let settled: { x: number; y: number } | undefined
  for (let i = 0; i < 160; i++) {
    t += 16.67
    const res = plugin.stepWhaleMotion(drag, t, geom, [])
    if (res.emitWake) wakes++
    maxSway = Math.max(maxSway, Math.abs(drag.y - 420))
    if (res.done) { settled = res.finalPoint; break }
  }
  assert.ok(settled, 'swim-back finishes in finite time')
  assert.ok(maxSway > 3, `swim-back follows a curved arc instead of a rigid straight line (sway=${maxSway.toFixed(1)})`)
  assert.ok(wakes >= 3, `swim-back leaves trailing wake ripples (got ${wakes})`)
  assert.equal(plugin.isAllowedRestPoint(settled, geom), true, 'final landing spot is inside allowed water')

  // Flicking into the sidebar coasts briefly then smoothly turns around and swims home
  const flick = plugin.createDragMotion({ x: 450, y: 420 }, { x: 300, y: 420 }, 0)
  flick.x = 300; flick.y = 420; flick.vx = -640; flick.pvx = -720; flick.lastInputTs = 90
  plugin.releaseDragMotion(flick, geom, [], 100)
  assert.equal(flick.phase, 'coasting')
  let sawSwim = false
  let flickDone: { x: number; y: number } | undefined
  t = 100
  for (let i = 0; i < 180; i++) {
    t += 16.67
    const res = plugin.stepWhaleMotion(flick, t, geom, [])
    if (flick.phase === 'swimming') sawSwim = true
    if (res.done) { flickDone = res.finalPoint; break }
  }
  assert.equal(sawSwim, true, 'flick into disallowed area transitions from coasting into swim-back')
  assert.ok(flickDone && plugin.isAllowedRestPoint(flickDone, geom))

  // Dropping directly on the composer obstacle or on top of a sibling swims to a clear spot
  const onComp = plugin.findReturnTarget({ x: 860, y: 800 }, geom, [])
  assert.equal(plugin.isAllowedRestPoint(onComp, geom), true)

  const sibling = [{ x: 520, y: 360 }]
  assert.equal(plugin.isAllowedRestPoint({ x: 525, y: 365 }, geom, sibling), false)
  const beside = plugin.findReturnTarget({ x: 525, y: 365 }, geom, sibling)
  assert.equal(plugin.isAllowedRestPoint(beside, geom, sibling), true)
})

test('overlay CSS separates smooth hover/focus lift from floating animation, guards against drag/swim, and marks whales no-drag', async test => {
  const { container, render, connect } = mountPond(test, [makeRow('css-1')])
  await render(null)
  await connect()
  const css = container.querySelector('style')?.textContent ?? ''
  assert.match(css, /-webkit-app-region:\s*no-drag/)
  assert.match(css, /\.dwp-btn\s*\{[^}]*transform:\s*scale\(var\(--dwp-scale,\s*1\)\);\s*transform-origin:\s*39px 60px/)
  assert.match(css, /\.dwp-hover-layer\s*\{[^}]*transition:\s*transform\s+320ms/)
  assert.match(css, /:not\(\[data-dragging="true"\]\):not\(\[data-coasting="true"\]\):not\(\[data-swimming="true"\]\)\[data-hovered="true"\]\s+\.dwp-hover-layer\s*\{[^}]*transition:\s*transform/)
  assert.match(css, /:not\(\[data-dragging="true"\]\):not\(\[data-coasting="true"\]\):not\(\[data-swimming="true"\]\)\s+\.dwp-btn:focus-visible\s+\.dwp-hover-layer\s*\{[^}]*transition:\s*transform/)
  assert.doesNotMatch(css, /(?:data-hovered|focus-visible)[\s\S]{0,120}animation:\s*none/)
  assert.match(css, /\.dwp-whale\[data-swimming="true"\]\s+\.dwp-body/)
  assert.equal(container.querySelectorAll('.dwp-hover-layer').length, 2, 'above-water and submerged bodies share the hover layer')
})

test('the dialog halo lights up behind the whale, leaving the waterline in front, and fades on close', async test => {
  const { container, render, connect, publish } = mountPond(test, [makeRow('halo')])
  await render(null)
  await connect()
  const layer = (name: string) => window.getComputedStyle(container.querySelector(`.dwp-btn > .dwp-${name}`)!)

  await act(async () => { publish(makeRow('halo', { active: true })) })
  const halo = layer('active-halo')
  assert.equal(halo.opacity, '1')
  assert.equal(halo.zIndex, layer('water-back').zIndex, 'the halo stays on the back water layer')
  const body = Number(layer('clip').zIndex)
  assert.ok(Number(halo.zIndex) < body && body < Number(layer('water-front').zIndex))

  await act(async () => { publish(makeRow('halo')) })
  assert.equal(layer('active-halo').opacity, '0')
})

test('casual visitor lifecycle schedules random visits, enforces click guard, differentiates unpetted vs petted dive, and respects request cap & Inbox Zero', async test => {
  test.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const sounds: SoundCue[] = []
  let nextRand = 0.5
  const life = plugin.createWhaleLifecycle({
    now: () => Date.now(),
    random: () => nextRand,
    onSound: cue => sounds.push(cue),
  })

  // Disabled by default: nothing spawns even after 2 hours
  life.sync({ feed: makeFeed([]), prefs: plugin.DEFAULT_PREFERENCES, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(2 * 60 * 60_000)
  assert.equal(life.getSnapshot().whales.length, 0)

  // Enabled with medium interval (12-30m); with random=0.5 waits 21m
  const mediumPrefs = { ...plugin.DEFAULT_PREFERENCES, casualVisit: 'medium' as const }
  life.sync({ feed: makeFeed([]), prefs: mediumPrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: false })
  test.mock.timers.tick(21 * 60_000)
  // Timer expired while surfaceReady=false: stays quiet and does not spawn off-surface
  assert.equal(life.getSnapshot().whales.length, 0)
  assert.deepEqual(sounds, [])

  // Returning to a visible conversation surfaces the due visitor immediately
  life.sync({ feed: makeFeed([]), prefs: mediumPrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  let visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.ok(visitor && visitor.key === plugin.VISITOR_WHALE_KEY)
  assert.equal(visitor.phase, 'emerging')
  assert.equal(sounds.at(-1), 'emerge')
  // Visitor cannot be activated as an Activity Hub request and respects emerge click guard
  assert.equal(life.canActivate(visitor.key), false)
  assert.equal(life.markActivated(visitor.key), null)
  assert.equal(life.canPet(visitor.key), false)
  assert.equal(life.petWhale(visitor.key), false)

  // Wait past click guard & emerge settle
  test.mock.timers.tick(400)
  assert.equal(life.canPet(visitor.key), true)
  // Dismissing without petting uses calm external exit + plain dive ripple & cue (never added to dismissedCount)
  life.dismissWhale(visitor.key)
  visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.equal(visitor?.phase, 'feedback-external')
  assert.equal(visitor?.pettedOnExit, false)
  assert.equal(life.getSnapshot().dismissedCount, 0)
  test.mock.timers.tick(150)
  assert.equal(sounds.at(-1), 'dive')
  assert.ok(life.getSnapshot().ripples.some(r => r.kind === 'dive'))
  assert.ok(!life.getSnapshot().ripples.some(r => r.kind === 'happy-dive'))
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 0)

  // After diving, the next timer starts; changing cadence to 'quick' (5-30s) reschedules promptly (random=0.5 -> 17.5s)
  nextRand = 0.5
  const quickPrefs = { ...mediumPrefs, casualVisit: 'quick' as const }
  life.sync({ feed: makeFeed([]), prefs: quickPrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(17_500 - 10)
  assert.equal(life.getSnapshot().whales.length, 0)
  test.mock.timers.tick(20)
  visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.ok(visitor)
  test.mock.timers.tick(400)
  life.dismissWhale(visitor.key)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 0)

  // Changing cadence to 'short' (5-12m) reschedules promptly (random=0 -> 5m)
  nextRand = 0
  const shortPrefs = { ...mediumPrefs, casualVisit: 'short' as const }
  life.sync({ feed: makeFeed([]), prefs: shortPrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(5 * 60_000 - 10)
  assert.equal(life.getSnapshot().whales.length, 0)
  test.mock.timers.tick(20)
  visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.ok(visitor && visitor.summoned === false)
  test.mock.timers.tick(400)

  // Casual visitor (rank 0) yields to requests when total reaches maxVisible, and does not block Inbox Zero
  const row = makeRow('req-1')
  const capTwo = { ...shortPrefs, maxVisible: 2 as const }
  life.sync({ feed: makeFeed([row, makeRow('req-2')]), prefs: capTwo, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'request').length, 2)
  assert.equal(life.getSnapshot().queuedCount, 0)
  assert.equal(life.getSnapshot().whales.find(w => w.kind === 'visitor')?.phase, 'feedback-external', 'casual visitor yields when requests fill maxVisible')
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'visitor').length, 0)

  // Clear real requests while a visitor is floating -> Inbox Zero still fires!
  life.sync({ feed: makeFeed([row]), prefs: capTwo, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.summonVisitor(), true)
  test.mock.timers.tick(400)
  assert.equal(life.getSnapshot().whales.length, 2)
  assert.ok(life.markActivated(row.key))
  life.sync({
    feed: makeFeed([makeRow('req-1', { receipt: 'success', interactive: false })]),
    prefs: capTwo, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true,
  })
  test.mock.timers.tick(260)
  assert.equal(sounds.at(-1), 'clear', 'Inbox Zero still triggers while normal visitor is floating')
  test.mock.timers.tick(700)

  // Petting and patting produce distinct ripples & cues, and either triggers feedback-petted + happy-dive on exit
  const activeVisitorKey = life.getSnapshot().whales.find(w => w.kind === 'visitor')!.key
  assert.equal(life.petWhale('nonexistent'), false)
  assert.equal(life.patWhale('nonexistent'), false)
  assert.equal(life.petWhale(activeVisitorKey), true)
  assert.equal(sounds.at(-1), 'pet')
  assert.ok(life.getSnapshot().ripples.some(r => r.kind === 'pet'))
  assert.equal(life.patWhale(activeVisitorKey), true)
  assert.equal(sounds.at(-1), 'pat')
  assert.ok(life.getSnapshot().ripples.some(r => r.kind === 'pat'))
  visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.equal(visitor?.petCount, 1)
  assert.equal(visitor?.patCount, 1)
  assert.equal(visitor?.lastInteraction, 'pat')

  life.dismissWhale(activeVisitorKey)
  visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.equal(visitor?.phase, 'feedback-petted')
  assert.equal(visitor?.pettedOnExit, true)
  // Cannot pet or pat once exiting
  assert.equal(life.petWhale(activeVisitorKey), false)
  assert.equal(life.patWhale(activeVisitorKey), false)
  test.mock.timers.tick(450)
  assert.equal(sounds.at(-1), 'happy-dive')
  assert.ok(life.getSnapshot().ripples.some(r => r.kind === 'happy-dive'))
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 0)

  // Pat-only interaction also unlocks happy exit
  life.summonVisitor()
  test.mock.timers.tick(400)
  assert.equal(life.patWhale(plugin.VISITOR_WHALE_KEY), true)
  life.dismissWhale(plugin.VISITOR_WHALE_KEY)
  visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.equal(visitor?.phase, 'feedback-petted')
  assert.equal(visitor?.pettedOnExit, true)
  test.mock.timers.tick(450)
  test.mock.timers.tick(700)

  // maxVisible=1 unified pool: a casual visitor yields to requests, while an explicit summon bumps the tail request
  // back into the queue and refills that request once the user dismisses the summoned visitor.
  const singlePrefs = { ...shortPrefs, maxVisible: 1 as const }
  life.sync({ feed: makeFeed([]), prefs: singlePrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(5 * 60_000 + 20)
  test.mock.timers.tick(400)
  assert.deepEqual(life.getSnapshot().whales.map(w => [w.kind, w.kind === 'visitor' && w.summoned]), [['visitor', false]])
  life.sync({
    feed: makeFeed([makeRow('solo-1'), makeRow('solo-2')]),
    prefs: singlePrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true,
  })
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'request').length, 1)
  assert.equal(life.getSnapshot().queuedCount, 1)
  assert.equal(life.getSnapshot().whales.find(w => w.kind === 'visitor')?.phase, 'feedback-external')
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.deepEqual(life.getSnapshot().whales.map(w => w.key), ['approvals:solo-1'])

  // User explicit summon bumps solo-1 back into the FIFO queue and holds the slot until dismissed
  assert.equal(life.summonVisitor(), true)
  assert.equal(life.getSnapshot().whales.find(w => w.key === 'approvals:solo-1')?.phase, 'feedback-external')
  assert.equal(life.getSnapshot().queuedCount, 2, 'bumped request immediately rejoins queue count')
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.deepEqual(life.getSnapshot().whales.map(w => w.kind), ['visitor'])
  // Subsequent feed syncs do NOT kick the summoned visitor out
  life.sync({
    feed: makeFeed([makeRow('solo-1'), makeRow('solo-2')]),
    prefs: singlePrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true,
  })
  assert.deepEqual(life.getSnapshot().whales.map(w => w.kind), ['visitor'])
  // Dismissing the summoned visitor refills solo-1 automatically from the queue
  life.dismissWhale(life.getSnapshot().whales[0]!.key)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  test.mock.timers.tick(250)
  assert.deepEqual(life.getSnapshot().whales.map(w => w.key), ['approvals:solo-1'])
  assert.equal(life.getSnapshot().queuedCount, 1)
  life.sync({ feed: makeFeed([]), prefs: singlePrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)

  // Disabling casual visits dives casual (rank 0) visitors silently while sparing user-summoned (rank 2) visitors
  life.sync({ feed: makeFeed([]), prefs: shortPrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(5 * 60_000 + 20)
  test.mock.timers.tick(400)
  const casualKey = life.getSnapshot().whales[0]!.key
  assert.equal(life.petWhale(casualKey), true)
  const beforeDisableSounds = sounds.length
  life.sync({ feed: makeFeed([]), prefs: { ...shortPrefs, casualVisit: 'off' }, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')
  assert.equal(visitor?.phase, 'feedback-external')
  assert.equal(visitor?.pettedOnExit, false)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(sounds.length, beforeDisableSounds, 'disabling feature dives casual visitor silently')
  assert.equal(life.getSnapshot().whales.length, 0)

  // One-shot summon still works while cadence is 'off' without starting recurring timers afterward
  life.summonVisitor()
  assert.ok(life.getSnapshot().whales.some(w => w.kind === 'visitor'))
  test.mock.timers.tick(400)
  life.dismissWhale(life.getSnapshot().whales[0]!.key)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 0)
  test.mock.timers.tick(2 * 60 * 60_000)
  assert.equal(life.getSnapshot().whales.length, 0, 'one-shot summon while off does not schedule recurring visits')

  life.dispose()
})

test('casual visitor works in React UI (even without Activity Hub): one-shot summon, 2s idle tooltip, click pet, dblclick pat, right-click dive', async test => {
  const { container, render, notes, commits, tick } = mountPond(test)
  const selectCadence = (index: number) => act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-casual-visit] [role="tab"]')[index]!.click()
  })
  const clickSummon = () => act(async () => {
    container.querySelector<HTMLButtonElement>('[data-dsh-whale-summon]')!.click()
  })
  const getVisitor = () => container.querySelector<HTMLElement>('[data-whale-kind="visitor"]')
  const getVisitorBtn = () => container.querySelector<HTMLButtonElement>('[data-whale-kind="visitor"] .dwp-btn')

  // Start on Plugins page with no Activity Hub connected: default off (far-right tab), summon button available with zero status bloat
  await render('plugins')
  window.dispatchEvent(new window.Event('pointerdown'))
  assert.ok(container.querySelector('[data-dsh-whale-casual-visit] [id$="-off"][aria-selected="true"]'))
  const cadenceTabs = [...container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-casual-visit] [role="tab"]')]
  assert.equal(cadenceTabs.length, 4)
  assert.ok(cadenceTabs[cadenceTabs.length - 1]!.id.endsWith('-off'), 'Off tab sits on the far right')
  const summonBtn = container.querySelector<HTMLButtonElement>('[data-dsh-whale-summon]')!
  assert.equal(summonBtn.getAttribute('aria-pressed'), 'false')

  // Clicking Say hi off-conversation sets aria-pressed and opens a tooltip noting it appears after leaving Plugins
  const hiddenCommits = commits()
  await clickSummon()
  assert.equal(summonBtn.getAttribute('aria-pressed'), 'true')
  assert.equal(container.querySelector('[data-stub-tooltip]')?.textContent, plugin.LABELS.en.casualVisitSummonQueued)
  assert.equal(plugin.LABELS.zh.casualVisitSummonQueued, '已招呼，退出插件页后即可看到')
  assert.ok(!container.querySelector('[data-dsh-whale-casual-visit]')?.parentElement?.querySelector('.knobs-feedback'))
  assert.equal(commits(), hiddenCommits, 'summoning off-conversation causes zero overlay commits')
  assert.ok(!container.querySelector('[data-dsh-whale-post]'))

  // Return to conversation (still without Activity Hub and with cadence='off'!): one-shot visitor surfaces cleanly
  await render(null)
  assert.equal(summonBtn.getAttribute('aria-pressed'), 'false')
  assert.ok(getVisitor())
  assert.equal(getVisitor()?.getAttribute('data-pet-count'), '0')
  assert.equal(getVisitor()?.getAttribute('data-pat-count'), '0')
  assert.ok(!getVisitor()?.querySelector('.dwp-badge-idle'), 'casual visitor has no urgent !/? badge')
  assert.ok(!getVisitor()?.querySelector('.dwp-peek'), 'casual visitor has no request peek card')
  assert.ok(!getVisitor()?.querySelector('.dwp-dismiss'), 'casual visitor has no corner close button')
  assert.equal(getVisitor()?.getAttribute('data-idle-hint'), null, 'idle tooltip is hidden initially')
  assert.equal(notes.at(-1), 480, 'emerge cue plays')
  await tick(400)

  const clickMouse = (btn: HTMLButtonElement, detail: number) => act(async () => {
    btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 500, clientY: 300, detail }))
  })
  const dblClickMouse = (btn: HTMLButtonElement) => act(async () => {
    btn.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: 500, clientY: 300, detail: 2 }))
  })
  const rightClick = (el: HTMLElement) => act(async () => {
    el.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
  })
  const hoverStill = (el: HTMLElement, x: number, y: number) => act(async () => {
    el.dispatchEvent(new window.MouseEvent('pointerover', { bubbles: true, clientX: x, clientY: y }))
    el.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true, clientX: x, clientY: y }))
  })
  const moveMouse = (el: HTMLElement, x: number, y: number) => act(async () => {
    el.dispatchEvent(new window.MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }))
  })

  // 1) Idle-hover tooltip waits ~2s of stillness, resets when moving, and hides immediately on action
  await hoverStill(getVisitor()!, 500, 300)
  await tick(1500)
  assert.equal(getVisitor()?.getAttribute('data-idle-hint'), null, 'tooltip stays hidden before 2s')
  await moveMouse(getVisitor()!, 512, 300) // moved > 3px: resets the 2s stillness timer
  await tick(1500)
  assert.equal(getVisitor()?.getAttribute('data-idle-hint'), null, 'moving resets the 2s stillness timer')
  await tick(600)
  assert.equal(getVisitor()?.getAttribute('data-idle-hint'), 'true', 'tooltip appears after 2s stationary hover')
  assert.equal(getVisitor()?.querySelector('.dwp-visitor-tip')?.textContent, plugin.LABELS.en.visitorHoverHint)

  // Right-click on untouched visitor hides tooltip immediately and dives calmly
  const notesBeforeCalmDive = notes.length
  await rightClick(getVisitor()!)
  assert.equal(getVisitor()?.getAttribute('data-idle-hint'), null)
  assert.equal(getVisitor()?.getAttribute('data-phase'), 'feedback-external')
  assert.equal(getVisitor()?.getAttribute('data-petted-exit'), null)
  await tick(150)
  assert.deepEqual(notes.slice(notesBeforeCalmDive), [680], 'right-click on untouched visitor plays calm dive only')
  await tick(700)
  assert.equal(Boolean(getVisitor()), false)

  // 2) Single-click pets (摸摸), double-click pats (拍拍) with distinct reactions, then right-click dives happily
  await clickSummon()
  await tick(400)
  await hoverStill(getVisitor()!, 500, 300)
  const notesBeforePet = notes.length
  await clickMouse(getVisitorBtn()!, 1)
  await tick(230)
  assert.equal(getVisitor()?.getAttribute('data-pet-count'), '1')
  assert.equal(getVisitor()?.getAttribute('data-pat-count'), '0')
  assert.equal(getVisitor()?.getAttribute('data-petted'), 'true')
  assert.ok(getVisitor()?.querySelector('[data-burst-kind="pet"]'), 'single-click shows gentle pet heart burst')
  assert.deepEqual(notes.slice(notesBeforePet), [540, 680], 'single-click plays soft 2-note pet cue')

  // Staying hovered after acting does NOT pop the idle tooltip back up
  await tick(2500)
  assert.equal(getVisitor()?.getAttribute('data-idle-hint'), null, 'idle tooltip stays suppressed after acting in same hover')

  // Double-click pats (拍拍): cancels pending single-click pet so petCount stays 1 and patCount becomes 1
  const notesBeforePat = notes.length
  await clickMouse(getVisitorBtn()!, 1)
  await tick(100)
  await clickMouse(getVisitorBtn()!, 2)
  await dblClickMouse(getVisitorBtn()!)
  await tick(250)
  assert.equal(getVisitor()?.getAttribute('data-pet-count'), '1', 'double-click cancels pending single-click pet')
  assert.equal(getVisitor()?.getAttribute('data-pat-count'), '1')
  assert.ok(getVisitor()?.querySelector('[data-burst-kind="pat"]'), 'double-click shows splashy pat burst')
  assert.ok(container.querySelector('[data-ripple-kind="pat"]'))
  assert.deepEqual(notes.slice(notesBeforePat), [520, 780], 'double-click plays crisp bouncy pat cue')

  // Right-click after petting/patting triggers happy exit + happy-dive ripple & 3-note chime
  const notesBeforeHappyExit = notes.length
  await rightClick(getVisitor()!)
  assert.equal(getVisitor()?.getAttribute('data-phase'), 'feedback-petted')
  assert.equal(getVisitor()?.getAttribute('data-petted-exit'), 'true')
  await tick(450)
  const rings = container.querySelector('[data-ripple-kind="happy-dive"]')
  const splash = container.querySelector('[data-splash-kind="happy-dive"]')
  assert.ok(rings && splash)
  const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  assert.ok(follows(rings, getVisitor()!) && follows(getVisitor()!, splash), 'rings paint behind the diving whale, splashes in front')
  assert.ok(!rings.querySelector('.dwp-happy-heart, .dwp-iz-star, .dwp-drop'), 'no splash is left behind the whale')
  assert.equal(splash.querySelectorAll('.dwp-happy-heart, .dwp-iz-star, .dwp-drop').length, 5)
  const css = container.querySelector('style')?.textContent ?? ''
  const zIndex = (rule: RegExp) => Number(css.match(rule)?.[1])
  assert.ok(
    zIndex(/\.dwp-splash-layer \{[^}]*z-index: (\d+)/) >= zIndex(/\.dwp-whale:is\(\[data-hovered="true"\], \[data-focused="true"\]\) \{ z-index: (\d+)/),
    'splashes stay in front of a whale dismissed while hovered',
  )
  const dives = css.match(/@keyframes dwp-(?:happy-)?dive .*/g) ?? []
  assert.equal(dives.length, 2)
  for (const frames of dives) assert.doesNotMatch(frames, /opacity/, 'a sinking body never turns see-through over the rings')
  assert.deepEqual(notes.slice(notesBeforeHappyExit), [587, 784, 988], 'interacted retreat plays 3-note joyful chime')
  await tick(700)
  assert.equal(Boolean(getVisitor()), false)

  // 3) Switch cadence to quick (5-30s) -> random timer surfaces a visitor within 30s; keyboard pets & Escape dives happily
  await selectCadence(0)
  assert.ok(container.querySelector('[data-dsh-whale-casual-visit] [id$="-quick"][aria-selected="true"]'))
  await tick(30_000 + 50)
  await tick(400)
  assert.ok(getVisitor())
  await act(async () => { getVisitorBtn()!.click() })
  assert.equal(getVisitor()?.getAttribute('data-pet-count'), '1')
  await act(async () => {
    getVisitorBtn()!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  assert.equal(getVisitor()?.getAttribute('data-phase'), 'feedback-petted')
  await tick(450)
  await tick(700)
  assert.equal(Boolean(getVisitor()), false)
})

test('casual visitor coexists with Activity Hub request whales and cleans up cleanly when toggled off', async test => {
  const { container, render, connect, tick } = mountPond(test, [makeRow('coexist-1')])
  await render(null)
  await connect()
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-casual-visit] [role="tab"]')[1]!.click()
  })
  await tick(12 * 60_000 + 50)
  await tick(400)
  const reqEl = container.querySelector<HTMLElement>('[data-whale-kind="request"]')!
  const visEl = container.querySelector<HTMLElement>('[data-whale-kind="visitor"]')!
  assert.ok(reqEl && visEl)
  // Right-click dismisses both request whales (hidden to buoy) and visitor whales (calm dive) consistently
  await act(async () => {
    reqEl.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
    visEl.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
  })
  assert.equal(reqEl.getAttribute('data-phase'), 'diving', 'right-click still dismisses request whale')
  assert.equal(visEl.getAttribute('data-phase'), 'feedback-external', 'right-click dismisses untouched visitor calmly')
  await tick(150)
  await tick(700)
  assert.equal(Boolean(container.querySelector('[data-whale-kind="visitor"]')), false)

  // Turning off cadence dives casual (auto-spawned) visitors silently, while user-summoned whales stay on duty
  await tick(12 * 60_000 + 50)
  await tick(400)
  assert.ok(container.querySelector('[data-whale-kind="visitor"]'))
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-casual-visit] [role="tab"]')[3]!.click()
  })
  assert.equal(container.querySelector('[data-whale-kind="visitor"]')?.getAttribute('data-phase'), 'feedback-external')
  await tick(150)
  await tick(700)
  assert.equal(Boolean(container.querySelector('[data-whale-kind="visitor"]')), false)

  // Re-enable cadence, manually summon a whale, then turn cadence off -> user-summoned whale remains
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-casual-visit] [role="tab"]')[0]!.click()
    container.querySelector<HTMLButtonElement>('[data-dsh-whale-summon]')!.click()
  })
  await tick(400)
  assert.ok(container.querySelector('[data-whale-kind="visitor"]'))
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-casual-visit] [role="tab"]')[3]!.click()
  })
  assert.equal(container.querySelector('[data-whale-kind="visitor"]')?.getAttribute('data-phase'), 'floating')
})

test('singleVisitor toggle spawns continuous visitors up to cap (including 16 for unlimited), yields to requests, trims on re-enable, and renders settings row + ∞ tooltip', async test => {
  // 1) Pure lifecycle: continuous spawning up to cap, refill on dive, request priority, re-enable trim, and 16 cap
  const life = plugin.createWhaleLifecycle({
    now: () => Date.now(),
    random: () => 0,
    timings: { casualVisitRangesMs: { quick: [1000, 1000], short: [1000, 1000], medium: [1000, 1000] } },
  })
  test.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })

  const multiCap4 = { ...plugin.DEFAULT_PREFERENCES, casualVisit: 'quick' as const, singleVisitor: false, maxVisible: 4 as const }
  life.sync({ feed: makeFeed([]), prefs: multiCap4, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  for (let i = 1; i <= 4; i++) {
    test.mock.timers.tick(1000)
    const visitors = life.getSnapshot().whales.filter(w => w.kind === 'visitor')
    assert.equal(visitors.length, i, `spawns visitor ${i} of 4`)
    assert.equal(new Set(visitors.map(v => v.key)).size, i, 'each visitor has a unique key')
  }
  // Stops once cap is reached even after a long idle stretch
  test.mock.timers.tick(60_000)
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'visitor').length, 4)

  // Dismissing one visitor lets a replacement emerge once its dive finishes
  const firstKey = life.getSnapshot().whales[0]!.key
  test.mock.timers.tick(400)
  life.dismissWhale(firstKey)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 3)
  test.mock.timers.tick(1000)
  assert.equal(life.getSnapshot().whales.length, 4)
  test.mock.timers.tick(400)

  // Pending requests take priority and trim excess casual visitors so total stays within maxVisible
  life.sync({
    feed: makeFeed([makeRow('r1'), makeRow('r2')]),
    prefs: multiCap4, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true,
  })
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'request').length, 2)
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'visitor').length, 2)

  // Re-enabling singleVisitor trims multiple visitors down to 1 unique whale
  life.sync({
    feed: makeFeed([]),
    prefs: { ...multiCap4, singleVisitor: true },
    geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true,
  })
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'visitor').length, 1)

  // Turning off singleVisitor while 1 visitor is floating resumes spawning; switching cadence off dives casual visitors
  life.sync({ feed: makeFeed([]), prefs: multiCap4, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(1000)
  test.mock.timers.tick(400)
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'visitor').length, 2)
  life.sync({
    feed: makeFeed([]),
    prefs: { ...multiCap4, casualVisit: 'off' },
    geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true,
  })
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 0)

  // Manual summons with singleVisitor=false & cadence='off' stack up to cap, then evict oldest to stay strictly at cap
  const offMulti2 = { ...plugin.DEFAULT_PREFERENCES, casualVisit: 'off' as const, singleVisitor: false, maxVisible: 2 as const }
  life.sync({ feed: makeFeed([]), prefs: offMulti2, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  life.summonVisitor()
  const oldestSummonKey = life.getSnapshot().whales[0]!.key
  life.summonVisitor()
  assert.equal(life.getSnapshot().whales.length, 2)
  life.summonVisitor() // at cap: evicts oldest visitor cleanly and surfaces a fresh one
  assert.equal(life.getSnapshot().whales.find(w => w.key === oldestSummonKey)?.phase, 'feedback-external')
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 2)
  life.dismissWhale(life.getSnapshot().whales[0]!.key)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 1, 'no stale summon surfaces after dismissing one at cap')
  life.dismissWhale(life.getSnapshot().whales[0]!.key)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)

  // 'unlimited' actually caps at 16 whales
  const unlimitedMulti = { ...plugin.DEFAULT_PREFERENCES, casualVisit: 'quick' as const, singleVisitor: false, maxVisible: 'unlimited' as const }
  life.sync({ feed: makeFeed([]), prefs: unlimitedMulti, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  for (let i = 0; i < 24; i++) test.mock.timers.tick(1000)
  assert.equal(life.getSnapshot().whales.filter(w => w.kind === 'visitor').length, 16)
  life.dispose()
  test.mock.timers.reset()

  // 2) React UI: singleVisitor switch sits directly under casualVisit, toggles multi-spawning, and ∞ tab exposes the 16 tooltip
  const { container, render, tick } = mountPond(test)
  await render(null)
  const rows = [...container.querySelectorAll<HTMLElement>('.knobs-row')]
  const casualIdx = rows.findIndex(el => el.hasAttribute('data-dsh-whale-casual-visit'))
  const singleIdx = rows.findIndex(el => el.hasAttribute('data-dsh-whale-single-visitor'))
  assert.ok(casualIdx >= 0 && singleIdx === casualIdx + 1, 'singleVisitor sits directly below casualVisit')
  const singleSwitch = container.querySelector<HTMLButtonElement>('[data-dsh-whale-single-visitor] [role="switch"]')!
  assert.equal(singleSwitch.getAttribute('aria-checked'), 'true', 'singleVisitor defaults to on')

  // Verify ∞ tooltip custom property, zh wording, absence of conflicting native title, and scoped CSS rule
  assert.equal(plugin.LABELS.zh.maxUnlimitedTooltip, '骗你的，只是 16 而已')
  const maxRow = container.querySelector<HTMLElement>('[data-dsh-whale-max]')!
  assert.equal(maxRow.style.getPropertyValue('--dwp-unlimited-tip'), JSON.stringify(plugin.LABELS.en.maxUnlimitedTooltip))
  const unlimitedTab = maxRow.querySelector<HTMLButtonElement>('[role="tab"][id$="-unlimited"]')!
  assert.ok(unlimitedTab && unlimitedTab.textContent === '∞')
  assert.equal(unlimitedTab.getAttribute('title'), null, 'no native title to clash with styled tooltip')
  const settingsCss = container.querySelector('[data-knobs-scope] style')?.textContent ?? ''
  assert.match(settingsCss, /\[data-dsh-whale-max\] \[role="tab"\]\[id\$="-unlimited"\]::after/)
  assert.match(settingsCss, /content:\s*var\(--dwp-unlimited-tip\)/)

  // Turn singleVisitor off + select 5-30s cadence -> multiple visitors surface on conversation page; re-enabling trims back to 1
  await act(async () => { singleSwitch.click() })
  assert.equal(singleSwitch.getAttribute('aria-checked'), 'false')
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-casual-visit] [role="tab"]')[0]!.click()
  })
  await tick(30_000 + 50)
  await tick(30_000 + 50)
  await tick(400)
  assert.ok(container.querySelectorAll('[data-whale-kind="visitor"]').length >= 2)
  await act(async () => { singleSwitch.click() })
  await tick(150)
  await tick(700)
  assert.equal(container.querySelectorAll('[data-whale-kind="visitor"]').length, 1)
})

test('eye blink controller steps open→half→closed→half→open, supports occasional double-blink & rare happy squint, and respects hidden/reduced-motion', test => {
  test.mock.timers.enable({ apis: ['setTimeout'], now: 1000 })
  const seen: string[] = []
  let rand = 0.5
  let hidden = false
  let reduced = false
  const ctrl = plugin.createEyeBlinkController({
    onChange: eye => seen.push(eye),
    random: () => rand,
    isHidden: () => hidden,
    isReducedMotion: () => reduced,
  })

  // Idle blink: random=0.5 waits 2800 + 0.5*3400 = 4500ms, then half(40) → closed(95) → half(45) → open
  ctrl.setIdle(true)
  test.mock.timers.tick(4499)
  assert.deepEqual(seen, [])
  test.mock.timers.tick(1)
  assert.deepEqual(seen, ['half'])
  test.mock.timers.tick(40)
  assert.deepEqual(seen, ['half', 'closed'])
  test.mock.timers.tick(95)
  assert.deepEqual(seen, ['half', 'closed', 'half'])
  test.mock.timers.tick(45)
  assert.deepEqual(seen, ['half', 'closed', 'half', 'open'])

  // Double-blink when roll < 0.18, never triple-blink
  seen.length = 0
  rand = 0.05 // 2800 + 170 = 2970ms, then double-blink after 150ms gap
  ctrl.setIdle(false)
  ctrl.setIdle(true)
  for (const ms of [2970, 40, 95, 45]) test.mock.timers.tick(ms)
  assert.deepEqual(seen, ['half', 'closed', 'half', 'open'])
  for (const ms of [150, 40, 95, 45]) test.mock.timers.tick(ms)
  assert.deepEqual(seen, ['half', 'closed', 'half', 'open', 'half', 'closed', 'half', 'open'])
  seen.length = 0
  test.mock.timers.tick(200)
  assert.deepEqual(seen, [], 'double-blink does not chain into a third blink')

  // Rare happy squint: majority rolls (>= 0.25 brief, >= 0.28 exit) do NOT trigger
  rand = 0.5
  assert.equal(ctrl.maybeHappy('brief'), false)
  assert.equal(ctrl.maybeHappy('exit'), false)
  assert.deepEqual(seen, [])

  // Low roll triggers brief happy squint (half 35ms → happy 350ms → half 35ms → open)
  rand = 0.1
  assert.equal(ctrl.maybeHappy('brief'), true)
  assert.deepEqual(seen, ['half'])
  test.mock.timers.tick(35)
  assert.deepEqual(seen, ['half', 'happy'])
  test.mock.timers.tick(350)
  assert.deepEqual(seen, ['half', 'happy', 'half'])
  test.mock.timers.tick(35)
  assert.deepEqual(seen, ['half', 'happy', 'half', 'open'])

  // Exit happy squint holds across setIdle(false)
  seen.length = 0
  ctrl.setIdle(false)
  assert.equal(ctrl.maybeHappy('exit'), true)
  test.mock.timers.tick(40)
  assert.deepEqual(seen, ['half', 'happy'])
  ctrl.setIdle(false)
  test.mock.timers.tick(1000)
  assert.deepEqual(seen, ['half', 'happy'], 'exit happy squint stays held until dive finishes')

  // Hidden tab pauses blinking and resumes when visible again
  seen.length = 0
  rand = 0.5
  ctrl.setIdle(true)
  hidden = true
  ctrl.refreshVisibility()
  test.mock.timers.tick(10_000)
  assert.deepEqual(seen, ['open'], 'hidden tab resets to open and suppresses blinks')
  hidden = false
  ctrl.refreshVisibility()
  test.mock.timers.tick(4500)
  assert.deepEqual(seen, ['open', 'half'])

  // Reduced motion suppresses both idle blinks and happy squints
  seen.length = 0
  reduced = true
  ctrl.setIdle(false)
  ctrl.setIdle(true)
  rand = 0.01
  assert.equal(ctrl.maybeHappy('brief'), false)
  assert.equal(ctrl.maybeHappy('exit'), false)
  test.mock.timers.tick(10_000)
  assert.deepEqual(seen, ['open'], 'reduced motion suppresses all eye changes')

  ctrl.dispose()
})

test('only whale-girl mounts eye patches, blinks via DOM attribute with zero React commits, and skips sticker-whale', async test => {
  const { container, render, connect, publish, commits, tick } = mountPond(test, [makeRow('eye-1')])
  const origRandom = Math.random
  Math.random = () => 0.5
  test.after(() => { Math.random = origRandom })

  await render(null)
  await connect()
  // Default skin is whale-girl: 3 pre-mounted eye patches inside .dwp-sprite-box
  const box = () => container.querySelector<HTMLElement>('.dwp-sprite-box')
  assert.ok(box())
  assert.equal(box()!.querySelectorAll('.dwp-eye-patch').length, 3)
  assert.equal(box()!.getAttribute('data-eye'), null)

  // Settle emerging (360ms) + emerge ripple cleanup (540ms), then verify blink steps with zero React commits
  await tick(360)
  await tick(200)
  const beforeBlink = commits()
  await tick(4300)
  assert.equal(box()!.getAttribute('data-eye'), 'half')
  await tick(40)
  assert.equal(box()!.getAttribute('data-eye'), 'closed')
  await tick(95)
  assert.equal(box()!.getAttribute('data-eye'), 'half')
  await tick(45)
  assert.equal(box()!.getAttribute('data-eye'), null)
  assert.equal(commits(), beforeBlink, 'blinking mutates data-eye directly with zero React commits')

  // Switching to sticker-whale removes eye patches completely
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-skin] [role="tab"]')[1]!.click()
  })
  assert.ok(!box(), 'sticker-whale does not mount eye-blink patches')
  assert.equal(container.querySelectorAll('.dwp-eye-patch').length, 0)

  // Switching back to whale-girl restores eye patches; low random triggers happy exit held into diving
  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-skin] [role="tab"]')[0]!.click()
  })
  assert.ok(box())
  Math.random = () => 0.1
  await act(async () => { publish(makeRow('eye-1', { receipt: 'success', interactive: false })) })
  await tick(40)
  assert.equal(box()!.getAttribute('data-eye'), 'happy')
  await tick(250)
  assert.equal(container.querySelector('.dwp-whale')?.getAttribute('data-phase'), 'diving')
  assert.equal(box()!.getAttribute('data-eye'), 'happy', 'happy squint stays held through dive')
})

test('whale size previews locally, then commits the selected percentage at both ends and the midpoint', async test => {
  const key = plugin.PREF_KEYS.sizePercent
  const { container, render, connect, commits } = mountPond(test, [makeRow('size')], {
    [key]: '300', [plugin.PREF_KEYS.zone]: 'dock',
  })
  await render(null)
  await connect()
  const slider = container.querySelector<HTMLInputElement>('[data-dsh-whale-size] input[type="range"]')!
  const center = (Number(slider.min) + Number(slider.max)) / 2
  assert.equal(slider.valueAsNumber, center, 'invalid stored size falls back to the center')
  assert.equal(slider.getAttribute('aria-valuetext'), '100%')
  const drag = (value: number) => act(async () => {
    slider.valueAsNumber = value
    slider.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const before = commits()
  await drag(center + 1)
  await drag(center - 1)
  assert.equal(commits(), before, 'dragging does not render the pond')
  assert.equal(window.localStorage.getItem(key), '300', 'dragging does not write preferences')
  await drag(center) // Returning to the start may not fire change. The next tab's update must still show.
  await act(async () => {
    window.localStorage.setItem(key, '150')
    window.dispatchEvent(new window.StorageEvent('storage', { key }))
  })
  assert.equal(slider.getAttribute('aria-valuetext'), '150%')
  for (const [position, percent] of [[Number(slider.min), 50], [Number(slider.max), 200], [center, 100]] as const) {
    await drag(position)
    assert.equal(slider.getAttribute('aria-valuetext'), `${percent}%`)
    await act(async () => { slider.dispatchEvent(new window.Event('change', { bubbles: true })) })
    assert.equal(window.localStorage.getItem(key), String(percent))
    const button = container.querySelector<HTMLElement>('.dwp-btn')!
    assert.equal(Number(button.style.getPropertyValue('--dwp-scale') || 1), percent / 100)
    const x = parseFloat(container.querySelector<HTMLElement>('.dwp-whale')!.style.left)
    assert.ok(x + 39 * percent / 100 <= window.innerWidth, 'the docked whale fits at the right edge')
  }
})

test('sizeJitter rolls independent ±18% scale and ±20% repulsion spacing, and toggles --dwp-scale on .dwp-btn only', async test => {
  // Default off stays at exact scale 1 & spacing 1; enabling rolls scale and spacing independently
  let queue: number[] = []
  const life = plugin.createWhaleLifecycle({ random: () => (queue.length ? queue.shift()! : 0.5) })
  life.sync({ feed: makeFeed([makeRow('s-off')]), prefs: plugin.DEFAULT_PREFERENCES, geom: WIDE_GEOM, currentSessionId: undefined })
  assert.equal(life.getSnapshot().whales[0]?.scale, 1)
  assert.equal(life.getSnapshot().whales[0]?.spacing, 1)

  const jitterPrefs = { ...plugin.DEFAULT_PREFERENCES, sizeJitter: true }
  queue = [0, 1]
  life.sync({ feed: makeFeed([makeRow('s-off')]), prefs: jitterPrefs, geom: WIDE_GEOM, currentSessionId: undefined })
  // First two draws: scale=0 (0.82), spacing=1 (1.2) -> uncorrelated!
  assert.equal(life.getSnapshot().whales[0]?.scale, 0.82)
  assert.equal(life.getSnapshot().whales[0]?.spacing, 1.2)
  queue = [1, 0]
  life.sync({ feed: makeFeed([makeRow('s-off'), makeRow('s-max')]), prefs: jitterPrefs, geom: WIDE_GEOM, currentSessionId: undefined })
  const wMax = life.getSnapshot().whales.find(w => w.key === 'approvals:s-max')!
  // Next two draws: scale=1 (1.18), spacing=0 (0.8) -> big whale can still have a small repulsion radius
  assert.equal(wMax.scale, 1.18)
  assert.equal(wMax.spacing, 0.8)
  // occupiedAnchors averages pair spacing ((1.2 + 0.8) / 2 = 1.0)
  assert.equal(life.occupiedAnchors('approvals:s-max')[0]?.spacing, 1)

  // Layout respects per-whale repulsion radius (1.2 pair rejects 88px; 0.8 pair allows 70px)
  const pt = { x: 400, y: 360 }
  assert.equal(plugin.isAllowedRestPoint({ x: 488, y: 360 }, WIDE_GEOM, [{ ...pt, spacing: 1.2 }], 'free', false, 1.2), false)
  assert.equal(plugin.isAllowedRestPoint({ x: 470, y: 360 }, WIDE_GEOM, [{ ...pt, spacing: 0.8 }], 'free', false, 0.8), true)
  const pushed = plugin.findReturnTarget({ x: 480, y: 360 }, WIDE_GEOM, [{ ...pt, spacing: 1.2 }], 'free', false, 1.2)
  assert.ok(Math.hypot(pushed.x - pt.x, pushed.y - pt.y) >= plugin.MIN_WHALE_SPACING * 1.2 - 1)

  // Non-finite random falls back cleanly to 1
  const nanLife = plugin.createWhaleLifecycle({ random: () => Number.NaN })
  nanLife.sync({ feed: makeFeed([]), prefs: jitterPrefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  nanLife.summonVisitor()
  const nanVis = nanLife.getSnapshot().whales.find(w => w.kind === 'visitor')!
  assert.equal(nanVis.scale, 1)
  assert.equal(nanVis.spacing, 1)
  nanLife.dispose()
  life.dispose()

  // React toggle applies --dwp-scale to .dwp-btn (leaving .dwp-whale unscaled), offsets peek/dismiss for clearance, and clears on off
  const origRandom = Math.random
  Math.random = () => 1
  test.after(() => { Math.random = origRandom })
  const { container, render, connect } = mountPond(test, [makeRow('s-ui')])
  await render(null)
  await connect()
  const btn = () => container.querySelector<HTMLButtonElement>('.dwp-btn')!
  const wrap = () => container.querySelector<HTMLElement>('.dwp-whale')!
  const peek = () => container.querySelector<HTMLElement>('.dwp-peek')!
  const dismiss = () => container.querySelector<HTMLButtonElement>('.dwp-dismiss')!
  assert.equal(btn().style.getPropertyValue('--dwp-scale'), '', 'off by default')
  assert.equal(peek().style.getPropertyValue('--dwp-head-rise'), '')
  assert.equal(dismiss().style.getPropertyValue('--dwp-head-rise'), '')
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-dsh-whale-size-jitter] [role="switch"]')!.click()
  })
  assert.equal(btn().style.getPropertyValue('--dwp-scale'), '1.18')
  assert.equal(wrap().style.getPropertyValue('--dwp-scale'), '', 'outer wrapper and peek stay unscaled')
  assert.equal(peek().style.getPropertyValue('--dwp-head-rise'), '10px')
  assert.equal(peek().style.getPropertyValue('--dwp-foot-drop'), '3px')
  assert.equal(dismiss().style.getPropertyValue('--dwp-head-rise'), '10px')
  assert.equal(dismiss().style.getPropertyValue('--dwp-side-expand'), '6px')
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-dsh-whale-size-jitter] [role="switch"]')!.click()
  })
  assert.equal(btn().style.getPropertyValue('--dwp-scale'), '')
  assert.equal(peek().style.getPropertyValue('--dwp-head-rise'), '')
  assert.equal(peek().style.getPropertyValue('--dwp-foot-drop'), '')
  assert.equal(dismiss().style.getPropertyValue('--dwp-head-rise'), '')
  assert.equal(dismiss().style.getPropertyValue('--dwp-side-expand'), '')
})

test('corner dismiss dives only the visitor resting by the corner, and spares one still surfacing', test => {
  test.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10_000 })
  const life = plugin.createWhaleLifecycle({ now: () => Date.now(), random: () => 0.4 })
  const hint = { x: 1320, y: 620 }
  const prefs = { ...plugin.DEFAULT_PREFERENCES, casualVisit: 'off' as const, singleVisitor: true, maxVisible: 2 as const }
  const row = makeRow('r1')
  assert.equal(life.dismissVisitorNear(hint), false, 'nothing to dismiss before the first sync')
  life.sync({ feed: null, prefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  assert.equal(life.dismissVisitorNear(hint), false, 'nothing to dismiss on an empty pond')

  life.summonVisitor(hint)
  const key = life.getSnapshot().whales[0]!.key
  assert.equal(life.dismissVisitorNear(hint), true)
  assert.equal(life.getSnapshot().whales[0]?.phase, 'emerging', 'the click behind the hover keeps the fresh whale')
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.emergeSettleMs + 20)

  const cornerSpot = life.getSnapshot().whales[0]!.slot
  life.moveWhale(key, { x: 340, y: 220 }, WIDE_GEOM, false)
  assert.equal(life.dismissVisitorNear(hint), false, 'a whale dragged elsewhere is left alone')
  assert.equal(life.getSnapshot().whales[0]?.phase, 'floating')

  life.moveWhale(key, cornerSpot, WIDE_GEOM, false)
  assert.equal(life.dismissVisitorNear(hint), true)
  assert.equal(life.getSnapshot().whales[0]?.phase, 'feedback-external')
  assert.equal(life.dismissVisitorNear(hint), false, 'a diving whale no longer counts')
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.externalHoldMs + 10)
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.diveDurationMs + 10)
  assert.equal(life.getSnapshot().whales.length, 0)

  life.sync({ feed: makeFeed([row]), prefs, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(400)
  life.moveWhale(row.key, cornerSpot, WIDE_GEOM, false)
  assert.equal(life.dismissVisitorNear(hint), false, 'a pending request by the corner is never sent away')
  assert.equal(life.getSnapshot().whales[0]?.phase, 'floating')
  life.dispose()
})

test('phrases bridge validates quickPhrases v1, registers presenter, and forwards summon', () => {
  const bridge = plugin.createPhrasesBridge()
  assert.equal(bridge.connection.getSnapshot().status, 'missing')

  const releaseBad = bridge.attach({ version: 2 })
  assert.equal(bridge.connection.getSnapshot().status, 'upgrade')
  releaseBad()
  assert.equal(bridge.connection.getSnapshot().status, 'missing')

  let presenterRegistered = false
  let triggerSummon: (() => boolean | void) | null = null
  let triggerDismiss: (() => boolean) | undefined
  const fakeService = {
    version: 1 as const,
    state: {
      getSnapshot: () => ({ phrases: [], handoffEnabled: true }),
      subscribe: () => () => {},
    },
    composer: {
      getSnapshot: () => ({
        sessionId: 's1', hasDraft: false, draftRev: 1,
        editable: true, menuOpen: false, appliedIds: [], cardElement: null,
      }),
      subscribe: () => () => {},
    },
    applyPhrase: () => 'noop' as const,
    openManager: () => {},
    registerPresenter(delegate: { readonly id: string; onSummon(): boolean | void; onDismiss?(): boolean }) {
      presenterRegistered = delegate.id === 'dsh-whale-post'
      triggerSummon = delegate.onSummon
      triggerDismiss = delegate.onDismiss
      return () => { presenterRegistered = false; triggerSummon = null }
    },
  }

  let received = 0
  let listenerResult: boolean | void = undefined
  const unsubSummon = bridge.onSummon(() => { received += 1; return listenerResult })
  const releaseValid = bridge.attach(fakeService)
  assert.equal(bridge.connection.getSnapshot().status, 'connected')
  assert.equal(presenterRegistered, true)
  assert.equal(triggerSummon?.(), true)
  assert.equal(received, 1)
  listenerResult = false
  assert.equal(triggerSummon?.(), false, 'forwards false when summon listener declines')
  assert.equal(received, 2)

  unsubSummon()
  assert.equal(triggerSummon?.(), false, 'returns false when no summon listeners are attached')

  assert.equal(triggerDismiss?.(), false, 'nothing to put away without dismiss listeners')
  let near = true
  const unsubDismiss = bridge.onDismiss(() => near)
  assert.equal(triggerDismiss?.(), true)
  near = false
  assert.equal(triggerDismiss?.(), false, 'forwards false when no whale rests by the corner')
  unsubDismiss()
  releaseValid()
  assert.equal(presenterRegistered, false)
  assert.equal(bridge.connection.getSnapshot().status, 'missing')
  bridge.dispose()
})

test('corner summon creates a unified normal visitor, shares cap/singleVisitor, bumps tail request and refills on dive', test => {
  test.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10_000 })
  const sounds: SoundCue[] = []
  const life = plugin.createWhaleLifecycle({
    now: () => Date.now(),
    random: () => 0.4,
    timings: { casualVisitRangesMs: { quick: [1000, 1000], short: [1000, 1000], medium: [1000, 1000] } },
    onSound: cue => sounds.push(cue),
  })

  const hint = { x: 1320, y: 620 }
  const singleQuick = { ...plugin.DEFAULT_PREFERENCES, casualVisit: 'quick' as const, singleVisitor: true, maxVisible: 2 as const }
  life.sync({ feed: null, prefs: singleQuick, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })

  // 1) Corner summon spawns a normal kind='visitor' whale near the corner hint; immediate re-summon at same spot ripples without respawning
  assert.equal(life.summonVisitor(hint), true)
  const w1 = life.getSnapshot().whales[0]!
  assert.equal(w1.kind, 'visitor')
  assert.equal(w1.summoned, true)
  assert.equal(w1.phase, 'emerging')
  assert.equal(sounds.at(-1), 'emerge')
  const cornerSpot = w1.slot
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.emergeSettleMs + 20)
  assert.equal(life.getSnapshot().whales[0]?.phase, 'floating')

  const countBeforeResummon = sounds.length
  assert.equal(life.summonVisitor(hint), true)
  assert.equal(life.getSnapshot().whales.length, 1, 're-summoning while already at corner does not duplicate or dive')
  assert.equal(life.getSnapshot().whales[0]?.key, w1.key)
  assert.equal(sounds.length, countBeforeResummon)
  assert.equal(life.getSnapshot().ripples.at(-1)?.kind, 'hover')

  // Shares singleVisitor quota with casual visits: no second whale appears even after casual interval passes
  test.mock.timers.tick(5000)
  assert.equal(life.getSnapshot().whales.length, 1)

  // 2) Dragging the whale away from the corner, then summoning at the corner again dives the distant one and emerges right at the corner
  life.moveWhale(w1.key, { x: 340, y: 220 }, WIDE_GEOM, false)
  assert.equal(life.summonVisitor(hint), true)
  assert.equal(life.getSnapshot().whales.find(w => w.key === w1.key)?.phase, 'feedback-external', 'distant visitor dives calmly')
  const w2 = life.getSnapshot().whales.find(w => w.key !== w1.key)!
  assert.equal(w2.kind, 'visitor')
  assert.equal(w2.slot.x, cornerSpot.x)
  assert.equal(w2.slot.y, cornerSpot.y)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.deepEqual(life.getSnapshot().whales.map(w => w.key), [w2.key])

  // Supports full normal whale actions: tap, pet, pat, happy dive
  life.tapWhale(w2.key)
  assert.equal(life.getSnapshot().whales[0]?.tapTick, 1)
  assert.equal(sounds.at(-1), 'tap')
  assert.equal(life.petWhale(w2.key), true)
  assert.equal(sounds.at(-1), 'pet')
  assert.equal(life.patWhale(w2.key), true)
  assert.equal(sounds.at(-1), 'pat')

  // 3) Unified cap with request queue: with maxVisible=2 and 2 requests [r1, r2] (+ r3 waiting),
  // summoning at corner bumps the tail request r2 back to queue (leaving [r1, visitor]) and refills r2 on dismiss!
  life.dismissWhale(w2.key)
  assert.equal(life.getSnapshot().whales[0]?.phase, 'feedback-petted')
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.pettedHoldMs + 10)
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.diveDurationMs + 10)
  assert.equal(sounds.at(-1), 'happy-dive')
  assert.equal(life.getSnapshot().whales.length, 0)

  const r1 = makeRow('r1')
  const r2 = makeRow('r2')
  const r3 = makeRow('r3')
  const cap2Off = { ...plugin.DEFAULT_PREFERENCES, casualVisit: 'off' as const, singleVisitor: true, maxVisible: 2 as const }
  life.sync({ feed: makeFeed([r1, r2, r3]), prefs: cap2Off, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(400)
  assert.deepEqual(life.getSnapshot().whales.map(w => w.key), [r1.key, r2.key])
  assert.equal(life.getSnapshot().queuedCount, 1)
  life.moveWhale(r1.key, { x: 1320, y: 240 }, WIDE_GEOM, false) // keep r1 clear of r2's spot
  life.moveWhale(r2.key, { x: 360, y: 240 }, WIDE_GEOM, false)  // remember r2's spot

  assert.equal(life.summonVisitor(hint), true)
  assert.equal(life.getSnapshot().whales.find(w => w.key === r2.key)?.phase, 'feedback-external', 'tail request r2 yields to corner summon')
  assert.equal(life.getSnapshot().whales.find(w => w.key === r1.key)?.phase, 'floating', 'higher-priority r1 stays untouched')
  assert.equal(life.getSnapshot().queuedCount, 2, 'r2 immediately joins r3 in queue count')
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 2)
  const w3 = life.getSnapshot().whales.find(w => w.kind === 'visitor')!
  assert.ok(w3 && Math.hypot(w3.slot.x - cornerSpot.x, w3.slot.y - cornerSpot.y) <= 10)

  // Feed refresh does NOT kick out the summoned whale while it is on duty
  life.sync({ feed: makeFeed([r1, r2, r3]), prefs: cap2Off, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  assert.equal(life.getSnapshot().whales.some(w => w.key === w3.key && w.phase === 'floating'), true)
  assert.equal(life.getSnapshot().queuedCount, 2)

  // Dismissing w3 automatically refills r2 (FIFO ahead of r3) at its remembered position!
  life.dismissWhale(w3.key)
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.externalHoldMs + 10)
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.diveDurationMs + 10)
  test.mock.timers.tick(plugin.DEFAULT_TIMINGS.refillDelayMs + 20)
  assert.deepEqual(life.getSnapshot().whales.map(w => w.key), [r1.key, r2.key])
  assert.equal(life.getSnapshot().whales.find(w => w.key === r2.key)?.slot.x, 360, 'refilled r2 restores its stashed slot')
  assert.equal(life.getSnapshot().queuedCount, 1)

  // 4) An active open-dialog request (rank ∞) is never evicted; with maxVisible=1 and sole active dialog, summon returns false
  const cap1Off = { ...cap2Off, maxVisible: 1 as const }
  life.sync({ feed: makeFeed([makeRow('act', { active: true })]), prefs: cap1Off, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales[0]?.phase, 'active')
  assert.equal(life.summonVisitor(hint), false, 'never evicts an active open dialog')
  assert.deepEqual(life.getSnapshot().whales.map(w => w.key), ['approvals:act'])

  // 5) With singleVisitor=false & maxVisible=2 full of visitors away from corner, corner summon dives 1 visitor and emerges at corner
  const multi2Off = { ...cap2Off, singleVisitor: false, maxVisible: 2 as const }
  life.sync({ feed: makeFeed([]), prefs: multi2Off, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(260)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 0)
  life.summonVisitor()
  life.summonVisitor()
  test.mock.timers.tick(400)
  const [m1, m2] = life.getSnapshot().whales
  life.moveWhale(m1.key, { x: 340, y: 200 }, WIDE_GEOM, false) // farthest from corner
  life.moveWhale(m2.key, { x: 380, y: 500 }, WIDE_GEOM, false)
  assert.equal(life.summonVisitor(hint), true)
  assert.equal(life.getSnapshot().whales.find(w => w.key === m1.key)?.phase, 'feedback-external', 'evicts farthest visitor when normal quota is full')
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  assert.equal(life.getSnapshot().whales.length, 2)
  assert.ok(life.getSnapshot().whales.some(w => Math.hypot(w.slot.x - cornerSpot.x, w.slot.y - cornerSpot.y) <= 10))

  // 6) A casual (rank 0) visitor already sitting near the corner gets promoted to summoned (rank 2) on corner summon
  life.sync({ feed: makeFeed([]), prefs: singleQuick, geom: WIDE_GEOM, currentSessionId: undefined, surfaceReady: true })
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  for (const w of life.getSnapshot().whales) life.dismissWhale(w.key)
  test.mock.timers.tick(150)
  test.mock.timers.tick(700)
  test.mock.timers.tick(1050)
  test.mock.timers.tick(400)
  const casual = life.getSnapshot().whales[0]!
  assert.equal(casual.kind === 'visitor' && casual.summoned, false)
  life.moveWhale(casual.key, cornerSpot, WIDE_GEOM, false)
  assert.equal(life.summonVisitor(hint), true)
  const promoted = life.getSnapshot().whales[0]!
  assert.equal(promoted.key, casual.key, 'reuses the casual whale already at the corner')
  assert.equal(promoted.kind === 'visitor' && promoted.summoned, true, 'promotes reused corner whale to summoned priority')

  life.dispose()
})

test('phrase fan radiates from the head, leans inward at side edges, and mirrors below the waterline near the top', () => {
  const { phraseFan, fanPoint, hoverWedgePath, isMirrored, outwardSide } = plugin
  const viewport = { width: 1200, height: 800 }
  const place = (fan: ReturnType<typeof phraseFan>, slot: { x: number; y: number }) => fan.angles.map((angle) => {
    const p = fanPoint(angle, fan.radius)
    return { x: slot.x + p.x, y: slot.y + fan.centerY + p.y }
  })

  // Open water: symmetric crown, evenly stepped, every bubble above the head center
  const open = { x: 600, y: 400 }
  assert.deepEqual([1, 2, 3, 4].map(n => phraseFan(n, open, 1, viewport).angles), [[0], [-20, 20], [-40, 0, 40], [-60, -20, 20, 60]])
  assert.ok(place(phraseFan(4, open, 1, viewport), open).every(p => p.y < open.y - 30))

  // Every reachable whale spot (drag pad 30px) and size keeps all bubbles on screen, apart, and in left-to-right order
  for (const scale of [0.41, 0.5, 0.82, 1, 1.18, 2, 2.36]) {
    for (const x of [30, 60, 600, 1140, 1170]) {
      for (const y of [30, 94, 128, 400, 770]) {
        for (const n of [1, 2, 3, 4]) {
          const at = `n=${n} scale=${scale} (${x}, ${y})`
          const fan = phraseFan(n, { x, y }, scale, viewport)
          const points = place(fan, { x, y })
          for (const p of points) {
            assert.ok(p.x >= 24 && p.x <= viewport.width - 24 && p.y >= 52 && p.y <= viewport.height - 24, `${at} stays in view`)
          }
          for (let i = 1; i < points.length; i += 1) {
            assert.ok(Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y) >= 36, `${at} never overlaps`)
          }
        }
      }
    }
  }

  // Side edges lean the whole fan inward by the smallest amount; the top edge mirrors it instead
  assert.equal(phraseFan(4, { x: 1000, y: 400 }, 1, viewport).axis, 0)
  assert.ok(phraseFan(4, { x: 1170, y: 400 }, 1, viewport).axis < 0)
  assert.ok(phraseFan(4, { x: 30, y: 400 }, 1, viewport).axis > 0)
  const mirrored = phraseFan(4, { x: 600, y: 40 }, 1, viewport)
  assert.equal(mirrored.axis, 180)
  assert.equal(isMirrored(mirrored.axis), true)
  const xs = place(mirrored, { x: 600, y: 40 }).map(p => p.x)
  assert.deepEqual(xs, [...xs].sort((a, b) => a - b), 'mirrored fan keeps phrase order left to right')

  // A viewport too small for any lean falls back to the upright fan rather than losing bubbles
  assert.deepEqual(phraseFan(4, { x: 40, y: 40 }, 1, { width: 80, height: 80 }).angles, [-60, -20, 20, 60])

  assert.deepEqual([-60, -20, 0, 20, 60, 160, 180].map(outwardSide), ['left', 'top', 'top', 'top', 'right', 'bottom', 'bottom'])

  // The hover wedge depends on capacity, so it does not shrink under the pointer when a bubble pops
  assert.equal(
    hoverWedgePath(phraseFan(2, open, 1, viewport), 4),
    hoverWedgePath(phraseFan(4, open, 1, viewport), 4),
  )
})

test('normal whale in PondOverlay opens circular quick-phrases bubbles on hover/focus without Activity Hub and degrades cleanly when handoff turns off', async t => {
  const dom = installDomEnvironment({ fromUrl: import.meta.url })
  Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => false })
  const roots = loaded.createRootManager()
  const ctx = createTestContext({
    activeLocale: 'zh',
    services: {
      layout: { toggleSidebar() {} },
      sessions: { list: createObservableSource({ byId: {} }) },
    },
  })
  t.after(async () => {
    await roots.unmountAllAsync()
    ctx.disposeSync()
    ctx.assertClean()
    dom.restore()
  })

  const card = dom.window.document.createElement('div')
  card.setAttribute('data-composer-card', '')
  card.getBoundingClientRect = () => ({ left: 260, top: 640, right: 980, bottom: 750, width: 720, height: 110, x: 260, y: 640, toJSON: () => ({}) }) as DOMRect
  dom.window.document.body.appendChild(card)

  let applied: string[] = []
  let draftRev = 2
  const composerListeners = new Set<() => void>()
  const stateListeners = new Set<() => void>()
  let composerSnap = {
    sessionId: 's1' as string | null, hasDraft: true, draftRev,
    editable: true, menuOpen: false, appliedIds: applied as readonly string[], cardElement: card,
  }
  let phrasesSnap = {
    phrases: [
      { id: 'p1', icon: 'sparkle', iconPaths: ['M8 2L14 8L8 14L2 8Z'], label: '精简复查', displayLabel: '精简复查', text: '做完后，再回过头来检查一下我们的工作，确保实现是精简的' },
      { id: 'p2', icon: 'test', iconPaths: ['M6 2H10V13H6Z'], label: '补充测试', displayLabel: '补充测试', text: '请补充单元测试' },
    ],
    handoffEnabled: true,
  }
  let summonCb: (() => void) | null = null
  const appliedLog: string[] = []
  const emitComposer = () => { for (const l of [...composerListeners]) l() }
  const service = {
    version: 1 as const,
    state: {
      getSnapshot: () => phrasesSnap,
      subscribe: (l: () => void) => { stateListeners.add(l); return () => { stateListeners.delete(l) } },
    },
    composer: {
      getSnapshot: () => composerSnap,
      subscribe: (l: () => void) => { composerListeners.add(l); return () => { composerListeners.delete(l) } },
    },
    applyPhrase(id: string) {
      if (applied.includes(id)) return 'noop' as const
      appliedLog.push(id)
      applied = [...applied, id]
      draftRev += 1
      composerSnap = { ...composerSnap, draftRev, appliedIds: applied }
      emitComposer()
      return 'added' as const
    },
    openManager() {},
    registerPresenter(delegate: { onSummon(): void }) {
      summonCb = delegate.onSummon
      return () => { summonCb = null }
    },
  }

  ctx.configForms.register('dsh-whale-post', createTestConfigForm(PROFILE_DEFAULTS))
  plugin.apply(ctx as never)
  const overlayRender = ctx.slots.require('shell.overlay').component
  ctx.setService('quickPhrases', service)
  assert.ok(summonCb)

  const tr = (k: keyof typeof plugin.LABELS.zh) => plugin.LABELS.zh[k]
  const mounted = await roots.mountAsync(overlayRender({
    t: tr,
    usePanelInfo: (sel: (s: { activePanelId: null }) => unknown) => sel({ activePanelId: null }),
  }))
  const mount = mounted.container

  // Corner summon spawns a normal .dwp-whale (kind='visitor') without Activity Hub; popup stays hidden and idle
  await act(async () => { summonCb?.() })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)) })
  const whaleEl = mount.querySelector<HTMLElement>('.dwp-whale[data-whale-kind="visitor"]')!
  assert.ok(whaleEl, 'corner summon mounts a unified normal .dwp-whale inside PondOverlay without Activity Hub')
  assert.ok(whaleEl.querySelector('.dwp-sprite-box'), 'reuses standard whale sprite + eye blink DOM')
  assert.ok(!whaleEl.querySelector('.dwp-dismiss'), 'no Activity Hub close button on normal whale')
  const popupEl = whaleEl.querySelector<HTMLElement>('[data-dsh-whale-phrase-bubbles]')!
  assert.ok(popupEl?.classList.contains('dwp-popup'), 'phrases popup shares the unified .dwp-popup CSS base')
  assert.equal(whaleEl.getAttribute('data-hovered'), null)
  assert.equal(whaleEl.getAttribute('data-focused'), null)
  assert.equal(popupEl.getAttribute('aria-hidden'), 'true', 'popup stays hidden until hovered or keyboard-focused')
  assert.equal(composerListeners.size, 0, 'idle phrases whale does not subscribe to composer keystrokes')

  const btn = whaleEl.querySelector<HTMLButtonElement>('.dwp-btn')!
  assert.ok((btn.compareDocumentPosition(popupEl) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING) !== 0, 'whale button precedes phrase bubbles in Tab order')

  // Shared CSS drives reveal, hit-testing, and phase/motion suppression identically across all popup kinds
  const styleText = mount.querySelector('style')?.textContent ?? ''
  assert.match(styleText, /\.dwp-popup\s*\{[^}]*pointer-events:\s*none;\s*opacity:\s*0;\s*visibility:\s*hidden/)
  assert.match(styleText, /\.dwp-fan-hover\s*\{[^}]*pointer-events:\s*inherit/)
  assert.ok(popupEl.querySelector('.dwp-fan-hover path')?.getAttribute('d'), 'a hover wedge bridges the head and the bubbles')
  assert.match(styleText, /\.dwp-whale:is\(\[data-phase="active"\],\s*\[data-phase="diving"\],\s*\[data-phase\^="feedback-"\],\s*\[data-dragging="true"\],\s*\[data-coasting="true"\],\s*\[data-swimming="true"\]\)\s+\.dwp-popup/)

  // Mouse interaction (mousedown + dblclick pat) prevents pointer focus so bubbles close immediately on pointer leave
  const enterWhale = () => act(async () => {
    whaleEl.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true, clientX: 500, clientY: 300 }))
    whaleEl.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true, clientX: 500, clientY: 300 }))
  })
  const leaveWhale = () => act(async () => {
    whaleEl.dispatchEvent(new dom.window.MouseEvent('pointerout', { bubbles: true, clientX: 100, clientY: 100 }))
    whaleEl.dispatchEvent(new dom.window.MouseEvent('mouseout', { bubbles: true, clientX: 100, clientY: 100 }))
  })

  await enterWhale()
  assert.equal(whaleEl.getAttribute('data-hovered'), 'true')
  assert.equal(popupEl.getAttribute('aria-hidden'), null)
  assert.equal(composerListeners.size, 1, 'subscribes to composer while hovered')

  const md = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })
  await act(async () => {
    btn.dispatchEvent(md)
    btn.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }))
  })
  assert.equal(md.defaultPrevented, true, 'mouse press on whale button prevents focus lock and composer blur')
  assert.equal(whaleEl.getAttribute('data-pat-count'), '1')
  assert.equal(whaleEl.getAttribute('data-petted'), 'true')
  assert.equal(whaleEl.getAttribute('data-focused'), null)

  await leaveWhale()
  assert.equal(whaleEl.getAttribute('data-hovered'), null, 'pointer leave immediately hides hover state')
  assert.equal(whaleEl.getAttribute('data-focused'), null)
  assert.equal(popupEl.getAttribute('aria-hidden'), 'true', 'popup hides immediately on pointer leave without lingering timer')
  assert.equal(composerListeners.size, 0, 'unsubscribes from composer as soon as hover ends')

  // Starting a pointer drag blurs any prior keyboard focus so bubbles do not pop back open after release
  await act(async () => { btn.focus() })
  assert.equal(whaleEl.getAttribute('data-focused'), 'true')
  const dragX = Number.parseFloat(whaleEl.style.left)
  const dragY = Number.parseFloat(whaleEl.style.top)
  await act(async () => {
    btn.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: dragX, clientY: dragY }))
    btn.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: dragX + 20, clientY: dragY + 10 }))
    btn.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: dragX + 20, clientY: dragY + 10 }))
  })
  assert.equal(whaleEl.getAttribute('data-focused'), null, 'pointer drag clears prior keyboard focus')

  // Focusing the whale via keyboard opens the registered circular icon bubbles popup and supports click + undo
  await act(async () => { btn.focus() })
  assert.equal(whaleEl.getAttribute('data-focused'), 'true')
  assert.equal(popupEl.getAttribute('aria-hidden'), null)
  const bubbles = [...mount.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-phrase-bubbles] [data-phrase-id]')]
  assert.equal(bubbles.length, 2)
  assert.equal(bubbles[0].getAttribute('data-icon'), 'sparkle')
  const slotAngles = () => [...popupEl.querySelectorAll<HTMLElement>('.dwp-phrase-slot')].map(el => el.style.getPropertyValue('--dwp-angle'))
  assert.deepEqual(slotAngles(), ['-20deg', '20deg'], 'two bubbles straddle the head axis')

  // Clicking first bubble appends phrase, pops it, and leaves p2
  await act(async () => { bubbles[0].click() })
  assert.deepEqual(appliedLog, ['p1'])
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 260)) })
  assert.deepEqual(
    [...mount.querySelectorAll('[data-dsh-whale-phrase-bubbles] [data-phrase-id]')].map(b => b.getAttribute('data-phrase-id')),
    ['p2'],
  )
  assert.deepEqual(slotAngles(), ['0deg'], 'the remaining bubble slides along the ring to the axis')

  // Undo (appliedIds clears p1) restores p1 bubble cleanly
  await act(async () => {
    applied = []
    draftRev += 1
    composerSnap = { ...composerSnap, draftRev, appliedIds: applied }
    emitComposer()
  })
  assert.deepEqual(
    [...mount.querySelectorAll('[data-dsh-whale-phrase-bubbles] [data-phrase-id]')].map(b => b.getAttribute('data-phrase-id')),
    ['p1', 'p2'],
  )

  // Blurring keyboard focus hides the popup and drops composer subscription
  await act(async () => { btn.blur() })
  assert.equal(whaleEl.getAttribute('data-focused'), null)
  assert.equal(popupEl.getAttribute('aria-hidden'), 'true')
  assert.equal(composerListeners.size, 0)

  // Reduced-motion swim-back far from release pointer clears stale hover state
  const prevMatchMedia = dom.window.matchMedia
  dom.window.matchMedia = ((q: string) => ({ matches: q.includes('reduced-motion') })) as never
  await enterWhale()
  const curX = Number.parseFloat(whaleEl.style.left)
  const curY = Number.parseFloat(whaleEl.style.top)
  await act(async () => {
    btn.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: curX, clientY: curY }))
    btn.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: 640, clientY: 690 }))
    btn.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 640, clientY: 690 }))
  })
  dom.window.matchMedia = prevMatchMedia
  assert.equal(whaleEl.getAttribute('data-hovered'), null, 'swim-back away from stationary release pointer clears stale hover')

  // Turning off handoff keeps the normal whale on screen and reverts her popup to the normal visitor tip
  await act(async () => {
    phrasesSnap = { ...phrasesSnap, handoffEnabled: false }
    for (const l of [...stateListeners]) l()
  })
  assert.ok(mount.querySelector('.dwp-whale[data-whale-kind="visitor"]'), 'disabling handoff keeps the normal whale floating')
  assert.ok(!mount.querySelector('[data-dsh-whale-phrase-bubbles]'), 'phrase bubbles detach when handoff turns off')
  assert.ok(mount.querySelector('.dwp-visitor-tip'), 'reverts seamlessly to normal visitor tooltip')

  // Re-enabling handoff immediately restores phrase bubbles on the same whale
  await act(async () => {
    phrasesSnap = { ...phrasesSnap, handoffEnabled: true }
    for (const l of [...stateListeners]) l()
  })
  assert.ok(mount.querySelector('[data-dsh-whale-phrase-bubbles]'))

  // Right-click dives the petted/patted whale happily
  await act(async () => {
    whaleEl.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  })
  assert.equal(mount.querySelector('.dwp-whale[data-whale-kind="visitor"]')?.getAttribute('data-phase'), 'feedback-petted')
  assert.equal(mount.querySelector('.dwp-whale[data-whale-kind="visitor"]')?.getAttribute('data-petted-exit'), 'true')

  // Detaching quickPhrases cleanly disconnects phrases service
  await act(async () => { ctx.removeService('quickPhrases') })

  await mounted.unmountAsync()
})

test('chat aside (Session Panel / Forge) avoidance respects water zones, real flow bounds, drag swim-back, and buoy', () => {
  const dom = installDomEnvironment({
    fromUrl: import.meta.url,
    html: '<div id="main-panel"><div data-slot="main"><div id="main-inner">'
      +   '<div data-conversation-content="" data-conversation-variant="main">'
      +     '<div data-chat-aside=""><div data-slot="conversation.chat.aside">'
      +       '<span data-session-panel-probe=""></span>'
      +       '<aside id="sp-main" data-session-panel="docked"></aside>'
    +     '</div></div>'
    +     '<div id="chat-flow" data-chat-flow=""></div>'
    +   '</div>'
    + '</div></div></div>'
    + '<div data-conversation-content="" data-conversation-variant="embedded">'
    +   '<div data-slot="conversation.chat.aside"><aside id="sp-embedded"></aside></div>'
    +   '<div id="embedded-flow" data-chat-flow=""></div>'
    + '</div>'
    + '<div data-composer-seat=""><div data-slot="conversation.composer"><div id="comp-card"></div></div></div>',
  })
  Object.defineProperty(dom.window, 'innerWidth', { value: 1440 })
  Object.defineProperty(dom.window, 'innerHeight', { value: 900 })
  const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
  for (const sel of ['[data-slot="main"]', '[data-slot="conversation.chat.aside"]', '[data-session-panel-probe]', '[data-slot="conversation.composer"]']) {
    for (const el of dom.window.document.querySelectorAll(sel)) el.getBoundingClientRect = zero as never
  }
  dom.window.document.getElementById('main-panel')!.getBoundingClientRect = () => ({ left: 260, top: 0, right: 1440, bottom: 900, width: 1180, height: 900 }) as never
  dom.window.document.getElementById('main-inner')!.getBoundingClientRect = () => ({ left: 260, top: 0, right: 1440, bottom: 900, width: 1180, height: 900 }) as never
  dom.window.document.getElementById('sp-main')!.getBoundingClientRect = () => ({ left: 1132, top: 88, right: 1432, bottom: 340, width: 300, height: 252 }) as never
  dom.window.document.getElementById('sp-embedded')!.getBoundingClientRect = () => ({ left: 400, top: 100, right: 700, bottom: 600, width: 300, height: 500 }) as never
  // Docked Session Panel shifted the real chat flow left to [332, 1092]
  dom.window.document.getElementById('chat-flow')!.getBoundingClientRect = () => ({ left: 332, top: 80, right: 1092, bottom: 720, width: 760, height: 640 }) as never
  dom.window.document.getElementById('embedded-flow')!.getBoundingClientRect = () => ({ left: 50, top: 80, right: 500, bottom: 720, width: 450, height: 640 }) as never
  dom.window.document.getElementById('comp-card')!.getBoundingClientRect = () => ({ left: 332, top: 750, right: 1092, bottom: 886, width: 760, height: 136 }) as never

  const g = plugin.measurePondGeometry(dom.window.document)
  assert.deepEqual(g.asideObstacle, { left: 1118, top: 74, right: 1446, bottom: 354 })
  assert.equal(g.contentLeft, 332, 'measures real shifted main chat flow instead of embedded flow')
  assert.equal(g.contentRight, 1092)

  // collectObservableLayoutBoxes watches the mounted aside panel and main chat flow (never 0x0 dockProbe or embedded views)
  const boxes = plugin.collectObservableLayoutBoxes(dom.window.document)
  assert.ok(boxes.includes(dom.window.document.getElementById('sp-main')!))
  assert.ok(boxes.includes(dom.window.document.getElementById('chat-flow')!))
  assert.ok(!boxes.includes(dom.window.document.getElementById('sp-embedded')!))

  // Point inside the open Session Panel is disallowed in margin & dock, but allowed in free
  const insidePanel = { x: 1280, y: 200 }
  assert.equal(plugin.isAllowedRestPoint(insidePanel, g, [], 'margin'), false)
  assert.equal(plugin.isAllowedRestPoint(insidePanel, g, [], 'dock'), false)
  assert.equal(plugin.isAllowedRestPoint(insidePanel, g, [], 'free'), true)

  // Open right margin BELOW a short Session Panel stays usable
  assert.equal(plugin.isAllowedRestPoint({ x: 1280, y: 500 }, g, [], 'margin'), true)

  // Releasing a drag over the open Session Panel swims back in margin/dock, but coasts to rest in free
  const dragMargin = plugin.createDragMotion(insidePanel, insidePanel, 0)
  plugin.releaseDragMotion(dragMargin, g, [], 100, 'margin')
  assert.equal(dragMargin.phase, 'swimming')
  assert.ok(dragMargin.swim && dragMargin.swim.ty >= g.asideObstacle!.bottom + plugin.WHALE_HALF_H, 'margin swim-back glides below short panel instead of onto transcript')

  const dragFree = plugin.createDragMotion(insidePanel, insidePanel, 0)
  plugin.releaseDragMotion(dragFree, g, [], 100, 'free')
  assert.equal(dragFree.phase, 'coasting')
  let freeSettled: { x: number; y: number } | undefined
  for (let i = 1; i <= 120; i++) {
    const res = plugin.stepWhaleMotion(dragFree, 100 + i * 16.67, g, [], 'free')
    if (res.done) { freeSettled = res.finalPoint; break }
  }
  assert.ok(freeSettled && plugin.insideObstacle(freeSettled, g.asideObstacle), 'free mode lets a dragged whale rest over the panel')

  // Margin spawns stay clear of the Session Panel across many draws
  let seed = 7
  const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000 }
  for (let i = 0; i < 30; i++) {
    const s = plugin.allocateWhaleSlot({ key: `aside-m:${i}`, zone: 'margin', geom: g, occupied: [], pointer: null, random: rng })
    assert.equal(plugin.insideObstacle(s, g.asideObstacle), false)
  }

  // Tall Session Panel reaching the bottom-right pushes dock spawns and buoy clear of it, while free ignores it
  const tallGeom: PondGeometry = {
    ...WIDE_GEOM,
    asideObstacle: { left: 1118, top: 74, right: 1446, bottom: 760 },
  }
  const dockSlot = plugin.allocateWhaleSlot({ key: 'aside-dock', zone: 'dock', geom: tallGeom, occupied: [], pointer: null })
  assert.equal(plugin.insideObstacle(dockSlot, tallGeom.asideObstacle), false, 'dock spawn avoids tall Session Panel')
  assert.ok(dockSlot.x + plugin.WHALE_HALF_W <= tallGeom.asideObstacle!.left)

  const buoyMargin = plugin.buoyPosition(tallGeom, 'margin')
  assert.ok(buoyMargin.x + 26 <= tallGeom.asideObstacle!.left, 'buoy moves clear of tall Session Panel in margin/dock')
  const buoyFree = plugin.buoyPosition(tallGeom, 'free')
  assert.ok(buoyFree.x > tallGeom.asideObstacle!.left, 'buoy stays at default corner in free mode')

  // Closing the panel (removing <aside>, leaving only 0x0 dockProbe) clears asideObstacle
  dom.window.document.getElementById('sp-main')!.remove()
  const closed = plugin.measurePondGeometry(dom.window.document)
  assert.equal(closed.asideObstacle, undefined)
  dom.restore()
})

test('opening Session Panel slides existing & user-pinned whales aside in margin/dock (preserving active), but leaves free untouched', () => {
  const closedGeom: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 300, safeRight: 1386, safeTop: 94, safeBottom: 838,
    contentLeft: 520, contentRight: 1080, narrow: false,
  }
  const shortOpenGeom: PondGeometry = {
    ...closedGeom,
    asideObstacle: { left: 1118, top: 74, right: 1446, bottom: 340 },
  }
  const tallOpenGeom: PondGeometry = {
    ...closedGeom,
    asideObstacle: { left: 1118, top: 74, right: 1446, bottom: 860 },
  }

  // 1) In margin mode, a user-pinned whale in top-right slides below a short panel and emits a wake ripple
  const life = plugin.createWhaleLifecycle()
  const rowA = makeRow('a')
  const rowB = makeRow('b', { active: true })
  life.sync({ feed: makeFeed([rowA, rowB]), prefs: { ...plugin.DEFAULT_PREFERENCES, zone: 'margin' }, geom: closedGeom, currentSessionId: undefined })
  life.moveWhale(rowA.key, { x: 1280, y: 180 }, closedGeom, false)
  life.moveWhale(rowB.key, { x: 1280, y: 260 }, closedGeom, false)
  const activeBefore = life.getSnapshot().whales.find(w => w.key === rowB.key)!.slot

  life.relayout(shortOpenGeom, 'margin')
  const snapShort = life.getSnapshot()
  const whaleA = snapShort.whales.find(w => w.key === rowA.key)!
  const whaleB = snapShort.whales.find(w => w.key === rowB.key)!
  assert.equal(plugin.insideObstacle(whaleA.slot, shortOpenGeom.asideObstacle), false, 'pinned whale yields out of short Session Panel')
  assert.ok(whaleA.slot.y >= shortOpenGeom.asideObstacle!.bottom + plugin.WHALE_HALF_H, 'slides below short panel in right margin')
  assert.ok(snapShort.ripples.some(r => r.kind === 'wake'), 'emits a gentle wake ripple when sliding aside')
  assert.deepEqual(whaleB.slot, activeBefore, 'active whale with open dialog is not disturbed')

  // When the panel grows full-height (no room below), margin mode glides across to left margin rather than onto chat text
  life.relayout(tallOpenGeom, 'margin')
  const whaleATall = life.getSnapshot().whales.find(w => w.key === rowA.key)!
  assert.equal(plugin.insideObstacle(whaleATall.slot, tallOpenGeom.asideObstacle), false)
  assert.ok(whaleATall.slot.x < tallOpenGeom.contentLeft, `full-height panel sends margin whale to left gutter (got x=${whaleATall.slot.x})`)
  life.relayout(closedGeom, 'margin')
  assert.deepEqual(life.getSnapshot().whales.find(w => w.key === rowA.key)!.slot, plugin.toSlot(1280, 180, closedGeom),
    'A → B → A restores the original side and height after multiple panel sizes')
  life.dispose()

  // 2) In free mode, opening Session Panel leaves whales untouched; switching from free -> dock yields pinned whale
  const freeLife = plugin.createWhaleLifecycle()
  freeLife.sync({ feed: makeFeed([rowA]), prefs: { ...plugin.DEFAULT_PREFERENCES, zone: 'free' }, geom: closedGeom, currentSessionId: undefined })
  freeLife.moveWhale(rowA.key, { x: 1280, y: 180 }, closedGeom, false)
  const beforeFree = freeLife.getSnapshot().whales[0].slot
  freeLife.relayout(shortOpenGeom, 'free')
  assert.deepEqual(freeLife.getSnapshot().whales[0].slot, beforeFree, 'free mode does not move whales when Session Panel opens')

  freeLife.sync({ feed: makeFeed([rowA]), prefs: { ...plugin.DEFAULT_PREFERENCES, zone: 'dock' }, geom: shortOpenGeom, currentSessionId: undefined })
  const afterSwitch = freeLife.getSnapshot().whales[0].slot
  assert.equal(plugin.insideObstacle(afterSwitch, shortOpenGeom.asideObstacle), false, 'switching from free to dock yields pinned whale out of open panel')
  freeLife.dispose()
})

test('a visitor keeps its preferred spot through a restart during avoidance until dragged elsewhere', t => {
  const storage = makeMemoryStorage()
  const open = () => plugin.createWhaleLifecycle({ persistence: plugin.createPondStateStore(storage) })
  const a = WIDE_GEOM
  const b = { ...a, asideObstacle: { left: 1160, top: 100, right: 1420, bottom: 370 } }
  const input = { feed: null, prefs: plugin.DEFAULT_PREFERENCES, geom: a, currentSessionId: undefined }
  const first = open()
  first.sync(input)
  first.summonVisitor({ x: 1310, y: 260 })
  const { key, slot } = first.getSnapshot().whales[0]
  first.relayout(b, 'margin')
  first.sync({ ...input, geom: b })
  first.dispose()

  const reopened = open()
  t.after(() => reopened.dispose())
  reopened.sync({ ...input, geom: b })
  const position = () => reopened.getSnapshot().whales[0].slot
  assert.ok(!plugin.insideObstacle(position(), b.asideObstacle))
  reopened.relayout(a, 'margin')
  assert.deepEqual(position(), slot)
  reopened.relayout(b, 'margin')
  reopened.moveWhale(key, { x: 380, y: 540 }, b, false)
  reopened.relayout(a, 'margin')
  assert.deepEqual(position(), plugin.toSlot(380, 540, a))
})

test('a displaced whale waits for a new occupant to move away before returning', t => {
  const life = plugin.createWhaleLifecycle()
  t.after(() => life.dispose())
  const request = makeRow('waiting')
  const a = WIDE_GEOM
  const b = { ...a, safeBottom: 480 }
  const input = { feed: makeFeed([request]), prefs: plugin.DEFAULT_PREFERENCES, geom: a, currentSessionId: undefined }
  life.sync(input)
  const home = { x: 380, y: 610 }
  life.moveWhale(request.key, home, a, false)
  life.relayout(b, 'margin')
  life.sync({ ...input, geom: b, feed: makeFeed([makeRow(request.item.id, { active: true })]) })
  life.relayout(a, 'margin')
  life.summonVisitor({ x: 1310, y: 260 })
  const visitor = life.getSnapshot().whales.find(w => w.kind === 'visitor')!
  const point = (key: string) => life.getSnapshot().whales.find(w => w.key === key)!.slot
  life.moveWhale(visitor.key, home, a, false)
  life.sync(input)
  life.relayout({ ...a, safeTop: 100 }, 'margin')
  assert.deepEqual(point(visitor.key), plugin.toSlot(home.x, home.y, a))
  assert.notDeepEqual(point(request.key), point(visitor.key))
  life.moveWhale(visitor.key, { x: 1310, y: 260 }, a, false)
  assert.deepEqual(point(request.key), plugin.toSlot(home.x, home.y, a))
})

test('a dialog holds its temporary spot until closing after the original spot clears', t => {
  const life = plugin.createWhaleLifecycle()
  t.after(() => life.dispose())
  const row = makeRow('dialog')
  const a = WIDE_GEOM
  const b = { ...a, safeBottom: 480 }
  const input = { feed: makeFeed([row]), prefs: plugin.DEFAULT_PREFERENCES, geom: a, currentSessionId: undefined }
  life.sync(input)
  life.moveWhale(row.key, { x: 380, y: 610 }, a, false)
  life.relayout(b, 'margin')
  life.sync({ ...input, geom: b, feed: makeFeed([makeRow(row.item.id, { active: true })]) })
  life.relayout(a, 'margin')
  assert.equal(life.getSnapshot().whales[0].slot.y, 480)
  life.sync(input)
  assert.equal(life.getSnapshot().whales[0].slot.y, 610)
})

test('PondOverlay automatically observes live conversation.chat.aside mount/unmount in React', async test => {
  const { container, render, connect, tick, select } = mountPond(test, [], SEEDED_LEFT_POND_STORAGE())
  const doc = container.ownerDocument
  Object.defineProperty(doc.defaultView!, 'innerWidth', { value: 1440, configurable: true })
  Object.defineProperty(doc.defaultView!, 'innerHeight', { value: 900, configurable: true })

  // Build minimal host conversation DOM with an initially closed chat aside slot
  const host = doc.createElement('div')
  host.innerHTML = '<div data-slot="main"><div id="m-box"></div>'
    + '<div data-conversation-content="" data-conversation-variant="main">'
    + '<div data-chat-aside=""><div data-slot="conversation.chat.aside"><span data-session-panel-probe=""></span></div></div>'
    + '</div></div>'
  doc.body.appendChild(host)
  const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
  host.querySelector('[data-slot="main"]')!.getBoundingClientRect = zero as never
  host.querySelector('[data-slot="conversation.chat.aside"]')!.getBoundingClientRect = zero as never
  host.querySelector('[data-session-panel-probe]')!.getBoundingClientRect = zero as never
  host.querySelector('#m-box')!.getBoundingClientRect = () => ({ left: 260, top: 0, right: 1440, bottom: 900, width: 1180, height: 900 }) as never

  await render(null)
  await connect()
  await tick(400)

  const whaleEl = container.querySelector<HTMLElement>('.dwp-whale')!
  assert.ok(whaleEl)
  const startLeft = Number.parseFloat(whaleEl.style.left)
  const startTop = Number.parseFloat(whaleEl.style.top)

  // Dynamically open the Session Panel directly covering where the whale currently sits
  const asideSlot = host.querySelector('[data-slot="conversation.chat.aside"]')!
  const panel = doc.createElement('aside')
  panel.setAttribute('data-session-panel', 'docked')
  panel.getBoundingClientRect = () => ({
    left: startLeft - 120, top: Math.max(60, startTop - 80),
    right: Math.min(1432, startLeft + 120), bottom: startTop + 120,
    width: 240, height: 200,
  }) as never

  await act(async () => {
    select('sess-2')
    asideSlot.appendChild(panel)
    await Promise.resolve()
    await Promise.resolve()
  })
  await tick(20)

  const movedLeft = Number.parseFloat(whaleEl.style.left)
  const movedTop = Number.parseFloat(whaleEl.style.top)
  assert.ok(
    Math.hypot(movedLeft - startLeft, movedTop - startTop) >= 40,
    `whale automatically slides clear when Session Panel mounts (from ${startLeft},${startTop} to ${movedLeft},${movedTop})`,
  )
  await act(async () => { select('sess-1'); panel.remove() })
  await tick(20)
  assert.equal(whaleEl.style.left, `${startLeft}px`)
  assert.equal(whaleEl.style.top, `${startTop}px`)
  host.remove()
})

test('a dock whale returns to its original berth when the panel clears the waterline', t => {
  const life = plugin.createWhaleLifecycle()
  t.after(() => life.dispose())
  const prefs = { ...plugin.DEFAULT_PREFERENCES, zone: 'dock' as const }
  const a = WIDE_GEOM
  const b = { ...a, asideObstacle: { left: 1160, top: 100, right: 1420, bottom: 900 } }
  life.sync({ feed: null, prefs, geom: a, currentSessionId: undefined })
  life.summonVisitor({ x: 1280, y: 655 })
  const position = () => life.getSnapshot().whales[0].slot
  const original = position()
  life.relayout(b, 'dock')
  assert.ok(!plugin.insideObstacle(position(), b.asideObstacle))
  life.relayout(a, 'dock')
  assert.deepEqual(position(), original)
})

test('dragOverridesZone defaults to false (enforcing zone & panel yield) and when enabled keeps manual placements pinned across zone/panel changes', async test => {
  assert.equal(plugin.DEFAULT_PREFERENCES.dragOverridesZone, false)
  const storage = makeMemoryStorage()
  const open = () => plugin.createPreferencesStore(createTestConfigForm(PROFILE_DEFAULTS), storage, null)
  const store = open()
  assert.equal(store.getSnapshot().dragOverridesZone, false)
  store.device.set('dragOverridesZone', true)
  store.dispose()
  const reopened = open()
  assert.equal(reopened.getSnapshot().dragOverridesZone, true)
  reopened.dispose()

  const geom: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 300, safeRight: 1386, safeTop: 94, safeBottom: 838,
    contentLeft: 520, contentRight: 1080, narrow: false,
    asideObstacle: { left: 1118, top: 74, right: 1446, bottom: 340 },
  }

  // Default (override = false): margin rejects transcript center; dock rejects top-left; both reject Session Panel
  assert.equal(plugin.isAllowedRestPoint({ x: 800, y: 300 }, geom, [], 'margin', false), false)
  assert.equal(plugin.isAllowedRestPoint({ x: 400, y: 200 }, geom, [], 'dock', false), false)
  assert.equal(plugin.isAllowedRestPoint({ x: 1280, y: 180 }, geom, [], 'margin', false), false)
  const marginReturn = plugin.findReturnTarget({ x: 640, y: 300 }, geom, [], 'margin', false)
  assert.ok(marginReturn.x <= geom.contentLeft, 'dropping over transcript swims back to nearest margin')
  const dockReturn = plugin.findReturnTarget({ x: 400, y: 200 }, geom, [], 'dock', false)
  assert.ok(dockReturn.y >= geom.safeBottom - 160 && dockReturn.x >= geom.safeRight - 320, 'dropping off dock swims back to bottom-right dock')

  // Override = true: any in-viewport spot (transcript, Session Panel, sidebar) is accepted without swim-back
  for (const pt of [{ x: 800, y: 300 }, { x: 1280, y: 180 }, { x: 120, y: 200 }]) {
    assert.equal(plugin.isAllowedRestPoint(pt, geom, [], 'margin', true), true)
    const drag = plugin.createDragMotion(pt, pt, 0)
    plugin.releaseDragMotion(drag, geom, [], 100, 'margin', true)
    assert.equal(drag.phase, 'coasting')
  }

  // Lifecycle: with override = true, manually placed whale stays put on Session Panel open & zone switch,
  // and immediately glides back into allowed zone once override is turned off.
  const closedGeom: PondGeometry = { ...geom, asideObstacle: undefined }
  const rowA = makeRow('ov-a')
  const rowB = makeRow('ov-b')
  const life = plugin.createWhaleLifecycle()
  const basePrefs = { ...plugin.DEFAULT_PREFERENCES, zone: 'margin' as const, dragOverridesZone: true }
  life.sync({ feed: makeFeed([rowA, rowB]), prefs: basePrefs, geom: closedGeom, currentSessionId: undefined })
  life.moveWhale(rowA.key, { x: 1280, y: 180 }, closedGeom, false, true)
  const pinnedSlot = life.getSnapshot().whales.find(w => w.key === rowA.key)!.slot
  assert.deepEqual({ x: pinnedSlot.x, y: pinnedSlot.y }, { x: 1280, y: 180 })

  // Opening Session Panel leaves pinned whale in place while unpinned whale stays clear
  life.relayout(geom, 'margin', true)
  const afterOpen = life.getSnapshot().whales
  assert.deepEqual(afterOpen.find(w => w.key === rowA.key)!.slot, pinnedSlot, 'override keeps pinned whale on open Session Panel')
  assert.equal(plugin.insideObstacle(afterOpen.find(w => w.key === rowB.key)!.slot, geom.asideObstacle), false)

  // Switching zone to dock still preserves pinned whale when override is on
  life.sync({ feed: makeFeed([rowA, rowB]), prefs: { ...basePrefs, zone: 'dock' }, geom, currentSessionId: undefined })
  assert.deepEqual(life.getSnapshot().whales.find(w => w.key === rowA.key)!.slot, pinnedSlot, 'override survives zone change')

  // Turning override OFF immediately yields the pinned whale into the active dock zone
  life.sync({ feed: makeFeed([rowA, rowB]), prefs: { ...basePrefs, zone: 'dock', dragOverridesZone: false }, geom, currentSessionId: undefined })
  const yielded = life.getSnapshot().whales.find(w => w.key === rowA.key)!.slot
  assert.equal(plugin.isAllowedRestPoint(yielded, geom, [], 'dock', false), true, 'turning override off brings whale back into dock')
  life.dispose()

  // Settings UI exposes the switch directly below zone, defaulting to unchecked
  const { container, render } = mountPond(test, [])
  await render(null)
  const row = container.querySelector('[data-dsh-whale-drag-override]')
  assert.ok(row, 'renders manual placement override switch row')
  const sw = row.querySelector<HTMLButtonElement>('[role="switch"]')!
  assert.equal(sw.getAttribute('aria-checked'), 'false')
  await act(async () => { sw.click() })
  assert.equal(sw.getAttribute('aria-checked'), 'true')
})

test('horizontal layout anchors whales outward from conversation center in absolute pixels without proportional scaling', () => {
  // Desktop viewport 1440x900: toggling left sidebar (0 <-> 260px) shifts main & chat center by +130px
  // while keeping chat column width (800px) identical.
  const sidebarClosed: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 54, safeRight: 1386, safeTop: 94, safeBottom: 838,
    contentLeft: 320, contentRight: 1120, narrow: false,
  }
  const sidebarOpen: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 314, safeRight: 1386, safeTop: 94, safeBottom: 700, // safeBottom also changes (e.g. composer wing gone)
    contentLeft: 450, contentRight: 1250, narrow: false,
  }
  assert.equal(plugin.contentCenterX(sidebarClosed), 720)
  assert.equal(plugin.contentCenterX(sidebarOpen), 850)

  // 1) Whales on both sides of the conversation move rigidly by +130px with exact absolute offsetX & y preserved
  const life = plugin.createWhaleLifecycle()
  const leftNear = makeRow('ln')
  const rightNear = makeRow('rn')
  const leftFar = makeRow('lf')
  const rightFar = makeRow('rf')
  life.sync({
    feed: makeFeed([leftNear, rightNear, leftFar, rightFar]),
    prefs: { ...plugin.DEFAULT_PREFERENCES, zone: 'margin', maxVisible: 6 },
    geom: sidebarClosed,
    currentSessionId: undefined,
  })
  life.moveWhale(leftNear.key, { x: 240, y: 260 }, sidebarClosed, false)  // offsetX = -480 (80px left of chat)
  life.moveWhale(rightNear.key, { x: 1200, y: 260 }, sidebarClosed, false) // offsetX = +480 (80px right of chat)
  life.moveWhale(leftFar.key, { x: 100, y: 480 }, sidebarClosed, false)   // offsetX = -620 (will meet sidebar wall)
  life.moveWhale(rightFar.key, { x: 1340, y: 480 }, sidebarClosed, false) // offsetX = +620 (will meet right wall)

  const byKey = (key: string) => life.getSnapshot().whales.find(w => w.key === key)!.slot
  assert.equal(byKey(leftNear.key).offsetX, -480)
  assert.equal(byKey(rightNear.key).offsetX, 480)

  // Opening sidebar translates inner whales rigidly (+130px) without stretching/compressing spacing or vertical y
  life.relayout(sidebarOpen, 'margin')
  assert.equal(byKey(leftNear.key).x, 370)
  assert.equal(byKey(leftNear.key).y, 260, 'vertical y stays fixed instead of scaling proportionally with safeBottom')
  assert.equal(byKey(leftNear.key).offsetX, -480)
  assert.equal(byKey(rightNear.key).x, 1330)
  assert.equal(byKey(rightNear.key).y, 260)
  assert.equal(byKey(rightNear.key).offsetX, 480)
  assert.equal(byKey(rightNear.key).x - byKey(leftNear.key).x, 960, 'exact absolute span between left & right whales preserved')

  // Outer whales physically stop at the sidebar wall (safeLeft) and right window edge (safeRight)
  assert.equal(byKey(leftFar.key).x, 314)
  assert.equal(byKey(leftFar.key).offsetX, 314 - 850)
  assert.equal(byKey(rightFar.key).x, 1386)
  assert.equal(byKey(rightFar.key).offsetX, 1386 - 850)

  // Closing the sidebar restores even the whales that hit a wall.
  life.relayout(sidebarClosed, 'margin')
  assert.equal(byKey(leftNear.key).x, 240)
  assert.equal(byKey(rightNear.key).x, 1200)
  assert.equal(byKey(leftFar.key).x, 100)
  assert.equal(byKey(rightFar.key).x, 1340)
  life.dispose()

  // 2) Free mode also preserves exact absolute inter-whale horizontal spacing across sidebar toggle (no rubber-band squeeze)
  const freeLife = plugin.createWhaleLifecycle()
  const f1 = makeRow('f1')
  const f2 = makeRow('f2')
  freeLife.sync({
    feed: makeFeed([f1, f2]),
    prefs: { ...plugin.DEFAULT_PREFERENCES, zone: 'free', maxVisible: 4 },
    geom: sidebarClosed,
    currentSessionId: undefined,
  })
  freeLife.moveWhale(f1.key, { x: 600, y: 320 }, sidebarClosed, false) // offsetX = -120
  freeLife.moveWhale(f2.key, { x: 760, y: 320 }, sidebarClosed, false) // offsetX = +40 (160px apart)
  freeLife.relayout(sidebarOpen, 'free')
  const fs1 = freeLife.getSnapshot().whales.find(w => w.key === f1.key)!.slot
  const fs2 = freeLife.getSnapshot().whales.find(w => w.key === f2.key)!.slot
  assert.equal(fs1.x, 730)
  assert.equal(fs2.x, 890)
  assert.equal(fs2.x - fs1.x, 160, 'absolute inter-whale horizontal spacing is invariant')
  freeLife.dispose()

  // 3) facingForPosition uses conversation center even when chat flow is shifted off viewport center by Forge
  const forgeShifted: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 300, safeRight: 1386, safeTop: 94, safeBottom: 838,
    contentLeft: 332, contentRight: 1092, narrow: false, // contentCenterX = 712 vs safe mid 843
  }
  assert.equal(plugin.facingForPosition(760, forgeShifted), 'left', 'right of chat center (712) faces left toward chat')
  assert.equal(plugin.facingForPosition(680, forgeShifted), 'right', 'left of chat center (712) faces right toward chat')

  // 4) collectObservableLayoutBoxes includes sidebar layout box so sidebar expand/collapse triggers relayout
  const dom = installDomEnvironment({
    fromUrl: import.meta.url,
    html: '<div id="sb-col"><div data-slot="sidebar"><div id="sb-in"></div></div></div><div id="m-col"><div data-slot="main"><div id="m-in"></div></div></div>',
  })
  try {
    const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
    dom.window.document.querySelector('[data-slot="sidebar"]')!.getBoundingClientRect = zero as never
    dom.window.document.getElementById('sb-col')!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 260, bottom: 900, width: 260, height: 900 }) as never
    dom.window.document.getElementById('sb-in')!.getBoundingClientRect = () => ({ left: 0, top: 0, right: 260, bottom: 900, width: 260, height: 900 }) as never
    dom.window.document.querySelector('[data-slot="main"]')!.getBoundingClientRect = zero as never
    dom.window.document.getElementById('m-col')!.getBoundingClientRect = () => ({ left: 260, top: 0, right: 1440, bottom: 900, width: 1180, height: 900 }) as never
    dom.window.document.getElementById('m-in')!.getBoundingClientRect = () => ({ left: 260, top: 0, right: 1440, bottom: 900, width: 1180, height: 900 }) as never
    const obsBoxes = plugin.collectObservableLayoutBoxes(dom.window.document)
    assert.ok(obsBoxes.includes(dom.window.document.getElementById('sb-col')!), 'observes sidebar column')
    assert.ok(obsBoxes.includes(dom.window.document.getElementById('sb-in')!), 'observes sidebar inner box')
  } finally {
    dom.restore()
  }
})

test('pond state store validates payloads, deduplicates identical writes, clears when empty, and rejects corrupt data', () => {
  let setCalls = 0
  let removeCalls = 0
  const trackedStorage = createMemoryStorage(undefined, {
    onMutate(mutation) {
      if (mutation.newValue === null) removeCalls += 1
      else setCalls += 1
    },
  })

  const store = plugin.createPondStateStore(trackedStorage)
  assert.equal(store.load(), null)

  const validState = {
    version: 1 as const,
    recentSpawns: [{ x: 380, y: 200 }, { x: 1320, y: 460 }],
    dismissed: ['approvals:hidden-1'],
    whales: [
      {
        kind: 'request' as const,
        key: 'approvals:1',
        slot: { x: 380, y: 200, offsetX: -470, facing: 'right' as const },
        scale: 1.15, spacing: 0.84, pinnedByUser: true, interactedViaPond: true,
      },
      {
        kind: 'visitor' as const,
        key: 'dsh-whale-post:visitor:3',
        slot: { x: 1320, y: 460, offsetX: 470, facing: 'left' as const },
        scale: 0.86, spacing: 1.18, pinnedByUser: true, summoned: true, petCount: 2, patCount: 1,
      },
    ],
  }

  assert.equal(store.save(validState), true)
  assert.equal(setCalls, 1)
  assert.deepEqual(plugin.createPondStateStore(trackedStorage).load(), validState)

  // Identical state skips redundant localStorage writes; empty state clears the key
  assert.equal(store.save(validState), true)
  assert.equal(setCalls, 1)
  assert.equal(store.save({ version: 1, recentSpawns: [], dismissed: [], whales: [] }), true)
  assert.equal(removeCalls, 1)
  assert.equal(trackedStorage.getItem(plugin.POND_STATE_STORAGE_KEY), null)

  // Reject malformed envelopes and corrupt JSON
  trackedStorage.setItem(plugin.POND_STATE_STORAGE_KEY, '{broken json')
  assert.equal(store.load(), null)
  for (const bad of [
    null, 'string', [],
    { version: 2, recentSpawns: [], dismissed: [], whales: [] },
    { version: 1, recentSpawns: null, dismissed: [], whales: [] },
  ]) {
    assert.equal(plugin.parsePersistedPondState(bad), null)
  }

  // Filter invalid whale entries and duplicates while keeping valid siblings
  const mixed = plugin.parsePersistedPondState({
    version: 1,
    recentSpawns: [{ x: 400, y: 300 }, { x: Number.NaN, y: 10 }],
    dismissed: ['approvals:a', '', 'approvals:a'],
    whales: [
      { kind: 'phrases', key: 'dsh-whale-post:phrases', slot: { x: 400, y: 300, offsetX: 0, facing: 'left' }, scale: 1, spacing: 1, pinnedByUser: false, petCount: 0, patCount: 0 },
      { kind: 'visitor', key: 'bad-summoned', slot: { x: 400, y: 300, offsetX: 0, facing: 'left' }, scale: 1, spacing: 1, pinnedByUser: false, summoned: 'yes', petCount: 0, patCount: 0 },
      { kind: 'visitor', key: 'bad-scale', slot: { x: 400, y: 300, offsetX: 0, facing: 'left' }, scale: 0, spacing: 1, pinnedByUser: false, petCount: 0, patCount: 0 },
      { kind: 'visitor', key: 'bad-facing', slot: { x: 400, y: 300, offsetX: 0, facing: 'up' }, scale: 1, spacing: 1, pinnedByUser: false, petCount: 0, patCount: 0 },
      { kind: 'request', key: 'missing-interacted', slot: { x: 400, y: 300, offsetX: 0, facing: 'left' }, scale: 1, spacing: 1, pinnedByUser: false },
      { kind: 'visitor', key: 'dsh-whale-post:visitor', slot: { x: 380, y: 240, offsetX: -470, facing: 'right' }, scale: 1.1, spacing: 0.9, pinnedByUser: true, petCount: 1, patCount: 0 },
      { kind: 'visitor', key: 'dsh-whale-post:visitor', slot: { x: 900, y: 500, offsetX: 50, facing: 'left' }, scale: 1, spacing: 1, pinnedByUser: false, petCount: 0, patCount: 0 },
    ],
  })
  assert.ok(mixed)
  assert.deepEqual(mixed.recentSpawns, [{ x: 400, y: 300 }])
  assert.deepEqual(mixed.dismissed, ['approvals:a'])
  assert.equal(mixed.whales.length, 1)
  assert.equal(mixed.whales[0]!.key, 'dsh-whale-post:visitor')

  // Storage quota failure returns false without throwing
  assert.equal(plugin.createPondStateStore(makeMemoryStorage(true)).save(validState), false)
})

test('projectedRestPoint estimates coast, swim-back, and drag destinations cleanly for unload settling', () => {
  const drag = plugin.createDragMotion({ x: 400, y: 300 }, { x: 400, y: 300 }, 0)
  assert.deepEqual(plugin.projectedRestPoint(drag, WIDE_GEOM), { x: 400, y: 300 })

  const coast = plugin.createDragMotion({ x: 400, y: 300 }, { x: 400, y: 300 }, 0)
  coast.phase = 'coasting'
  coast.vx = 580
  coast.vy = -290
  const coastEnd = plugin.projectedRestPoint(coast, WIDE_GEOM)
  assert.ok(Math.abs(coastEnd.x - 500) < 1 && Math.abs(coastEnd.y - 250) < 1)

  const swim = plugin.createDragMotion({ x: 120, y: 300 }, { x: 120, y: 300 }, 0)
  plugin.startSwimBack(swim, WIDE_GEOM, [], 'margin', false)
  assert.deepEqual(plugin.projectedRestPoint(swim, WIDE_GEOM), { x: swim.swim!.tx, y: swim.swim!.ty })
})

test('lifecycle persists and restores all whale positions, physical properties, interactions, dismissed buoy, and layout reprojection across restart', () => {
  const storage = makeMemoryStorage()
  let clock = 10_000
  const randQueue = [0.9, 0.1, 0.2, 0.8, 0.75, 0.25, 0.6, 0.4, 0.3, 0.7]
  const nextRand = () => (randQueue.length ? randQueue.shift()! : 0.5)

  const sidebarClosed: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 54, safeRight: 1386, safeTop: 94, safeBottom: 838,
    contentLeft: 320, contentRight: 1120, narrow: false, // contentCenterX = 720
  }
  const sidebarOpen: PondGeometry = {
    width: 1440, height: 900,
    safeLeft: 314, safeRight: 1386, safeTop: 94, safeBottom: 838,
    contentLeft: 450, contentRight: 1250, narrow: false, // contentCenterX = 850 (+130)
  }

  const prefs = {
    ...plugin.DEFAULT_PREFERENCES,
    zone: 'margin' as const,
    sizeJitter: true,
    singleVisitor: false,
    maxVisible: 6 as const,
    casualVisit: 'off' as const,
  }

  // --- Session 1: spawn requests and unified normal visitors (including corner-hint summon); move, pet, pat, dismiss ---
  const life1 = plugin.createWhaleLifecycle({
    now: () => clock,
    random: nextRand,
    persistence: plugin.createPondStateStore(storage),
  })
  const r1 = makeRow('r1')
  const r2 = makeRow('r2')
  const rGone = makeRow('r-gone')
  life1.sync({
    feed: makeFeed([r1, r2, rGone]),
    prefs, geom: sidebarClosed, currentSessionId: undefined,
    surfaceReady: true, conversationActive: true,
  })
  life1.summonVisitor()
  life1.summonVisitor({ x: 1180, y: 640 })

  clock += 500
  const s1Whales = life1.getSnapshot().whales
  const [v1, v2] = s1Whales.filter(w => w.kind === 'visitor')
  const req1 = s1Whales.find(w => w.key === r1.key)!
  const req2 = s1Whales.find(w => w.key === r2.key)!

  life1.moveWhale(req1.key, { x: 240, y: 260 }, sidebarClosed, false) // offsetX = -480
  life1.moveWhale(v1.key, { x: 1200, y: 260 }, sidebarClosed, false)  // offsetX = +480
  life1.moveWhale(v2.key, { x: 1200, y: 520 }, sidebarClosed, false)  // offsetX = +480
  life1.moveWhale(req2.key, { x: 240, y: 520 }, sidebarClosed, false) // offsetX = -480
  assert.ok(life1.markActivated(req1.key))
  assert.equal(life1.petWhale(v1.key), true)
  assert.equal(life1.petWhale(v1.key), true)
  assert.equal(life1.patWhale(v1.key), true)
  assert.equal(life1.patWhale(v2.key), true)
  life1.dismissWhale(req2.key)

  const expectedR1 = { scale: req1.scale, spacing: req1.spacing }
  const expectedR2 = { scale: req2.scale, spacing: req2.spacing }
  const expectedV1 = { key: v1.key, scale: v1.scale, spacing: v1.spacing }
  const expectedV2 = { key: v2.key, scale: v2.scale, spacing: v2.spacing }
  life1.dispose()

  // --- Session 2: reopen on Plugins page first (must NOT clamp visitors to off-conversation geom) ---
  const sounds2: SoundCue[] = []
  const life2 = plugin.createWhaleLifecycle({
    now: () => clock,
    random: () => 0.5,
    persistence: plugin.createPondStateStore(storage),
    onSound: cue => sounds2.push(cue),
  })
  life2.sync({
    feed: null, prefs, geom: NARROW_GEOM, currentSessionId: undefined,
    surfaceReady: false, conversationActive: false,
  })
  assert.equal(life2.getSnapshot().whales.length, 0, 'does not hydrate visual visitors off-conversation')
  assert.equal(life2.getSnapshot().dismissedCount, 0, 'does not show fake buoy while Activity Hub is disconnected')

  // Enter conversation with sidebar OPEN (+130px shift) BEFORE Activity Hub attaches
  life2.sync({
    feed: null, prefs, geom: sidebarOpen, currentSessionId: undefined,
    surfaceReady: true, conversationActive: true,
  })
  assert.deepEqual(sounds2, [], 'restored whales appear silently without emerge sound burst')
  const restoredV1 = life2.getSnapshot().whales.find(w => w.key === expectedV1.key)
  const restoredV2 = life2.getSnapshot().whales.find(w => w.key === expectedV2.key)
  assert.ok(restoredV1 && restoredV1.kind === 'visitor' && restoredV2 && restoredV2.kind === 'visitor')
  assert.equal(restoredV1.phase, 'floating')
  assert.equal(restoredV1.summoned, true)
  assert.equal(restoredV1.slot.x, 1330, 'visitor translates rigidly by +130px preserving absolute offsetX')
  assert.equal(restoredV1.slot.y, 260)
  assert.equal(restoredV1.slot.offsetX, 480)
  assert.equal(restoredV1.scale, expectedV1.scale)
  assert.equal(restoredV1.spacing, expectedV1.spacing)
  assert.equal(restoredV1.pinnedByUser, true)
  assert.equal(restoredV1.petCount, 2)
  assert.equal(restoredV1.patCount, 1)
  assert.equal(restoredV1.interactionTick, 0, 'restored petted whale does not replay reaction burst on mount')
  assert.equal(restoredV2.phase, 'floating')
  assert.equal(restoredV2.summoned, true)
  assert.equal(restoredV2.slot.x, 1330)
  assert.equal(restoredV2.slot.y, 520)
  assert.equal(restoredV2.scale, expectedV2.scale)
  assert.equal(restoredV2.spacing, expectedV2.spacing)
  assert.equal(restoredV2.patCount, 1)
  assert.equal(restoredV2.pinnedByUser, true)

  // Activity Hub attaches asynchronously with r1 & r2 (r-gone already resolved!)
  life2.sync({
    feed: makeFeed([r1, r2]), prefs, geom: sidebarOpen, currentSessionId: undefined,
    surfaceReady: true, conversationActive: true,
  })
  const restoredR1 = life2.getSnapshot().whales.find(w => w.key === r1.key)
  assert.ok(restoredR1 && restoredR1.kind === 'request')
  assert.equal(restoredR1.phase, 'floating')
  assert.equal(restoredR1.slot.x, 370, 'request whale translates rigidly (+130px from 240)')
  assert.equal(restoredR1.slot.y, 260)
  assert.equal(restoredR1.scale, expectedR1.scale)
  assert.equal(restoredR1.spacing, expectedR1.spacing)
  assert.equal(restoredR1.pinnedByUser, true)
  assert.equal(restoredR1.interactedViaPond, true)
  assert.equal(life2.getSnapshot().whales.some(w => w.key === r2.key), false, 'dismissed whale stays tucked behind buoy')
  assert.equal(life2.getSnapshot().whales.some(w => w.key === rGone.key), false, 'resolved request does not resurrect')
  assert.equal(life2.getSnapshot().dismissedCount, 1)
  assert.deepEqual(sounds2, [], 'restoring pending request whale is silent')

  // Recalling dismissed whale r2 breaches it out at its remembered position & physical size/spacing
  life2.recallDismissed()
  const recalledR2 = life2.getSnapshot().whales.find(w => w.key === r2.key)
  assert.ok(recalledR2 && recalledR2.kind === 'request')
  assert.equal(recalledR2.phase, 'emerging')
  assert.equal(recalledR2.slot.x, 370)
  assert.equal(recalledR2.slot.y, 520)
  assert.equal(recalledR2.scale, expectedR2.scale)
  assert.equal(recalledR2.spacing, expectedR2.spacing)
  assert.equal(sounds2.at(-1), 'emerge')

  // Spawning a new visitor never collides with restored visitor keys
  life2.summonVisitor()
  const allVisitors = life2.getSnapshot().whales.filter(w => w.kind === 'visitor')
  assert.equal(allVisitors.length, 3)
  assert.equal(new Set(allVisitors.map(v => v.key)).size, 3)

  // Dismissing a visitor immediately removes it from storage (even if closing mid-dive!)
  life2.dismissWhale(expectedV1.key)
  assert.equal(life2.getSnapshot().whales.find(w => w.key === expectedV1.key)?.phase, 'feedback-petted')
  assert.equal(plugin.createPondStateStore(storage).load()!.whales.some(w => w.key === expectedV1.key), false)

  // Advance past request grace period -> unseen r-gone is garbage-collected from storage
  clock += 20_000
  life2.sync({
    feed: makeFeed([r1, r2]), prefs, geom: sidebarOpen, currentSessionId: undefined,
    surfaceReady: true, conversationActive: true,
  })
  assert.equal(plugin.createPondStateStore(storage).load()!.whales.some(w => w.key === rGone.key), false)
  life2.dispose()

  // --- Session 3: dragOverridesZone keeps manual placement over sidebar across restart ---
  const ovStorage = makeMemoryStorage()
  const ovPrefs = { ...prefs, dragOverridesZone: true }
  const lifeOv1 = plugin.createWhaleLifecycle({ now: () => clock, persistence: plugin.createPondStateStore(ovStorage) })
  lifeOv1.sync({ feed: null, prefs: ovPrefs, geom: sidebarOpen, currentSessionId: undefined, surfaceReady: true, conversationActive: true })
  lifeOv1.summonVisitor()
  const ovKey = lifeOv1.getSnapshot().whales[0]!.key
  lifeOv1.moveWhale(ovKey, { x: 120, y: 200 }, sidebarOpen, false, true)
  lifeOv1.dispose()

  const lifeOv2 = plugin.createWhaleLifecycle({ now: () => clock, persistence: plugin.createPondStateStore(ovStorage) })
  lifeOv2.sync({ feed: null, prefs: ovPrefs, geom: sidebarOpen, currentSessionId: undefined, surfaceReady: true, conversationActive: true })
  const ovRestored = lifeOv2.getSnapshot().whales[0]!
  assert.equal(ovRestored.slot.x, 120)
  assert.equal(ovRestored.slot.y, 200)
  assert.equal(ovRestored.pinnedByUser, true)
  lifeOv2.dispose()
})

test('PondOverlay persists whales, scales, pets, and mid-glide drop positions across panel switches and full session reopen', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 5000 })
  const dom = installDomEnvironment({ fromUrl: import.meta.url, html: '<div id="root"></div>' })
  Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true })
  Object.defineProperty(dom.window, 'innerHeight', { value: 900, configurable: true })
  const origRandom = Math.random
  let rIdx = 0
  const rVals = [0.95, 0.1, 0.25, 0.85, 0.5]
  Math.random = () => rVals[rIdx++ % rVals.length]!
  t.after(() => {
    Math.random = origRandom
    dom.restore()
  })

  const form = createTestConfigForm(PROFILE_DEFAULTS)
  const mountSession = () => {
    const ctx = createTestContext({
      activeLocale: 'en',
      services: {
        layout: { toggleSidebar() {} },
        sessions: { list: createObservableSource({ byId: {} }) },
      },
    })
    ctx.configForms.register('dsh-whale-post', form)
    plugin.apply(ctx as never)

    let summonPhrasesCb: (() => void) | null = null
    const phrasesStateSnap = {
      phrases: [{ id: 'p1', icon: 'sparkle', iconPaths: ['M8 2L14 8L8 14L2 8Z'], label: 'Check', displayLabel: 'Check', text: 'Check' }],
      handoffEnabled: true,
    }
    const phrasesComposerSnap = {
      sessionId: 's1', hasDraft: false, draftRev: 1, editable: true, menuOpen: false, appliedIds: [] as readonly string[], cardElement: null,
    }
    const phrasesService = {
      version: 1 as const,
      state: {
        getSnapshot: () => phrasesStateSnap,
        subscribe: () => () => {},
      },
      composer: {
        getSnapshot: () => phrasesComposerSnap,
        subscribe: () => () => {},
      },
      applyPhrase: () => 'added' as const,
      openManager() {},
      registerPresenter(delegate: { onSummon(): void }) {
        summonPhrasesCb = delegate.onSummon
        return () => { summonPhrasesCb = null }
      },
    }

    const overlayRender = ctx.slots.require('shell.overlay').component
    const settingsRender = ctx.slots.require('plugins.bundle.config').component
    const roots = loaded.createRootManager()
    const mounted = roots.mount(null)
    const tr = (k: keyof typeof plugin.LABELS.en) => plugin.LABELS.en[k]
    const render = (activePanelId: string | null) => act(async () => {
      mounted.root.render(React.createElement(React.Fragment, null,
        overlayRender({ t: tr, usePanelInfo: (sel: (s: { activePanelId: string | null }) => unknown) => sel({ activePanelId }) }),
        settingsRender({ view: 'page', t: tr }),
      ))
    })
    const connectPhrases = () => act(async () => {
      ctx.setService('quickPhrases', phrasesService)
    })
    const unmount = async () => {
      await roots.unmountAllAsync()
      ctx.disposeSync()
      ctx.assertClean()
    }
    return { container: mounted.container, render, connectPhrases, summonPhrases: () => act(async () => { summonPhrasesCb?.() }), unmount }
  }

  // Session 1 (no Activity Hub, casualVisit='off'): enable sizeJitter, disable singleVisitor, summon via Say hi + corner, pet/pat, flick + pagehide
  const s1 = mountSession()
  await s1.render(null)
  await s1.connectPhrases()
  await act(async () => {
    s1.container.querySelector<HTMLButtonElement>('[data-dsh-whale-size-jitter] [role="switch"]')!.click()
    s1.container.querySelector<HTMLButtonElement>('[data-dsh-whale-single-visitor] [role="switch"]')!.click()
    s1.container.querySelector<HTMLButtonElement>('[data-dsh-whale-summon]')!.click()
  })
  await s1.summonPhrases()
  await act(async () => { t.mock.timers.tick(400) })

  const [vis1, ph1] = [...s1.container.querySelectorAll<HTMLElement>('[data-whale-kind="visitor"]')]
  assert.ok(vis1 && ph1)
  const visKey1 = vis1.getAttribute('data-whale-key')!
  const phKey1 = ph1.getAttribute('data-whale-key')!
  const visScale1 = vis1.querySelector<HTMLButtonElement>('.dwp-btn')!.style.getPropertyValue('--dwp-scale')
  const phScale1 = ph1.querySelector<HTMLButtonElement>('.dwp-btn')!.style.getPropertyValue('--dwp-scale')
  assert.ok(visScale1 && phScale1, 'both normal whales carry jittered scales')

  await act(async () => {
    vis1.querySelector<HTMLButtonElement>('.dwp-btn')!.click()
    ph1.querySelector<HTMLButtonElement>('.dwp-btn')!.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true }))
  })
  assert.equal(vis1.getAttribute('data-pet-count'), '1')
  assert.equal(ph1.getAttribute('data-pat-count'), '1')

  const startLeft = Number.parseFloat(vis1.style.left)
  const startTop = Number.parseFloat(vis1.style.top)
  const dir = startLeft > 720 ? -1 : 1
  const visBtn = vis1.querySelector<HTMLButtonElement>('.dwp-btn')!
  await act(async () => {
    visBtn.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: startLeft, clientY: startTop }))
    visBtn.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: startLeft + dir * 20, clientY: startTop + 10 }))
  })
  await act(async () => { t.mock.timers.tick(32) })
  await act(async () => {
    visBtn.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: startLeft + dir * 180, clientY: startTop + 60 }))
  })
  await act(async () => { t.mock.timers.tick(32) })
  await act(async () => {
    visBtn.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: startLeft + dir * 180, clientY: startTop + 60 }))
  })
  await act(async () => { dom.window.dispatchEvent(new dom.window.Event('pagehide')) })
  const savedAfterDrag = plugin.createPondStateStore(dom.window.localStorage).load()!
  assert.equal(savedAfterDrag.whales.length, 2)
  const savedVis = savedAfterDrag.whales.find(w => w.key === visKey1)!
  assert.equal(savedVis.pinnedByUser, true)
  assert.ok(Math.hypot(savedVis.slot.x - startLeft, savedVis.slot.y - startTop) >= 20, 'pagehide settles mid-glide destination into storage')

  const phLeft1 = ph1.style.left
  const phTop1 = ph1.style.top
  await s1.unmount()

  // Reopen DSH: all whales restore silently without Activity Hub at exact persisted positions, scales, and pet counts
  form.setStatus('loading')
  const s2 = mountSession()
  await s2.render(null)
  await act(async () => { form.setStatus('ready') })
  await s2.connectPhrases()
  await act(async () => { t.mock.timers.tick(50) })

  const vis2 = s2.container.querySelector<HTMLElement>(`[data-whale-key="${visKey1}"]`)!
  const ph2 = s2.container.querySelector<HTMLElement>(`[data-whale-key="${phKey1}"]`)!
  assert.ok(vis2 && ph2)
  assert.equal(vis2.getAttribute('data-phase'), 'floating')
  assert.equal(vis2.getAttribute('data-pet-count'), '1')
  assert.equal(vis2.getAttribute('data-petted'), 'true')
  assert.ok(!vis2.querySelector('[data-burst-kind]'))
  assert.equal(vis2.style.left, `${savedVis.slot.x}px`)
  assert.equal(vis2.style.top, `${savedVis.slot.y}px`)
  assert.equal(vis2.querySelector<HTMLButtonElement>('.dwp-btn')!.style.getPropertyValue('--dwp-scale'), visScale1)

  assert.equal(ph2.getAttribute('data-phase'), 'floating')
  assert.equal(ph2.getAttribute('data-pat-count'), '1')
  assert.equal(ph2.style.left, phLeft1)
  assert.equal(ph2.style.top, phTop1)
  assert.equal(ph2.querySelector<HTMLButtonElement>('.dwp-btn')!.style.getPropertyValue('--dwp-scale'), phScale1)

  // Mid-glide panel switch ('plugins' -> back) settles the flicked whale instead of snapping back
  const vis2StartX = Number.parseFloat(vis2.style.left)
  const vis2StartY = Number.parseFloat(vis2.style.top)
  const vis2Btn = vis2.querySelector<HTMLButtonElement>('.dwp-btn')!
  const dir2 = vis2StartX > 720 ? -1 : 1
  await act(async () => {
    vis2Btn.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: vis2StartX, clientY: vis2StartY }))
    vis2Btn.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: vis2StartX + dir2 * 20, clientY: vis2StartY + 12 }))
  })
  await act(async () => { t.mock.timers.tick(32) })
  await act(async () => {
    vis2Btn.dispatchEvent(new dom.window.MouseEvent('pointermove', { bubbles: true, clientX: vis2StartX + dir2 * 160, clientY: vis2StartY + 48 }))
  })
  await act(async () => { t.mock.timers.tick(32) })
  await act(async () => {
    vis2Btn.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: vis2StartX + dir2 * 160, clientY: vis2StartY + 48 }))
  })
  await s2.render('plugins')
  await s2.render(null)
  const settledVis = s2.container.querySelector<HTMLElement>(`[data-whale-key="${visKey1}"]`)!
  assert.ok(
    Math.hypot(Number.parseFloat(settledVis.style.left) - vis2StartX, Number.parseFloat(settledVis.style.top) - vis2StartY) >= 20,
    'panel switch mid-glide commits destination instead of snapping back',
  )

  await s2.unmount()
})

test('isRightbarFullscreen ignores split/closed/hidden sessions and asymmetric narrow wings escape to the left when room fits', () => {
  const dom = installDomEnvironment({
    fromUrl: import.meta.url,
    html: '<div id="frame">'
      +   '<div data-rightbar-col=""><div data-slot="rightbar">'
      +     '<div id="bg-sess" data-sidebar-right-session="bg" hidden="">'
      +       '<div data-sidebar-right-panel="fullscreen" data-sidebar-right-open=""></div>'
      +     '</div>'
      +     '<div id="fg-sess" data-sidebar-right-session="fg">'
      +       '<div id="fg-panel" data-sidebar-right-panel="push" data-sidebar-right-open=""></div>'
      +     '</div>'
      +   '</div></div>'
      + '</div>',
  })
  const doc = dom.window.document
  const frame = doc.getElementById('frame')!
  const fgPanel = doc.getElementById('fg-panel')!

  assert.equal(plugin.isRightbarFullscreen(doc), false, 'ignores hidden background fullscreen and visible split push panel')

  fgPanel.setAttribute('data-sidebar-right-panel', 'fullscreen')
  assert.equal(plugin.isRightbarFullscreen(doc), true, 'detects active open fullscreen panel immediately during slide-in')

  fgPanel.removeAttribute('data-sidebar-right-open')
  assert.equal(plugin.isRightbarFullscreen(doc), false, 'ignores collapsed fullscreen panel')

  frame.setAttribute('data-rightbar-fullscreen', '')
  assert.equal(plugin.isRightbarFullscreen(doc), true, 'detects frame-level data-rightbar-fullscreen marker')
  dom.restore()

  // Asymmetric left wing (84px >= 80px rest clearance, < 90px nominal 10px exit pad) vs 112px right wing:
  // escaping the composer keeps a left-side whale on the left instead of teleporting across to the right.
  const tightLeftGeom: PondGeometry = {
    width: 1280, height: 900, narrow: false,
    safeLeft: 334, safeRight: 1226, safeTop: 94, safeBottom: 848,
    contentLeft: 414, contentRight: 1118,
    obstacle: { left: 378, top: 720, right: 1154, bottom: 900 },
  }
  const escapedLeft = plugin.clampWhalePosition({ offsetX: -156, y: 740 }, tightLeftGeom, [], 'margin')
  assert.equal(escapedLeft.x, 334, 'clamps left exit to safeLeft when 84px left wing still clears obstacle')
  assert.equal(plugin.insideObstacle(escapedLeft, tightLeftGeom.obstacle), false)

  // Counterpart: when left wing is genuinely too narrow (< 80px, e.g. 60px), left exit stays rejected and right wing wins.
  const blockedLeftGeom: PondGeometry = {
    ...tightLeftGeom,
    contentLeft: 390, contentRight: 1094,
    obstacle: { left: 354, top: 720, right: 1130, bottom: 900 },
  }
  const escapedRight = plugin.clampWhalePosition({ offsetX: -156, y: 740 }, blockedLeftGeom, [], 'margin')
  assert.ok(escapedRight.x >= blockedLeftGeom.obstacle!.right + plugin.WHALE_HALF_W, 'falls back to open right wing when left wing cannot fit a whale')
  assert.equal(plugin.insideObstacle(escapedRight, blockedLeftGeom.obstacle), false)
})

function setupFullscreenRightbarHost(doc: Document) {
  Object.defineProperty(doc.defaultView!, 'innerWidth', { value: 1440, configurable: true })
  Object.defineProperty(doc.defaultView!, 'innerHeight', { value: 900, configurable: true })
  const roCallbacks = new Set<() => void>()
  class MockResizeObserver {
    readonly #cb: () => void
    constructor(cb: () => void) { this.#cb = cb; roCallbacks.add(cb) }
    observe() {}
    unobserve() {}
    disconnect() { roCallbacks.delete(this.#cb) }
  }
  ;(doc.defaultView as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver

  const host = doc.createElement('div')
  host.innerHTML = ''
    + '<div id="frame">'
    +   '<div id="main-col"><div data-slot="main"><div id="main-box">'
    +     '<div data-conversation-content="" data-conversation-variant="main">'
    +       '<div id="chat-flow" data-chat-flow=""></div>'
    +       '<div data-composer-seat=""><div data-slot="conversation.composer">'
    +         '<div id="comp-card" data-composer-card=""></div>'
    +       '</div></div>'
    +     '</div>'
    +   '</div></div></div>'
    +   '<div data-rightbar-col=""><div data-slot="rightbar">'
    +     '<div data-sidebar-right-session="s1"><div id="rb-panel" data-sidebar-right-panel="fullscreen" aria-hidden="true"></div></div>'
    +   '</div></div>'
    + '</div>'
  doc.body.appendChild(host)
  const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 })
  const box = (l: number, top: number, r: number, b: number) => () => ({ left: l, top, right: r, bottom: b, width: r - l, height: b - top })
  for (const sel of ['[data-slot="main"]', '[data-slot="rightbar"]', '[data-slot="conversation.composer"]', '[data-sidebar-right-session]']) {
    host.querySelector(sel)!.getBoundingClientRect = zero as never
  }
  const frame = host.querySelector('#frame')!
  const mainBox = host.querySelector('#main-box')!
  const flow = host.querySelector('#chat-flow')!
  const card = host.querySelector('#comp-card')!
  const rbPanel = host.querySelector('#rb-panel')!
  const setMainWidth = (right: number) => {
    mainBox.getBoundingClientRect = box(280, 0, right, 900) as never
    if (right >= 1200) {
      flow.getBoundingClientRect = box(485, 92, 1235, 300) as never
      card.getBoundingClientRect = box(469, 730, 1251, 884) as never
    } else {
      flow.getBoundingClientRect = box(296, 92, Math.max(496, right - 16), 300) as never
      card.getBoundingClientRect = box(296, 730, right - 16, 884) as never
    }
  }
  rbPanel.getBoundingClientRect = box(280, 0, 1440, 900) as never
  setMainWidth(1440)
  const fireResize = async () => {
    await act(async () => {
      for (const cb of [...roCallbacks]) cb()
      await Promise.resolve()
      await Promise.resolve()
    })
  }
  return { host, frame, rbPanel, setMainWidth, fireResize }
}

const LEFT_COMPOSER_SLOT = { x: 380, y: 740, offsetX: -480, facing: 'right' as const }
const SEEDED_LEFT_POND_STORAGE = () => ({
  [plugin.PREF_KEYS.zone]: 'margin',
  [plugin.PREF_KEYS.dragOverridesZone]: '0',
  [plugin.POND_STATE_STORAGE_KEY]: JSON.stringify({
    version: 1,
    recentSpawns: [{ x: 380, y: 740 }],
    dismissed: [],
    whales: [{
      kind: 'visitor',
      key: plugin.VISITOR_WHALE_KEY,
      summoned: true,
      slot: LEFT_COMPOSER_SLOT,
      scale: 1,
      spacing: 1,
      pinnedByUser: true,
      petCount: 0,
      patCount: 0,
    }],
  }),
})

test('layout notifications in one frame measure only the final conversation geometry', async t => {
  const pond = mountPond(t, [], SEEDED_LEFT_POND_STORAGE())
  const doc = pond.container.ownerDocument
  const host = setupFullscreenRightbarHost(doc)
  let measurements = 0
  Object.defineProperty(doc.defaultView!, 'innerWidth', { configurable: true, get: () => { measurements++; return 1440 } })
  await pond.render(null)
  await pond.tick(50)
  const whale = pond.container.querySelector<HTMLElement>('.dwp-whale')!
  measurements = 0
  const before = pond.commits()
  host.setMainWidth(792)
  await host.fireResize()
  await act(async () => { window.dispatchEvent(new window.Event('resize')) })
  await act(async () => {
    pond.select('sess-2')
    host.frame.querySelector('[data-conversation-content]')!.setAttribute('data-conversation-session', 'sess-2')
  })
  host.setMainWidth(1440)
  await host.fireResize()
  await pond.tick(20)
  assert.equal(measurements, 1)
  assert.equal(pond.commits(), before, 'no intermediate geometry reaches React')
  assert.equal(whale.style.left, '380px')
  host.setMainWidth(792)
  await host.fireResize()
  await pond.tick(20)
  assert.equal(measurements, 2)
  assert.equal(whale.style.left, '334px')
  host.host.remove()
})

test('PondOverlay freezes relayout while rightbar is fullscreen and unfreezes when exiting to close or split view', async t => {
  const m1 = mountPond(t, [], SEEDED_LEFT_POND_STORAGE())
  const h1 = setupFullscreenRightbarHost(m1.container.ownerDocument)
  await m1.render(null)
  await m1.tick(50)

  const whale = m1.container.querySelector<HTMLElement>('.dwp-whale')!
  assert.equal(whale.style.left, '380px')
  assert.equal(whale.style.top, '740px')

  // Open fullscreen rightbar (shrinking main underneath, even overshooting < 220px)
  await act(async () => {
    h1.rbPanel.removeAttribute('aria-hidden')
    h1.rbPanel.setAttribute('data-sidebar-right-open', '')
    h1.frame.setAttribute('data-rightbar-fullscreen', '')
    h1.setMainWidth(495)
    await Promise.resolve()
  })
  await h1.fireResize()
  await m1.tick(20)
  h1.setMainWidth(680)
  await h1.fireResize()
  await m1.tick(20)

  assert.equal(whale.style.left, '380px', 'hidden track squeeze underneath fullscreen rightbar does not move whale')
  assert.equal(whale.style.top, '740px')
  const storedDuring = plugin.createPondStateStore(m1.container.ownerDocument.defaultView!.localStorage).load()!
  assert.deepEqual(storedDuring.whales[0].slot, LEFT_COMPOSER_SLOT, 'persisted offsetX stays untouched during fullscreen rightbar')

  // Close fullscreen rightbar: main snaps back to 1440px, whale stays strictly on the left of the composer
  await act(async () => {
    h1.rbPanel.removeAttribute('data-sidebar-right-open')
    h1.rbPanel.setAttribute('aria-hidden', 'true')
    h1.frame.removeAttribute('data-rightbar-fullscreen')
    h1.setMainWidth(1440)
    await Promise.resolve()
  })
  await h1.fireResize()
  await m1.tick(20)
  assert.equal(whale.style.left, '380px')
  assert.equal(whale.style.top, '740px')
  assert.equal(whale.getAttribute('data-facing'), 'right')

  // Switching from fullscreen to split (push) mode unfreezes via frame MutationObserver even without a ResizeObserver event
  await act(async () => {
    h1.rbPanel.removeAttribute('aria-hidden')
    h1.rbPanel.setAttribute('data-sidebar-right-open', '')
    h1.frame.setAttribute('data-rightbar-fullscreen', '')
    h1.setMainWidth(792)
    await Promise.resolve()
  })
  await h1.fireResize()
  await m1.tick(20)
  assert.equal(whale.style.left, '380px')

  await act(async () => {
    h1.rbPanel.setAttribute('data-sidebar-right-panel', 'push')
    h1.frame.removeAttribute('data-rightbar-fullscreen')
    await Promise.resolve()
    await Promise.resolve()
  })
  await m1.tick(20)
  assert.equal(whale.style.left, '334px', 'exiting fullscreen into split view relayouts whale into visible 512px column')
  assert.ok(Number.parseFloat(whale.style.top) < 700, 'exiting fullscreen into split view lifts whale above narrow composer')

  h1.host.remove()
})

test('PondOverlay defers cold-load persisted visitor restoration while fullscreen rightbar covers the conversation', async t => {
  const m2 = mountPond(t, [], SEEDED_LEFT_POND_STORAGE())
  const h2 = setupFullscreenRightbarHost(m2.container.ownerDocument)
  h2.rbPanel.removeAttribute('aria-hidden')
  h2.rbPanel.setAttribute('data-sidebar-right-open', '')
  h2.frame.setAttribute('data-rightbar-fullscreen', '')
  h2.setMainWidth(792)
  await m2.render(null)
  await m2.tick(50)

  assert.ok(!m2.container.querySelector('.dwp-whale'), 'persisted visitor waits while fullscreen rightbar covers page on cold load')
  const storedCold = plugin.createPondStateStore(m2.container.ownerDocument.defaultView!.localStorage).load()!
  assert.deepEqual(storedCold.whales[0].slot, LEFT_COMPOSER_SLOT, 'cold load under fullscreen rightbar preserves original persisted slot')

  await act(async () => {
    h2.rbPanel.removeAttribute('data-sidebar-right-open')
    h2.rbPanel.setAttribute('aria-hidden', 'true')
    h2.frame.removeAttribute('data-rightbar-fullscreen')
    h2.setMainWidth(1440)
    await Promise.resolve()
    await Promise.resolve()
  })
  await h2.fireResize()
  await m2.tick(20)

  const restored = m2.container.querySelector<HTMLElement>('.dwp-whale')!
  assert.ok(restored, 'persisted visitor restores once fullscreen rightbar closes')
  assert.equal(restored.style.left, '380px')
  assert.equal(restored.style.top, '740px')
  assert.equal(restored.getAttribute('data-facing'), 'right')

  h2.host.remove()
})

test('built-in vector SVG sprites isolate underwater raster source and stay within bundle budget', async t => {
  const decodeDataSvg = (uri: string): string => {
    assert.ok(uri.startsWith('data:image/svg+xml;utf8,'), `expected utf8 SVG data URI, got ${uri.slice(0, 40)}`)
    return decodeURIComponent(uri.slice('data:image/svg+xml;utf8,'.length))
  }
  for (const [name, uri] of [
    ['WHALE_GIRL_SPRITE', plugin.WHALE_GIRL_SPRITE],
    ['STICKER_WHALE_SPRITE', plugin.STICKER_WHALE_SPRITE],
    ['WHALE_GIRL_EYES.half', plugin.WHALE_GIRL_EYES.half],
    ['WHALE_GIRL_EYES.closed', plugin.WHALE_GIRL_EYES.closed],
    ['WHALE_GIRL_EYES.happy', plugin.WHALE_GIRL_EYES.happy],
  ] as const) {
    const svg = decodeDataSvg(uri)
    assert.ok(plugin.validateSvgText(svg), `${name} must satisfy validateSvgText`)
    assert.ok(!/<(?:filter|feMorphology)\b/i.test(svg), `${name} must not use runtime SVG filters`)
  }
  assert.ok(plugin.WHALE_GIRL_SUBMERGED_SPRITE.startsWith('data:image/webp;base64,'))
  assert.ok(plugin.WHALE_GIRL_SUBMERGED_SPRITE.length < 12_000)

  const clientBytes = statSync(new URL('../client.js', import.meta.url)).size
  assert.ok(clientBytes <= 235_000, `client.js grew to ${clientBytes} bytes (budget 235000)`)

  const { container, render, connect } = mountPond(t, [makeRow('svg-1')])
  await render(null)
  await connect()

  const above = () => container.querySelector<HTMLImageElement>('.dwp-clip .dwp-sprite')!.getAttribute('src')
  const subBody = () => container.querySelector<HTMLImageElement>('.dwp-sub-body')!.getAttribute('src')
  const subRefl = () => container.querySelector<HTMLImageElement>('.dwp-sub-refl')!.getAttribute('src')

  assert.equal(above(), plugin.WHALE_GIRL_SPRITE)
  assert.equal(subBody(), plugin.WHALE_GIRL_SUBMERGED_SPRITE)
  assert.equal(subRefl(), plugin.WHALE_GIRL_SUBMERGED_SPRITE)

  await act(async () => {
    container.querySelectorAll<HTMLButtonElement>('[data-dsh-whale-skin] [role="tab"]')[1]!.click()
  })
  assert.equal(above(), plugin.STICKER_WHALE_SPRITE)
  assert.equal(subBody(), plugin.STICKER_WHALE_SPRITE)
  assert.equal(subRefl(), plugin.STICKER_WHALE_SPRITE)
})

test('prepareCustomImage downscales large rasters to 512px max edge and falls back to 256px when over storage cap', async t => {
  installDomEnvironment(t)
  const prevImage = globalThis.Image
  const proto = window.HTMLCanvasElement.prototype
  const prevGetContext = proto.getContext
  const prevToDataURL = proto.toDataURL
  const recorded: Array<{ w: number; h: number }> = []
  let outputFor = (w: number, _h: number) => `data:image/webp;base64,${'A'.repeat(w === 512 ? 120_000 : 80_000)}`

  class MockImage {
    naturalWidth = 1024
    naturalHeight = 800
    width = 1024
    height = 800
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_val: string) {
      queueMicrotask(() => this.onload?.())
    }
  }
  globalThis.Image = MockImage as unknown as typeof Image
  proto.getContext = (() => ({ drawImage() {} })) as unknown as typeof proto.getContext
  proto.toDataURL = function (this: HTMLCanvasElement) {
    recorded.push({ w: this.width, h: this.height })
    return outputFor(this.width, this.height)
  }
  t.after(() => {
    globalThis.Image = prevImage
    proto.getContext = prevGetContext
    proto.toDataURL = prevToDataURL
  })

  const rawPng = new Uint8Array(450_000)
  const file = { name: 'big.png', type: 'image/png', size: rawPng.byteLength, arrayBuffer: async () => rawPng.buffer }

  const fit512 = await plugin.prepareCustomImage(file)
  assert.equal(fit512.ok, true)
  assert.deepEqual(recorded, [{ w: 512, h: 400 }])

  recorded.length = 0
  outputFor = (w) => `data:image/webp;base64,${'A'.repeat(w === 512 ? 580_000 : 120_000)}`
  const fallback256 = await plugin.prepareCustomImage(file)
  assert.equal(fallback256.ok, true)
  assert.deepEqual(recorded, [{ w: 512, h: 400 }, { w: 256, h: 200 }])

  recorded.length = 0
  outputFor = (w) => `data:image/webp;base64,${'A'.repeat(w === 512 ? 580_000 : 570_000)}`
  const tooBig = await plugin.prepareCustomImage(file)
  assert.deepEqual(tooBig, { ok: false, error: 'tooLarge' })
  assert.deepEqual(recorded, [{ w: 512, h: 400 }, { w: 256, h: 200 }])
})
