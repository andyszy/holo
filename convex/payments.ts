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
 * and Checkout Sessions.
 */
import { type Infer, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { type ActionCtx, httpAction, internalMutation, internalQuery, query } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { citizenAction } from "./functions";
import { LAW } from "./law";
import { balance } from "./ledger";
import { appendEvent } from "./log";
import {
  DUES_LOOKUP_KEY,
  NOT_OPEN,
  StripeError,
  type StripeMode,
  TOKENS_PRODUCT_ID,
  keyMode,
  stripeKey,
  stripeRequest,
  verifyWebhook,
} from "./stripe";
import { available } from "./tokens";
import { tokenSplit } from "../src/law/money";

const vMode = v.union(v.literal("live"), v.literal("sandbox"));

// ---------------------------------------------------------------------------
// What a citizen sees

const vEntry = v.object({
  kind: v.union(v.literal("purchase"), v.literal("grant"), v.literal("draw")),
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
  /** Building balance, micro-dollars of model cost. */
  balanceMicros: v.number(),
  packsUsd: v.array(v.number()),
  tokenSurcharge: v.number(),
  recent: v.array(vEntry),
  /** The two funds' balances, in cents. Citizens may read them; visitors may not. */
  treasuryCents: v.number(),
  reserveCents: v.number(),
});
export type Account = Infer<typeof vAccount>;

/** The signed-in citizen's own dues, balance and recent entries. Null for visitors. */
export const account = query({
  args: {},
  returns: v.union(v.null(), vAccount),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (me === null) return null;
    const recent = await ctx.db
      .query("tokenEntries")
      .withIndex("by_citizen", (q) => q.eq("citizen", me._id))
      .order("desc")
      .take(10);
    const dues = await ctx.db
      .query("dues")
      .withIndex("by_citizen", (q) => q.eq("citizen", me._id))
      .unique();
    const money = LAW.civil.money;
    return {
      name: me.name,
      open: stripeKey() !== null,
      mode: keyMode(process.env.STRIPE_SECRET_KEY),
      dues: { usdPerMonth: money.duesUsdPerMonth, paidThrough: dues?.paidThrough || null, lapsedAt: dues?.lapsedAt ?? null },
      balanceMicros: await available(ctx, me._id),
      packsUsd: [...money.tokenPacksUsd],
      tokenSurcharge: money.tokenSurcharge,
      recent: recent.map((e) => ({ kind: e.kind, micros: e.micros, balanceAfterMicros: e.balanceAfterMicros, at: e.at })),
      treasuryCents: await balance(ctx, "treasury"),
      reserveCents: await balance(ctx, "reserve"),
    };
  },
});

// ---------------------------------------------------------------------------
// Starting a payment

/** Where Stripe may send the browser back: this deployment's own site, or a local dev server. */
function returnOrigin(origin: string): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    refuse("BAD_ORIGIN", "That is not a web address.");
  }
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  const site = process.env.HOLO_SITE_URL;
  const own = site ? (() => {
    try {
      return new URL(site).origin === url.origin;
    } catch {
      return false;
    }
  })() : false;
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

async function stripeOrRefuse<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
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
    const dues = await ctx.runQuery(internal.payments.duesOf, { citizen: c._id });
    if (dues && dues.paidThrough > Date.now() && dues.lapsedAt === undefined) {
      refuse("ALREADY_PAID", "Your dues are already paid. They renew each month by themselves.");
    }
    return await stripeOrRefuse(async () => {
      const prices = await stripeRequest<{ data: { id: string; unit_amount: number }[] }>("GET", "/v1/prices", {
        lookup_keys: [DUES_LOOKUP_KEY],
        active: true,
      });
      const price = prices.data[0];
      if (!price) refuse("NOT_OPEN", `${NOT_OPEN} (The dues price is missing.)`);
      const customerId = await customer(ctx, c, mode);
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
          metadata: { citizen: c._id, holo_kind: "tokens", pack_usd: String(packUsd) },
          payment_intent_data: { metadata: { citizen: c._id, holo_kind: "tokens", pack_usd: String(packUsd) } },
          success_url: `${back}/account?paid=tokens`,
          cancel_url: `${back}/account`,
        },
        `holo-tokens-${c._id}-${crypto.randomUUID()}`,
      );
      return { url: session.url };
    });
  },
});

// ---------------------------------------------------------------------------
// The webhook: the only place money is recorded

const vRecord = v.object({
  eventId: v.string(),
  type: v.string(),
  mode: vMode,
  /** The Stripe object this is about (a session or invoice id), recorded once too. */
  objectKey: v.union(v.string(), v.null()),
  /** The citizen the server named on the session or subscription, if any. */
  citizen: v.union(v.string(), v.null()),
  customerId: v.union(v.string(), v.null()),
  /** What to append, or null to record the event as seen and do nothing. */
  kind: v.union(v.literal("dues.paid"), v.literal("dues.lapsed"), v.literal("tokens.purchased"), v.null()),
  payload: v.any(),
  note: v.string(),
});

/**
 * Records one verified Stripe event, once. Internal: only the webhook calls it.
 * Returns what it did.
 */
export const recordStripeEvent = internalMutation({
  args: vRecord,
  handler: async (ctx, a): Promise<string> => {
    const seen = async (key: string) =>
      (await ctx.db
        .query("stripeEvents")
        .withIndex("by_event_id", (q) => q.eq("eventId", key))
        .first()) !== null;
    if (await seen(a.eventId)) return "duplicate";
    const at = Date.now();
    const mark = async (outcome: string) => {
      await ctx.db.insert("stripeEvents", { eventId: a.eventId, type: a.type, mode: a.mode, at, outcome });
      return outcome;
    };
    if (a.kind === null) return await mark(`ignored: ${a.note}`);
    if (a.objectKey !== null && (await seen(a.objectKey))) return await mark(`duplicate of ${a.objectKey}`);

    // Who: the citizen the server named, checked against the customer the server made.
    const byCustomer = a.customerId
      ? await ctx.db
          .query("stripeCustomers")
          .withIndex("by_customer", (q) => q.eq("customerId", a.customerId as string))
          .first()
      : null;
    const named = a.citizen ? ctx.db.normalizeId("citizens", a.citizen) : null;
    const citizen: Id<"citizens"> | null = named ?? byCustomer?.citizen ?? null;
    if (citizen === null || !(await ctx.db.get("citizens", citizen))) return await mark("set aside: no citizen named");
    if (byCustomer && byCustomer.citizen !== citizen) return await mark("set aside: the customer belongs to another citizen");

    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: citizen },
      kind: a.kind,
      payload: a.payload,
      visibility: "private",
    });
    if (a.objectKey !== null) {
      await ctx.db.insert("stripeEvents", { eventId: a.objectKey, type: a.type, mode: a.mode, at, outcome: `object of ${a.eventId}` });
    }
    return await mark(`recorded ${a.kind}`);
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

type Plan = Omit<Infer<typeof vRecord>, "eventId" | "type" | "mode">;

const ignore = (note: string): Plan => ({ objectKey: null, citizen: null, customerId: null, kind: null, payload: null, note });

/** Turns a verified Stripe event into what to record. Reads Stripe for charge ids; changes nothing. */
async function plan(event: Json, mode: StripeMode): Promise<Plan> {
  const type = str(event.type) ?? "";
  const object = objOf(objOf(event.data).object);
  const eventId = str(event.id) as string;

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const meta = objOf(object.metadata);
    if (object.mode !== "payment") return ignore("a subscription checkout; its invoice records the dues");
    if (meta.holo_kind !== "tokens") return ignore("not a Holo token checkout");
    if (object.payment_status !== "paid") return ignore(`payment status ${String(object.payment_status)}`);
    if (object.currency !== "usd") return ignore("not in US dollars");
    const citizen = str(object.client_reference_id);
    if (citizen === null || citizen !== str(meta.citizen)) return ignore("the session names no citizen");
    const packUsd = Number(meta.pack_usd);
    const priceCents = object.amount_total;
    if (typeof priceCents !== "number" || priceCents !== packUsd * 100) return ignore("the amount is not the pack's price");
    const money = LAW.civil.money;
    const split = tokenSplit(priceCents, money.tokenSurcharge, money.reserveShare);
    const paymentIntentId = idOf(object.payment_intent);
    const sessionId = str(object.id) as string;
    return {
      objectKey: sessionId,
      citizen,
      customerId: idOf(object.customer),
      kind: "tokens.purchased",
      note: "",
      payload: {
        packUsd,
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
    if (object.currency !== "usd") return ignore("not in US dollars");
    const invoiceId = str(object.id) as string;
    const amountCents = object.amount_paid;
    if (typeof amountCents !== "number") return ignore("no amount paid");
    const lines = objOf(object.lines).data;
    const period = objOf(Array.isArray(lines) && lines.length > 0 ? objOf(lines[0]).period : null);
    const start = typeof period.start === "number" ? period.start : (object.period_start as number);
    const end = typeof period.end === "number" ? period.end : (object.period_end as number);
    const paymentIntentId = amountCents > 0 ? await invoicePaymentIntent(invoiceId) : null;
    return {
      objectKey: invoiceId,
      citizen: str(meta.citizen),
      customerId: idOf(object.customer),
      kind: "dues.paid",
      note: "",
      payload: {
        amountCents,
        periodStart: start * 1000,
        periodEnd: end * 1000,
        mode,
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
    return {
      objectKey: null,
      citizen: str(meta.citizen),
      customerId: idOf(object.customer),
      kind: "dues.lapsed",
      note: "",
      payload: {
        reason: type === "customer.subscription.deleted" ? "The dues subscription was cancelled." : "The dues went unpaid.",
        mode,
        stripe: { eventId, subscriptionId: str(object.id), customerId: idOf(object.customer) },
      },
    };
  }

  return ignore(`not a kind Holo records (${type})`);
}

const answer = (status: number, message: string) =>
  new Response(JSON.stringify({ message }), { status, headers: { "Content-Type": "application/json" } });

/**
 * POST /stripe/webhook. Refuses with 400 anything not signed by Stripe with
 * this deployment's STRIPE_WEBHOOK_SECRET within five minutes, and anything
 * whose live or sandbox mode disagrees with the deployment's key. The body is
 * not read as JSON until the signature checks out.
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

  const outcome = await ctx.runMutation(internal.payments.recordStripeEvent, {
    eventId,
    type: str(event.type) ?? "unknown",
    mode: eventMode,
    ...(await plan(event, eventMode)),
  });
  console.log(`stripe webhook ${eventId} ${str(event.type)}: ${outcome}`);
  return answer(200, outcome);
});

/** A citizen's dues status, for actions. */
export const duesOf = internalQuery({
  args: { citizen: v.id("citizens") },
  handler: async (ctx, { citizen }): Promise<Doc<"dues"> | null> =>
    await ctx.db
      .query("dues")
      .withIndex("by_citizen", (q) => q.eq("citizen", citizen))
      .unique(),
});
