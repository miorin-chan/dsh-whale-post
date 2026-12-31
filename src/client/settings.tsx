/** Detail-page settings panel (`plugins.bundle.config`, `view === 'page'`) using `@miorin/dsh-plugin-knobs-ui`. */

import { useId, useRef, useState, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  Button, IconCheckOutlineRegular, IconClockOutlineMedium, IconEyeOutlineMedium, IconFullscreenOutlineMedium,
  IconLayersOutlineMedium, IconPanelLeftOutlineMedium, IconPinOutlineMedium, IconPlayOutlineRegular,
  IconRefreshOutlineRegular, IconSparkleMedium, IconSparkleRegular, IconSpeakerOutlineMedium, IconUploadOutlineMedium,
  IconUserOutlineMedium, IconUsersOutlineMedium, SegmentedControl, StateDot, Switch, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  KnobRow, KnobsPanel, knobsFeedbackKey, knobsFeedbackTone, useKnobField, useKnobSave, type KnobsSourceStatus,
} from '@miorin/dsh-plugin-knobs-ui'
import type { HubBridge } from './hub-client.js'
import { NS, type LabelKey } from './locale.js'
import {
  prepareCustomImage, type CasualVisitCadence, type CustomImageError, type DevicePreferences, type MaxVisibleCount,
  type PreferencesStore, type WaterZone, WHALE_SIZES, type WhaleSize, type WhaleSkin,
} from './preferences.js'
import type { SoundEngine } from './sound.js'
import { SETTINGS_EXTRA_STYLES } from './styles.js'
import type { VisitorSignal } from './whale-lifecycle.js'

const CONFIG_SLOT = 'plugins.bundle.config'
const PACKAGE_NAME = `@miorin/${NS}`
const IMAGE_ACCEPT = 'image/png,image/webp,image/gif,image/svg+xml,image/jpeg'

const ERROR_KEYS: Record<CustomImageError, LabelKey> = {
  invalidFormat: 'errorInvalidFormat', tooLarge: 'errorTooLarge',
  unsafeSvg: 'errorUnsafeSvg', readFailed: 'errorReadFailed', saveFailed: 'errorSaveFailed',
}

const SIMPLE_SWITCHES = [
  { key: 'sizeJitter', hint: 'sizeJitterHint', Icon: IconFullscreenOutlineMedium, marker: 'size-jitter' },
  { key: 'onlyOtherSessions', hint: 'onlyOtherSessionsHint', Icon: IconUsersOutlineMedium, marker: 'other-sessions' },
  { key: 'suppressAutoExpand', hint: 'suppressAutoExpandHint', Icon: IconPanelLeftOutlineMedium, marker: 'quiet-sidebar' },
] as const

const DRAG_OVERRIDE_SWITCH = {
  key: 'dragOverridesZone', hint: 'dragOverridesZoneHint', Icon: IconPinOutlineMedium, marker: 'drag-override',
} as const

const SINGLE_VISITOR_SWITCH = {
  key: 'singleVisitor', hint: 'singleVisitorHint', Icon: IconUserOutlineMedium, marker: 'single-visitor',
} as const

type ToggleSpec = (typeof SIMPLE_SWITCHES)[number] | typeof DRAG_OVERRIDE_SWITCH | typeof SINGLE_VISITOR_SWITCH
type DeviceKey = Exclude<keyof DevicePreferences, 'skin'>

function SizeSlider({ label, value, save }: { label: string; value: WhaleSize; save: (size: WhaleSize) => void }) {
  const [draft, setDraft] = useState<WhaleSize>()
  const size = draft ?? value
  return (
    <div className="dwp-size">
      <input type="range" min={0} max={WHALE_SIZES.length - 1} value={WHALE_SIZES.indexOf(size)}
        aria-label={label} aria-valuetext={`${size}%`}
        onInput={e => {
          const next = WHALE_SIZES[e.currentTarget.valueAsNumber]
          setDraft(next === value ? undefined : next)
        }}
        ref={input => {
          // Native change fires on release or a keyboard step. React onChange fires throughout the drag.
          if (input) input.onchange = () => {
            save(WHALE_SIZES[input.valueAsNumber]!)
            setDraft(undefined)
          }
        }}
      />
      <output>{size}%</output>
    </div>
  )
}

function ToggleRow({ t, spec, store, status }: PropsLocale<typeof NS> & {
  spec: ToggleSpec
  store: PreferencesStore
  status: KnobsSourceStatus
}) {
  const { key, hint, Icon, marker } = spec
  const local = key === 'dragOverridesZone'
  const id = useId()
  const field = useKnobField<boolean>({
    value: store.getSnapshot()[key],
    status: local ? 'ready' : status,
    writable: local || store.profile.isWritable(),
    save: async next => local ? store.device.set(key, next) : store.profile.set(key, next),
  })
  return (
    <KnobRow
      {...{ [`data-dsh-whale-${marker}`]: '' }}
      icon={<Icon size={16} />}
      title={t(key)}
      onTitleClick={field.disabled ? undefined : () => void field.commit(!field.value)}
      description={t(hint)}
      descriptionId={id}
      feedback={field.rowFeedback(t)}
      control={<Switch label={`${t('heading')} · ${t(key)}`} checked={field.value} disabled={field.disabled}
        onChange={next => void field.commit(next)} describedBy={id} />}
    />
  )
}

export function WhaleSettings({ t, bridge, store, sound, visitorSignal }: PropsLocale<typeof NS> & {
  readonly bridge: HubBridge
  readonly store: PreferencesStore
  readonly sound: SoundEngine
  readonly visitorSignal: VisitorSignal
}) {
  const { status: hubStatus } = useSyncExternalStore(bridge.connection.subscribe, bridge.connection.getSnapshot)
  const prefs = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const summonQueued = useSyncExternalStore(visitorSignal.subscribe, visitorSignal.isQueued)
  const [failedKey, setFailedKey] = useState<DeviceKey | null>(null)
  const [imageError, setImageError] = useState<CustomImageError | null>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const heading = t('heading')

  const status = store.status()
  const writable = store.profile.isWritable()
  const skin = useKnobSave(store.saveSkin)
  const skinStatus = knobsFeedbackKey({ status, writable, saving: skin.pending !== undefined, failed: skin.failed })
  const cadence = useKnobField<CasualVisitCadence>({
    value: prefs.casualVisit, status, writable,
    async save(next) {
      const cancelQueued = next === 'off' && visitorSignal.isQueued()
      const saved = await store.profile.set('casualVisit', next)
      if (saved && cancelQueued) visitorSignal.clear()
      return saved
    },
  })

  const save = <K extends DeviceKey>(key: K, value: DevicePreferences[K]) => {
    const ok = store.device.set(key, value)
    setFailedKey(ok ? (cur => (cur === key ? null : cur)) : key)
  }

  const toggleSound = (next: boolean) => {
    if (next) sound.unlock()
    save('soundEnabled', next)
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setImageError(null)
    const result = await prepareCustomImage(file)
    if (!result.ok) { setImageError(result.error); return }
    const saved = store.device.set('customImage', result.asset)
    if (!saved) setImageError('saveFailed')
  }

  const skinFeedback = imageError
    ? { id: `${id}-skin-err`, text: t(ERROR_KEYS[imageError]), tone: 'alert' as const }
    : skinStatus
      ? { id: `${id}-skin-err`, text: t(skinStatus), tone: knobsFeedbackTone(skinStatus) }
      : prefs.skin === 'custom' && !prefs.customImage
        ? { id: `${id}-skin-err`, text: t('customImageFallback'), tone: 'status' as const }
        : undefined

  return (
    <KnobsPanel scope={PACKAGE_NAME} heading={heading} note={t('deviceNote')} styles={SETTINGS_EXTRA_STYLES}>
      {hubStatus !== 'connected' && (
        <KnobRow
          data-dsh-whale-hub-notice={hubStatus}
          title={t(hubStatus === 'upgrade' ? 'hubUpgrade' : 'hubMissing')}
          description={t(hubStatus === 'upgrade' ? 'hubUpgradeHint' : 'hubMissingHint')}
          indicator={<StateDot state="warning" size={10} />}
          control={null}
        />
      )}

      <KnobRow
        data-dsh-whale-skin=""
        icon={<IconSparkleMedium size={16} />}
        title={t('skin')}
        description={t('skinHint')}
        align="start"
        wrap="wide"
        feedback={skinFeedback}
        extraCopy={prefs.skin === 'custom' && (
          <div className="dwp-custom-strip">
            {prefs.customImage && <img className="dwp-custom-thumb" src={prefs.customImage.dataUrl} alt="" />}
            <Button variant="outline" size="sm" icon={<IconUploadOutlineMedium size={14} />} onClick={() => pickerRef.current?.click()}>
              {t(prefs.customImage ? 'replaceImage' : 'importImage')}
            </Button>
            {prefs.customImage && (
              <Button variant="outline" size="sm" icon={<IconRefreshOutlineRegular size={14} />} aria-label={t('clearImage')}
                onClick={() => { setImageError(store.device.set('customImage', null) ? null : 'saveFailed') }}>
                {t('clearImage')}
              </Button>
            )}
            <span className="dwp-custom-meta" title={prefs.customImage?.name}>
              {prefs.customImage ? `${prefs.customImage.name} · ${t('customImageReady')}` : t('customImageEmpty')}
            </span>
            <input ref={pickerRef} hidden type="file" accept={IMAGE_ACCEPT} onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              void onFile(file)
            }} />
          </div>
        )}
        control={
          <SegmentedControl<WhaleSkin>
            id={`${id}-skin`}
            label={`${heading} · ${t('skin')}`}
            value={prefs.skin}
            disabled={skin.pending !== undefined}
            onChange={next => {
              if (next !== 'custom' && !writable) return
              setImageError(null)
              void skin.commit(next)
            }}
            options={[
              { value: 'whale-girl', label: t('skinGirl'), disabled: !writable },
              { value: 'sticker-whale', label: t('skinSticker'), disabled: !writable },
              { value: 'custom', label: t('skinCustom') },
            ]}
          />
        }
      />

      <KnobRow
        data-dsh-whale-size=""
        icon={<IconFullscreenOutlineMedium size={16} />}
        title={t('sizePercent')}
        description={t('sizeHint')}
        wrap="wide"
        feedback={failedKey === 'sizePercent' ? { text: t('localSaveFailed'), tone: 'alert' } : undefined}
        control={<SizeSlider label={t('sizePercent')} value={prefs.sizePercent} save={size => save('sizePercent', size)} />}
      />

      <KnobRow
        data-dsh-whale-zone=""
        icon={<IconLayersOutlineMedium size={16} />}
        title={t('zone')}
        description={t('zoneHint')}
        wrap="wide"
        feedback={failedKey === 'zone' ? { text: t('localSaveFailed'), tone: 'alert' } : undefined}
        control={
          <SegmentedControl<WaterZone>
            id={`${id}-zone`}
            label={`${heading} · ${t('zone')}`}
            value={prefs.zone}
            onChange={next => save('zone', next)}
            options={[
              { value: 'margin', label: t('zoneMargin') },
              { value: 'free', label: t('zoneFree') },
              { value: 'dock', label: t('zoneDock') },
            ]}
          />
        }
      />

      <ToggleRow spec={DRAG_OVERRIDE_SWITCH} store={store} status={status} t={t} />

      <KnobRow
        data-dsh-whale-max=""
        style={{ ['--dwp-unlimited-tip' as string]: JSON.stringify(t('maxUnlimitedTooltip')) }}
        icon={<IconEyeOutlineMedium size={16} />}
        title={t('maxVisible')}
        description={t('maxVisibleHint')}
        wrap="wide"
        feedback={failedKey === 'maxVisible' ? { text: t('localSaveFailed'), tone: 'alert' } : undefined}
        control={
          <SegmentedControl<'1' | '2' | '4' | '6' | '8' | 'unlimited'>
            id={`${id}-max`}
            label={`${heading} · ${t('maxVisible')}`}
            value={String(prefs.maxVisible) as '1' | '2' | '4' | '6' | '8' | 'unlimited'}
            onChange={next => save('maxVisible', next === 'unlimited' ? 'unlimited' : Number(next) as MaxVisibleCount)}
            options={[
              { value: '1', label: '1' },
              { value: '2', label: '2' },
              { value: '4', label: '4' },
              { value: '6', label: '6' },
              { value: '8', label: '8' },
              { value: 'unlimited', label: '∞' },
            ]}
          />
        }
      />

      <KnobRow
        data-dsh-whale-sound=""
        icon={<IconSpeakerOutlineMedium size={16} />}
        title={t('soundEnabled')}
        onTitleClick={() => toggleSound(!prefs.soundEnabled)}
        description={t('soundEnabledHint')}
        descriptionId={`${id}-sound`}
        feedback={failedKey === 'soundEnabled' ? { text: t('localSaveFailed'), tone: 'alert' } : undefined}
        control={
          <div className="dwp-inline-controls">
            <Button variant="outline" size="sm" icon={<IconPlayOutlineRegular size={13} />} onClick={() => sound.play('preview', true)}>
              {t('previewSound')}
            </Button>
            <Switch label={`${heading} · ${t('soundEnabled')}`} checked={prefs.soundEnabled} onChange={toggleSound} describedBy={`${id}-sound`} />
          </div>
        }
      />

      {SIMPLE_SWITCHES.map(spec => <ToggleRow key={spec.key} spec={spec} store={store} status={status} t={t} />)}

      <KnobRow
        data-dsh-whale-casual-visit=""
        icon={<IconClockOutlineMedium size={16} />}
        title={t('casualVisit')}
        description={t('casualVisitHint')}
        wrap="wide"
        feedback={cadence.rowFeedback(t)}
        control={
          <div className="dwp-inline-controls">
            <Tooltip
              label={() => (visitorSignal.isQueued() ? t('casualVisitSummonQueued') : t('casualVisitSummonHint'))}
              side="top"
              delayMs={350}
              openOnClick
              portal
            >
              <Button
                variant="outline"
                size="sm"
                data-dsh-whale-summon=""
                aria-pressed={summonQueued}
                icon={summonQueued ? <IconCheckOutlineRegular size={13} /> : <IconSparkleRegular size={13} />}
                onClick={() => visitorSignal.request()}
              >
                {t('casualVisitSummon')}
              </Button>
            </Tooltip>
            <SegmentedControl<CasualVisitCadence>
              id={`${id}-casual-visit`}
              label={`${heading} · ${t('casualVisit')}`}
              value={cadence.value}
              disabled={cadence.disabled}
              onChange={next => void cadence.commit(next)}
              options={[
                { value: 'quick', label: t('casualVisitQuick') },
                { value: 'short', label: t('casualVisitShort') },
                { value: 'medium', label: t('casualVisitMedium') },
                { value: 'off', label: t('casualVisitOff') },
              ]}
            />
          </div>
        }
      />

      <ToggleRow spec={SINGLE_VISITOR_SWITCH} store={store} status={status} t={t} />
    </KnobsPanel>
  )
}

export function registerSettings(
  ctx: Pick<Context, 'effect' | 'slots'>,
  bridge: HubBridge,
  store: PreferencesStore,
  sound: SoundEngine,
  visitorSignal: VisitorSignal,
): void {
  ctx.effect(() => ctx.slots.inject(CONFIG_SLOT, () => ctx.slots.register({
    name: CONFIG_SLOT, key: PACKAGE_NAME, locale: NS,
  }, ({ view, t }) => (view === 'page'
    ? <WhaleSettings t={t} bridge={bridge} store={store} sound={sound} visitorSignal={visitorSignal} />
    : null))), `${NS}: settings`)
}
