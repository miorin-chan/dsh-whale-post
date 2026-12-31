import { createElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { WhaleProfile } from '../lib/profile.js'
import { connectActivityHub, supportsActivityFeed } from '@miorin/dsh-activity-bus'
import { createHubBridge } from './hub-client.js'
import { LABELS, NS } from './locale.js'
import { createPhrasesBridge, QUICK_PHRASES_SERVICE } from './phrases-client.js'
import { createPondStateStore } from './pond-storage.js'
import { createPreferencesStore } from './preferences.js'
import { registerSettings } from './settings.js'
import { createSoundEngine } from './sound.js'
import { PondOverlay } from './view.js'
import { createVisitorSignal } from './whale-lifecycle.js'

export const inject = ['locale', 'slots', 'layout', 'sessions', 'configForms'] satisfies (keyof Context)[]

type PluginContext = Pick<Context, (typeof inject)[number] | 'effect' | 'inject'>

const OVERLAY_SLOT = 'shell.overlay'

export function apply(ctx: PluginContext): void {
  ctx.effect(() => ctx.locale.register(NS, LABELS), `${NS}: locale`)

  const prefs = createPreferencesStore(ctx.configForms.get<WhaleProfile>(NS))
  const pondStorage = createPondStateStore()
  const sound = createSoundEngine()
  const bridge = createHubBridge()
  const phrasesBridge = createPhrasesBridge()
  const visitorSignal = createVisitorSignal()
  ctx.effect(() => () => {
    visitorSignal.dispose()
    phrasesBridge.dispose()
    bridge.dispose()
    sound.dispose()
    prefs.dispose()
  }, `${NS}: resources`)

  registerSettings(ctx, bridge, prefs, sound, visitorSignal)

  ctx.effect(() => ctx.slots.inject(OVERLAY_SLOT, () => ctx.slots.register({
    name: OVERLAY_SLOT, id: NS, order: 95, locale: NS,
  }, ({ t, usePanelInfo }) => createElement(PondOverlay, {
    ctx, bridge, phrasesBridge, prefsStore: prefs, pondStorage, sound, visitorSignal, t, usePanelInfo,
  }))), `${NS}: overlay`)

  connectActivityHub(ctx, {
    guard: supportsActivityFeed,
    label: `${NS}: hub bridge`,
    onConnected: hub => bridge.attach(hub),
    onIncompatible: candidate => bridge.attach(candidate),
  })

  ctx.inject([QUICK_PHRASES_SERVICE], (scope: Pick<Context, 'effect' | 'get'>) => {
    const candidate: unknown = scope.get(QUICK_PHRASES_SERVICE)
    scope.effect(() => phrasesBridge.attach(candidate), `${NS}: quick phrases bridge`)
  })
}

export * from './hub-client.js'
export { LABELS, NS } from './locale.js'
export * from './phrase-fan.js'
export * from './phrases-client.js'
export * from './pond-layout.js'
export * from './pond-storage.js'
export * from './preferences.js'
export * from './sound.js'
export * from './sprites.js'
export * from './whale-blink.js'
export * from './whale-lifecycle.js'
export * from './whale-motion.js'
