/**
 * Charter: the payment review's findings, each proven. Live and sandbox are
 * separate books; refunds and disputes are recorded and never take back more
 * than was paid; what the law refuses is set aside in sight, never retried
 * for days; dues follow one subscription in Stripe's own order; every
 * micro-dollar of a pack is explained; payments are authored by Stripe.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { balance } from "../../convex/ledger";
import { returnOrigin } from "../../convex/payments";
import { signWebhook } from "../../convex/stripe";
import { MICROS_PER_CENT, tryTokenSplit } from "../../src/law/money";
import { sessionIdentity, world, type World } from "../setup";
import { serverSources } from "./source";

const SECRET = "whsec_test_review_0123456789abcdef";
const SANDBOX = "sk_test_charter_not_a_real_key";
const LIVE = "sk_live_charter_not_a_real_key";

/** Answers for the few Stripe reads the server makes; every other Stripe call fails. */
let stripeAnswers: Record<string, unknown> = {};

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = SANDBOX;
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.HOLO_SITE_URL = "http://localhost:4391";
  stripeAnswers = {};
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith("https://api.stripe.com")) return real(input, init);
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    const hit = stripeAnswers[`${method} ${path}`];
    if (hit === undefined) return Promise.reject(new Error("no network in tests"));
    return Promise.resolve(new Response(JSON.stringify(hit), { status: 200, headers: { "Content-Type": "application/json" } }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.HOLO_SITE_URL;
});

async function signedInAndy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  const id = (await t.run((ctx) => ctx.db.query("citizens").first()))!._id;
  return { id, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

/** A second, real citizen (inserted directly: sign-up is closed by law). */
async function bob(t: World): Promise<Id<"citizens">> {
  return await t.run((ctx) => ctx.db.insert("citizens", { name: "bob", role: "citizen", foundedAt: Date.now() }));
}

let n = 0;
const next = () => ++n;

function tokens(citizen: string, packUsd: number, over: { amount?: number; ref?: string; customer?: string } = {}) {
  const i = next();
  return {
    id: `evt_tok_${i}`,
    type: "checkout.session.completed",
    livemode: false,
    created: 1_900_000_000 + i,
    data: {
      object: {
        id: `cs_test_${i}`,
        mode: "payment",
        payment_status: "paid",
        currency: "usd",
        amount_total: over.amount ?? packUsd * 100,
        client_reference_id: over.ref ?? citizen,
        customer: over.customer ?? "cus_andy",
        payment_intent: `pi_tok_${i}`,
        metadata: { citizen, holo_kind: "tokens", pack_usd: String(packUsd) },
      },
    },
  };
}

function invoicePaid(citizen: string, amountPaid: number, subscription: string, created: number, invoice = `in_${next()}`) {
  return {
    id: `evt_inv_${next()}`,
    type: "invoice.paid",
    livemode: false,
    created,
    data: {
      object: {
        id: invoice,
        currency: "usd",
        amount_paid: amountPaid,
        customer: "cus_andy",
        parent: { subscription_details: { subscription, metadata: { citizen, holo_kind: "dues" } } },
        lines: { data: [{ period: { start: created, end: created + 30 * 86_400 } }] },
      },
    },
  };
}

function subscriptionDeleted(citizen: string, subscription: string, created: number) {
  return {
    id: `evt_del_${next()}`,
    type: "customer.subscription.deleted",
    livemode: false,
    created,
    data: { object: { id: subscription, customer: "cus_andy", metadata: { citizen, holo_kind: "dues" } } },
  };
}

const refunded = (paymentIntent: string, amountRefunded: number, id = `evt_ref_${next()}`) => ({
  id,
  type: "charge.refunded",
  livemode: false,
  created: 1_950_000_000,
  data: { object: { id: `ch_for_${paymentIntent}`, payment_intent: paymentIntent, amount_refunded: amountRefunded } },
});

const disputed = (paymentIntent: string | null, charge: string, amount: number) => ({
  id: `evt_dsp_${next()}`,
  type: "charge.dispute.created",
  livemode: false,
  created: 1_950_000_000,
  data: { object: { id: `dp_${next()}`, charge, payment_intent: paymentIntent, amount } },
});

async function deliver(t: World, event: unknown): Promise<string> {
  const body = JSON.stringify(event);
  const at = Math.floor(Date.now() / 1000);
  const res = await t.fetch("/stripe/webhook", {
    method: "POST",
    headers: { "Stripe-Signature": `t=${at},v1=${await signWebhook(body, at, SECRET)}` },
    body,
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { message: string }).message;
}

async function books(t: World) {
  return await t.run(async (ctx) => ({
    treasury: await ctx.db.query("treasury").collect(),
    reserve: await ctx.db.query("reserve").collect(),
    balances: await ctx.db.query("tokenBalances").collect(),
    events: await ctx.db.query("events").collect(),
    dues: await ctx.db.query("dues").collect(),
  }));
}

const fundBalance = (t: World, ledger: "treasury" | "reserve", mode: "live" | "sandbox") => t.run((ctx) => balance(ctx, ledger, mode));

// 1 -----------------------------------------------------------------------

test("sandbox money can never be spent, counted or shown as live money", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect(await deliver(t, tokens(andy.id, 5))).toBe("recorded tokens.purchased");
  expect(await deliver(t, invoicePaid(andy.id, 100, "sub_a", 1_900_000_100))).toBe("recorded dues.paid");
  const sandbox = await andy.as.query(api.payments.account, {});
  expect(sandbox).toMatchObject({ mode: "sandbox", balanceMicros: 5_000_000, treasuryCents: 155, reserveCents: 60 });

  // The same deployment switched to a live key sees none of it.
  process.env.STRIPE_SECRET_KEY = LIVE;
  const live = await andy.as.query(api.payments.account, {});
  expect(live).toMatchObject({ open: true, mode: "live", balanceMicros: 0, treasuryCents: 0, reserveCents: 0, recent: [] });
  expect(live?.dues.paidThrough).toBeNull();
  await expect(t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 1, memo: "live build" })).rejects.toThrow(/INSUFFICIENT_BALANCE/);

  // The wall: live books are walled by the live treasury only.
  const steward = { kind: "system" as const, name: "steward" as const };
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "sovereign" },
    kind: "payment.received",
    payload: { source: "subsidy", amountCents: 100, memo: "live subsidy" },
    visibility: "public",
  });
  await t.mutation(internal.log.append, { reality: "main", author: steward, kind: "treasury.spent", payload: { kind: "compute", amountCents: 90, memo: "x" }, visibility: "public" });
  // The live treasury is empty, so the live reserve may pay, though the sandbox treasury holds 155 cents.
  await t.mutation(internal.log.append, { reality: "main", author: steward, kind: "reserve.spent", payload: { kind: "emergency_compute", amountCents: 5, memo: "x" }, visibility: "public" });
  expect([await fundBalance(t, "treasury", "live"), await fundBalance(t, "reserve", "live")]).toEqual([0, 5]);
  // A grant made now lands in the live books.
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "live gift" });
  expect((await andy.as.query(api.payments.account, {}))?.balanceMicros).toBe(1_000_000);

  // Back in sandbox: the sandbox books are as they were, and the sandbox wall still stands.
  process.env.STRIPE_SECRET_KEY = SANDBOX;
  expect(await andy.as.query(api.payments.account, {})).toMatchObject({ balanceMicros: 5_000_000, treasuryCents: 155, reserveCents: 60 });
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: steward, kind: "reserve.spent", payload: { kind: "emergency_compute", amountCents: 5, memo: "x" }, visibility: "public" }),
  ).rejects.toThrow(/RESERVE_WALLED/);

  // No key: nothing shown, nothing spendable.
  delete process.env.STRIPE_SECRET_KEY;
  expect(await andy.as.query(api.payments.account, {})).toMatchObject({ open: false, mode: null, balanceMicros: 0, treasuryCents: 0, reserveCents: 0 });
  await expect(t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 1, memo: "x" })).rejects.toThrow(/NOT_OPEN/);
  // Every money row carries its mode.
  const b = await books(t);
  for (const row of [...b.treasury, ...b.reserve, ...b.balances, ...b.dues]) expect(["live", "sandbox"]).toContain(row.mode);
});

// 2 -----------------------------------------------------------------------

test("a refund before spending takes the credit back; the reserve is untouched and the treasury records it all", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const purchase = tokens(andy.id, 5);
  await deliver(t, purchase);
  expect(await deliver(t, refunded(purchase.data.object.payment_intent, 500))).toBe("recorded payment.reversed");
  const b = await books(t);
  expect(b.balances.map((r) => r.micros)).toEqual([0]);
  expect(b.reserve.map((r) => [r.kind, r.amountCents])).toEqual([["reserve_share", 50]]);
  expect(b.treasury.map((r) => [r.kind, r.amountCents, r.balanceAfterCents])).toEqual([
    ["surcharge", 65, 65],
    ["reversal", 500, -435],
  ]);
  const event = b.events.find((e) => e.kind === "payment.reversed")!;
  expect(event.author).toEqual({ kind: "system", name: "stripe" });
  expect(event.payload).toMatchObject({ citizen: andy.id, for: "tokens", reason: "refund", reversedCents: 500, clawbackMicros: 5_000_000, shortfallMicros: 0 });
});

test("after a refund leaves the treasury in debt, the next payment is still recorded", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const purchase = tokens(andy.id, 5);
  await deliver(t, purchase);
  await deliver(t, refunded(purchase.data.object.payment_intent, 500));
  expect(await deliver(t, tokens(andy.id, 5))).toBe("recorded tokens.purchased");
  const b = await books(t);
  expect(b.treasury.map((r) => [r.kind, r.amountCents, r.balanceAfterCents])).toEqual([
    ["surcharge", 65, 65],
    ["reversal", 500, -435],
    ["surcharge", 65, -370],
  ]);
  expect(b.balances.map((r) => r.micros)).toEqual([5_000_000]);
});

test("a refund after the credit was spent takes what is left and records the shortfall", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const purchase = tokens(andy.id, 5);
  await deliver(t, purchase);
  // 3,000,000 of cost draws 3,900,000 at cost plus 30%.
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 3_000_000, memo: "a house" });
  await deliver(t, refunded(purchase.data.object.payment_intent, 500));
  const b = await books(t);
  expect(b.balances.map((r) => r.micros)).toEqual([0]);
  expect(b.events.find((e) => e.kind === "payment.reversed")?.payload).toMatchObject({ clawbackMicros: 5_000_000, shortfallMicros: 3_900_000 });
});

test("the same reversal twice, or a refund and then a dispute, never takes back more than was paid", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const purchase = tokens(andy.id, 5);
  await deliver(t, purchase);
  const refund = refunded(purchase.data.object.payment_intent, 500);
  await deliver(t, refund);
  const before = await books(t);
  expect(await deliver(t, refund)).toBe("duplicate");
  expect(await deliver(t, disputed(purchase.data.object.payment_intent, "ch_x", 500))).toBe("nothing more to reverse");
  const after = await books(t);
  expect(after.treasury).toEqual(before.treasury);
  expect(after.balances).toEqual(before.balances);
});

test("a partial refund reverses in proportion, and the rest later adds up to exactly the credit", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const purchase = tokens(andy.id, 5);
  await deliver(t, purchase);
  const pi = purchase.data.object.payment_intent;
  await deliver(t, refunded(pi, 250));
  expect((await books(t)).balances.map((r) => r.micros)).toEqual([2_500_000]);
  await deliver(t, refunded(pi, 500)); // Stripe reports the running total
  const b = await books(t);
  expect(b.balances.map((r) => r.micros)).toEqual([0]);
  expect(b.treasury.filter((r) => r.kind === "reversal").map((r) => r.amountCents)).toEqual([250, 250]);
});

test("a disputed dues payment lapses the dues", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  stripeAnswers = {
    "GET /v1/invoice_payments": { data: [{ payment: { payment_intent: "pi_dues_1" } }] },
    "GET /v1/payment_intents/pi_dues_1": { latest_charge: { id: "ch_dues_1", balance_transaction: "txn_1" } },
  };
  await deliver(t, invoicePaid(andy.id, 100, "sub_a", Math.floor(Date.now() / 1000)));
  expect((await andy.as.query(api.payments.account, {}))?.dues.lapsedAt).toBeNull();
  expect(await deliver(t, disputed(null, "ch_dues_1", 100))).toBe("recorded payment.reversed");
  const account = await andy.as.query(api.payments.account, {});
  expect(account?.dues.lapsedAt).not.toBeNull();
  expect(account).toMatchObject({ reserveCents: 10, treasuryCents: -10 });
});

test("payment.reversed can be appended by no public or citizen-callable function", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  for (const author of [{ kind: "citizen" as const, id: andy.id }, { kind: "system" as const, name: "sovereign" as const }]) {
    await expect(
      t.mutation(internal.log.append, { reality: "main", author, kind: "payment.reversed", payload: {}, visibility: "private" }),
    ).rejects.toThrow(/NOT_PERMITTED/);
  }
  // Only the webhook's internal path names the stripe author; only payments.ts appends the kind
  // (kinds.ts defines it, tokens.ts checks for it before taking credit back, billing.ts lists it for its citizen).
  for (const { file, code } of serverSources()) {
    if (code.includes('"payment.reversed"')) expect(["billing.ts", "kinds.ts", "payments.ts", "tokens.ts"]).toContain(file);
    if (/kind:\s*"payment\.reversed"/.test(code)) expect(file).toBe("payments.ts");
    if (/name:\s*"stripe"/.test(code)) expect(file).toBe("payments.ts");
  }
  const payments = serverSources().find((s) => s.file === "payments.ts")!.code;
  expect(payments).toMatch(/export const applyStripeEvent = internalMutation/);
  // And even with the stripe author, a reversal must match a payment the books counted.
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "stripe" }, kind: "payment.reversed", payload: { reason: "refund", mode: "sandbox", stripe: { eventId: "e" }, payment: "nope", reversedCents: 1 }, visibility: "private" }),
  ).rejects.toThrow(/NO_SUCH_PAYMENT/);
});

// 3 -----------------------------------------------------------------------

test("a pack dropped from law after checkout is set aside in sight, answered 200, and never retried", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const packs = LAW.civil.money.tokenPacksUsd as unknown as number[];
  const saved = [...packs];
  packs.splice(packs.indexOf(25), 1);
  try {
    expect(await deliver(t, tokens(andy.id, 25))).toMatch(/^set aside: 2500 cents is not the price of a token pack/);
  } finally {
    packs.splice(0, packs.length, ...saved);
  }
  expect((await books(t)).events.filter((e) => e.kind === "tokens.purchased")).toEqual([]);
  expect(await t.query(internal.payments.setAsideEvents, {})).toMatchObject([{ amountCents: 2500, citizen: andy.id }]);
  // The sovereign sees the count on the account page.
  expect((await andy.as.query(api.payments.account, {}))?.setAsideCount).toBe(1);
});

test("an amount that is not the session's pack, and an unknown citizen, are set aside", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect(await deliver(t, tokens(andy.id, 5, { amount: 1000 }))).toBe("set aside: the amount charged is not the price of the pack on the session");
  expect(await deliver(t, tokens("k57stranger00000000000000000000", 5))).toBe("set aside: no citizen named");
  expect((await t.query(internal.payments.setAsideEvents, {})).map((r) => r.amountCents)).toEqual([500, 1000]);
  expect((await books(t)).treasury).toEqual([]);
});

// 4 -----------------------------------------------------------------------

test("a late invoice.paid after the subscription was deleted does not clear the lapse", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect(await deliver(t, invoicePaid(andy.id, 0, "sub_a", 1_900_000_000))).toBe("recorded dues.paid");
  expect(await deliver(t, subscriptionDeleted(andy.id, "sub_a", 1_900_000_500))).toBe("recorded dues.lapsed");
  // Stripe delivers a newer-looking invoice for the ended subscription late, and an older one.
  expect(await deliver(t, invoicePaid(andy.id, 0, "sub_a", 1_900_000_900))).toMatch(/^set aside: That dues subscription has ended/);
  expect(await deliver(t, invoicePaid(andy.id, 0, "sub_a", 1_900_000_100))).toMatch(/^set aside: Stripe sent this before a newer change/);
  expect((await andy.as.query(api.payments.account, {}))?.dues.lapsedAt).not.toBeNull();
  // A new subscription after the lapse is taken up.
  expect(await deliver(t, invoicePaid(andy.id, 0, "sub_b", 1_900_001_000))).toBe("recorded dues.paid");
  expect((await andy.as.query(api.payments.account, {}))?.dues.lapsedAt).toBeNull();
});

test("events about a second subscription are set aside while the first is live", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await deliver(t, invoicePaid(andy.id, 100, "sub_a", 1_900_000_000));
  expect(await deliver(t, invoicePaid(andy.id, 100, "sub_b", 1_900_000_100))).toMatch(/^set aside: This citizen's dues are on another subscription/);
  expect(await deliver(t, subscriptionDeleted(andy.id, "sub_b", 1_900_000_200))).toMatch(/^set aside: This citizen's dues are on another subscription/);
  const b = await books(t);
  expect(b.treasury.map((r) => r.amountCents)).toEqual([90]);
  expect(b.dues.map((d) => [d.subscriptionId, d.lapsedAt])).toEqual([["sub_a", undefined]]);
});

test("two tabs cannot both open a dues checkout, and an existing subscription refuses a new one", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  stripeAnswers = {
    "POST /v1/customers": { id: "cus_andy" },
    "GET /v1/subscriptions": { data: [] },
    "GET /v1/prices": { data: [{ id: "price_1", unit_amount: 100 }] },
    "POST /v1/checkout/sessions": { url: "https://checkout.stripe.com/c/pay/x" },
  };
  expect(await andy.as.action(api.payments.startDuesCheckout, { origin: "http://localhost:4391" })).toEqual({ url: "https://checkout.stripe.com/c/pay/x" });
  await expect(andy.as.action(api.payments.startDuesCheckout, { origin: "http://localhost:4391" })).rejects.toThrow(/CHECKOUT_OPEN/);
  // After the hold runs out, Stripe's own list is checked.
  await t.run(async (ctx) => {
    for (const h of await ctx.db.query("checkoutHolds").collect()) await ctx.db.patch("checkoutHolds", h._id, { until: 0 });
  });
  stripeAnswers["GET /v1/subscriptions"] = { data: [{ status: "active" }] };
  await expect(andy.as.action(api.payments.startDuesCheckout, { origin: "http://localhost:4391" })).rejects.toThrow(/ALREADY_SUBSCRIBED/);
});

// 5 -----------------------------------------------------------------------

test("every cent of a pack is explained: reserve + surcharge + cost = the payment, and the balance is the whole payment", () => {
  const { tokenSurcharge, reserveShare, tokenPacksUsd } = LAW.civil.money;
  const prices = [...tokenPacksUsd.map((p) => p * 100), ...Array.from({ length: 100_000 }, (_, i) => i + 1)];
  for (const cents of prices) {
    const s = tryTokenSplit(cents, tokenSurcharge, reserveShare);
    if (s === null) continue;
    expect(s.reserveCents + s.surchargeCents + s.costCents).toBe(cents);
    expect(s.creditMicros).toBe(cents * MICROS_PER_CENT);
  }
});

test("a recorded purchase credits the amount paid, and its split is the old one", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await deliver(t, tokens(andy.id, 5));
  const p = (await books(t)).events.find((e) => e.kind === "tokens.purchased")?.payload;
  expect(p).toMatchObject({ priceCents: 500, reserveCents: 50, surchargeCents: 65, creditMicros: 5_000_000 });
  expect(p.roundingMicros).toBeUndefined();
});

// 6 -----------------------------------------------------------------------

test("payment events are authored by stripe and name the citizen; gifts by the sovereign; draws by the citizen", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await deliver(t, tokens(andy.id, 5));
  await deliver(t, invoicePaid(andy.id, 100, "sub_a", 1_900_000_000));
  await deliver(t, subscriptionDeleted(andy.id, "sub_a", 1_900_000_500));
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "gift" });
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 1, memo: "a pebble" });
  const byKind = Object.fromEntries((await books(t)).events.map((e) => [e.kind, e]));
  for (const kind of ["tokens.purchased", "dues.paid", "dues.lapsed"]) {
    expect(byKind[kind]!.author, kind).toEqual({ kind: "system", name: "stripe" });
    expect(byKind[kind]!.payload.citizen, kind).toBe(andy.id);
  }
  expect(byKind["tokens.granted"]!.author).toEqual({ kind: "system", name: "sovereign" });
  expect(byKind["tokens.drawn"]!.author).toEqual({ kind: "citizen", id: andy.id });
  // A citizen cannot write a payment event themselves.
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "citizen", id: andy.id }, kind: "tokens.purchased", payload: {}, visibility: "private" }),
  ).rejects.toThrow(/NOT_PERMITTED/);
});

// 8 -----------------------------------------------------------------------

test("returnOrigin: localhost only when the site itself is local", () => {
  process.env.HOLO_SITE_URL = "https://holo.example";
  expect(returnOrigin("https://holo.example/account")).toBe("https://holo.example");
  expect(() => returnOrigin("http://localhost:3000")).toThrow(/BAD_ORIGIN/);
  expect(() => returnOrigin("https://evil.example")).toThrow(/BAD_ORIGIN/);
  expect(() => returnOrigin("not a url")).toThrow(/BAD_ORIGIN/);
  process.env.HOLO_SITE_URL = "http://localhost:4391";
  expect(returnOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  expect(returnOrigin("http://127.0.0.1:4391")).toBe("http://127.0.0.1:4391");
  delete process.env.HOLO_SITE_URL;
  expect(() => returnOrigin("http://localhost:3000")).toThrow(/BAD_ORIGIN/);
});

// 9 -----------------------------------------------------------------------

test("a webhook naming another real citizen than the session's, or a customer of another citizen, is set aside", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const b = await bob(t);
  // The session's reference says bob, its metadata says andy: the server named no one consistently.
  expect(await deliver(t, tokens(andy.id, 5, { ref: b }))).toBe("set aside: the session names no citizen");
  // The customer is bob's, but the event names andy.
  await t.run((ctx) => ctx.db.insert("stripeCustomers", { citizen: b, mode: "sandbox", customerId: "cus_bob" }));
  expect(await deliver(t, tokens(andy.id, 5, { customer: "cus_bob" }))).toBe("set aside: the customer belongs to another citizen");
  expect((await books(t)).balances).toEqual([]);
});

test("dues.lapsed is recorded and shown", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect(await deliver(t, subscriptionDeleted(andy.id, "sub_a", 1_900_000_000))).toBe("recorded dues.lapsed");
  const account = await andy.as.query(api.payments.account, {});
  expect(account?.dues.lapsedAt).toBeGreaterThan(0);
  expect(account?.dues.paidThrough).toBeNull();
});

test("the same event delivered twice at once is recorded once", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const event = tokens(andy.id, 5);
  const outcomes = await Promise.all([deliver(t, event), deliver(t, event)]);
  expect(outcomes.sort()).toEqual(["duplicate", "recorded tokens.purchased"]);
  const b = await books(t);
  expect(b.balances.map((r) => r.micros)).toEqual([5_000_000]);
  expect(b.events.filter((e) => e.kind === "tokens.purchased")).toHaveLength(1);
});
