/**
 * What the inspector's card says about one thing, from the world's row for it
 * (what the viewer already sees) and its record from the log. Plain data, so
 * it can be tested without a page.
 */
import type { ThingRecord, WorldObject } from "@/net";

/** The card keeps this far from the window's edges, and this far from the point, CSS pixels. */
const MARGIN = 20;
const OFFSET = 14;

/** Where a card of size (w, h) goes for a point (x, y) in a window (vw, vh): beside the point, inside the window. */
export function placeCard(x: number, y: number, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  const fit = (start: number, size: number, room: number) => Math.max(MARGIN, Math.min(start, room - size - MARGIN));
  const left = x + OFFSET + w + MARGIN <= vw ? x + OFFSET : x - OFFSET - w;
  const top = y + OFFSET + h + MARGIN <= vh ? y + OFFSET : y - OFFSET - h;
  return { left: fit(left, w, vw), top: fit(top, h, vh) };
}

/** The parts of a world row the card reads. */
export type CardRow = Pick<WorldObject, "id" | "name" | "by" | "sand" | "expiresAt" | "createdBy" | "visibility"> &
  { motion?: import("../../../hooks/motion").Motion };

export interface CardFacts {
  title: string;
  rows: { label: string; value: string }[];
  /** A line under the rows, or null. */
  note: string | null;
  /** The build's event, for "Open its record"; null for sand, which keeps no record. */
  record: string | null;
}

/** "Dec 14, 2026, 3:42 pm" in the reader's own time zone. */
export function dateAndTime(ms: number): string {
  const day = new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const time = new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toLowerCase();
  return `${day}, ${time}`;
}

/**
 * The card for `row`, or null when there is nothing the viewer may see: no row
 * (taken down, removed, above their visibility, or not a built thing at all),
 * sand past its time, or a record the server withholds. `record` is undefined
 * while it loads; the card then shows what the row has.
 */
export function cardFacts(row: CardRow | undefined, record: ThingRecord | null | undefined, now: number, when: (ms: number) => string = dateAndTime): CardFacts | null {
  if (!row || record === null) return null;
  const title = row.name ?? "Something built";
  if (row.sand) {
    if (row.expiresAt !== null && row.expiresAt <= now) return null;
    const sand = record?.kind === "sand" ? record : null;
    const rows = [{ label: "Made by", value: "Not recorded for sand" }];
    if (sand) rows.push({ label: "Built", value: when(sand.at) });
    if (row.expiresAt !== null) rows.push({ label: "Washes away", value: when(row.expiresAt) });
    if (sand?.model) rows.push({ label: "Model", value: sand.model });
    return { title, rows, note: "Sand on the beach leaves no mark on the record.", record: null };
  }
  const built = record?.kind === "built" ? record : null;
  const by = built?.by || row.by;
  const rows: CardFacts["rows"] = [];
  if (by) rows.push({ label: "Made by", value: by });
  if (row.motion) rows.push({ label: "Ocean route", value: row.motion.blocked
    ? "Blocked · moored until the maker revises the route"
    : `${row.motion.radius} m radius · ${row.motion.period} s per lap · phase ${row.motion.phase}` });
  if (built) rows.push({ label: "Built", value: when(built.at) });
  if (built?.key) rows.push({ label: "Agent key", value: built.key });
  if (built?.model) rows.push({ label: "Model", value: built.model });
  if (row.visibility === "citizens") rows.push({ label: "Seen by", value: "Citizens only" });
  if (row.visibility === "private") rows.push({ label: "Seen by", value: "Only you" });
  return { title, rows, note: null, record: row.createdBy };
}
