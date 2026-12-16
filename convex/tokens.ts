/**
 * Building balances (LAWS/civil/money.md). A citizen's balance is micro-dollars
 * (1,000,000 = one dollar): a dollar paid is a dollar of balance. It is their
 * own prepaid building money, never treasury money, and it enters no ledger.
 * Building draws it down at cost plus the surcharge in force.
 *
 * The balance is a view of the log. It changes only inside the `apply` of an
 * event (kinds.ts), and each event changes at most one balance once. Nothing
 * here pays anyone, and a balance is never turned back into cash.
 */
import type { Doc, Id } from "./_generated/dataModel";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { refuse } from "./errors";
import { settling } from "./held";
import { LAW } from "./law";
import { booksMode } from "./ledger";
import type { MoneyMode, TokenEntryKind } from "./ledgerKinds";
import { appendEvent } from "./log";
import { currentMode } from "./stripe";
import { MICROS_PER_CENT, priceMicros } from "../src/law/money";

/**
 * The event kinds whose `apply` may lower a balance, and the payload field
 * that records how much, so every balance can be rebuilt from the log alone.
 * - `tokens.drawn`: a build's cost recorded by hand (tests and the CLI), at cost plus the surcharge.
 * - `check.charged`: a check made with a citizen's agent key (LAWS/civil/money.md, "Checks").
 * - `agent.reserved`: the most the citizen can spend on one built-in session.
 * - `invite.made`: an invitation's gifts set aside from its maker's balance.
 */
export const DRAW_KINDS: Readonly<Record<string, { field: string; entry: "draw" | "setAside" }>> = {
  "tokens.drawn": { field: "chargedMicros", entry: "draw" },
  "check.charged": { field: "drawnMicros", entry: "draw" },
  "agent.reserved": { field: "reservedMicros", entry: "draw" },
  "invite.made": { field: "setAsideMicros", entry: "setAside" },
};

/** The event kinds whose `apply` may raise a balance, and how each is recorded. */
export const CREDIT_KINDS = {
  "tokens.purchased": "purchase",
  "tokens.granted": "grant",
  "tokens.restated": "grant",
  "invite.gift": "giftIn",
  "invite.cancelled": "giftBack",
  "invite.expired": "giftBack",
  "agent.settled": "giftBack",
} as const;

function dollars(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(micros % 10_000 === 0 ? 2 : 4)}`;
}

/**
 * What the citizen can spend on building now, in micro-dollars, in this
 * deployment's books (live or sandbox). Zero when payments are not open.
 */
export async function available(ctx: QueryCtx, citizenId: Id<"citizens">, mode: MoneyMode | null = currentMode()): Promise<number> {
  if (mode === null) return 0;
  const row = await ctx.db
    .query("tokenBalances")
    .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizenId).eq("mode", mode))
    .unique();
  return row?.micros ?? 0;
}

/**
 * What a new spend may use now: the balance, or nothing while a Stripe
 * reversal waits for the citizen's built-in agent session in these books
 * (convex/held.ts). Plans wait meanwhile and run once it has settled.
 */
export async function spendable(ctx: QueryCtx, citizenId: Id<"citizens">, mode: MoneyMode | null = currentMode()): Promise<number> {
  if (mode === null || (await settling(ctx, citizenId, mode))) return 0;
  return await available(ctx, citizenId, mode);
}

/** While a reversal waits, only the session's settlement, a check that already ran, and the reversal itself lower the balance. */
const WHILE_SETTLING = new Set(["agent.settled", "check.charged", "payment.reversed"]);

async function write(ctx: MutationCtx, citizen: Id<"citizens">, mode: MoneyMode, event: Id<"events">, kind: TokenEntryKind, delta: number): Promise<number> {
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
  if (delta < 0 && !WHILE_SETTLING.has(logged.kind) && (await settling(ctx, citizen, mode))) {
    refuse("TRY_AGAIN_SOON", "Your balance is being settled with a payment Stripe took back. Try again in a few minutes.");
  }
  if (row) await ctx.db.patch("tokenBalances", row._id, { micros: after, updatedBy: event });
  else await ctx.db.insert("tokenBalances", { citizen, mode, micros: after, updatedBy: event });
  await ctx.db.insert("tokenEntries", { citizen, mode, kind, micros: delta, balanceAfterMicros: after, at: logged.at, event });
  return after;
}

/**
 * Raise a balance. Called only from the apply of an event in CREDIT_KINDS,
 * with that event's id. Balance arriving wakes the citizen's waiting checks
 * (LAWS/civil/agents.md): they run by themselves, oldest first.
 */
export async function creditTokens(
  ctx: MutationCtx,
  args: { citizen: Id<"citizens">; mode: MoneyMode; micros: number; event: Id<"events">; kind: "purchase" | "grant" | "giftIn" | "giftBack" },
): Promise<number> {
  if (!Number.isSafeInteger(args.micros) || args.micros <= 0) refuse("BAD_AMOUNT", "A credit is a positive whole number of micro-dollars.");
  const logged = await ctx.db.get("events", args.event);
  if (!logged || CREDIT_KINDS[logged.kind as keyof typeof CREDIT_KINDS] !== args.kind) refuse("NOT_A_CREDIT", "Only a credit's own event raises a balance.");
  const after = await write(ctx, args.citizen, args.mode, args.event, args.kind, args.micros);
  await wakeWaiting(ctx, args.citizen);
  return after;
}

/** Runs the citizen's waiting plans, oldest first, if any wait (LAWS/civil/agents.md). The runner checks the balance itself. */
export async function wakeWaiting(ctx: MutationCtx, citizen: Id<"citizens">): Promise<void> {
  const waiting = await ctx.db
    .query("waitingChecks")
    .withIndex("by_citizen", (q) => q.eq("citizen", citizen))
    .filter((q) => q.eq(q.field("state"), "waiting"))
    .first();
  if (waiting) await ctx.scheduler.runAfter(0, internal.buildNode.runWaiting, { citizen });
}

/**
 * A reversal's one change to a balance (`micros`, signed): what it took from
 * the balance, less what came back to it from part-emptied places. Called only
 * from `payment.reversed`'s apply, with amounts its check recomputed; it
 * refuses rather than go below zero.
 */
export async function settleReversal(
  ctx: MutationCtx,
  args: { citizen: Id<"citizens">; mode: MoneyMode; micros: number; event: Id<"events"> },
): Promise<number> {
  const logged = await ctx.db.get("events", args.event);
  if (!logged || logged.kind !== "payment.reversed") refuse("NOT_A_REVERSAL", "Only a recorded reversal takes credit back.");
  if (!Number.isSafeInteger(args.micros)) refuse("BAD_AMOUNT", "A reversal changes a balance by a whole number of micro-dollars.");
  const after = await write(ctx, args.citizen, args.mode, args.event, "reversal", args.micros);
  // Change from part-emptied places can leave more balance than before.
  if (args.micros > 0) await wakeWaiting(ctx, args.citizen);
  return after;
}

/**
 * Lower a citizen's balance by what their event records. Call it from the
 * `apply` of an event in DRAW_KINDS, in the same mutation that appends it, so
 * the event and the draw land together or not at all. Refuses, and so undoes
 * the whole mutation, if the balance is short. Returns the balance after.
 */
export async function drawDown(ctx: MutationCtx, { citizen, micros, event }: { citizen: Id<"citizens">; micros: number; event: Id<"events"> }): Promise<number> {
  if (!Number.isSafeInteger(micros) || micros < 0) refuse("BAD_AMOUNT", "A draw is a whole number of micro-dollars, zero or more.");
  const logged = await ctx.db.get("events", event);
  const rule = logged ? DRAW_KINDS[logged.kind] : undefined;
  if (!logged || !rule) refuse("NOT_A_DRAW", "Only a draw's own event can lower a balance.");
  if (logged.author.kind !== "citizen" || logged.author.id !== citizen) {
    refuse("NOT_YOURS", "A draw takes only from the balance of the citizen who asked for it.");
  }
  const recorded = (logged.payload as Record<string, unknown> | null)?.[rule.field];
  if (recorded !== micros) refuse("BAD_PAYLOAD", `The event must record what it draws, as ${rule.field}.`);
  const mode = booksMode();
  const have = await available(ctx, citizen, mode);
  if (have < micros) {
    refuse("INSUFFICIENT_BALANCE", `This costs ${dollars(micros)} and your building balance holds ${dollars(have)}. Add to your balance on the Billing page to go on.`);
  }
  if (micros === 0) return have;
  return await write(ctx, citizen, mode, event, rule.entry, -micros);
}

/**
 * The sovereign gives a named citizen building balance, with a memo: how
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
 * Records a build's cost by hand and draws it from the citizen's balance at
 * cost plus the surcharge in force. Internal (deploy access only): for tests
 * and the end-to-end check until builds record their own cost.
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
      payload: { modelCostMicros, chargedMicros: priceMicros(modelCostMicros, LAW.civil.money.tokenSurcharge), memo },
      visibility: "private",
    });
    return { balanceMicros: await available(ctx, citizen._id) };
  },
});

// ---------------------------------------------------------------------------
// The restatement: balances bought before a dollar was a dollar of balance

/** The memo on every restatement, as the citizen reads it on Billing. */
export const RESTATED_MEMO = "Your balance was restated dollar for dollar under the money law.";

/**
 * What a citizen's balance would hold had a dollar always been a dollar of
 * balance, from their entries in one mode's books, oldest first: purchases at
 * the amount paid, gifts at their stated amount, draws recorded at cost
 * (before the change) at cost plus the surcharge in force, and Stripe's
 * reversals at the face value of what they took back, as far as the balance
 * held it. Everything else as recorded. Never below zero at any step.
 */
export async function restatedBalance(ctx: QueryCtx, citizen: Id<"citizens">, mode: MoneyMode): Promise<number> {
  const surcharge = LAW.civil.money.tokenSurcharge;
  const entries = await ctx.db
    .query("tokenEntries")
    .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
    .collect();
  const events = new Map<string, Doc<"events">>();
  for (const e of entries) {
    const event = await ctx.db.get("events", e.event);
    if (event) events.set(e.event, event);
  }
  entries.sort((a, b) => (events.get(a.event)?.seq ?? 0) - (events.get(b.event)?.seq ?? 0));
  let balance = 0;
  for (const entry of entries) {
    const event = events.get(entry.event);
    const p = (event?.payload ?? {}) as Record<string, unknown>;
    let delta = entry.micros;
    if (event?.kind === "tokens.purchased" && typeof p.priceCents === "number") delta = p.priceCents * MICROS_PER_CENT;
    else if (event?.kind === "tokens.drawn" && typeof p.chargedMicros !== "number" && typeof p.modelCostMicros === "number") delta = -priceMicros(p.modelCostMicros, surcharge);
    else if (event?.kind === "payment.reversed" && entry.kind === "reversal" && p.for === "tokens" && typeof p.reversedCents === "number") {
      // What a reversal took from the balance counts at face value: the share of the cents reversed it stood for.
      // One recorded before reversals said where they took from took from the balance alone.
      const face = p.reversedCents * MICROS_PER_CENT;
      const fromBalance = typeof p.fromBalanceMicros === "number" ? p.fromBalanceMicros : -entry.micros;
      const clawback = typeof p.clawbackMicros === "number" && p.clawbackMicros > 0 ? p.clawbackMicros : face;
      delta = entry.micros + fromBalance - Math.round((fromBalance * face) / clawback);
    }
    balance = Math.max(0, balance + delta);
  }
  return balance;
}

/**
 * Restates every balance once, in the citizen's favour (LAWS/civil/money.md:
 * a dollar paid is a dollar of balance). Where `restatedBalance` is above the
 * balance now, the difference is recorded as a `tokens.restated` gift with
 * RESTATED_MEMO. A balance is never lowered, and a citizen already restated in
 * these books is left alone, so running it twice changes nothing.
 *
 * Command line only: `npx convex run tokens:restate` (add `'{"dryRun":true}'`
 * to count without writing). Prints counts, never names or amounts.
 *
 * HARDEN LATER: (d) this is one transaction over every citizen. Before the world
 * has many entries it must restate one citizen per step, scheduling the next.
 */
export const restate = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  returns: v.object({ mode: v.string(), citizens: v.number(), restated: v.number(), unchanged: v.number(), alreadyRestated: v.number(), dryRun: v.boolean() }),
  handler: async (ctx, { dryRun }) => {
    const mode = booksMode();
    const counts = { citizens: 0, restated: 0, unchanged: 0, alreadyRestated: 0 };
    for (const citizen of await ctx.db.query("citizens").take(10_000)) {
      counts.citizens += 1;
      const done = await ctx.db
        .query("events")
        .withIndex("by_kind_citizen", (q) => q.eq("reality", "main").eq("kind", "tokens.restated").eq("payload.citizen", citizen._id))
        .filter((q) => q.eq(q.field("payload.mode"), mode))
        .first();
      if (done) {
        counts.alreadyRestated += 1;
        continue;
      }
      const owed = (await restatedBalance(ctx, citizen._id, mode)) - (await available(ctx, citizen._id, mode));
      if (owed <= 0) {
        counts.unchanged += 1;
        continue;
      }
      counts.restated += 1;
      if (dryRun) continue;
      await appendEvent(ctx, {
        reality: "main",
        author: { kind: "system", name: "steward" },
        kind: "tokens.restated",
        payload: { citizen: citizen._id, micros: owed, mode, memo: RESTATED_MEMO },
        visibility: "private",
      });
    }
    console.log(`restate (${mode}${dryRun ? ", dry run" : ""}): ${JSON.stringify(counts)}`);
    return { mode, ...counts, dryRun: dryRun ?? false };
  },
});
