/**
 * Payments through Stripe: dues as a $1 monthly subscription, building tokens
 * as one-time purchases (LAWS/civil/money.md).
 *
 * - A signed-in citizen asks for a Stripe-hosted Checkout page. The server
 *   names the citizen on the session (client_reference_id and metadata);
 *   nothing the browser sends later can change who is credited.
 * - Only the webhook (`stripeWebhook`) records money, after checking Stripe's
 *   signature. The browser's return to the success page credits nothing.
 * - Each Stripe event is recorded once, in the same transaction as the log
 *   events it causes, so a redelivered event changes nothing.
 * - Live or sandbox comes only from the deployment's own key; an event whose
 *   `livemode` disagrees with the key is refused.
 *
 * Nothing here pays anyone. The only Stripe objects it creates are customers
 * and Checkout Sessions (convex/billing.ts adds customer portal sessions).
 */
import { ConvexError, type Infer, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { type ActionCtx, httpAction, internalMutation, internalQuery, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { endForReversal } from "./builtinAgent";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { citizenAction } from "./functions";
import { LAW } from "./law";
import { balance } from "./ledger";
import { heldFor, unfinishedSession } from "./held";
import { appendEvent } from "./log";
import {
  DUES_LOOKUP_KEY,
  NOT_OPEN,
  StripeError,
  type StripeMode,
  TOKENS_PRODUCT_ID,
  currentMode,
  stripeKey,
  stripeRequest,
  verifyWebhook,
} from "./stripe";
import { type ReversalPayload, inviteGiftMicros, refuseOverAllowance, reversalTerms, unmadePaidInvites } from "./kinds";
import { vMode, vTokenEntryKind } from "./ledgerKinds";
import { available } from "./tokens";
import { MICROS_PER_CENT, tokenSplit, tryTokenSplit } from "../src/law/money";


// ---------------------------------------------------------------------------
// What a citizen sees

const vEntry = v.object({
  kind: vTokenEntryKind,
  micros: v.number(),
  balanceAfterMicros: v.number(),
  at: v.number(),
});

const vAccount = v.object({
  name: v.string(),
  /** Whether this deployment takes payments, and in which mode. */
  open: v.boolean(),
  mode: v.union(vMode, v.null()),
  dues: v.object({
    usdPerMonth: v.number(),
    paidThrough: v.union(v.number(), v.null()),
    lapsedAt: v.union(v.number(), v.null()),
  }),
  /** Building balance, micro-dollars: a dollar paid is a dollar here. */
  balanceMicros: v.number(),
  packsUsd: v.array(v.number()),
  tokenSurcharge: v.number(),
  recent: v.array(vEntry),
  /** The two funds' balances, in cents. Citizens may read them; visitors may not. */
  treasuryCents: v.number(),
  reserveCents: v.number(),
  /** Payments that arrived but could not be recorded. Shown to the sovereign only; null for everyone else. */
  setAsideCount: v.union(v.number(), v.null()),
});
export type Account = Infer<typeof vAccount>;

/** The signed-in citizen's own dues, balance and recent entries. Null for visitors. */
export const account = query({
  args: {},
  returns: v.union(v.null(), vAccount),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (me === null) return null;
    const money = LAW.civil.money;
    // Only this deployment's books (live or sandbox) are read; with no key, nothing is.
    const mode = currentMode();
    const base = { name: me.name, packsUsd: [...money.tokenPacksUsd], tokenSurcharge: money.tokenSurcharge };
    if (mode === null) {
      return {
        ...base,
        open: false,
        mode: null,
        dues: { usdPerMonth: money.duesUsdPerMonth, paidThrough: null, lapsedAt: null },
        balanceMicros: 0,
        recent: [],
        treasuryCents: 0,
        reserveCents: 0,
        setAsideCount: null,
      };
    }
    const recent = await ctx.db
      .query("tokenEntries")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", me._id).eq("mode", mode))
      .order("desc")
      .take(10);
    const dues = await ctx.db
      .query("dues")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", me._id).eq("mode", mode))
      .unique();
    const setAside =
      me.role === "sovereign"
        ? (await ctx.db.query("stripeEvents").withIndex("by_set_aside", (q) => q.eq("setAside", true).eq("mode", mode)).collect()).length
        : null;
    return {
      ...base,
      open: true,
      mode,
      dues: { usdPerMonth: money.duesUsdPerMonth, paidThrough: dues?.paidThrough || null, lapsedAt: dues?.lapsedAt ?? null },
      balanceMicros: await available(ctx, me._id, mode),
      recent: recent.map((e) => ({ kind: e.kind, micros: e.micros, balanceAfterMicros: e.balanceAfterMicros, at: e.at })),
      treasuryCents: await balance(ctx, "treasury", mode),
      reserveCents: await balance(ctx, "reserve", mode),
      setAsideCount: setAside,
    };
  },
});

/**
 * The treasury and the reserve, for anyone to read: the money is public
 * (LAWS/civil/money.md). Only this deployment's books; with no Stripe key,
 * payments are closed and both read zero.
 */
export const books = query({
  args: {},
  returns: v.object({ open: v.boolean(), treasuryCents: v.number(), reserveCents: v.number() }),
  handler: async (ctx) => {
    const mode = currentMode();
    if (mode === null) return { open: false, treasuryCents: 0, reserveCents: 0 };
    return { open: true, treasuryCents: await balance(ctx, "treasury", mode), reserveCents: await balance(ctx, "reserve", mode) };
  },
});

// ---------------------------------------------------------------------------
// Starting a payment

/**
 * Where Stripe may send the browser back: this deployment's own site
 * (HOLO_SITE_URL). A local dev server is allowed only when that site is
 * itself local, so production never sends anyone to localhost.
 */
export function returnOrigin(origin: string): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    refuse("BAD_ORIGIN", "That is not a web address.");
  }
  const isLocal = (u: URL) => u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  let site: URL | null = null;
  try {
    site = process.env.HOLO_SITE_URL ? new URL(process.env.HOLO_SITE_URL) : null;
  } catch {
    site = null;
  }
  const own = site !== null && site.origin === url.origin;
  const local = site !== null && isLocal(site) && isLocal(url);
  if (!local && !own) refuse("BAD_ORIGIN", "Payments return only to this world's own site.");
  return url.origin;
}

function open(): { key: string; mode: StripeMode } {
  const account = stripeKey();
  if (!account) refuse("NOT_OPEN", NOT_OPEN);
  return account;
}

export const customerFor = internalQuery({
  args: { citizen: v.id("citizens"), mode: vMode },
  handler: async (ctx, { citizen, mode }): Promise<string | null> => {
    const row = await ctx.db
      .query("stripeCustomers")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
      .unique();
    return row?.customerId ?? null;
  },
});

/** Stores a citizen's Stripe customer. If one is already stored, that one wins. */
export const rememberCustomer = internalMutation({
  args: { citizen: v.id("citizens"), mode: vMode, customerId: v.string() },
  handler: async (ctx, args): Promise<string> => {
    const row = await ctx.db
      .query("stripeCustomers")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", args.citizen).eq("mode", args.mode))
      .unique();
    if (row) return row.customerId;
    await ctx.db.insert("stripeCustomers", args);
    return args.customerId;
  },
});

async function customer(
  ctx: ActionCtx,
  citizen: Doc<"citizens">,
  mode: StripeMode,
): Promise<string> {
  const known = await ctx.runQuery(internal.payments.customerFor, { citizen: citizen._id, mode });
  if (known) return known;
  // The idempotency key makes a double click return the same customer.
  const created = await stripeRequest<{ id: string }>(
    "POST",
    "/v1/customers",
    { name: citizen.name, metadata: { citizen: citizen._id, holo_name: citizen.name } },
    `holo-customer-${citizen._id}-${mode}`,
  );
  return await ctx.runMutation(internal.payments.rememberCustomer, { citizen: citizen._id, mode, customerId: created.id });
}

/** Stripe subscription statuses that mean a citizen already has dues running or starting. */
export const LIVE_SUBSCRIPTION = ["active", "trialing", "past_due", "incomplete", "unpaid"];

/** How long a dues Checkout page holds the way for one tab. */
const HOLD_MS = 10 * 60 * 1000;

/** Takes the short hold that keeps two tabs from starting two dues subscriptions. */
export const holdDuesCheckout = internalMutation({
  args: { citizen: v.id("citizens"), mode: vMode },
  handler: async (ctx, { citizen, mode }) => {
    const now = Date.now();
    const hold = await ctx.db
      .query("checkoutHolds")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
      .unique();
    if (hold && hold.until > now) {
      refuse("CHECKOUT_OPEN", "You already have a dues payment page open. Finish it there, or try again in ten minutes.");
    }
    if (hold) await ctx.db.patch("checkoutHolds", hold._id, { until: now + HOLD_MS });
    else await ctx.db.insert("checkoutHolds", { citizen, mode, until: now + HOLD_MS });
  },
});

async function stripeOrRefuse<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof ConvexError) throw e;
    if (e instanceof StripeError) refuse(e.status === 503 ? "NOT_OPEN" : "STRIPE", e.status === 503 ? NOT_OPEN : "Stripe could not start the payment. Try again in a moment.");
    throw e;
  }
}

/** A Stripe-hosted page where the signed-in citizen starts paying $1 a month in dues. */
export const startDuesCheckout = citizenAction({
  args: { origin: v.string() },
  handler: async (ctx, { origin }): Promise<{ url: string }> => {
    const { mode } = open();
    const back = returnOrigin(origin);
    const c = ctx.citizen;
    const dues = await ctx.runQuery(internal.payments.duesOf, { citizen: c._id, mode });
    if (dues && dues.paidThrough > Date.now() && dues.lapsedAt === undefined) {
      refuse("ALREADY_PAID", "Your dues are already paid. They renew each month by themselves.");
    }
    // Two tabs cannot both get past here: the hold is taken in one transaction.
    await ctx.runMutation(internal.payments.holdDuesCheckout, { citizen: c._id, mode });
    return await stripeOrRefuse(async () => {
      const customerId = await customer(ctx, c, mode);
      const subs = await stripeRequest<{ data: { status: string }[] }>("GET", "/v1/subscriptions", { customer: customerId, status: "all", limit: 20 });
      if (subs.data.some((s) => LIVE_SUBSCRIPTION.includes(s.status))) {
        refuse("ALREADY_SUBSCRIBED", "You already have a dues subscription. It renews each month by itself.");
      }
      const prices = await stripeRequest<{ data: { id: string; unit_amount: number }[] }>("GET", "/v1/prices", {
        lookup_keys: [DUES_LOOKUP_KEY],
        active: true,
      });
      const price = prices.data[0];
      if (!price) refuse("NOT_OPEN", `${NOT_OPEN} (The dues price is missing.)`);
      const session = await stripeRequest<{ url: string }>(
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "subscription",
          customer: customerId,
          client_reference_id: c._id,
          line_items: [{ price: price.id, quantity: 1 }],
          allow_promotion_codes: true,
          // A friends-and-family code makes dues $0; then no card is needed.
          payment_method_collection: "if_required",
          metadata: { citizen: c._id, holo_kind: "dues" },
          subscription_data: { metadata: { citizen: c._id, holo_kind: "dues" } },
          success_url: `${back}/account?paid=dues`,
          cancel_url: `${back}/account`,
        },
        `holo-dues-${c._id}-${crypto.randomUUID()}`,
      );
      return { url: session.url };
    });
  },
});

/** A Stripe-hosted page where the signed-in citizen buys one pack of building tokens. */
export const startTokenCheckout = citizenAction({
  args: { packUsd: v.number(), origin: v.string() },
  handler: async (ctx, { packUsd, origin }): Promise<{ url: string }> => {
    const { mode } = open();
    const back = returnOrigin(origin);
    if (!LAW.civil.money.tokenPacksUsd.includes(packUsd)) refuse("BAD_PACK", "There is no such token pack.");
    const c = ctx.citizen;
    // The split under the law now, carried for the record. The webhook re-derives it from what Stripe charged.
    const split = tokenSplit(packUsd * 100, LAW.civil.money.tokenSurcharge, LAW.civil.money.reserveShare);
    const meta = {
      citizen: c._id,
      holo_kind: "tokens",
      pack_usd: String(packUsd),
      price_cents: String(split.priceCents),
      credit_micros: String(split.creditMicros),
      reserve_cents: String(split.reserveCents),
      surcharge_cents: String(split.surchargeCents),
    };
    return await stripeOrRefuse(async () => {
      const customerId = await customer(ctx, c, mode);
      const session = await stripeRequest<{ url: string }>(
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "payment",
          customer: customerId,
          client_reference_id: c._id,
          line_items: [
            {
              price_data: { currency: "usd", product: TOKENS_PRODUCT_ID, unit_amount: packUsd * 100 },
              quantity: 1,
            },
          ],
          metadata: meta,
          payment_intent_data: { metadata: meta },
          success_url: `${back}/account?paid=tokens`,
          cancel_url: `${back}/account`,
        },
        `holo-tokens-${c._id}-${crypto.randomUUID()}`,
      );
      return { url: session.url };
    });
  },
});

/**
 * How long a payment page for an invitation's gifts stays open at Stripe: a
 * minute past Stripe's shortest expiry (30 minutes), so clock drift cannot
 * make Stripe refuse it.
 */
export const INVITE_SESSION_MINUTES = 31;
/**
 * How long the hold on paying for an invitation lasts: well past the page's
 * end, so the page can never still be paid once the hold has let a second
 * payment, or the same places, through.
 */
export const INVITE_HOLD_MINUTES = INVITE_SESSION_MINUTES + 15;

/**
 * Takes the one hold a citizen may have on paying for an invitation, so two
 * tabs cannot start two payments. Refuses while another is open, while a
 * paid invitation is waiting for its code, and when the balance already
 * covers the gifts. The places it holds count against the allowance until
 * it ends (`invitesLeft`).
 */
export const holdInviteCheckout = internalMutation({
  args: { citizen: v.id("citizens"), mode: vMode, uses: v.number() },
  returns: v.null(),
  handler: async (ctx, { citizen, mode, uses }) => {
    const now = Date.now();
    const holds = await ctx.db
      .query("inviteHolds")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
      .take(10);
    if (holds.some((h) => h.until > now)) refuse("ALREADY_PAYING", `You already have a payment for an invitation open. Finish it, or wait ${INVITE_HOLD_MINUTES} minutes for it to close.`);
    if ((await unmadePaidInvites(ctx, citizen)).length > 0) refuse("CODE_WAITING", "You have a paid invitation waiting. Show its code first.");
    await refuseOverAllowance(ctx, (await ctx.db.get("citizens", citizen)) as Doc<"citizens">, uses);
    // The balance pays first; Stripe only when it is short (LAWS/civil/citizenship.md).
    const have = await available(ctx, citizen, mode);
    if (have >= uses * inviteGiftMicros()) {
      refuse("PAY_FROM_BALANCE", `Your balance holds $${(have / 1_000_000).toFixed(2)}, enough for this invitation. Make the code from your balance instead.`);
    }
    for (const h of holds) await ctx.db.delete("inviteHolds", h._id);
    await ctx.db.insert("inviteHolds", { citizen, mode, uses, until: now + INVITE_HOLD_MINUTES * 60_000 });
    return null;
  },
});

/** Lets go of the hold when Stripe could not open the page. */
export const releaseInviteCheckout = internalMutation({
  args: { citizen: v.id("citizens"), mode: vMode },
  returns: v.null(),
  handler: async (ctx, { citizen, mode }) => {
    for (const h of await ctx.db.query("inviteHolds").withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode)).take(10)) {
      await ctx.db.delete("inviteHolds", h._id);
    }
    return null;
  },
});

/**
 * A Stripe-hosted page where the signed-in citizen pays for the gifts an
 * invitation for `uses` people will carry, because their balance cannot hold
 * them: exactly `uses` x the law's gift. Their balance is left alone. The code
 * is made only after the webhook records the payment (`invites.reveal`).
 */
export const startInviteCheckout = citizenAction({
  args: { uses: v.number(), origin: v.string() },
  handler: async (ctx, { uses, origin }): Promise<{ url: string }> => {
    const { mode } = open();
    const back = returnOrigin(origin);
    const c = ctx.citizen;
    const max = LAW.civil.citizenship.inviteCodeMaxUses;
    if (!Number.isInteger(uses) || uses < 1 || uses > max) refuse("BAD_USES", `A code is good for 1 to ${max} people.`);
    if (c.role === "sovereign") refuse("NOT_NEEDED", "Your invitations carry your gift with no payment.");
    const giftMicros = inviteGiftMicros();
    if (giftMicros === 0) refuse("NO_GIFT", "Invitations carry no gift under the law in force.");
    const priceCents = (uses * giftMicros) / MICROS_PER_CENT;
    tokenSplit(priceCents, LAW.civil.money.tokenSurcharge, LAW.civil.money.reserveShare);
    await ctx.runMutation(internal.payments.holdInviteCheckout, { citizen: c._id, mode, uses });
    const meta = { citizen: c._id, holo_kind: "invite_gift", uses: String(uses), price_cents: String(priceCents) };
    try {
      return await stripeOrRefuse(async () => {
        const customerId = await customer(ctx, c, mode);
        const session = await stripeRequest<{ url: string }>(
          "POST",
          "/v1/checkout/sessions",
          {
            mode: "payment",
            customer: customerId,
            client_reference_id: c._id,
            line_items: [
              {
                price_data: {
                  currency: "usd",
                  product: TOKENS_PRODUCT_ID,
                  unit_amount: giftMicros / MICROS_PER_CENT,
                },
                quantity: uses,
              },
            ],
            metadata: meta,
            payment_intent_data: { metadata: meta, description: `Gifts for an invitation for ${uses} ${uses === 1 ? "person" : "people"}` },
            expires_at: Math.floor(Date.now() / 1000) + INVITE_SESSION_MINUTES * 60,
            success_url: `${back}/account?paid=invite`,
            cancel_url: `${back}/account`,
          },
          `holo-invite-${c._id}-${crypto.randomUUID()}`,
        );
        return { url: session.url };
      });
    } catch (e) {
      await ctx.runMutation(internal.payments.releaseInviteCheckout, { citizen: c._id, mode });
      throw e;
    }
  },
});

// ---------------------------------------------------------------------------
// The webhook: the only place money is recorded

const vRecord = v.object({
  eventId: v.string(),
  type: v.string(),
  mode: vMode,
  /** The Stripe object this is about (a session, invoice or dispute id), recorded once too. */
  objectKey: v.union(v.string(), v.null()),
  /** The citizen the server named on the session or subscription, if any. */
  citizen: v.union(v.string(), v.null()),
  customerId: v.union(v.string(), v.null()),
  /** What to append, or null to record the event as seen and do nothing. */
  kind: v.union(v.literal("dues.paid"), v.literal("dues.lapsed"), v.literal("tokens.purchased"), v.literal("invite.funded"), v.literal("payment.reversed"), v.null()),
  payload: v.any(),
  note: v.string(),
  /** Money arrived but cannot be recorded: why. The event is kept in sight as set aside. */
  aside: v.union(v.string(), v.null()),
  /** The money the event is about, in cents, when there is any. */
  amountCents: v.union(v.number(), v.null()),
  /** For a refund or dispute: which payment, and how much Stripe reports taken back. */
  reversal: v.union(
    v.null(),
    v.object({
      paymentIntentId: v.union(v.string(), v.null()),
      chargeId: v.union(v.string(), v.null()),
      amountCents: v.number(),
      /** A refund reports the running total refunded; a dispute reports its own amount. */
      cumulative: v.boolean(),
    }),
  ),
});
type Record_ = Infer<typeof vRecord>;

async function seen(ctx: QueryCtx, key: string): Promise<boolean> {
  return (await ctx.db.query("stripeEvents").withIndex("by_event_id", (q) => q.eq("eventId", key)).first()) !== null;
}

async function markEvent(
  ctx: MutationCtx,
  a: Pick<Record_, "eventId" | "type" | "mode" | "amountCents">,
  outcome: string,
  aside?: { citizen: string | null },
): Promise<string> {
  await ctx.db.insert("stripeEvents", {
    eventId: a.eventId,
    type: a.type,
    mode: a.mode,
    at: Date.now(),
    outcome,
    ...(aside ? { setAside: true, amountCents: a.amountCents ?? undefined, citizen: aside.citizen ?? undefined } : {}),
  });
  return outcome;
}

/**
 * Records one verified Stripe event, once. Internal: only the webhook calls it.
 * If the law refuses what it would append, this mutation throws and changes
 * nothing; the webhook then records the event with `setAsideStripeEvent`.
 */
export const applyStripeEvent = internalMutation({
  args: vRecord,
  handler: async (ctx, a): Promise<string> => {
    if (await seen(ctx, a.eventId)) return "duplicate";
    if (a.aside !== null) return await markEvent(ctx, a, `set aside: ${a.aside}`, { citizen: a.citizen });
    if (a.kind === null) return await markEvent(ctx, a, `ignored: ${a.note}`);
    if (a.objectKey !== null && (await seen(ctx, a.objectKey))) return await markEvent(ctx, a, `duplicate of ${a.objectKey}`);
    if (a.kind === "payment.reversed") return await recordReversal(ctx, a);

    // Who: the citizen the server named, checked against the customer the server made.
    const byCustomer = a.customerId
      ? await ctx.db
          .query("stripeCustomers")
          .withIndex("by_customer", (q) => q.eq("customerId", a.customerId as string))
          .first()
      : null;
    const named = a.citizen ? ctx.db.normalizeId("citizens", a.citizen) : null;
    const citizen: Id<"citizens"> | null = named ?? byCustomer?.citizen ?? null;
    if (citizen === null || !(await ctx.db.get("citizens", citizen))) {
      return await markEvent(ctx, a, "set aside: no citizen named", { citizen: a.citizen });
    }
    if (byCustomer && byCustomer.citizen !== citizen) {
      return await markEvent(ctx, a, "set aside: the customer belongs to another citizen", { citizen });
    }

    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "stripe" },
      kind: a.kind,
      payload: { ...a.payload, citizen },
      visibility: "private",
    });
    if (a.objectKey !== null) {
      await ctx.db.insert("stripeEvents", { eventId: a.objectKey, type: a.type, mode: a.mode, at: Date.now(), outcome: `object of ${a.eventId}` });
    }
    if (a.kind === "invite.funded") {
      // Paid: the hold that kept a second tab from paying again is done.
      for (const hold of await ctx.db.query("inviteHolds").withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", a.mode)).take(10)) {
        await ctx.db.delete("inviteHolds", hold._id);
      }
    }
    return await markEvent(ctx, a, `recorded ${a.kind}`);
  },
});

/** A refund or dispute: finds the payment the books counted and records what Stripe took back of it, never more than was paid. */
async function recordReversal(ctx: MutationCtx, a: Record_): Promise<string> {
  const r = a.reversal!;
  const byIntent = r.paymentIntentId
    ? await ctx.db
        .query("stripePayments")
        .withIndex("by_mode_payment_intent", (q) => q.eq("mode", a.mode).eq("paymentIntentId", r.paymentIntentId as string))
        .first()
    : null;
  const row =
    byIntent ??
    (r.chargeId
      ? await ctx.db
          .query("stripePayments")
          .withIndex("by_mode_charge", (q) => q.eq("mode", a.mode).eq("chargeId", r.chargeId as string))
          .first()
      : null);
  if (!row) return await markEvent(ctx, a, "set aside: Stripe took back a payment Holo did not record", { citizen: null });
  // Reversals still waiting for a session (below) count as reversed already.
  const waiting = await ctx.db.query("heldReversals").withIndex("by_payment", (q) => q.eq("payment", row._id)).take(100);
  const before = row.reversedCents + waiting.reduce((sum, h) => sum + h.reversedCents, 0);
  const total = Math.min(row.paidCents, r.cumulative ? Math.max(before, r.amountCents) : before + r.amountCents);
  const reversedCents = total - before;
  if (reversedCents <= 0) return await markEvent(ctx, a, "nothing more to reverse");
  const base = a.payload as ReversalBase;
  if (a.objectKey !== null) {
    await ctx.db.insert("stripeEvents", { eventId: a.objectKey, type: a.type, mode: a.mode, at: Date.now(), outcome: `object of ${a.eventId}` });
  }
  // A built-in agent session holding part of that balance ends first, and the reversal waits for its final reading.
  const session = row.for === "dues" ? null : await unfinishedSession(ctx, row.citizen, row.mode);
  if (session) {
    await ctx.db.insert("heldReversals", {
      citizen: row.citizen, mode: row.mode, session: session._id, payment: row._id, reversedCents, reason: base.reason, stripe: base.stripe,
    });
    await endForReversal(ctx, session);
    return await markEvent(ctx, a, "held until the built-in agent session settles");
  }
  await applyReversal(ctx, row, reversedCents, base);
  return await markEvent(ctx, a, "recorded payment.reversed");
}

/*
 * Writing a reversal into the log: at once, or in the mutation that settles
 * the built-in agent session it waited for (convex/held.ts).
 */
export type ReversalBase = Pick<ReversalPayload, "reason" | "stripe">;

/** Appends the reversal of `reversedCents` more of the payment, on the terms the payment and the books give now. */
export async function applyReversal(ctx: MutationCtx, row: Doc<"stripePayments">, reversedCents: number, base: ReversalBase): Promise<void> {
  const terms = await reversalTerms(ctx, row, reversedCents);
  const payload: ReversalPayload = {
    reason: base.reason,
    stripe: base.stripe,
    citizen: row.citizen,
    mode: row.mode,
    payment: row._id,
    for: row.for,
    paidCents: row.paidCents,
    reversedBeforeCents: row.reversedCents,
    reversedCents,
    ...terms,
  };
  await appendEvent(ctx, { reality: "main", author: { kind: "system", name: "stripe" }, kind: "payment.reversed", payload, visibility: "private" });
}

/**
 * Applies the reversals that waited for the citizen's session in these books,
 * in the order they arrived. Called in the mutation that settles the session,
 * after the settlement. Returns how many were applied.
 */
export async function applyHeld(ctx: MutationCtx, citizen: Id<"citizens">, mode: string): Promise<number> {
  let applied = 0;
  for (const held of await heldFor(ctx, citizen, mode)) {
    await ctx.db.delete("heldReversals", held._id);
    // Each reads the payment afresh: the one before it moved what was reversed.
    const row = await ctx.db.get("stripePayments", held.payment);
    if (!row) continue;
    await applyReversal(ctx, row, held.reversedCents, { reason: held.reason, stripe: held.stripe });
    applied++;
  }
  return applied;
}

/** Records a Stripe event the law refused, as set aside with the reason, so the money stays in sight. Once only. */
export const setAsideStripeEvent = internalMutation({
  args: { eventId: v.string(), type: v.string(), mode: vMode, reason: v.string(), amountCents: v.union(v.number(), v.null()), citizen: v.union(v.string(), v.null()) },
  handler: async (ctx, a): Promise<string> => {
    if (await seen(ctx, a.eventId)) return "duplicate";
    return await markEvent(ctx, a, `set aside: ${a.reason}`, { citizen: a.citizen });
  },
});

/** Payments that arrived but were set aside, with their amounts, newest first. For the sovereign (CLI). */
export const setAsideEvents = internalQuery({
  args: {},
  handler: async (ctx) => {
    const mode = currentMode();
    if (mode === null) return [];
    const rows = await ctx.db
      .query("stripeEvents")
      .withIndex("by_set_aside", (q) => q.eq("setAside", true).eq("mode", mode))
      .order("desc")
      .take(200);
    return rows.map((r) => ({ eventId: r.eventId, type: r.type, at: r.at, amountCents: r.amountCents ?? null, citizen: r.citizen ?? null, outcome: r.outcome }));
  },
});

type Json = Record<string, unknown>;
const str = (x: unknown): string | null => (typeof x === "string" && x.length > 0 ? x : null);
const objOf = (x: unknown): Json => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Json) : {});
const idOf = (x: unknown): string | null => str(x) ?? str(objOf(x).id);

/** The charge and balance transaction behind a payment intent, for reconciling the books later. Best effort. */
async function chargeIds(paymentIntent: string | null): Promise<{ chargeId: string | null; balanceTransactionId: string | null }> {
  if (!paymentIntent) return { chargeId: null, balanceTransactionId: null };
  try {
    const pi = await stripeRequest<Json>("GET", `/v1/payment_intents/${encodeURIComponent(paymentIntent)}`, { expand: ["latest_charge"] });
    const charge = objOf(pi.latest_charge);
    return { chargeId: idOf(pi.latest_charge), balanceTransactionId: idOf(charge.balance_transaction) };
  } catch {
    return { chargeId: null, balanceTransactionId: null };
  }
}

/** The payment intent that paid an invoice. Best effort. */
async function invoicePaymentIntent(invoiceId: string): Promise<string | null> {
  try {
    const list = await stripeRequest<{ data: Json[] }>("GET", "/v1/invoice_payments", { invoice: invoiceId, limit: 3 });
    for (const p of list.data) {
      const pi = idOf(objOf(p.payment).payment_intent);
      if (pi) return pi;
    }
  } catch {
    /* recorded without it */
  }
  return null;
}

type Plan = Omit<Record_, "eventId" | "type" | "mode">;

const ignore = (note: string): Plan => ({
  objectKey: null,
  citizen: null,
  customerId: null,
  kind: null,
  payload: null,
  note,
  aside: null,
  amountCents: null,
  reversal: null,
});

/** Turns a verified Stripe event into what to record. Reads Stripe for charge ids; changes nothing. */
async function plan(event: Json, mode: StripeMode): Promise<Plan> {
  const type = str(event.type) ?? "";
  const object = objOf(objOf(event.data).object);
  const eventId = str(event.id) as string;
  // Stripe's own time for the event, so an older one never overwrites newer state.
  const stripeAt = typeof event.created === "number" ? event.created * 1000 : Date.now();

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const meta = objOf(object.metadata);
    if (object.mode !== "payment") return ignore("a subscription checkout; its invoice records the dues");
    if (meta.holo_kind === "invite_gift") return await planInviteGift(object, meta, eventId, mode);
    if (meta.holo_kind !== "tokens") return ignore("not a Holo token checkout");
    if (object.payment_status !== "paid") return ignore(`payment status ${String(object.payment_status)}`);
    const citizen = str(object.client_reference_id);
    const priceCents = typeof object.amount_total === "number" ? object.amount_total : null;
    const base = { ...ignore(""), citizen, customerId: idOf(object.customer), amountCents: priceCents };
    if (object.currency !== "usd") return { ...base, aside: "not paid in US dollars" };
    if (citizen === null || citizen !== str(meta.citizen)) return { ...base, aside: "the session names no citizen" };
    // The amounts come from what Stripe charged, under the law in force now; the session's metadata is only checked against it.
    const money = LAW.civil.money;
    if (priceCents === null || priceCents % 100 !== 0 || !money.tokenPacksUsd.includes(priceCents / 100)) {
      return { ...base, aside: `${priceCents ?? "no"} cents is not the price of a token pack in the law in force` };
    }
    if (Number(meta.pack_usd) * 100 !== priceCents) return { ...base, aside: "the amount charged is not the price of the pack on the session" };
    const split = tryTokenSplit(priceCents, money.tokenSurcharge, money.reserveShare);
    if (split === null) return { ...base, aside: "the law in force cannot split this payment" };
    const paymentIntentId = idOf(object.payment_intent);
    const sessionId = str(object.id) as string;
    return {
      ...base,
      objectKey: sessionId,
      kind: "tokens.purchased",
      payload: {
        packUsd: priceCents / 100,
        priceCents,
        reserveCents: split.reserveCents,
        surchargeCents: split.surchargeCents,
        creditMicros: split.creditMicros,
        mode,
        stripe: { eventId, sessionId, customerId: idOf(object.customer), paymentIntentId, ...(await chargeIds(paymentIntentId)) },
      },
    };
  }

  if (type === "invoice.paid") {
    const details = objOf(objOf(object.parent).subscription_details);
    const meta = objOf(details.metadata);
    if (meta.holo_kind !== "dues") return ignore("not a Holo dues invoice");
    const invoiceId = str(object.id) as string;
    const amountCents = typeof object.amount_paid === "number" ? object.amount_paid : null;
    const base = { ...ignore(""), citizen: str(meta.citizen), customerId: idOf(object.customer), amountCents };
    if (object.currency !== "usd") return { ...base, aside: "not paid in US dollars" };
    if (amountCents === null) return { ...base, aside: "the invoice shows no amount paid" };
    const lines = objOf(object.lines).data;
    const period = objOf(Array.isArray(lines) && lines.length > 0 ? objOf(lines[0]).period : null);
    const start = typeof period.start === "number" ? period.start : (object.period_start as number);
    const end = typeof period.end === "number" ? period.end : (object.period_end as number);
    const paymentIntentId = amountCents > 0 ? await invoicePaymentIntent(invoiceId) : null;
    return {
      ...base,
      objectKey: invoiceId,
      kind: "dues.paid",
      payload: {
        amountCents,
        periodStart: start * 1000,
        periodEnd: end * 1000,
        mode,
        stripeAt,
        stripe: {
          eventId,
          invoiceId,
          subscriptionId: idOf(details.subscription),
          customerId: idOf(object.customer),
          paymentIntentId,
          ...(await chargeIds(paymentIntentId)),
        },
      },
    };
  }

  if (type === "customer.subscription.deleted" || (type === "customer.subscription.updated" && object.status === "unpaid")) {
    const meta = objOf(object.metadata);
    if (meta.holo_kind !== "dues") return ignore("not a Holo dues subscription");
    const ended = type === "customer.subscription.deleted";
    return {
      ...ignore(""),
      citizen: str(meta.citizen),
      customerId: idOf(object.customer),
      kind: "dues.lapsed",
      payload: {
        reason: ended ? "The dues subscription was cancelled." : "The dues went unpaid.",
        ended,
        mode,
        stripeAt,
        stripe: { eventId, subscriptionId: str(object.id), customerId: idOf(object.customer) },
      },
    };
  }

  // Money Stripe took back. Holo only records it; nothing here starts a refund.
  if (type === "charge.refunded" || type === "charge.dispute.created") {
    const refund = type === "charge.refunded";
    const amount = refund ? object.amount_refunded : object.amount;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) return ignore("no amount taken back");
    const chargeId = refund ? str(object.id) : idOf(object.charge);
    const paymentIntentId = idOf(object.payment_intent);
    const refunds = objOf(object.refunds).data;
    return {
      ...ignore(""),
      objectKey: refund ? null : str(object.id),
      kind: "payment.reversed",
      amountCents: amount,
      reversal: { paymentIntentId, chargeId, amountCents: amount, cumulative: refund },
      payload: {
        reason: refund ? "refund" : "dispute",
        stripe: {
          eventId,
          chargeId,
          paymentIntentId,
          ...(refund
            ? { refundId: Array.isArray(refunds) && refunds.length > 0 ? idOf(refunds[0]) : null }
            : { disputeId: str(object.id) }),
        },
      },
    };
  }

  return ignore(`not a kind Holo records (${type})`);
}

/** A paid checkout for an invitation's gifts: exactly the law's gift for each place, split on the books like a token purchase. */
async function planInviteGift(object: Json, meta: Json, eventId: string, mode: StripeMode): Promise<Plan> {
  if (object.payment_status !== "paid") return ignore(`payment status ${String(object.payment_status)}`);
  const citizen = str(object.client_reference_id);
  const priceCents = typeof object.amount_total === "number" ? object.amount_total : null;
  const base = { ...ignore(""), citizen, customerId: idOf(object.customer), amountCents: priceCents };
  if (object.currency !== "usd") return { ...base, aside: "not paid in US dollars" };
  if (citizen === null || citizen !== str(meta.citizen)) return { ...base, aside: "the session names no citizen" };
  const uses = Number(meta.uses);
  const giftMicros = inviteGiftMicros();
  if (!Number.isInteger(uses) || uses < 1 || giftMicros === 0 || priceCents === null || priceCents * MICROS_PER_CENT !== uses * giftMicros) {
    return { ...base, aside: "the amount charged is not the law's gift for the places on the session" };
  }
  const money = LAW.civil.money;
  const split = tryTokenSplit(priceCents, money.tokenSurcharge, money.reserveShare);
  if (split === null) return { ...base, aside: "the law in force cannot split this payment" };
  const paymentIntentId = idOf(object.payment_intent);
  const sessionId = str(object.id) as string;
  return {
    ...base,
    objectKey: sessionId,
    kind: "invite.funded",
    payload: {
      uses,
      giftMicros,
      priceCents,
      reserveCents: split.reserveCents,
      surchargeCents: split.surchargeCents,
      mode,
      stripe: { eventId, sessionId, customerId: idOf(object.customer), paymentIntentId, ...(await chargeIds(paymentIntentId)) },
    },
  };
}

const answer = (status: number, message: string) =>
  new Response(JSON.stringify({ message }), { status, headers: { "Content-Type": "application/json" } });

/**
 * POST /stripe/webhook. Refuses with 400 anything not signed by Stripe with
 * this deployment's STRIPE_WEBHOOK_SECRET within five minutes, and anything
 * whose live or sandbox mode disagrees with the deployment's key. The body is
 * not read as JSON until the signature checks out. A signed event the law
 * will not record is set aside and answered with 200, so Stripe does not
 * retry it for days.
 */
export const stripeWebhook = httpAction(async (ctx, request) => {
  const account = stripeKey();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!account || !secret) return answer(503, NOT_OPEN);
  const body = await request.text();
  if (body.length > 512 * 1024) return answer(400, "Too large.");
  const ok = await verifyWebhook(body, request.headers.get("Stripe-Signature"), secret, Math.floor(Date.now() / 1000));
  if (!ok) return answer(400, "Bad signature.");

  let event: Json;
  try {
    event = objOf(JSON.parse(body));
  } catch {
    return answer(400, "Not JSON.");
  }
  const eventId = str(event.id);
  if (!eventId || typeof event.livemode !== "boolean") return answer(400, "Not a Stripe event.");
  const eventMode: StripeMode = event.livemode ? "live" : "sandbox";
  if (eventMode !== account.mode) return answer(400, `A ${eventMode} event cannot be recorded by a ${account.mode} deployment.`);

  const type = str(event.type) ?? "unknown";
  const planned = await plan(event, eventMode);
  let outcome: string;
  try {
    outcome = await ctx.runMutation(internal.payments.applyStripeEvent, { eventId, type, mode: eventMode, ...planned });
  } catch (e) {
    const data = e instanceof ConvexError ? (e.data as { message?: string }) : null;
    const reason = data?.message ?? (e instanceof Error ? e.message : "it could not be recorded");
    outcome = await ctx.runMutation(internal.payments.setAsideStripeEvent, {
      eventId,
      type,
      mode: eventMode,
      reason,
      amountCents: planned.amountCents,
      citizen: planned.citizen,
    });
  }
  console.log(`stripe webhook ${eventId} ${type}: ${outcome}`);
  return answer(200, outcome);
});

/** A citizen's dues status in one mode's books, for actions. */
export const duesOf = internalQuery({
  args: { citizen: v.id("citizens"), mode: vMode },
  handler: async (ctx, { citizen, mode }): Promise<Doc<"dues"> | null> =>
    await ctx.db
      .query("dues")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
      .unique(),
});
