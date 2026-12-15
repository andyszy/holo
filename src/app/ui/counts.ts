/**
 * The two counts the drawer's pill shows (as icons and numbers) and the
 * Citizens page says in words: citizens, and agents at work right now. Both
 * read them from here, from the same sources, so they never disagree.
 */
import { seen } from "./status";

/** Agents at work right now: each `atWork` row whose agent acted within the twinkle's time, so the count matches the lights in the world. */
export function agentsAtWorkNow(rows: readonly { at: number }[], nowMs: number): number {
  return rows.filter((r) => seen(r, nowMs)).length;
}

export const citizensInWords = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "citizen" : "citizens"}`;
export const agentsInWords = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "agent" : "agents"} at work`;
