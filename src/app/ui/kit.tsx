/**
 * What every piece of the interface shares: the font, the icon frame, the
 * drawer's two themes and a few ways of writing numbers and times.
 *
 * Two materials (proposals/ui-v1): clear glass for the chrome over the world
 * (the `glass` classes in globals.css) and a solid drawer for anything read
 * for more than a glance (the themes below).
 *
 * Glass suits small things: a round button, a pill, a chip of a few words.
 * Over a large area it looks odd. Anything over the world that carries a
 * sentence, a list or more than one action is a solid card (`panel` in
 * chrome/style.ts, as the notices, the inspector's card and the composer
 * are). A label fixed to a place in the world, or a short note over it, is
 * plain text with a soft shadow, as the captions over twinkles and
 * construction sites and the first-visit tip are.
 *
 * An action looks like a button: on a dark card, the quiet outlined
 * `card-btn` (globals.css), and in a menu, a row that fills on hover. An
 * underline means a link in running text, or a link that leaves Holo.
 */
import type { MouseEvent, ReactNode } from "react";

export const FONT = "var(--holo-font)";
export const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

/** The public repository, where every law and its history can be checked. */
export const REPOSITORY = "https://github.com/andyszy/holo";

export function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

/** A click on chrome must not leave the button focused, or Space would press it again instead of jumping. */
export function unfocus(e: MouseEvent<HTMLElement>) {
  e.currentTarget.blur();
}

/** The drawer's colours. Body text keeps 7:1 against `paper` in both. */
export interface DrawerTheme {
  name: "light" | "dark";
  /** The reading column. */
  paper: string;
  /** The narrow navigation column. */
  side: string;
  ink: string;
  /** Secondary text; 7:1 on paper. */
  muted: string;
  rule: string;
  /** The open row in the navigation, and quiet panels. */
  wash: string;
  /** Links and the one solid button. */
  accent: string;
  onAccent: string;
  warn: string;
}

export const LIGHT: DrawerTheme = {
  name: "light",
  paper: "#fbfaf7",
  side: "#f1efe9",
  ink: "#141a24",
  muted: "#414957",
  rule: "#dedbd2",
  wash: "#e6e3da",
  accent: "#0b4f8a",
  onAccent: "#ffffff",
  warn: "#8a3b0b",
};

export const DARK: DrawerTheme = {
  name: "dark",
  paper: "#10151d",
  side: "#0b0f15",
  ink: "#f1f3f6",
  muted: "#b4bcc9",
  rule: "#273140",
  wash: "#1b2330",
  accent: "#8cc8ff",
  onAccent: "#07131f",
  warn: "#ffb787",
};

/**
 * The drawer follows the world's clock: light from sunrise to sunset, dark
 * after. `phase` is the day's phase (0 midnight, 0.25 sunrise, 0.5 noon, 0.75
 * sunset). Read it when the drawer opens, and keep that theme until it closes.
 */
export function themeFor(phase: number): DrawerTheme {
  return phase >= 0.25 && phase < 0.75 ? LIGHT : DARK;
}

/** Dollars from millionths of a dollar: 8400000 is "$8.40". */
export function usdFromMicros(micros: number): string {
  return usd(micros / 1_000_000);
}

export function usdFromCents(cents: number): string {
  return usd(cents / 100);
}

/** A sum below zero reads "−$3.45", with a true minus sign in front of the dollar sign. */
function usd(dollars: number): string {
  const text = Math.abs(dollars).toFixed(2);
  return dollars < 0 && text !== "0.00" ? "−$" + text : "$" + text;
}

/** "6:02 am" in the reader's own time zone. */
export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toLowerCase();
}

/** "Dec 14, 2026". */
export function shortDate(ms: number | string): string {
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** "6:02 am" today, "yesterday 9:14 pm", or "Dec 12, 9:14 pm". */
export function whenPosted(ms: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  if (day(ms) === day(now)) return clockTime(ms);
  if (day(ms) === day(now - 86_400_000)) return `yesterday ${clockTime(ms)}`;
  return `${new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${clockTime(ms)}`;
}

/** "about 6 min", "about 1 hour", "any moment". */
export function aboutMinutes(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes <= 0) return "any moment";
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return `about ${hours} hour${hours === 1 ? "" : "s"}`;
}

/** What a refused request says, in the server's own plain words. */
export function plainError(e: unknown): string {
  const data = (e as { data?: { message?: unknown } } | null)?.data;
  return typeof data?.message === "string" ? data.message : "Something went wrong. Try again in a moment.";
}
