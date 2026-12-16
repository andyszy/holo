/**
 * A Stripe reversal of a balance payment that arrives while the citizen's
 * built-in agent session in the same books is unfinished waits in
 * `heldReversals` until that session settles from its final reading
 * (LAWS/civil/money.md). Meanwhile nothing spends the citizen's balance in
 * those books and no place they set aside there is given, so the reversal
 * finds what it would have found had the session closed just before it.
 */
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

/** The citizen's built-in agent session whose hold is in these books, if it has not settled yet. */
export async function unfinishedSession(ctx: QueryCtx, citizen: Id<"citizens">, mode: string): Promise<Doc<"builtinSessions"> | null> {
  const row = await ctx.db.query("builtinSessions").withIndex("by_citizen_started", (q) => q.eq("citizen", citizen)).order("desc").first();
  if (!row || row.status === "closed" || !row.reserveEvent) return null;
  const reserve = await ctx.db.get("events", row.reserveEvent);
  return (reserve?.payload as { mode?: unknown } | undefined)?.mode === mode ? row : null;
}

/** Reversals waiting for the citizen's session in these books, oldest first. */
export async function heldFor(ctx: QueryCtx, citizen: Id<"citizens">, mode: string): Promise<Doc<"heldReversals">[]> {
  return await ctx.db.query("heldReversals").withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode as Doc<"heldReversals">["mode"])).take(100);
}

/** True while a reversal waits for the citizen's session in these books. */
export async function settling(ctx: QueryCtx, citizen: Id<"citizens">, mode: string): Promise<boolean> {
  const one = await ctx.db.query("heldReversals").withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode as Doc<"heldReversals">["mode"])).first();
  return one !== null;
}
