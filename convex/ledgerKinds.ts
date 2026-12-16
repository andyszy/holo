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

/**
 * Every way a building balance changes, one row per event (convex/tokens.ts):
 * - purchase, grant: a pack bought; a gift from the sovereign, or the restatement;
 * - draw: building used it (a check, a build), at cost plus the surcharge;
 * - reversal: Stripe took back the payment that bought it;
 * - setAside: an invitation's gifts, taken from its maker's balance when the code is made;
 * - giftIn: an invitation's gift, arriving in the new citizen's balance;
 * - giftBack: gifts set aside for places no one took, back with the maker.
 */
export const vTokenEntryKind = v.union(
  v.literal("purchase"),
  v.literal("grant"),
  v.literal("draw"),
  /** What the built-in agent's work used (agent.billed); Billing shows a session's charges as one row. */
  v.literal("agent"),
  v.literal("reversal"),
  v.literal("setAside"),
  v.literal("giftIn"),
  v.literal("giftBack"),
);
export type TokenEntryKind = "purchase" | "grant" | "draw" | "agent" | "reversal" | "setAside" | "giftIn" | "giftBack";

/**
 * The gift an invitation carries for each place (LAWS/civil/citizenship.md).
 * - sovereign: his gift, at no charge; nothing is set aside.
 * - balance: set aside from the maker's balance when the code was made.
 * - payment: paid for at Stripe before the code was made (an `invitePayments` row).
 * `heldMicros` is what is still set aside for places not yet taken (always zero for the sovereign).
 */
export const vInviteGift = v.object({
  micros: v.number(),
  mode: vMode,
  funding: v.union(v.literal("sovereign"), v.literal("balance"), v.literal("payment")),
  heldMicros: v.number(),
  payment: v.optional(v.id("invitePayments")),
  /** Each gift as it was received: who, when, and its `invite.gift` event. */
  given: v.array(v.object({ citizen: v.id("citizens"), at: v.number(), event: v.id("events") })),
  /** When what was still set aside went back to the maker (cancelled or ran out), and the event that did it. */
  returnedBy: v.optional(v.id("events")),
});
