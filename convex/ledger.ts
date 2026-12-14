/**
 * The treasury and reserve ledgers. Append-only: this file is the only code
 * that inserts into them, nothing patches or deletes an entry, and each entry
 * belongs to a log event. Only the entry kinds in ledgerKinds.ts exist, and
 * none of them pays a citizen.
 */
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { refuse } from "./errors";
import { LAW } from "./law";
import { type MoneyMode, RESERVE_IN, RESERVE_OUT, TREASURY_IN, TREASURY_OUT, vStripeRef } from "./ledgerKinds";
import { currentMode, NOT_OPEN } from "./stripe";
import type { Infer } from "convex/values";

export type StripeRef = Infer<typeof vStripeRef>;

export type TreasuryKind = (typeof TREASURY_IN)[number] | (typeof TREASURY_OUT)[number];
export type ReserveKind = (typeof RESERVE_IN)[number] | (typeof RESERVE_OUT)[number];

function checkAmount(amountCents: number): void {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) refuse("BAD_AMOUNT", "An amount is a positive whole number of cents.");
}

/**
 * A fund's balance in one mode's books. Live and sandbox are separate books:
 * sandbox money is never counted, shown or spent as live money.
 */
export async function balance(ctx: QueryCtx, ledger: "treasury" | "reserve", mode: MoneyMode): Promise<number> {
  const last =
    ledger === "treasury"
      ? await ctx.db.query("treasury").withIndex("by_reality_mode", (q) => q.eq("reality", "main").eq("mode", mode)).order("desc").first()
      : await ctx.db.query("reserve").withIndex("by_reality_mode", (q) => q.eq("reality", "main").eq("mode", mode)).order("desc").first();
  return last?.balanceAfterCents ?? 0;
}

/** The books this deployment keeps now; refuses when payments are not open. */
export function booksMode(): MoneyMode {
  const mode = currentMode();
  if (mode === null) refuse("NOT_OPEN", NOT_OPEN);
  return mode;
}

/** The reserve's share of a payment, taken first (LAWS/civil/money.md). Rounds in the reserve's favor. */
export function splitPayment(amountCents: number): { reserveCents: number; treasuryCents: number } {
  checkAmount(amountCents);
  const reserveCents = Math.ceil(amountCents * LAW.civil.money.reserveShare);
  return { reserveCents, treasuryCents: amountCents - reserveCents };
}

export async function postTreasury(
  ctx: MutationCtx,
  entry: { kind: TreasuryKind; amountCents: number; event: Id<"events">; at: number; memo: string; stripe?: StripeRef; mode: MoneyMode },
): Promise<void> {
  checkAmount(entry.amountCents);
  const inflow = (TREASURY_IN as readonly string[]).includes(entry.kind);
  if (!inflow && !(TREASURY_OUT as readonly string[]).includes(entry.kind)) {
    refuse("BAD_LEDGER_KIND", `The treasury has no entry of kind "${entry.kind}".`);
  }
  const before = await balance(ctx, "treasury", entry.mode);
  const after = inflow ? before + entry.amountCents : before - entry.amountCents;
  // Money Stripe took back is recorded even when the treasury cannot cover it: the books show the debt.
  // Money coming in is never refused: after a debt, a payment brings the treasury back toward zero.
  if (!inflow && after < 0 && entry.kind !== "reversal") refuse("INSUFFICIENT_FUNDS", "The treasury does not hold that much.");
  await ctx.db.insert("treasury", { reality: "main", ...entry, balanceAfterCents: after });
}

export async function postReserve(
  ctx: MutationCtx,
  entry: { kind: ReserveKind; amountCents: number; event: Id<"events">; at: number; memo: string; stripe?: StripeRef; mode: MoneyMode },
): Promise<void> {
  checkAmount(entry.amountCents);
  const inflow = (RESERVE_IN as readonly string[]).includes(entry.kind);
  if (!inflow && !(RESERVE_OUT as readonly string[]).includes(entry.kind)) {
    refuse("BAD_LEDGER_KIND", `The reserve has no entry of kind "${entry.kind}".`);
  }
  if (!inflow && (await balance(ctx, "treasury", entry.mode)) > 0) {
    refuse("RESERVE_WALLED", "Nothing draws on the reserve while the treasury has funds.");
  }
  const before = await balance(ctx, "reserve", entry.mode);
  const after = inflow ? before + entry.amountCents : before - entry.amountCents;
  if (after < 0) refuse("INSUFFICIENT_FUNDS", "The reserve does not hold that much.");
  await ctx.db.insert("reserve", { reality: "main", ...entry, balanceAfterCents: after });
}
