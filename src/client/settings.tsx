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
import { KnobRow, KnobsPanel } from '@miorin/dsh-plugin-knobs-ui'
import type { HubBridge } from './hub-client.js'
import { NS, type LabelKey } from './locale.js'
import {
  prepareCustomImage, type CasualVisitCadence, type CustomImageError, type MaxVisibleCount, type PreferenceKey,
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

export function WhaleSettings({ t, bridge, store, sound, visitorSignal }: PropsLocale<typeof NS> & {
  readonly bridge: HubBridge
  readonly store: PreferencesStore
  readonly sound: SoundEngine
  readonly visitorSignal: VisitorSignal
}) {
  const { status: hubStatus } = useSyncExternalStore(bridge.connection.subscribe, bridge.connection.getSnapshot)
  const prefs = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const summonQueued = useSyncExternalStore(visitorSignal.subscribe, visitorSignal.isQueued)
  const [failedKey, setFailedKey] = useState<PreferenceKey | null>(null)
  const [imageError, setImageError] = useState<CustomImageError | null>(null)
  const pickerRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const heading = t('heading')

  const save = <K extends PreferenceKey>(key: K, value: ReturnType<PreferencesStore['getSnapshot']>[K]) => {
    const ok = store.set(key, value)
    setFailedKey(ok ? (cur => (cur === key ? null : cur)) : key)
    return ok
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
    const saved = store.set('customImage', result.asset)
    store.set('skin', 'custom')
    if (!saved) setImageError('saveFailed')
  }

  const skinFeedback = imageError
    ? { id: `${id}-skin-err`, text: t(ERROR_KEYS[imageError]), tone: 'alert' as const }
    : failedKey === 'skin'
      ? { id: `${id}-skin-err`, text: t('saveFailed'), tone: 'alert' as const }
      : prefs.skin === 'custom' && !prefs.customImage
        ? { id: `${id}-skin-err`, text: t('customImageFallback'), tone: 'status' as const }
        : undefined

  const renderSwitch = ({ key, hint, Icon, marker }: ToggleSpec) => {
    const title = t(key)
    const descId = `${id}-${key}`
    return (
      <KnobRow
        key={key}
        {...{ [`data-dsh-whale-${marker}`]: '' }}
        icon={<Icon size={16} />}
        title={title}
        onTitleClick={() => save(key, !prefs[key])}
        description={t(hint)}
        descriptionId={descId}
        feedback={failedKey === key ? { text: t('saveFailed'), tone: 'alert' } : undefined}
        control={<Switch label={`${heading} · ${title}`} checked={prefs[key]} onChange={next => save(key, next)} describedBy={descId} />}
      />
    )
  }

  return (
    <KnobsPanel scope={PACKAGE_NAME} heading={heading} note={t('localOnly')} styles={SETTINGS_EXTRA_STYLES}>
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
                onClick={() => { setImageError(null); save('customImage', null) }}>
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
            onChange={(next) => { setImageError(null); save('skin', next) }}
            options={[
              { value: 'whale-girl', label: t('skinGirl') },
              { value: 'sticker-whale', label: t('skinSticker') },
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
        feedback={failedKey === 'sizePercent' ? { text: t('saveFailed'), tone: 'alert' } : undefined}
        control={<SizeSlider label={t('sizePercent')} value={prefs.sizePercent} save={size => save('sizePercent', size)} />}
      />

      <KnobRow
        data-dsh-whale-zone=""
        icon={<IconLayersOutlineMedium size={16} />}
        title={t('zone')}
        description={t('zoneHint')}
        wrap="wide"
        feedback={failedKey === 'zone' ? { text: t('saveFailed'), tone: 'alert' } : undefined}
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

      {renderSwitch(DRAG_OVERRIDE_SWITCH)}

      <KnobRow
        data-dsh-whale-max=""
        style={{ ['--dwp-unlimited-tip' as string]: JSON.stringify(t('maxUnlimitedTooltip')) }}
        icon={<IconEyeOutlineMedium size={16} />}
        title={t('maxVisible')}
        description={t('maxVisibleHint')}
        wrap="wide"
        feedback={failedKey === 'maxVisible' ? { text: t('saveFailed'), tone: 'alert' } : undefined}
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
        feedback={failedKey === 'soundEnabled' ? { text: t('saveFailed'), tone: 'alert' } : undefined}
        control={
          <div className="dwp-inline-controls">
            <Button variant="outline" size="sm" icon={<IconPlayOutlineRegular size={13} />} onClick={() => sound.play('preview', true)}>
              {t('previewSound')}
            </Button>
            <Switch label={`${heading} · ${t('soundEnabled')}`} checked={prefs.soundEnabled} onChange={toggleSound} describedBy={`${id}-sound`} />
          </div>
        }
      />

      {SIMPLE_SWITCHES.map(renderSwitch)}

      <KnobRow
        data-dsh-whale-casual-visit=""
        icon={<IconClockOutlineMedium size={16} />}
        title={t('casualVisit')}
        description={t('casualVisitHint')}
        wrap="wide"
        feedback={failedKey === 'casualVisit' ? { text: t('saveFailed'), tone: 'alert' } : undefined}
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
              value={prefs.casualVisit}
              onChange={(next) => {
                if (next === 'off') visitorSignal.clear()
                save('casualVisit', next)
              }}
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

      {renderSwitch(SINGLE_VISITOR_SWITCH)}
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
