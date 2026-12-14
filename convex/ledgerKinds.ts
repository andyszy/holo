/**
 * The only entries the two ledgers accept. Fixed by the charter's article on
 * money, not by law: dues and surcharges flow in, the treasury spends only on
 * compute, storage and tokens, and the reserve takes its share first and pays
 * out only to keep the world running when the treasury is empty.
 *
 * There is no entry that pays a citizen. Adding one is a charter change.
 */
import { v } from "convex/values";

export const TREASURY_IN = ["dues", "surcharge", "subsidy"] as const;
/**
 * `reversal` records money Stripe took back (a refund or a dispute) from a
 * payment the treasury already counted. It pays no citizen: the money goes
 * back to whoever paid, by Stripe's own process. Only the `payment.reversed`
 * event writes it, and that event is appended only by the Stripe webhook,
 * never by a function a client or citizen can call. It may take the treasury
 * below zero, and the books show that honestly.
 */
export const TREASURY_OUT = ["compute", "storage", "tokens", "reversal"] as const;
export const RESERVE_IN = ["reserve_share"] as const;
export const RESERVE_OUT = ["emergency_compute", "emergency_storage", "emergency_tokens"] as const;

export const vTreasuryKind = v.union(
  v.literal("dues"),
  v.literal("surcharge"),
  v.literal("subsidy"),
  v.literal("compute"),
  v.literal("storage"),
  v.literal("tokens"),
  v.literal("reversal"),
);
export const vReserveKind = v.union(
  v.literal("reserve_share"),
  v.literal("emergency_compute"),
  v.literal("emergency_storage"),
  v.literal("emergency_tokens"),
);

/**
 * Where an entry's money came from at Stripe. Which Stripe account a
 * deployment talks to comes from its environment (STRIPE_SECRET_KEY), never
 * from code; `mode` records which kind of key it was, so sandbox money can
 * never pass for live money in the books.
 */
export const vMode = v.union(v.literal("live"), v.literal("sandbox"));
export type MoneyMode = "live" | "sandbox";

export const vStripeRef = v.object({
  eventId: v.string(),
  mode: v.union(v.literal("live"), v.literal("sandbox")),
});
