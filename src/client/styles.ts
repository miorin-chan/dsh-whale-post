/** Scoped `.dwp-*` styles aligned with DSH `--dsw-*` tokens, light/dark themes, and reduced motion. */

const IDLE_FLOAT = '.dwp-whale[data-phase="floating"]:not([data-dragging="true"]):not([data-coasting="true"]):not([data-swimming="true"])'
const liftRules = (sel: string) => `
  ${sel} .dwp-hover-layer { transform: translateY(-4.5px) scale(1.035); transition: transform 260ms cubic-bezier(0.22, 1.24, 0.36, 1); }
  ${sel} .dwp-water-back, ${sel} .dwp-water-front { transform: scale(1.035); }
  ${sel} .dwp-sprite { filter: drop-shadow(0 6px 10px rgba(15, 23, 42, 0.22)); }
  ${sel} .dwp-sprite-custom { filter: drop-shadow(0 0 2px rgba(255, 255, 255, 0.95)) drop-shadow(0 6px 11px rgba(15, 23, 42, 0.26)); }`

export const OVERLAY_STYLES = `
.dwp-layer {
  position: fixed; inset: 0; z-index: 42; pointer-events: none; overflow: hidden;
  --dwp-brand: var(--dsw-alias-state-business-primary, #4D6BFE);
  --dwp-water: color-mix(in srgb, var(--dwp-brand) 68%, #38bdf8);
  --dwp-gold: #f0b429;
  --dwp-bg: var(--dsw-alias-bg-layer-1, #ffffff);
  --dwp-border: var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.12));
  --dwp-text: var(--dsw-alias-label-primary, #111827);
  --dwp-sub: var(--dsw-alias-label-tertiary, #64748b);
  --dwp-shadow: 0 10px 26px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.08);
  --dwp-well-core: rgba(37, 99, 235, 0.24);
  --dwp-well-mid: rgba(56, 189, 248, 0.14);
  --dwp-well-edge: rgba(125, 211, 252, 0.05);
  --dwp-outer-ring: rgba(59, 130, 246, 0.22);
  --dwp-back-lip: rgba(59, 130, 246, 0.26);
  --dwp-front-water: rgba(147, 197, 253, 0.36);
  --dwp-foam-main: rgba(255, 255, 255, 0.94);
  --dwp-foam-soft: rgba(219, 234, 254, 0.88);
  --dwp-shimmer: rgba(59, 130, 246, 0.34);
  --dwp-sub-tint: rgba(37, 120, 245, 0.30);
  --dwp-sub-op: 0.60;
  --dwp-refl-op: 0.32;
}
body[data-ds-dark-theme] .dwp-layer {
  --dwp-well-core: rgba(56, 189, 248, 0.26);
  --dwp-well-mid: rgba(59, 130, 246, 0.14);
  --dwp-well-edge: rgba(56, 189, 248, 0.04);
  --dwp-outer-ring: rgba(125, 211, 252, 0.20);
  --dwp-back-lip: rgba(125, 211, 252, 0.26);
  --dwp-front-water: rgba(23, 56, 108, 0.48);
  --dwp-foam-main: rgba(196, 232, 255, 0.72);
  --dwp-foam-soft: rgba(125, 211, 252, 0.50);
  --dwp-shimmer: rgba(125, 211, 252, 0.34);
  --dwp-sub-tint: rgba(14, 116, 214, 0.36);
  --dwp-sub-op: 0.54;
  --dwp-refl-op: 0.30;
}

.dwp-ripple-anchor { position: fixed; width: 0; height: 0; pointer-events: none; }
.dwp-ring {
  position: absolute; left: 0; top: 23px; width: 112px; height: 36px; margin: -18px 0 0 -56px;
  border-radius: 50%; border: 1.6px solid var(--dwp-water); box-sizing: border-box;
  opacity: 0; transform: scale(0.32); will-change: transform, opacity;
}
.dwp-ring-emerge { animation: dwp-ring-expand 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-ring-hover { border-width: 1.25px; animation: dwp-ring-hover 420ms ease-out forwards; }
.dwp-ring-tap { border-width: 2px; border-color: var(--dwp-brand); animation: dwp-ring-tap 360ms cubic-bezier(0.18, 0.9, 0.3, 1) forwards; }
.dwp-ring-pet { border-width: 1.8px; border-color: color-mix(in srgb, #fb7185 52%, var(--dwp-water)); animation: dwp-ring-pet 440ms cubic-bezier(0.18, 0.9, 0.3, 1) forwards; }
.dwp-ring-pat-a { border-width: 2px; border-color: var(--dwp-brand); animation: dwp-ring-pat 480ms cubic-bezier(0.16, 0.92, 0.3, 1) forwards; }
.dwp-ring-pat-b { border-width: 1.4px; border-color: var(--dwp-water); animation: dwp-ring-pat 500ms cubic-bezier(0.16, 0.92, 0.3, 1) 80ms forwards; }
.dwp-ring-dive-a { animation: dwp-ring-dive 640ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-ring-dive-b { border-width: 1.25px; animation: dwp-ring-dive 640ms cubic-bezier(0.22, 1, 0.36, 1) 110ms forwards; }
.dwp-ring-happy-outer { width: 146px; height: 46px; margin: -23px 0 0 -73px; border: 1.8px solid var(--dwp-water); animation: dwp-ring-iz 900ms cubic-bezier(0.2, 0.9, 0.3, 1) forwards; }
.dwp-ring-happy-inner { width: 118px; height: 38px; margin: -19px 0 0 -59px; border: 1.6px solid #fb7185; animation: dwp-ring-iz 840ms cubic-bezier(0.2, 0.9, 0.3, 1) 85ms forwards; }
.dwp-ring-wake { width: 68px; height: 22px; margin: -11px 0 0 -34px; border-width: 1.2px; animation: dwp-ring-wake 400ms ease-out forwards; }
.dwp-ring-iz-outer { width: 148px; height: 48px; margin: -24px 0 0 -74px; border: 1.8px solid var(--dwp-brand); animation: dwp-ring-iz 920ms cubic-bezier(0.2, 0.9, 0.3, 1) forwards; }
.dwp-ring-iz-inner { width: 120px; height: 38px; margin: -19px 0 0 -60px; border: 1.5px solid var(--dwp-gold); animation: dwp-ring-iz 860ms cubic-bezier(0.2, 0.9, 0.3, 1) 90ms forwards; }

.dwp-drop { position: absolute; width: 4.5px; height: 4.5px; border-radius: 50%; background: var(--dwp-water); opacity: 0; pointer-events: none; }
.dwp-drop-1 { left: -24px; top: 14px; animation: dwp-drop-l 460ms ease-out forwards; }
.dwp-drop-2 { left: 22px; top: 12px; animation: dwp-drop-r 480ms ease-out 30ms forwards; }
.dwp-drop-3 { left: 2px; top: 8px; width: 3.5px; height: 3.5px; animation: dwp-drop-c 420ms ease-out 15ms forwards; }
.dwp-iz-star { position: absolute; width: 10px; height: 10px; pointer-events: none; opacity: 0; }
.dwp-iz-star-1 { left: -34px; top: 2px; animation: dwp-iz-star 860ms ease-out 70ms forwards; }
.dwp-iz-star-2 { left: 26px; top: -4px; animation: dwp-iz-star 880ms ease-out 140ms forwards; }
.dwp-iz-star-3 { left: -4px; top: -12px; animation: dwp-iz-star 820ms ease-out 110ms forwards; }
.dwp-happy-heart { position: absolute; width: 11px; height: 11px; pointer-events: none; opacity: 0; }
.dwp-happy-heart-1 { left: -28px; top: 2px; animation: dwp-happy-heart-l 880ms ease-out 40ms forwards; }
.dwp-happy-heart-2 { left: 20px; top: -4px; width: 9px; height: 9px; animation: dwp-happy-heart-r 860ms ease-out 110ms forwards; }

.dwp-whale {
  position: fixed; width: 78px; height: 74px; margin: -37px 0 0 -39px;
  pointer-events: auto; user-select: none; -webkit-user-select: none; touch-action: none; -webkit-app-region: no-drag;
  transition: left 220ms cubic-bezier(0.22, 1, 0.36, 1), top 220ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dwp-whale[data-dragging="true"], .dwp-whale[data-coasting="true"], .dwp-whale[data-swimming="true"] { transition: none; will-change: transform; }
.dwp-whale[data-dragging="true"] { cursor: grabbing; z-index: 3; }
.dwp-whale[data-coasting="true"], .dwp-whale[data-swimming="true"] { z-index: 2; }
.dwp-whale[data-dragging="true"] .dwp-btn { cursor: grabbing; }
.dwp-whale[data-dragging="true"] .dwp-water-back,
.dwp-whale[data-dragging="true"] .dwp-water-front { transform: scale(0.94); opacity: 0.88; }
.dwp-whale[data-swimming="true"] .dwp-water-back,
.dwp-whale[data-swimming="true"] .dwp-water-front { transform: scale(1.05, 0.95); }
.dwp-whale[data-phase="active"] { z-index: 2; }

/* Never consume --fade from dsh-interaction-ui so the whale artwork stays unclipped */
.dwp-btn {
  position: relative; display: block; width: 78px; height: 74px; padding: 0; margin: 0;
  border: 0; background: transparent; cursor: pointer; outline: none; overflow: visible;
  transform: scale(var(--dwp-scale, 1)); transform-origin: 39px 60px;
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
  mask-image: none !important; -webkit-mask-image: none !important;
}
.dwp-btn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dwp-brand)); outline-offset: 4px; border-radius: 18px; }

.dwp-water-back, .dwp-water-front {
  position: absolute; left: -13px; top: 38px; width: 104px; height: 48px; pointer-events: none; overflow: visible;
  transform-origin: 52px 21px; transition: opacity 220ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dwp-water-back { z-index: 1; }
.dwp-water-front { z-index: 4; }
.dwp-whale[data-phase="emerging"] .dwp-water-back,
.dwp-whale[data-phase="emerging"] .dwp-water-front { animation: dwp-portal-open 340ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-whale[data-phase="diving"] .dwp-water-back,
.dwp-whale[data-phase="diving"] .dwp-water-front { animation: dwp-portal-close 540ms ease-in forwards; }
.dwp-breathe-ring { transform-origin: 52px 21px; }
.dwp-whale[data-phase="floating"] .dwp-breathe-ring { animation: dwp-breathe-ring 3.2s ease-in-out infinite; }

/* Submerged refracted lower body + water-surface reflection strictly below the meniscus */
.dwp-submerged {
  position: absolute; left: 0; top: 0; width: 78px; height: 84px; z-index: 2; pointer-events: none;
  clip-path: path("M 8 56 Q 39 65 70 56 C 75 68, 62 79, 39 79 C 16 79, 3 68, 8 56 Z");
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, transparent 64%, rgba(0, 0, 0, 0.92) 70%, rgba(0, 0, 0, 0.44) 82%, transparent 95%);
  mask-image: linear-gradient(to bottom, transparent 0%, transparent 64%, rgba(0, 0, 0, 0.92) 70%, rgba(0, 0, 0, 0.44) 82%, transparent 95%);
}
.dwp-sub-refract { position: absolute; inset: 0; filter: url(#dwp-refract) blur(0.65px) saturate(1.18); }
.dwp-sub-body {
  position: absolute; left: 2px; top: 2px; width: 74px; height: 74px; object-fit: contain;
  transform-origin: 37px 56px; transform: translateY(3px) scaleY(0.84); opacity: var(--dwp-sub-op); pointer-events: none;
}
.dwp-sub-refl {
  position: absolute; left: 2px; top: 2px; width: 74px; height: 74px; object-fit: contain;
  transform-origin: 37px 58px; transform: scaleY(-0.30) translateY(8px); opacity: var(--dwp-refl-op); pointer-events: none;
}
.dwp-sub-tint { position: absolute; inset: 0; background: radial-gradient(ellipse 34px 13px at 39px 62px, var(--dwp-sub-tint) 0%, transparent 100%); }

.dwp-active-halo {
  position: absolute; left: 50%; top: 47px; width: 88px; height: 28px; margin-left: -44px; border-radius: 50%; z-index: 5;
  border: 1.8px solid var(--dwp-brand); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dwp-brand) 16%, transparent);
  pointer-events: none; opacity: 0; transform: scale(0.84);
  transition: opacity 200ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dwp-whale[data-phase="active"] .dwp-active-halo { opacity: 1; transform: scale(1); }

/* Curved waterline clip open on top & sides so sticker border and badges never clip */
.dwp-clip { position: relative; z-index: 3; width: 78px; height: 74px; overflow: visible; clip-path: path("M -28 -28 H 106 V 56 Q 39 65 -28 56 Z"); }
.dwp-body { position: relative; width: 78px; height: 74px; transform-origin: 39px 60px; will-change: transform, opacity; }
.dwp-whale[data-phase="emerging"] .dwp-body { animation: dwp-emerge 360ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-whale[data-phase="floating"] .dwp-body { animation: dwp-float 3.2s ease-in-out infinite; }
.dwp-whale[data-whale-kind="visitor"][data-petted="true"][data-phase="floating"] .dwp-body { animation: dwp-float-happy 2.5s ease-in-out infinite; }
.dwp-whale[data-phase="feedback-ok"] .dwp-body { animation: dwp-happy 240ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-whale[data-phase="feedback-reject"] .dwp-body { animation: dwp-reject 240ms ease-in-out forwards; }
.dwp-whale[data-phase="feedback-external"] .dwp-body { transform: translateY(3px) scale(0.97); transition: transform 130ms ease-out; }
.dwp-whale[data-phase="feedback-petted"] .dwp-body { animation: dwp-happy-exit 430ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-whale[data-phase="diving"] .dwp-body { animation: dwp-dive 580ms cubic-bezier(0.55, 0.06, 0.68, 0.19) forwards; }
.dwp-whale[data-phase="diving"][data-petted-exit="true"] .dwp-body { animation: dwp-happy-dive 600ms cubic-bezier(0.42, 0.04, 0.65, 0.18) forwards; }

.dwp-hover-layer {
  width: 100%; height: 100%; transform-origin: 39px 60px; will-change: transform;
  transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dwp-whale[data-phase="active"] .dwp-hover-layer { transform: translateY(-2px) scale(1.03); transition-duration: 240ms; }
@media (hover: hover) {${liftRules(`${IDLE_FLOAT}[data-hovered="true"]`)}
}
${liftRules(`${IDLE_FLOAT} .dwp-btn:focus-visible`)}

.dwp-tap-layer { width: 100%; height: 100%; transform-origin: 39px 60px; }
.dwp-tap-layer[data-tapping="true"] { animation: dwp-tap 160ms cubic-bezier(0.22, 1, 0.36, 1); }
.dwp-tap-layer[data-react="pet-a"] { animation: dwp-pet-squish-a 380ms cubic-bezier(0.22, 1, 0.36, 1); }
.dwp-tap-layer[data-react="pet-b"] { animation: dwp-pet-squish-b 380ms cubic-bezier(0.22, 1, 0.36, 1); }
.dwp-tap-layer[data-react="pat-a"] { animation: dwp-pat-bounce-a 420ms cubic-bezier(0.22, 1, 0.36, 1); }
.dwp-tap-layer[data-react="pat-b"] { animation: dwp-pat-bounce-b 420ms cubic-bezier(0.22, 1, 0.36, 1); }
.dwp-whale[data-dragging="true"] .dwp-body,
.dwp-whale[data-coasting="true"] .dwp-body,
.dwp-whale[data-swimming="true"] .dwp-body {
  animation: none !important;
  transition: none !important;
  transform: translateY(var(--dwp-drag-lift, 0px)) rotate(var(--dwp-drag-rot, 0deg)) scale(var(--dwp-drag-sx, 1), var(--dwp-drag-sy, 1));
}

.dwp-flip { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1); }
.dwp-whale[data-facing="right"] .dwp-flip { transform: scaleX(-1); }
.dwp-sprite-box { position: relative; width: 74px; height: 74px; transform: translateY(3px); pointer-events: none; }
.dwp-sprite { width: 74px; height: 74px; object-fit: contain; pointer-events: none; -webkit-user-drag: none; filter: drop-shadow(0 3px 6px rgba(15, 23, 42, 0.18)); transform: translateY(3px); transition: filter 260ms ease; }
.dwp-sprite-box > .dwp-sprite { display: block; transform: none; }
.dwp-eye-patch { position: absolute; left: 27.2727%; top: 46.8182%; width: 40%; height: 13.6364%; pointer-events: none; -webkit-user-drag: none; opacity: 0; }
.dwp-sprite-box[data-eye="half"] > .dwp-eye-patch[data-eye-frame="half"],
.dwp-sprite-box[data-eye="closed"] > .dwp-eye-patch[data-eye-frame="closed"],
.dwp-sprite-box[data-eye="happy"] > .dwp-eye-patch[data-eye-frame="happy"] { opacity: 1; }
.dwp-sprite-custom { width: 68px; height: 68px; border-radius: 14px; filter: drop-shadow(0 0 2px rgba(255, 255, 255, 0.95)) drop-shadow(0 3px 7px rgba(15, 23, 42, 0.22)); }

.dwp-overlay-slot { position: absolute; inset: 0; pointer-events: none; overflow: visible; transition: opacity 180ms ease; }
.dwp-badge-svg { width: 78px; height: 74px; overflow: visible; }
.dwp-badge-bob { animation: dwp-badge-bob 2.2s ease-in-out infinite; transform-origin: center; }
.dwp-whale[data-hovered="true"] .dwp-badge-idle, .dwp-whale[data-focused="true"] .dwp-badge-idle { opacity: 0; }
.dwp-spark-pop { animation: dwp-spark-pop 280ms cubic-bezier(0.22, 1, 0.36, 1) forwards; transform-origin: center; }
.dwp-bubble-rise { animation: dwp-bubble-rise 320ms ease-out forwards; }
.dwp-pet-heart-main { animation: dwp-heart-float 680ms cubic-bezier(0.22, 1, 0.36, 1) forwards; transform-origin: center; }
.dwp-pet-heart-sub { animation: dwp-heart-float-sub 640ms cubic-bezier(0.22, 1, 0.36, 1) 60ms forwards; opacity: 0; transform-origin: center; }
.dwp-pat-splash { animation: dwp-pat-splash 460ms cubic-bezier(0.18, 0.9, 0.3, 1) forwards; transform-origin: 39px 14px; }
.dwp-pat-drop-l { animation: dwp-pat-drop-l 540ms cubic-bezier(0.22, 1, 0.36, 1) forwards; transform-origin: center; }
.dwp-pat-drop-r { animation: dwp-pat-drop-r 540ms cubic-bezier(0.22, 1, 0.36, 1) 35ms forwards; opacity: 0; transform-origin: center; }
.dwp-exit-heart-l { animation: dwp-exit-heart-l 430ms cubic-bezier(0.22, 1, 0.36, 1) forwards; transform-origin: center; }
.dwp-exit-heart-r { animation: dwp-exit-heart-r 430ms cubic-bezier(0.22, 1, 0.36, 1) 60ms forwards; opacity: 0; transform-origin: center; }

.dwp-dismiss {
  position: absolute; top: calc(-2px - var(--dwp-head-rise, 0px)); right: calc(-4px - var(--dwp-side-expand, 0px)); width: 20px; height: 20px; padding: 0; border-radius: 999px;
  border: 1px solid var(--dwp-border); background: var(--dwp-bg); color: var(--dwp-sub);
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  opacity: 0; transform: scale(0.84); pointer-events: none; box-shadow: 0 2px 6px rgba(15, 23, 42, 0.12);
  transition: opacity 150ms ease, transform 150ms ease, color 140ms ease, background-color 140ms ease;
}
.dwp-whale[data-facing="right"] .dwp-dismiss { right: auto; left: calc(-4px - var(--dwp-side-expand, 0px)); }
@media (hover: hover) {
  .dwp-whale[data-phase="floating"]:hover .dwp-dismiss,
  .dwp-whale[data-phase="emerging"]:hover .dwp-dismiss { opacity: 1; transform: scale(1); pointer-events: auto; }
  .dwp-dismiss:hover { color: var(--dwp-text); background: var(--dsw-alias-interactive-bg-hover, rgba(15, 23, 42, 0.06)); }
}
.dwp-dismiss:focus-visible { opacity: 1; transform: scale(1); pointer-events: auto; outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dwp-brand)); outline-offset: 2px; }
.dwp-whale[data-dragging="true"] .dwp-dismiss,
.dwp-whale[data-coasting="true"] .dwp-dismiss,
.dwp-whale[data-swimming="true"] .dwp-dismiss { opacity: 0 !important; pointer-events: none !important; }

.dwp-peek {
  position: absolute; left: 50%; bottom: calc(100% + 12px + var(--dwp-head-rise, 0px));
  transform: translateX(calc(-50% + var(--dwp-peek-shift, 0px))) translateY(4px) scale(0.96);
  min-width: 168px; max-width: 256px; padding: 8px 11px; border-radius: 13px;
  border: 1px solid var(--dwp-border); background: var(--dwp-bg); color: var(--dwp-text);
  box-shadow: var(--dwp-shadow); pointer-events: none; opacity: 0; z-index: 4;
  transition: opacity 200ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dwp-peek[data-below="true"] { bottom: auto; top: calc(100% + 10px + var(--dwp-foot-drop, 0px)); transform: translateX(calc(-50% + var(--dwp-peek-shift, 0px))) translateY(-4px) scale(0.96); }
.dwp-whale[data-hovered="true"] .dwp-peek, .dwp-whale[data-focused="true"] .dwp-peek { opacity: 1; transform: translateX(calc(-50% + var(--dwp-peek-shift, 0px))) translateY(0) scale(1); }
.dwp-whale[data-phase="active"] .dwp-peek, .dwp-whale[data-phase="diving"] .dwp-peek, .dwp-whale[data-phase^="feedback-"] .dwp-peek, .dwp-whale[data-dragging="true"] .dwp-peek, .dwp-whale[data-coasting="true"] .dwp-peek, .dwp-whale[data-swimming="true"] .dwp-peek { opacity: 0 !important; }
.dwp-peek-dots { position: absolute; left: calc(50% - var(--dwp-peek-shift, 0px)); bottom: -11px; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 2.5px; pointer-events: none; }
.dwp-peek[data-below="true"] .dwp-peek-dots { bottom: auto; top: -11px; flex-direction: column-reverse; }
.dwp-peek-dot-lg, .dwp-peek-dot-sm { border-radius: 50%; background: var(--dwp-bg); border: 1px solid var(--dwp-border); box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08); }
.dwp-peek-dot-lg { width: 6.5px; height: 6.5px; }
.dwp-peek-dot-sm { width: 4px; height: 4px; }
.dwp-peek-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dwp-peek-kind { flex: 0 0 auto; font-size: 11px; line-height: 16px; font-weight: 600; padding: 0 6px; border-radius: 999px; background: rgba(217, 136, 43, 0.14); color: #c77718; }
.dwp-peek-kind[data-tone="brand"] { background: color-mix(in srgb, var(--dwp-brand) 12%, transparent); color: var(--dwp-brand); }
.dwp-peek-title { flex: 1 1 auto; min-width: 0; font-size: 12.5px; line-height: 17px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dwp-peek-sub { margin-top: 2px; font-size: 11.5px; line-height: 16px; color: var(--dwp-sub); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.dwp-visitor-tip {
  position: absolute; left: 50%; bottom: calc(100% + 10px + var(--dwp-head-rise, 0px));
  transform: translateX(calc(-50% + var(--dwp-peek-shift, 0px))) translateY(4px) scale(0.96);
  width: max-content; max-width: 280px; padding: 5px 10px; border-radius: 999px;
  border: 1px solid var(--dwp-border); background: var(--dwp-bg); color: var(--dwp-sub);
  font-size: 11.5px; line-height: 16px; white-space: nowrap;
  box-shadow: var(--dwp-shadow); pointer-events: none; opacity: 0; z-index: 4;
  transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.dwp-visitor-tip[data-below="true"] { bottom: auto; top: calc(100% + 10px + var(--dwp-foot-drop, 0px)); transform: translateX(calc(-50% + var(--dwp-peek-shift, 0px))) translateY(-4px) scale(0.96); }
.dwp-whale[data-idle-hint="true"] .dwp-visitor-tip { opacity: 1; transform: translateX(calc(-50% + var(--dwp-peek-shift, 0px))) translateY(0) scale(1); }
.dwp-whale[data-phase="diving"] .dwp-visitor-tip, .dwp-whale[data-phase^="feedback-"] .dwp-visitor-tip, .dwp-whale[data-dragging="true"] .dwp-visitor-tip, .dwp-whale[data-coasting="true"] .dwp-visitor-tip, .dwp-whale[data-swimming="true"] .dwp-visitor-tip { opacity: 0 !important; }

.dwp-buoy {
  position: fixed; transform: translate(-50%, -50%); pointer-events: auto; -webkit-app-region: no-drag;
  display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--dwp-brand) 36%, var(--dwp-border));
  background: color-mix(in srgb, var(--dwp-bg) 94%, var(--dwp-brand) 6%); color: var(--dwp-text);
  font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; box-shadow: var(--dwp-shadow); cursor: pointer;
  transition: transform 160ms ease, background-color 150ms ease;
}
.dwp-buoy-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dwp-brand); }
@media (hover: hover) {
  .dwp-buoy:hover { transform: translate(-50%, -50%) translateY(-1.5px); background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--dwp-bg) 88%, var(--dwp-brand) 12%)); }
}
.dwp-buoy:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dwp-brand)); outline-offset: 2px; }

@keyframes dwp-emerge { 0% { transform: translateY(44px) scale(0.84, 1.18); opacity: 0; } 45% { transform: translateY(-6px) scale(1.06, 0.93); opacity: 1; } 74% { transform: translateY(2px) scale(0.97, 1.03); opacity: 1; } 100% { transform: translateY(0) scale(1); opacity: 1; } }
@keyframes dwp-float { 0%, 100% { transform: translateY(0) rotate(0deg); } 50% { transform: translateY(-3px) rotate(-1.2deg); } }
@keyframes dwp-float-happy { 0%, 100% { transform: translateY(0) rotate(-0.8deg); } 50% { transform: translateY(-4.5px) rotate(1.6deg); } }
@keyframes dwp-tap { 0% { transform: scale(1); } 38% { transform: translateY(4px) scale(1.13, 0.85); } 76% { transform: translateY(-2px) scale(0.96, 1.05); } 100% { transform: scale(1); } }
@keyframes dwp-pet-squish-a { 0% { transform: translateY(0) rotate(0deg) scale(1); } 30% { transform: translateY(3.5px) rotate(-5.5deg) scale(1.09, 0.90); } 65% { transform: translateY(-2px) rotate(3deg) scale(0.98, 1.03); } 100% { transform: translateY(0) rotate(0deg) scale(1); } }
@keyframes dwp-pet-squish-b { 0% { transform: translateY(0) rotate(0deg) scale(1); } 30% { transform: translateY(3.5px) rotate(5.5deg) scale(1.09, 0.90); } 65% { transform: translateY(-2px) rotate(-3deg) scale(0.98, 1.03); } 100% { transform: translateY(0) rotate(0deg) scale(1); } }
@keyframes dwp-pat-bounce-a { 0% { transform: translateY(0) rotate(0deg) scale(1); } 18% { transform: translateY(7px) rotate(-3deg) scale(1.20, 0.78); } 48% { transform: translateY(-11px) rotate(6deg) scale(0.91, 1.13); } 72% { transform: translateY(2px) rotate(-3deg) scale(1.06, 0.94); } 88% { transform: translateY(-4px) rotate(1.5deg) scale(0.98, 1.03); } 100% { transform: translateY(0) rotate(0deg) scale(1); } }
@keyframes dwp-pat-bounce-b { 0% { transform: translateY(0) rotate(0deg) scale(1); } 18% { transform: translateY(7px) rotate(3deg) scale(1.20, 0.78); } 48% { transform: translateY(-11px) rotate(-6deg) scale(0.91, 1.13); } 72% { transform: translateY(2px) rotate(3deg) scale(1.06, 0.94); } 88% { transform: translateY(-4px) rotate(-1.5deg) scale(0.98, 1.03); } 100% { transform: translateY(0) rotate(0deg) scale(1); } }
@keyframes dwp-happy { 0% { transform: translateY(0) scale(1); } 42% { transform: translateY(-8px) scale(0.95, 1.08); } 100% { transform: translateY(-3px) scale(1.03, 0.97); } }
@keyframes dwp-happy-exit { 0% { transform: translateY(0) rotate(0deg) scale(1); } 26% { transform: translateY(-11px) rotate(-5.5deg) scale(0.93, 1.11); } 52% { transform: translateY(-2px) rotate(4.5deg) scale(1.07, 0.93); } 78% { transform: translateY(-9px) rotate(-3deg) scale(0.96, 1.06); } 100% { transform: translateY(-4px) rotate(0deg) scale(1.03, 0.97); } }
@keyframes dwp-reject { 0% { transform: translateX(0) scale(1); } 30% { transform: translateX(-3px) scale(1.06, 0.95); } 68% { transform: translateX(3px) scale(1.04, 0.97); } 100% { transform: translateX(0) scale(1); } }
@keyframes dwp-dive { 0% { transform: translateY(0) scale(1); opacity: 1; } 25% { transform: translateY(-4px) scale(1.05, 0.94); opacity: 1; } 100% { transform: translateY(48px) scale(0.82, 1.15); opacity: 0; } }
@keyframes dwp-happy-dive { 0% { transform: translateY(-4px) rotate(0deg) scale(1.03, 0.97); opacity: 1; } 28% { transform: translateY(-10px) rotate(6deg) scale(0.96, 1.06); opacity: 1; } 100% { transform: translateY(48px) rotate(-4deg) scale(0.82, 1.16); opacity: 0; } }
@keyframes dwp-ring-expand { from { transform: scale(0.32); opacity: 0.72; } to { transform: scale(1.18); opacity: 0; } }
@keyframes dwp-ring-hover { from { transform: scale(0.55); opacity: 0.48; } to { transform: scale(1.06); opacity: 0; } }
@keyframes dwp-ring-tap { from { transform: scale(0.38); opacity: 0.78; } to { transform: scale(1.12); opacity: 0; } }
@keyframes dwp-ring-pet { from { transform: scale(0.4); opacity: 0.76; } to { transform: scale(1.22); opacity: 0; } }
@keyframes dwp-ring-pat { from { transform: scale(0.32); opacity: 0.86; } to { transform: scale(1.36); opacity: 0; } }
@keyframes dwp-ring-dive { from { transform: scale(0.34); opacity: 0.68; } to { transform: scale(1.34); opacity: 0; } }
@keyframes dwp-ring-wake { from { transform: scale(0.42); opacity: 0.42; } to { transform: scale(1.15); opacity: 0; } }
@keyframes dwp-ring-iz { 0% { transform: scale(0.34); opacity: 0.82; } 55% { opacity: 0.48; } 100% { transform: scale(1.42); opacity: 0; } }
@keyframes dwp-drop-l { 0% { transform: translate(0, 0) scale(0.7); opacity: 0.85; } 45% { transform: translate(-8px, -11px) scale(1); opacity: 0.85; } 100% { transform: translate(-15px, 6px) scale(0.4); opacity: 0; } }
@keyframes dwp-drop-r { 0% { transform: translate(0, 0) scale(0.7); opacity: 0.85; } 45% { transform: translate(8px, -12px) scale(1); opacity: 0.85; } 100% { transform: translate(15px, 6px) scale(0.4); opacity: 0; } }
@keyframes dwp-drop-c { 0% { transform: translate(0, 0) scale(0.7); opacity: 0.8; } 50% { transform: translate(0, -14px) scale(1); opacity: 0.8; } 100% { transform: translate(2px, 5px) scale(0.35); opacity: 0; } }
@keyframes dwp-iz-star { 0% { transform: translateY(6px) scale(0.4); opacity: 0; } 35% { transform: translateY(-4px) scale(1) rotate(20deg); opacity: 0.92; } 100% { transform: translateY(-14px) scale(0.55) rotate(45deg); opacity: 0; } }
@keyframes dwp-happy-heart-l { 0% { transform: translate(4px, 6px) scale(0.45) rotate(-10deg); opacity: 0; } 30% { transform: translate(-4px, -6px) scale(1.05) rotate(-14deg); opacity: 0.95; } 100% { transform: translate(-10px, -22px) scale(0.68) rotate(-6deg); opacity: 0; } }
@keyframes dwp-happy-heart-r { 0% { transform: translate(-4px, 6px) scale(0.4) rotate(10deg); opacity: 0; } 34% { transform: translate(4px, -7px) scale(1) rotate(14deg); opacity: 0.92; } 100% { transform: translate(10px, -21px) scale(0.62) rotate(6deg); opacity: 0; } }
@keyframes dwp-heart-float { 0% { transform: translateY(6px) scale(0.45) rotate(-8deg); opacity: 0; } 28% { transform: translateY(-3px) scale(1.12) rotate(6deg); opacity: 1; } 68% { transform: translateY(-11px) scale(1) rotate(-4deg); opacity: 0.95; } 100% { transform: translateY(-18px) scale(0.72) rotate(4deg); opacity: 0; } }
@keyframes dwp-heart-float-sub { 0% { transform: translateY(5px) scale(0.4) rotate(10deg); opacity: 0; } 32% { transform: translateY(-4px) scale(1.05) rotate(-8deg); opacity: 0.95; } 100% { transform: translateY(-16px) scale(0.65) rotate(6deg); opacity: 0; } }
@keyframes dwp-pat-splash { 0% { transform: translateY(6px) scale(0.45); opacity: 0; } 34% { transform: translateY(-4px) scale(1.14); opacity: 1; } 100% { transform: translateY(-11px) scale(1.22); opacity: 0; } }
@keyframes dwp-pat-drop-l { 0% { transform: translate(6px, 8px) scale(0.5); opacity: 0; } 32% { transform: translate(-4px, -6px) scale(1.08); opacity: 0.95; } 100% { transform: translate(-13px, 4px) scale(0.55); opacity: 0; } }
@keyframes dwp-pat-drop-r { 0% { transform: translate(-6px, 8px) scale(0.5); opacity: 0; } 32% { transform: translate(4px, -7px) scale(1.08); opacity: 0.95; } 100% { transform: translate(13px, 4px) scale(0.55); opacity: 0; } }
@keyframes dwp-exit-heart-l { 0% { transform: translate(4px, 6px) scale(0.45); opacity: 0; } 40% { transform: translate(-3px, -5px) scale(1.12) rotate(-10deg); opacity: 1; } 100% { transform: translate(-7px, -13px) scale(0.92) rotate(-6deg); opacity: 0.92; } }
@keyframes dwp-exit-heart-r { 0% { transform: translate(-4px, 6px) scale(0.4); opacity: 0; } 45% { transform: translate(3px, -6px) scale(1.06) rotate(10deg); opacity: 1; } 100% { transform: translate(7px, -12px) scale(0.88) rotate(8deg); opacity: 0.9; } }
@keyframes dwp-badge-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2.5px); } }
@keyframes dwp-spark-pop { 0% { transform: scale(0.5); opacity: 0; } 55% { transform: scale(1.12); opacity: 1; } 100% { transform: scale(1); opacity: 0.95; } }
@keyframes dwp-bubble-rise { 0% { transform: translateY(4px) scale(0.6); opacity: 0; } 60% { transform: translateY(-3px) scale(1); opacity: 0.95; } 100% { transform: translateY(-9px) scale(1.06); opacity: 0; } }

@keyframes dwp-portal-open { 0% { transform: scale(0.25); opacity: 0; } 55% { transform: scale(1.06); opacity: 1; } 100% { transform: scale(1); opacity: 1; } }
@keyframes dwp-portal-close { 0% { transform: scale(1); opacity: 1; } 60% { transform: scale(0.88); opacity: 0.72; } 100% { transform: scale(0.28); opacity: 0; } }
@keyframes dwp-breathe-ring { 0%, 100% { transform: scale(0.96); opacity: 0.52; } 50% { transform: scale(1.06); opacity: 0.92; } }

@media (prefers-reduced-motion: reduce) {
  .dwp-whale, .dwp-btn, .dwp-hover-layer, .dwp-sprite, .dwp-peek, .dwp-visitor-tip, .dwp-buoy, .dwp-active-halo, .dwp-water-back, .dwp-water-front { transition-duration: 140ms !important; }
  .dwp-hover-layer { transition-timing-function: ease !important; }
  .dwp-flip { transition: none !important; }
  .dwp-whale[data-phase="floating"] .dwp-body, .dwp-whale[data-phase="floating"] .dwp-breathe-ring, .dwp-badge-bob, .dwp-drop,
  .dwp-shore[data-phase="floating"] .dwp-shore-body, .dwp-shore-body[data-react] { animation: none !important; }
  .dwp-sub-refract { filter: blur(0.65px) saturate(1.12); }
  .dwp-whale[data-phase="emerging"] .dwp-body,
  .dwp-shore[data-phase="emerging"] .dwp-shore-body { animation: dwp-reduced-in 140ms ease-out forwards !important; }
  .dwp-whale[data-phase="feedback-petted"] .dwp-body { animation: none !important; transform: translateY(-2px); }
  .dwp-whale[data-phase="diving"] .dwp-body,
  .dwp-whale[data-phase="diving"][data-petted-exit="true"] .dwp-body,
  .dwp-shore[data-phase="diving"] .dwp-shore-body { animation: dwp-reduced-out 140ms ease-out forwards !important; }
  .dwp-tap-layer[data-react] { animation: none !important; }
  .dwp-eye-patch { opacity: 0 !important; }
  .dwp-ring, .dwp-shore-ring { animation-duration: 240ms !important; }
  .dwp-shore-bubble-slot, .dwp-shore-bubble { animation: none !important; transition-duration: 120ms !important; }
  .dwp-shore-bubble[data-popping="true"] { opacity: 0; }
  .dwp-shore-bubble[data-popping="true"]::after { animation: none !important; }
}
@keyframes dwp-reduced-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
@keyframes dwp-reduced-out { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(6px); } }

/* Composer-shore quick-phrases companion whale & airy thought-bubbles */
.dwp-shore {
  position: fixed; width: 52px; height: 48px; margin: -24px 0 0 -26px;
  pointer-events: auto; user-select: none; -webkit-user-select: none; -webkit-app-region: no-drag; z-index: 4;
}
.dwp-shore[data-phase="diving"] { pointer-events: none; }

.dwp-shore-ripple { position: absolute; left: 50%; top: 34px; width: 0; height: 0; pointer-events: none; }
.dwp-shore-ring {
  position: absolute; left: 0; top: 0; width: 74px; height: 22px; margin: -11px 0 0 -37px;
  border-radius: 50%; border: 1.4px solid var(--dwp-water); box-sizing: border-box;
  opacity: 0; transform: scale(0.35);
}
.dwp-shore-ripple[data-kind="emerge"] .dwp-shore-ring { animation: dwp-ring-expand 480ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-shore-ripple[data-kind="tap"] .dwp-shore-ring { border-color: var(--dwp-brand); animation: dwp-ring-tap 340ms cubic-bezier(0.18, 0.9, 0.3, 1) forwards; }
.dwp-shore-ripple[data-kind="dive"] .dwp-shore-ring { animation: dwp-ring-dive 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }

.dwp-shore-avatar {
  position: relative; display: block; width: 52px; height: 48px; padding: 0; margin: 0;
  border: 0; background: transparent; cursor: pointer; outline: none; overflow: visible;
}
.dwp-shore-avatar:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dwp-brand)); outline-offset: 3px; border-radius: 14px; }

.dwp-shore-water-back, .dwp-shore-water-front {
  position: absolute; left: -8px; top: 24px; width: 68px; height: 28px; pointer-events: none; overflow: visible;
  transform-origin: 34px 14px;
}
.dwp-shore-water-back { z-index: 1; }
.dwp-shore-water-front { z-index: 4; }
.dwp-shore[data-phase="emerging"] .dwp-shore-water-back,
.dwp-shore[data-phase="emerging"] .dwp-shore-water-front { animation: dwp-portal-open 320ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-shore[data-phase="diving"] .dwp-shore-water-back,
.dwp-shore[data-phase="diving"] .dwp-shore-water-front { animation: dwp-portal-close 440ms ease-in forwards; }

.dwp-shore-clip {
  position: relative; z-index: 3; width: 52px; height: 48px; overflow: visible;
  clip-path: path("M -18 -20 H 70 V 37 Q 26 43 -18 37 Z");
}
.dwp-shore-body { position: relative; width: 52px; height: 48px; transform-origin: 26px 39px; will-change: transform, opacity; }
.dwp-shore[data-phase="emerging"] .dwp-shore-body { animation: dwp-shore-emerge 340ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.dwp-shore[data-phase="floating"] .dwp-shore-body { animation: dwp-float 3.4s ease-in-out infinite; }
.dwp-shore[data-phase="diving"] .dwp-shore-body { animation: dwp-shore-dive 450ms cubic-bezier(0.55, 0.06, 0.68, 0.19) forwards; }
.dwp-shore-body[data-react="a"] { animation: dwp-pet-squish-a 320ms cubic-bezier(0.22, 1, 0.36, 1) !important; }
.dwp-shore-body[data-react="b"] { animation: dwp-pet-squish-b 320ms cubic-bezier(0.22, 1, 0.36, 1) !important; }

.dwp-shore-sprite-box { width: 48px; height: 48px; margin: 0 auto; transform: translateY(2px); transition: transform 200ms cubic-bezier(0.22, 1.24, 0.36, 1); }
.dwp-shore-sprite { display: block; width: 48px; height: 48px; margin: 0 auto; object-fit: contain; pointer-events: none; -webkit-user-drag: none; filter: drop-shadow(0 2px 5px rgba(15, 23, 42, 0.16)); transform: translateY(2px); transition: transform 200ms cubic-bezier(0.22, 1.24, 0.36, 1); }
.dwp-shore-sprite-box > .dwp-shore-sprite { transform: none; }
.dwp-shore-sprite-custom { width: 44px; height: 44px; border-radius: 10px; }
@media (hover: hover) {
  .dwp-shore[data-phase="floating"]:hover .dwp-shore-sprite-box,
  .dwp-shore[data-phase="floating"]:hover .dwp-shore-body > .dwp-shore-sprite { transform: translateY(-1.5px) scale(1.04); }
}

.dwp-shore-dots {
  position: absolute; right: calc(100% - 2px); bottom: 26px;
  display: flex; align-items: center; gap: 3px; pointer-events: none;
  transition: opacity 180ms ease;
}
.dwp-shore[data-phase="diving"] .dwp-shore-dots { opacity: 0; }
.dwp-shore-dot-lg, .dwp-shore-dot-sm {
  border-radius: 50%; corner-shape: round; background: var(--dwp-bg); border: 1px solid var(--dwp-border);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}
.dwp-shore-dot-lg { width: 6px; height: 6px; }
.dwp-shore-dot-sm { width: 3.8px; height: 3.8px; }

.dwp-shore-bubbles {
  position: absolute; right: calc(100% + 10px); bottom: 18px; padding: 6px 4px 10px 6px;
  display: flex; align-items: flex-end; gap: 8px; width: max-content; pointer-events: auto;
}
.dwp-shore-bubble-slot {
  display: inline-flex;
  transform: translateY(var(--dwp-arch, 0px));
  animation: dwp-shore-bubble-in 300ms cubic-bezier(0.34, 1.48, 0.64, 1) var(--dwp-stagger, 0ms) both;
}
.dwp-shore-bubble {
  position: relative; display: inline-flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; padding: 0; border-radius: 50%; corner-shape: round; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--dwp-water) 34%, var(--dwp-border));
  background: radial-gradient(circle at 30% 24%,
    rgba(255, 255, 255, 0.76) 0%,
    color-mix(in srgb, var(--dwp-bg) 92%, var(--dwp-water) 8%) 56%,
    color-mix(in srgb, var(--dwp-bg) 84%, var(--dwp-brand) 16%) 100%);
  color: color-mix(in srgb, var(--dwp-text) 82%, var(--dwp-brand) 18%);
  box-shadow: 0 5px 15px rgba(15, 23, 42, 0.11), 0 1px 3px rgba(15, 23, 42, 0.07), inset 0 1px 1px rgba(255, 255, 255, 0.75);
  animation: dwp-shore-bob var(--dwp-bob-dur, 3.4s) ease-in-out var(--dwp-bob-delay, 0s) infinite;
  transition: transform 180ms cubic-bezier(0.22, 1.24, 0.36, 1), border-color 160ms ease, color 160ms ease, box-shadow 180ms ease;
}
body[data-ds-dark-theme] .dwp-shore-bubble {
  background: radial-gradient(circle at 30% 24%,
    rgba(186, 230, 253, 0.22) 0%,
    color-mix(in srgb, var(--dwp-bg) 88%, var(--dwp-water) 12%) 58%,
    color-mix(in srgb, var(--dwp-bg) 80%, var(--dwp-brand) 20%) 100%);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.34), inset 0 1px 1px rgba(255, 255, 255, 0.18);
}
.dwp-shore-bubble::after {
  content: ""; position: absolute; inset: -3px; border-radius: 50%; corner-shape: round; pointer-events: none;
  border: 1.5px solid var(--dwp-water); opacity: 0; transform: scale(0.82);
}
.dwp-shore-bubble:disabled:not([data-popping="true"]) { opacity: 0.42; cursor: default; }
@media (hover: hover) {
  .dwp-shore-bubble:not(:disabled):hover {
    animation-play-state: paused;
    transform: translateY(-2.5px) scale(1.11);
    color: var(--dwp-brand);
    border-color: color-mix(in srgb, var(--dwp-brand) 52%, var(--dwp-border));
    box-shadow: 0 8px 18px color-mix(in srgb, var(--dwp-brand) 22%, rgba(15, 23, 42, 0.14)), inset 0 1px 1px rgba(255, 255, 255, 0.85);
  }
}
.dwp-shore-bubble:not(:disabled):active { transform: scale(0.93); }
.dwp-shore-bubble:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dwp-brand)); outline-offset: 2px; }
.dwp-shore-bubble[data-popping="true"] { pointer-events: none; animation: dwp-shore-pop 225ms cubic-bezier(0.22, 1, 0.36, 1) forwards !important; }
.dwp-shore-bubble[data-popping="true"]::after { animation: dwp-shore-pop-ring 225ms ease-out forwards; }

@keyframes dwp-shore-emerge { 0% { transform: translateY(30px) scale(0.84, 1.15); opacity: 0; } 52% { transform: translateY(-4px) scale(1.05, 0.94); opacity: 1; } 100% { transform: translateY(0) scale(1); opacity: 1; } }
@keyframes dwp-shore-dive { 0% { transform: translateY(0) scale(1); opacity: 1; } 28% { transform: translateY(-3px) scale(1.04, 0.95); opacity: 1; } 100% { transform: translateY(32px) scale(0.84, 1.12); opacity: 0; } }
@keyframes dwp-shore-bubble-in { from { opacity: 0; transform: translate(12px, 12px) scale(0.32); } to { opacity: 1; transform: translate(0, var(--dwp-arch, 0px)) scale(1); } }
@keyframes dwp-shore-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2.4px); } }
@keyframes dwp-shore-pop { 0% { transform: scale(1); opacity: 1; } 42% { transform: scale(1.28); opacity: 0.9; } 100% { transform: scale(0.5); opacity: 0; } }
@keyframes dwp-shore-pop-ring { 0% { transform: scale(0.84); opacity: 0.72; } 100% { transform: scale(1.78); opacity: 0; } }
@media (pointer: coarse) { .dwp-shore-bubble { width: 36px; height: 36px; } }
`

const UNLIMITED_TAB = '[data-knobs-scope="@miorin/dsh-whale-post"] [data-dsh-whale-max] [role="tab"][id$="-unlimited"]'

export const SETTINGS_EXTRA_STYLES = `
[data-knobs-scope="@miorin/dsh-whale-post"] .dwp-inline-controls { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
[data-knobs-scope="@miorin/dsh-whale-post"] .dwp-custom-strip { margin-top: 8px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
[data-knobs-scope="@miorin/dsh-whale-post"] .dwp-custom-thumb { width: 28px; height: 28px; border-radius: 7px; object-fit: contain; border: 0.5px solid var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.14)); background: var(--dsw-alias-bg-layer-2, rgba(15, 23, 42, 0.04)); padding: 2px; box-sizing: border-box; flex: 0 0 auto; }
[data-knobs-scope="@miorin/dsh-whale-post"] .dwp-custom-meta { font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-secondary, #475569); }
[data-dsh-aggregate-member] [data-knobs-scope="@miorin/dsh-whale-post"] .dwp-custom-strip { margin-top: 5px; }
[data-dsh-aggregate-member] [data-knobs-scope="@miorin/dsh-whale-post"] .dwp-custom-meta { font-size: 11.5px; }
${UNLIMITED_TAB}::after {
  content: var(--dwp-unlimited-tip); position: absolute; right: 0; bottom: calc(100% + 8px);
  box-sizing: border-box; width: max-content; max-width: min(240px, calc(100vw - 24px));
  padding: 3px 7px; border-radius: var(--dsw-radius-sm, 6px);
  background: var(--dsw-alias-tooltip-bg, #1f2937); color: var(--dsw-alias-tooltip-label, #f8fafc);
  font-size: 13px; line-height: 20px; font-weight: 400; text-align: start; white-space: normal;
  pointer-events: none; visibility: hidden; opacity: 0; transition: opacity 150ms ease;
}
@media (hover: hover) {
  ${UNLIMITED_TAB}:hover { z-index: 2; }
  ${UNLIMITED_TAB}:hover::after { visibility: visible; opacity: 1; }
}
${UNLIMITED_TAB}:focus-visible { z-index: 2; }
${UNLIMITED_TAB}:focus-visible::after { visibility: visible; opacity: 1; }
@media (prefers-reduced-motion: reduce) {
  ${UNLIMITED_TAB}::after { transition: none; }
}
`
