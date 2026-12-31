# Whale post (`@miorin/dsh-whale-post`)

[中文说明](README.zh.md) · [产品设计](DESIGN.md) · [实现与协议](docs/README.md) · [Changelog](CHANGELOG.md)

Whale post is an optional companion overlay for **Activity hub** (`@miorin/dsh-activity-hub`).
When the workspace is idle, the overlay stays completely invisible; whenever a cross-session approval,
model question, plan review, service launch proposal, or ACP permission awaits your input,
a whale breaches out of a calm waterline with subtle ripples and gentle synthesized waterdrop audio.
Hover to peek, click to open the exact native Activity hub panel in place, and watch it dive away once handled.

## Requirements

- **Activity hub** (`@miorin/dsh-activity-hub`) enabled with v1 overlay feed support.
  Without Activity hub, Whale post stays quiet and shows a setup hint on its plugin detail page.

## Usage & settings

Open the **Whale post** detail page in **Plugins** to customize:

- **Character**: switch between two built-in original transparent vector SVG sprites (**Whale girl** by default,
  paired with a lightweight `112×112` underwater refraction image, or **Paper whale**), or switch to **Custom**
  to import a local PNG, WebP, GIF, or SVG stored solely in your browser (large static rasters downscale to `512 px`,
  falling back to `256 px` if needed for storage headroom).
- Drag **Whale size** from `50%` to `200%` and release to save.
  The center restores the default `100%`.
  **Subtle size variation** applies to each whale relative to this setting.
- **Water zone** and **Manual placement overrides zone** (off by default):
  **Margin** (empty strips beside the conversation, avoiding an open session panel,
  default), **Free** (anywhere safe on screen, without avoiding the session panel),
  or **Dock** (bottom-right waterline, also avoiding a tall session panel).
  By default, whales glide aside for panels and return when their spot is safe and free again.
  Dragging a whale gives it a new spot.
  Enable the override to keep it where you drop it even when a panel opens.
- **Simultaneous whales**: cap total visible whales (requests and normal whales alike) at `1`,
  `2`, `4` (default), `6`, `8`, or `∞` (with a playful tooltip revealing its actual cap of `16`;
  numeric caps stay at `2` max on narrow viewports); extra requests queue in FIFO order behind a bottom-right buoy.
- **Waterdrop sound**: synthesized Web Audio cues on breach, tap, dive, and Inbox Zero (on by default,
  with an inline **Test** button).
- **Subtle size variation** (off by default): vary each surfacing whale’s size (`±18%`)
  and personal repulsion spacing (`±20%`) independently while keeping peek bubbles and controls crisp
  and clear of scaled edges.
- **Other sessions only** and **Keep sidebar quiet**: optionally skip the active conversation
  and suppress auto-expanding a collapsed Activity hub sidebar while Whale post is active.
- **Occasional visits** (off by default): pick `5–30s`, `5–12m`, `12–30m`,
  or `Off` to surface at random (with an inline **Say hi** button to summon one anytime);
  click to pet, double-click to pat (distinct reactions), and right-click to dive—if interacted with first,
  it dives away visibly happier; hovering still for ~2 seconds shows a minimal one-line hint.
- **Single visiting whale** (on by default, directly below **Occasional visits**):
  keeps at most one normal whale above the surface at once; turn it off to let normal whales keep surfacing
  until reaching the simultaneous cap.
- **Quick phrases companion** (optional with `@miorin/dsh-quick-phrases`):
  when **Quick phrases** is enabled with Whale post handoff turned on,
  grazing the glowing upper-right composer corner summons a normal whale right beside the corner
  under the exact same simultaneous cap and single-whale rules—if normal whales are already at quota,
  one distant whale dives first; if the pond is filled with pending requests,
  the lowest-priority tail request steps back into the FIFO queue
  and automatically returns once you left-click the corner or right-click the summoned whale to send her under.
  Hovering any normal whale on screen blooms your remaining 1–4 circular icon bubbles to pop onto the end
  of your draft without stealing focus.

Drag any whale (> 6 px) to nudge it across the surface.
Right-click a pending request whale or click its hover close dot to let it dive for now without rejecting
or cancelling the underlying request—it remains waiting in Activity hub and can be recalled from the buoy.

## Preference storage and limits

- Clients using the same DSH profile share the built-in character, **Subtle size variation**,
  **Other sessions only**, **Keep sidebar quiet**, **Occasional visits** and **Single visiting whale**.
  On upgrade, Whale post imports eligible browser preferences without overwriting existing profile choices.
- **Custom** and its image stay in this browser.
  Selecting a built-in character again removes the local override after the profile saves it.
  The imported image stays available until you clear it.
- Base size, water zone, manual placement, the simultaneous limit and sound stay in this browser.
  Whale positions, individual sizes, spacing and interactions also survive reopening sessions here.
- The overlay hides on Settings and Plugins pages and respects `prefers-reduced-motion`.
  It leaves DSH core and the original request handlers unchanged.

## Screenshots

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/main-en-dark.png">
<img width="227" alt="Whale girl breaching with a peek bubble summarizing a pending request"
src="docs/assets/screenshots/main-en-light.png"> </picture>
