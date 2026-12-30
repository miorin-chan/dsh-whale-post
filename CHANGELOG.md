# Changelog

All notable changes to `@miorin/dsh-whale-post` are documented in this file.

## 0.1.5 — 2026-12-30

- Support DSH 0.4.1 and align the installation range and build dependencies with this release line.

## 0.1.4 — 2026-12-29

- Add full-window showcase scene for organization profile.
- Adjust whale size with a centered slider.
- Drop per-repo corner-shape test covered by check-client.

## 0.1.3 — 2026-12-28

- Keep the active dialog’s halo behind the whale.
- Prevent a burst of delayed chimes when the browser resumes audio.

## 0.1.2 — 2026-12-26

- The first click after opening DSH no longer pauses the page while the audio device opens.
  The device now opens with the first whale sound, except in Safari, which allows sound only right after a click.

## 0.1.1 — 2026-12-26

- Support the DSH 0.4.0 release line.
- Froze pond relayout and deferred cold-load hydration while a fullscreen right sidebar covers the conversation,
  preventing the hidden `rightbarTrack` squeeze underneath from dragging whales or corrupting their saved `offsetX`,
  and clamped side obstacle exits to safe bounds so narrow side wings beside the composer do not flip whales
  across to the opposite side.
- Fixed bottom water-zone measurement in active conversations: unwrapped DSH's full-width transparent composer
  and takeover flex containers (`.composerStack`, `InputBar` `.root`, and takeover wrappers)
  to measure the centered input/dock/takeover cards inside the main conversation,
  keeping the bottom left and right side wings open beside the bottom-docked composer.
- Persisted active whale positions (`x`, `y`, `offsetX`, `facing`, `pinnedByUser`),
  physical properties (`scale`, `spacing`), interaction counts, dismissed buoy state,
  and recent spawn history in browser `localStorage` (`dsh.whale-post.pond-state.v1`),
  settling mid-glide drags cleanly on panel switch or `pagehide` so whales survive reopening sessions.
- Added optional companion integration with `@miorin/dsh-quick-phrases` (`quickPhrases` v1 weak runtime service):
  when handoff is enabled, grazing the glowing upper-right composer corner summons a regular free-roaming
  `kind: 'phrases'` whale near the corner (sharing full drag, pet, pat, size jitter,
  and right-click dive physics) with a registered hover popup of 1–4 buoyant circular icon bubbles that pop
  into the draft on click and restore cleanly on `⌘Z`.
- Arranged the phrase bubbles as a crown radiating from the whale's head: the fan leans inward at side edges,
  mirrors below the waterline near the top, and closes ranks along the arc when a bubble pops.
- Left-clicking the glowing composer corner now sends the whale resting beside it under,
  and the next click calls one back.
- Redrew the water surface with a tapered waterline and two continuous fading ripples, and lightened the sprite shadow.
- Fixed ripples, drops, and round controls inheriting DSH's superellipse corners,
  which flattened ripples into racetrack shapes.
- Fixed ripples showing through a diving whale: the body now stays opaque until it sinks below the waterline,
  and drops, hearts, and stars splash in front of the whale instead of behind it.
- Noted on the detail page that these settings are saved only in the current browser or desktop app.

## 0.1.0 - 2026-12-19

- Initial release of **Whale post** (**浮鲸传信**): optional water-surface companion overlay for `@miorin/dsh-activity-hub`.
- Built-in original 3× transparent sprites (**Whale girl** by default,
  and **Paper whale**) plus validated local image import (`PNG / WebP / GIF / SVG`).
- Three safe water zones (**Margin**, **Free**, **Dock**), pointer-guard placement,
  inertial drag with momentum glide, refracted water-portal surface, dismiss/recall buoy, FIFO queueing,
  Inbox Zero double-ring shimmer, and synthesized Web Audio waterdrop cues.
- Full 8-language localization (`en zh ja de es fr pt ru`)
  and native `@miorin/dsh-plugin-knobs-ui` detail-page settings.
