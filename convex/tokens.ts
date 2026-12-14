/**
 * Building balances. A citizen's balance is micro-dollars of MODEL COST
 * (1,000,000 = one dollar of what the model provider charges): their own
 * prepaid building money, never treasury money, and it enters no ledger.
 *
 * The balance is a view of the log. It changes only inside the `apply` of an
 * event (kinds.ts): `tokens.purchased` and `tokens.granted` raise it, and a
 * build's cost event lowers it through `drawDown`. Nothing here pays anyone,
 * and a balance is never turned back into cash.
 */
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";

import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { refuse } from "./errors";
import { booksMode } from "./ledger";
import type { MoneyMode } from "./ledgerKinds";
import { appendEvent } from "./log";
import { currentMode } from "./stripe";

/**
 * The event kinds whose `apply` may lower a balance. Each carries the cost in
 * its payload as `modelCostMicros`, so every balance can be rebuilt from the
 * log alone.
 */
// Whether bring-your-own-agent builds draw on this balance is undecided (Andy's back burner): add no build kind here yet.
export const DRAW_KINDS: readonly string[] = ["tokens.drawn"];

/** The event kinds whose `apply` may raise a balance, and how each is recorded. */
export const CREDIT_KINDS = { "tokens.purchased": "purchase", "tokens.granted": "grant" } as const;

function dollars(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(micros % 10_000 === 0 ? 2 : 4)}`;
}

/**
 * What the citizen can spend on building now, in micro-dollars of model cost,
 * in this deployment's books (live or sandbox). Zero when payments are not open.
 */
export async function available(ctx: QueryCtx, citizenId: Id<"citizens">, mode: MoneyMode | null = currentMode()): Promise<number> {
  if (mode === null) return 0;
  const row = await ctx.db
    .query("tokenBalances")
    .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizenId).eq("mode", mode))
    .unique();
  return row?.micros ?? 0;
}

async function write(
  ctx: MutationCtx,
  citizen: Id<"citizens">,
  mode: MoneyMode,
  event: Id<"events">,
  kind: "purchase" | "grant" | "draw" | "reversal",
  delta: number,
): Promise<number> {
  const logged = await ctx.db.get("events", event);
  if (!logged) refuse("NO_SUCH_EVENT", "A balance changes only with an event in the log.");
  const already = await ctx.db
    .query("tokenEntries")
    .withIndex("by_event", (q) => q.eq("event", event))
    .first();
  if (already) refuse("ALREADY_COUNTED", "That event has already changed a balance.");
  const row = await ctx.db
    .query("tokenBalances")
    .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
    .unique();
  const after = (row?.micros ?? 0) + delta;
  if (after < 0) refuse("INSUFFICIENT_BALANCE", "A building balance cannot go below zero.");
  if (row) await ctx.db.patch("tokenBalances", row._id, { micros: after, updatedBy: event });
  else await ctx.db.insert("tokenBalances", { citizen, mode, micros: after, updatedBy: event });
  await ctx.db.insert("tokenEntries", { citizen, mode, kind, micros: delta, balanceAfterMicros: after, at: logged.at, event });
  return after;
}

/**
 * Raise a balance. Called only from the apply of a `tokens.purchased` or
 * `tokens.granted` event, with that event's id.
 */
export async function creditTokens(
  ctx: MutationCtx,
  args: { citizen: Id<"citizens">; mode: MoneyMode; micros: number; event: Id<"events">; kind: "purchase" | "grant" },
): Promise<number> {
  if (!Number.isSafeInteger(args.micros) || args.micros <= 0) refuse("BAD_AMOUNT", "A credit is a positive whole number of micro-dollars.");
  return await write(ctx, args.citizen, args.mode, args.event, args.kind, args.micros);
}

/**
 * Take back up to `micros` of credit after Stripe reversed the payment that
 * bought it, never below zero. Called only from `payment.reversed`'s apply.
 * Returns how much was taken.
 */
export async function clawBack(
  ctx: MutationCtx,
  args: { citizen: Id<"citizens">; mode: MoneyMode; micros: number; event: Id<"events"> },
): Promise<number> {
  const logged = await ctx.db.get("events", args.event);
  if (!logged || logged.kind !== "payment.reversed") refuse("NOT_A_REVERSAL", "Only a recorded reversal takes credit back.");
  const take = Math.min(args.micros, await available(ctx, args.citizen, args.mode));
  if (take > 0) await write(ctx, args.citizen, args.mode, args.event, "reversal", -take);
  return take;
}

/**
 * Lower a citizen's balance by what a build cost. Call it from the `apply` of
 * the event that records the build's cost, in the same mutation that appends
 * it, so the event and the draw land together or not at all. Refuses, and so
 * undoes the whole mutation, if the balance is short. Returns the balance after.
 */
export async function drawDown(
  ctx: MutationCtx,
  { citizen, modelCostMicros, event }: { citizen: Id<"citizens">; modelCostMicros: number; event: Id<"events"> },
): Promise<number> {
  if (!Number.isSafeInteger(modelCostMicros) || modelCostMicros < 0) {
    refuse("BAD_AMOUNT", "A build's cost is a whole number of micro-dollars, zero or more.");
  }
  const logged = await ctx.db.get("events", event);
  if (!logged || !DRAW_KINDS.includes(logged.kind)) refuse("NOT_A_DRAW", "Only a build's cost event can draw on a balance.");
  if (logged.author.kind !== "citizen" || logged.author.id !== citizen) {
    refuse("NOT_YOURS", "A build draws only on the balance of the citizen who asked for it.");
  }
  const recorded = (logged.payload as { modelCostMicros?: unknown } | null)?.modelCostMicros;
  if (recorded !== modelCostMicros) refuse("BAD_PAYLOAD", "The event must record the cost it draws, as modelCostMicros.");
  const mode = booksMode();
  const have = await available(ctx, citizen, mode);
  if (have < modelCostMicros) {
    refuse(
      "INSUFFICIENT_BALANCE",
      `This build costs ${dollars(modelCostMicros)} of model time and your building balance holds ${dollars(have)}. Buy building tokens to go on.`,
    );
  }
  if (modelCostMicros === 0) return have;
  return await write(ctx, citizen, mode, event, "draw", -modelCostMicros);
}

/**
 * The sovereign gives a named citizen building credit, with a memo: how
 * friends and family build for free. Internal, so it needs deploy access
 * (`npx convex run tokens:grant '{"name":"andy","usd":5,"memo":"..."}'`).
 * No money came in, so no ledger entry.
 */
export const grant = internalMutation({
  args: { name: v.string(), usd: v.number(), memo: v.string() },
  handler: async (ctx, { name, usd, memo }): Promise<{ balanceMicros: number }> => {
    const citizen = await ctx.db
      .query("citizens")
      .withIndex("by_name", (q) => q.eq("name", name))
      .unique();
    if (!citizen) refuse("NO_SUCH_CITIZEN", `There is no citizen named "${name}".`);
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "sovereign" },
      kind: "tokens.granted",
      payload: { citizen: citizen._id, micros: Math.round(usd * 1_000_000), memo },
      visibility: "private",
    });
    return { balanceMicros: await available(ctx, citizen._id) };
  },
});

/**
 * Records a build's model cost by hand and draws it from the citizen's
 * balance. Internal (deploy access only): for tests and the end-to-end check
 * until builds record their own cost.
 */
export const draw = internalMutation({
  args: { name: v.string(), modelCostMicros: v.number(), memo: v.string() },
  handler: async (ctx, { name, modelCostMicros, memo }): Promise<{ balanceMicros: number }> => {
    const citizen = await ctx.db
      .query("citizens")
      .withIndex("by_name", (q) => q.eq("name", name))
      .unique();
    if (!citizen) refuse("NO_SUCH_CITIZEN", `There is no citizen named "${name}".`);
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: citizen._id },
      kind: "tokens.drawn",
      payload: { modelCostMicros, memo },
      visibility: "private",
    });
    return { balanceMicros: await available(ctx, citizen._id) };
  },
});
