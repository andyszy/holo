/**
 * What the chrome's pieces share: the dark reading panel, its menu rows, and the
 * margins every control keeps from the edges of the screen.
 */
import type { CSSProperties } from "react";

import { FONT } from "../kit";

/** Every control keeps this far from the screen's edges, and this far from its neighbours. */
export const EDGE = 20;
export const GAP = 10;

export const safe = {
  top: (px: number) => `calc(${px}px + env(safe-area-inset-top, 0px))`,
  right: (px: number) => `calc(${px}px + env(safe-area-inset-right, 0px))`,
  bottom: (px: number) => `calc(${px}px + env(safe-area-inset-bottom, 0px))`,
  left: (px: number) => `calc(${px}px + env(safe-area-inset-left, 0px))`,
};

/** The chrome sits over the world and over the touch pad (z-index 10). */
export const Z_CHROME = 20;
export const Z_PANEL = 30;
export const Z_DIALOG = 40;

/**
 * The two small reading panels that stay over the world (the keys list with
 * the sound sliders, and the account menu) and the Build dialog: a dark tint,
 * no blur, so the text keeps its contrast whatever is behind it.
 */
export const panel: CSSProperties = {
  boxSizing: "border-box",
  padding: "16px 20px",
  borderRadius: 14,
  background: "rgba(10,14,20,0.86)",
  color: "#fff",
  font: `400 14px/1.5 ${FONT}`,
  boxShadow: "0 4px 24px rgba(0,0,0,0.35)",
};

/** A panel opened from the bottom-right row, standing just above it. */
export const cornerPanel: CSSProperties = {
  ...panel,
  position: "fixed",
  right: safe.right(EDGE),
  bottom: safe.bottom(EDGE + 40 + 12),
  zIndex: Z_PANEL,
  maxWidth: `min(300px, calc(100vw - ${2 * EDGE}px))`,
  maxHeight: `calc(100dvh - ${EDGE + 52 + EDGE}px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px))`,
  overflowY: "auto",
};

/**
 * A row of a menu on a panel: full width, no underline, filled on hover (the
 * `card-row` class). The side padding is taken back by the margin, so the row's
 * words line up with the panel's text.
 */
export const menuRow: CSSProperties = {
  display: "block",
  boxSizing: "border-box",
  width: "calc(100% + 16px)",
  margin: "0 -8px",
  padding: "7px 8px",
  border: 0,
  borderRadius: 7,
  background: "none",
  color: "#fff",
  font: `600 14px/1.4 ${FONT}`,
  textAlign: "left",
  textDecoration: "none",
  cursor: "pointer",
};

export const dim: CSSProperties = { color: "rgba(255,255,255,0.72)" };

/**
 * Words over the world with no box: white, with a soft dark shadow to read over
 * sky, sea and sand. The twinkle caption's values (src/world/beings/hookup.ts),
 * copied; the site labels, the first-visit tip and the composer's note use them.
 */
export const caption: CSSProperties = {
  color: "#fff",
  font: `600 15px/1.2 ${FONT}`,
  textShadow: "0 1px 2px rgba(0, 0, 0, 0.6), 0 0 10px rgba(0, 0, 0, 0.35)",
  filter: "drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.55))",
};

/** True while the keyboard belongs to a text field, so single-key shortcuts must leave it alone. */
export function typing(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) return false;
  if (el instanceof HTMLInputElement) return !/^(range|checkbox|radio|button|submit|reset)$/.test(el.type);
  return el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName);
}
