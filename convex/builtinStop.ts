/**
 * How a built-in agent session stops (LAWS/civil/money.md, "The built-in
 * agent"). Shared by the session's own code, by revoking a key and by every
 * debit of a building balance, so a session stops in the same transaction as
 * whatever ends it. No Convex functions live here.
 */
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { retireKey } from "./agents";
import { floorMicros } from "./builtin/meter";
import { LAW } from "./law";
import type { MoneyMode } from "./ledgerKinds";
import { dollars } from "./steward/prices";

type Session = Doc<"builtinSessions">;
const MINUTE = 60_000;

/** The longest a session runs, and its key works. */
export const SESSION_AT_MOST = 3 * 60 * MINUTE;

/** The balance a session needs to start and to go on. */
export function floor(): number {
  return floorMicros(LAW.civil.money.builtinAgentFloorUsd);
}

/** Why a session ended, as the citizen reads it. Fixed words: nothing OpenAI writes reaches the page. */
export const REASONS = {
  closed: "you closed it",
  couldNotStart: "it could not start",
  gone: "the session ended at OpenAI",
  cap: "it reached the spending limit set from your balance when it started",
  balance: `your balance fell below ${dollars(floor())}`,
  failed: "the session failed at OpenAI",
  silent: "OpenAI stopped answering",
  idle: "it sat idle for 20 minutes",
  off: "the built-in agent was switched off",
  longest: `it reached the longest a session may run, ${SESSION_AT_MOST / (60 * MINUTE)} hours`,
  revoked: "its key was revoked",
  books: "Holo's payments moved to other books while it ran",
} as const;
export type Reason = keyof typeof REASONS;

/**
 * Every stop starts here, inside the mutation that decides it, so the decision
 * is kept even if no action runs again: the key stops working, the plans it
 * left waiting are dropped, and closing out is scheduled (unless the caller
 * does it). Returns how many plans were dropped.
 */
export async function startClosing(ctx: MutationCtx, row: Session, reason: Reason, closeOutNow = true): Promise<number> {
  const key = await ctx.db.get("agentKeys", row.key);
  const dropped = key ? await retireKey(ctx, key) : 0;
  await ctx.db.patch("builtinSessions", row._id, {
    status: "closing", closingReason: REASONS[reason], closingAt: Date.now(), droppedPlans: (row.droppedPlans ?? 0) + dropped,
  });
  if (closeOutNow) await ctx.scheduler.runAfter(0, internal.builtinAgent.closeOut, { session: row._id });
  return dropped;
}

/** The citizen's session that is starting or open, if any (there is at most one). */
async function live(ctx: MutationCtx, citizen: Id<"citizens">): Promise<Session | null> {
  const row = await ctx.db.query("builtinSessions").withIndex("by_citizen_started", (q) => q.eq("citizen", citizen)).order("desc").first();
  return row && (row.status === "starting" || row.status === "open") ? row : null;
}

/**
 * Called with every debit of a building balance (convex/tokens.ts), in its
 * transaction: a session in those books stops once the balance is below the
 * floor, whatever lowered it (a charge, a check, a place set aside, a refund).
 */
export async function stopBelowFloor(ctx: MutationCtx, citizen: Id<"citizens">, mode: MoneyMode, balanceAfter: number): Promise<void> {
  if (balanceAfter >= floor()) return;
  const row = await live(ctx, citizen);
  if (row?.mode === mode) await startClosing(ctx, row, "balance");
}

/** Revoking a session's key stops the session too. Null if the key belongs to no live session. */
export async function endForKey(ctx: MutationCtx, key: Doc<"agentKeys">): Promise<number | null> {
  const row = await ctx.db.query("builtinSessions").withIndex("by_key", (q) => q.eq("key", key._id)).first();
  return row && (row.status === "starting" || row.status === "open") ? await startClosing(ctx, row, "revoked") : null;
}
