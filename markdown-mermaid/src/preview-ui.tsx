import React from 'react';

// Each action has a localized name on its button. The line art is decorative.
const paths = {
  source: 'M7 6 1.5 12 7 18 M17 6l5.5 6-5.5 6 M14 3l-4 18',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6',
  back: 'M9 5 2 12l7 7M3 12h18',
  close: 'M5 5l14 14M19 5 5 19',
  minus: 'M4 12h16',
  plus: 'M4 12h16M12 4v16',
  chevron: 'M5 9l7 7 7-7',
  check: 'm4 12 5 5L20 6',
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 14 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

// Keep the code card, its actions, and the lightbox independent of Markdown
// typography. Only the host owns the appearance of the source block.
export const css = `
.local-mm-diagram {
  position: relative;
  min-width: 0;
  margin: 16px 0;
  color: var(--dsw-alias-label-primary);
  font: inherit;
}
.local-mm-diagram:not(:last-child) { margin-bottom: 11px; }
.local-mm-diagram[data-view="preview"] {
  background: var(--dsw-alias-bg-layer-1);
  border-radius: 14px;
}
.local-mm-measure {
  position: absolute;
  visibility: hidden;
  font-family: var(--dsw-font-family, sans-serif);
  pointer-events: none;
  inset-inline-start: 0;
  top: 0;
  width: 100%;
  overflow: hidden;
}
.local-mm-header, .local-mm-actions, .local-mm-zoom-tools {
  display: flex;
  align-items: center;
}
.local-mm-header {
  justify-content: space-between;
  gap: 12px;
  padding: 10px 18px 8px 22px;
  font-size: 11px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.local-mm-language { font-family: ui-monospace, monospace; }
.local-mm-actions { gap: 4px; }
.local-mm-diagram[data-view="source"] .local-mm-header { padding: 0; }
.local-mm-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  gap: 4px;
  width: 24px;
  height: 24px;
  box-sizing: border-box;
  padding: 0;
  border: 0;
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  color: inherit;
  background: transparent;
  cursor: pointer;
}
.local-mm-button > svg { display: block; flex: none; }
.local-mm-button:disabled { opacity: .4; cursor: default; }
.local-mm-button[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); }
.local-mm-back { width: auto; height: auto; min-height: 28px; padding: 0 8px; }
.local-mm-image-button {
  display: block;
  box-sizing: border-box;
  width: 100%;
  padding: 6px 22px 20px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: zoom-in;
}
.local-mm-diagram .local-mm-image-button img {
  display: block;
  width: auto;
  max-width: 100%;
  height: auto;
  max-height: 65dvh;
  object-fit: contain;
  margin: auto;
}
.local-mm-note { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.local-mm-note[role="alert"] { color: var(--dsw-alias-state-error-primary); }
.local-mm-diagnostic { margin-top: 4px; max-height: 10em; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }

/* The native dialog is in the top layer, but owned by the fence. Its clear
   stage keeps the window caption and the floating controls out of the image. */
.local-mm-zoom-dialog {
  position: fixed;
  inset: var(--dsh-frame-overlay-top, 20px) 0 0;
  width: 100%;
  height: calc(100dvh - var(--dsh-frame-overlay-top, 20px));
  max-width: none;
  max-height: none;
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  overflow: hidden;
}
.local-mm-zoom-dialog, .local-mm-zoom-dialog * { -webkit-app-region: no-drag; }
.local-mm-zoom-dialog::backdrop {
  background: color-mix(in srgb, var(--dsw-alias-bg-overlay) 78%, transparent);
  backdrop-filter: blur(8px);
}
.local-mm-zoom-viewport {
  position: absolute;
  inset: 40px 24px 54px;
  overflow: auto;
  overscroll-behavior: contain;
}
.local-mm-zoom-surface { min-width: 100%; min-height: 100%; display: flex; }
.local-mm-diagram .local-mm-zoom-image {
  display: block;
  flex: none;
  max-width: none;
  max-height: none;
  object-fit: contain;
  margin: auto;
  background: var(--dsw-alias-bg-layer-1);
  user-select: none;
}
.local-mm-zoom-close, .local-mm-zoom-tools, .local-mm-zoom-options {
  position: absolute;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 0 0 1px var(--dsw-alias-border-l1), 0 4px 18px color-mix(in srgb, currentColor 9%, transparent);
}
.local-mm-zoom-close { top: 0; right: 20px; width: 36px; height: 36px; border-radius: 50%; }
.local-mm-zoom-tools {
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  gap: 2px;
  padding: 4px 6px;
  border-radius: 12px;
}
.local-mm-zoom-tools .local-mm-button { width: 28px; height: 28px; }
.local-mm-zoom-tools .local-mm-zoom-percent {
  width: auto;
  min-width: 62px;
  padding: 0 6px;
  font-variant-numeric: tabular-nums;
}
.local-mm-zoom-options {
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: calc(100vw - 24px);
  max-height: calc(100dvh - 110px);
  overflow: auto;
  border-radius: 10px;
  padding: 4px;
}
.local-mm-zoom-options .local-mm-button {
  width: 100%;
  height: auto;
  min-height: 30px;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 10px;
}
.local-mm-button:focus-visible, .local-mm-image-button:focus-visible, .local-mm-zoom-viewport:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, currentColor);
  outline-offset: 2px;
}
.local-mm-zoom-close:focus-visible, .local-mm-zoom-options .local-mm-button:focus-visible { outline-offset: -2px; }
@media (hover: hover) {
  .local-mm-button:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
  .local-mm-button[data-tip]:hover:not(:disabled)::after { display: block; }
}
.local-mm-button[data-tip]::after {
  display: none;
  position: absolute;
  z-index: 1;
  bottom: calc(100% + 6px);
  right: 0;
  width: max-content;
  max-width: min(180px, 50vw);
  padding: 4px 8px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 0 0 1px var(--dsw-alias-border-l1);
  content: attr(data-tip);
  pointer-events: none;
}
.local-mm-button[data-tip]:focus-visible::after { display: block; }
.local-mm-header .local-mm-button::after, .local-mm-zoom-close::after { bottom: auto; top: calc(100% + 6px); }
.local-mm-zoom-tools .local-mm-button::after { right: 50%; transform: translateX(50%); }
@media (max-width: 520px) {
  .local-mm-header { padding-inline: 14px 10px; }
  .local-mm-image-button { padding-inline: 14px; }
  .local-mm-zoom-viewport { inset-inline: 4px; }
  .local-mm-zoom-close { right: 12px; }
}
@media (pointer: coarse) {
  .local-mm-actions .local-mm-button, .local-mm-zoom-tools .local-mm-button { min-width: 36px; min-height: 36px; }
  .local-mm-zoom-viewport { bottom: 64px; }
}
`;
