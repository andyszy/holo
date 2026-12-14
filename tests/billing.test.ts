/**
 * The Billing page's reads (convex/billing.ts) and how it words them
 * (src/app/ui/drawer/pages/transactions.ts): one list of everything that moved
 * a citizen's money, newest first; amounts under a cent that still read as
 * something; a citizen reads only their own; sandbox and live never mix; and
 * the card comes through as brand, last four and expiry only.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { cardOf, mergeRows, offersPortal, type TransactionRow } from "../convex/billing";
import { signWebhook } from "../convex/stripe";
import { DRAW_KINDS } from "../convex/tokens";
import { signInAgainLine } from "../src/app/ui/drawer/pages/ProfilePage";
import { cardLine, DRAW_LABELS, rowLabel, signedUsd } from "../src/app/ui/drawer/pages/transactions";
import { sessionIdentity, world, type World } from "./setup";

const SECRET = "whsec_test_billing_0123456789abcdef";

beforeEach(() => {
  // A made-up sandbox key: nothing here reaches Stripe.
  process.env.STRIPE_SECRET_KEY = "sk_test_billing_not_a_real_key";
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).startsWith("https://api.stripe.com") ? Promise.reject(new Error("no network in tests")) : real(input, init),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

type Signed = { id: Id<"citizens">; as: ReturnType<World["withIdentity"]> };

async function andy(t: World): Promise<Signed> {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  return { id: result.tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

async function invited(t: World, sovereign: Signed, name: string): Promise<Signed> {
  const { code } = await sovereign.as.mutation(api.invites.make, {});
  const result = await t.mutation(api.claim.redeemInvite, { code, name });
  if (result.status !== "complete") throw new Error("redeem failed");
  return { id: result.tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

let n = 0;
const next = () => ++n;

function pack(citizen: string, packUsd: number) {
  const i = next();
  return {
    id: `evt_pack_${i}`,
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_${i}`,
        mode: "payment",
        payment_status: "paid",
        currency: "usd",
        amount_total: packUsd * 100,
        client_reference_id: citizen,
        customer: `cus_${citizen}`,
        payment_intent: `pi_${i}`,
        metadata: { citizen, holo_kind: "tokens", pack_usd: String(packUsd) },
      },
    },
  };
}

function dues(citizen: string, amountPaid: number, start: number) {
  const i = next();
  return {
    id: `evt_dues_${i}`,
    type: "invoice.paid",
    livemode: false,
    created: start,
    data: {
      object: {
        id: `in_${i}`,
        currency: "usd",
        amount_paid: amountPaid,
        customer: `cus_${citizen}`,
        parent: { subscription_details: { subscription: `sub_${citizen}`, metadata: { citizen, holo_kind: "dues" } } },
        lines: { data: [{ period: { start, end: start + 30 * 86_400 } }] },
      },
    },
  };
}

function refund(paymentIntent: string, cents: number) {
  return {
    id: `evt_ref_${next()}`,
    type: "charge.refunded",
    livemode: false,
    created: 1_950_000_000,
    data: { object: { id: `ch_${paymentIntent}`, payment_intent: paymentIntent, amount_refunded: cents } },
  };
}

async function deliver(t: World, event: unknown): Promise<string> {
  const body = JSON.stringify(event);
  const at = Math.floor(Date.now() / 1000);
  const res = await t.fetch("/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": `t=${at},v1=${await signWebhook(body, at, SECRET)}` }, body });
  return ((await res.json()) as { message: string }).message;
}

const row = (over: Partial<TransactionRow>): TransactionRow => ({ id: "e" as Id<"events">, at: 0, seq: 0, kind: "draw", micros: 0, ...over });

test("merging: newest first, the log's order breaks a tie, and `more` says there is a next page", () => {
  const a = [row({ id: "a3" as Id<"events">, at: 30, seq: 3 }), row({ id: "a1" as Id<"events">, at: 10, seq: 1 })];
  const b = [row({ id: "b4" as Id<"events">, at: 30, seq: 4 }), row({ id: "b2" as Id<"events">, at: 20, seq: 2 })];
  expect(mergeRows([a, b], 10)).toEqual({ rows: [b[0], a[0], b[1], a[1]], more: false });
  expect(mergeRows([a, b], 3).rows.map((r) => r.id)).toEqual(["b4", "a3", "b2"]);
  expect(mergeRows([a, b], 3).more).toBe(true);
  expect(mergeRows([a, [a[0]!]], 10).rows).toHaveLength(2);
});

test("one list of everything that moved the citizen's money, newest first", async () => {
  const t = world();
  const me = await andy(t);
  expect(await deliver(t, pack(me.id, 5))).toBe("recorded tokens.purchased");
  const bought = await t.run(async (ctx) => (await ctx.db.query("events").withIndex("by_kind", (q) => q.eq("reality", "main").eq("kind", "tokens.purchased")).first())!);
  expect(await deliver(t, dues(me.id, 0, 1_800_000_000))).toBe("recorded dues.paid");
  expect(await deliver(t, dues(me.id, 100, 1_802_592_000))).toBe("recorded dues.paid");
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 2.5, memo: "for the lighthouse" });
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 400, memo: "a palm" });
  expect(await deliver(t, refund(bought.payload.stripe.paymentIntentId as string, 500))).toBe("recorded payment.reversed");

  const list = (await me.as.query(api.billing.transactions, {}))!;
  expect(list.mode).toBe("sandbox");
  expect(list.more).toBe(false);
  expect(list.rows.map((r) => [r.kind, r.micros])).toEqual([
    // The refund takes back the pack's whole balance, dollar for dollar: the balance still holds it, with the gift.
    ["refund", -5_000_000],
    ["draw", -520],
    ["gift", 2_500_000],
    ["dues", -1_000_000],
    ["dues", 0],
    ["pack", 5_000_000],
  ]);
  const seqs = list.rows.map((r) => r.seq);
  expect([...seqs].sort((x, y) => y - x)).toEqual(seqs);
  expect(list.rows.map(rowLabel)).toEqual([
    "Refund of $5.00 paid for building tokens",
    "A build: a palm",
    "A gift of building balance: for the lighthouse",
    expect.stringMatching(/^Dues for the month from \w+ \d+$/),
    expect.stringMatching(/^Dues for the month from \w+ \d+, nothing to pay$/),
    "Bought a $5 pack of building tokens",
  ]);
  expect(list.rows.map((r) => signedUsd(r.micros))).toEqual(["−$5.00", "−$0.00052", "+$2.50", "−$1.00", "$0.00", "+$5.00"]);

  // The newest 25 at first; more on request.
  const two = (await me.as.query(api.billing.transactions, { limit: 2 }))!;
  expect(two.rows.map((r) => r.kind)).toEqual(["refund", "draw"]);
  expect(two.more).toBe(true);
});

test("a citizen reads only their own transactions, and a visitor reads none", async () => {
  const t = world();
  const a = await andy(t);
  const b = await invited(t, a, "bea");
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "andy's" });
  await t.mutation(internal.tokens.grant, { name: "bea", usd: 3, memo: "bea's" });
  expect(await deliver(t, dues(b.id, 100, 1_800_000_000))).toBe("recorded dues.paid");

  const mine = (await a.as.query(api.billing.transactions, {}))!.rows;
  // andy's invitation carried his gift to bea: he sees it received, she sees it arrive.
  expect(mine.map((r) => [r.kind, r.note ?? r.who ?? null])).toEqual([
    ["gift", "andy's"],
    ["giftGiven", "bea"],
  ]);
  const hers = (await b.as.query(api.billing.transactions, {}))!.rows;
  expect(hers.map((r) => [r.kind, r.micros])).toEqual([
    ["dues", -1_000_000],
    ["gift", 3_000_000],
    ["giftIn", 5_000_000],
  ]);
  expect(rowLabel(hers[2]!)).toBe("A gift from andy");
  expect(await t.query(api.billing.transactions, {})).toBeNull();
  // The arguments carry no citizen: there is nothing to ask for someone else's with.
  await expect(a.as.query(api.billing.transactions, { citizen: b.id } as never)).rejects.toThrow();
});

test("sandbox and live never mix: a live deployment shows none of the sandbox's rows", async () => {
  const t = world();
  const me = await andy(t);
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "sandbox" });
  expect(await deliver(t, dues(me.id, 100, 1_800_000_000))).toBe("recorded dues.paid");
  expect((await me.as.query(api.billing.transactions, {}))!.rows).toHaveLength(2);
  process.env.STRIPE_SECRET_KEY = "sk_live_billing_not_a_real_key";
  expect(await me.as.query(api.billing.transactions, {})).toEqual({ mode: "live", rows: [], more: false });
  delete process.env.STRIPE_SECRET_KEY;
  expect(await me.as.query(api.billing.transactions, {})).toBeNull();
});

test("amounts: whole cents to two places, and under a cent enough digits to read", () => {
  expect(signedUsd(-400)).toBe("−$0.0004");
  expect(signedUsd(1)).toBe("+$0.000001");
  expect(signedUsd(-9_999)).toBe("−$0.009999");
  expect(signedUsd(10_000)).toBe("+$0.01");
  expect(signedUsd(-1_000_000)).toBe("−$1.00");
  expect(signedUsd(3_846_153)).toBe("+$3.85");
  expect(signedUsd(0)).toBe("$0.00");
  for (const m of [1, 50, 400, 4_999, 9_999]) expect(signedUsd(-m)).not.toMatch(/\$0\.00$/);
});

test("every kind of draw has words, and a new one needs only its entry", () => {
  for (const kind of Object.keys(DRAW_KINDS)) expect(DRAW_LABELS[kind], kind).toBeTypeOf("function");
  expect(rowLabel(row({ kind: "check", note: "Tide pool" }))).toBe("A check: Tide pool");
  expect(rowLabel(row({ kind: "draw", drawKind: "tokens.drawn" }))).toBe("A build");
  expect(rowLabel(row({ kind: "draw", drawKind: "build.checked", note: "Tide pool" }))).toBe("Drawn from your balance: Tide pool");
  DRAW_LABELS["build.checked"] = (note) => (note ? `A build's check: ${note}` : "A build's check");
  try {
    expect(rowLabel(row({ kind: "draw", drawKind: "build.checked", note: "Tide pool" }))).toBe("A build's check: Tide pool");
  } finally {
    delete DRAW_LABELS["build.checked"];
  }
  expect(rowLabel(row({ kind: "dispute", for: "dues", takenBackCents: 100 }))).toBe("Disputed payment of $1.00 for dues");
  expect(rowLabel(row({ kind: "refund", for: "dues", takenBackCents: 100, micros: 1_000_000 }))).toBe("Refund of $1.00 paid for dues");
});

test("the card: brand, last four and expiry, and nothing else Stripe sends", () => {
  const pm = { id: "pm_1", billing_details: { name: "A Person", email: "a@example.com" }, card: { brand: "visa", last4: "4242", exp_month: 8, exp_year: 2028, fingerprint: "fp", funding: "credit" } };
  const card = cardOf(pm);
  expect(card).toEqual({ brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 });
  expect(cardLine(card!)).toBe("Visa ending 4242, expires 8/2028");
  expect(cardOf(null)).toBeNull();
  expect(cardOf({ type: "us_bank_account", us_bank_account: { last4: "6789" } })).toBeNull();
});

test("Stripe's page is offered only with a card to change or running dues to cancel", () => {
  const visa = { brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 };
  // Opening a payment page and leaving makes a Stripe customer with neither.
  expect(offersPortal({ configured: true, card: null, runningDues: false })).toBe(false);
  expect(offersPortal({ configured: true, card: visa, runningDues: false })).toBe(true);
  expect(offersPortal({ configured: true, card: null, runningDues: true })).toBe(true);
  expect(offersPortal({ configured: false, card: visa, runningDues: true })).toBe(false);
});

test("signing out says how to sign in again", () => {
  expect(signInAgainLine(true, true)).toBe("You can sign in again with a code texted to your phone.");
  expect(signInAgainLine(true, false)).toBe("Signing in again takes a new code.");
  expect(signInAgainLine(false, true)).toBe("Signing in again takes a new code.");
});

test("payment method: a visitor is refused, and a citizen with no Stripe customer is told plainly without a call to Stripe", async () => {
  const t = world();
  const me = await andy(t);
  await expect(t.action(api.billing.paymentMethod, {})).rejects.toThrow(/NOT_A_CITIZEN|Sign in/);
  expect(await me.as.action(api.billing.paymentMethod, {})).toEqual({ open: true, card: null, canChange: false });
  await expect(me.as.action(api.billing.startCardPortal, { origin: "http://localhost:4317" })).rejects.toThrow();
});
