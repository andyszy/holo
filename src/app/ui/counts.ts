/**
 * The drawer's pill shows three counts as icons and numbers. The Citizens
 * page reads the same counts in words so the two always agree.
 */
import { LAW } from "../../../convex/law";
import { seen } from "./status";

/**
 * The oldest report that still counts, rounded up to a step the server also
 * uses (COUNT_STEP_MS in convex/visitors.ts), so every page asks the same
 * question and a quiet page drops out at most one step early.
 */
export const VISITOR_COUNT_STEP_MS = 5000;

export function visitorsSince(serverNowMs: number): number {
  const seen = LAW.natural.presence.visitorSeenSeconds * 1000;
  return Math.ceil((serverNowMs - seen) / VISITOR_COUNT_STEP_MS) * VISITOR_COUNT_STEP_MS;
}

/** Agents at work right now: each `atWork` row whose agent acted within the twinkle's time, so the count matches the lights in the world. */
export function agentsAtWorkNow(rows: readonly { at: number }[], nowMs: number): number {
  return rows.filter((r) => seen(r, nowMs)).length;
}

export const citizensInWords = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "citizen" : "citizens"}`;
export const visitorsInWords = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "visitor" : "visitors"} looking around`;
export const agentsInWords = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "agent" : "agents"} at work`;
