/**
 * Charter: money in through Stripe. The reserve's share posts first on every
 * paying event; the cost part of a token purchase never enters the treasury;
 * nothing pays a citizen or lowers a ledger for one; a replayed webhook
 * changes nothing; a forged or stale signature is refused; sandbox money is
 * never recorded as live; balances rebuild from the log alone; and the price
 * of tokens never falls below cost for any law the parser accepts.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { RESERVE_OUT, TREASURY_OUT } from "../../convex/ledgerKinds";
import { keyMode, signWebhook, STRIPE_POST_PATHS } from "../../convex/stripe";
import { CREDIT_KINDS, DRAW_KINDS } from "../../convex/tokens";
import { readLawTexts } from "../../src/law/files";
import { MICROS_PER_CENT, priceMicros, tokenSplit } from "../../src/law/money";
import { replayBalances } from "./replay";
import { lawFrom, moneyLawFrom, parseLawFiles } from "../../src/law/parse";
import { sessionIdentity, world, type World } from "../setup";
import { serverSources } from "./source";

const WEBHOOK_SECRET = "whsec_test_charter_0123456789abcdef";

beforeEach(() => {
  // A made-up sandbox key: the tests never reach Stripe (fetch to Stripe is stubbed out).
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).startsWith("https://api.stripe.com")
      ? Promise.reject(new Error("no network in tests"))
      : real(input, init),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

async function signedInAndy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  const id = (await t.run((ctx) => ctx.db.query("citizens").first()))!._id;
  return { id, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

let seq = 0;
function tokenEvent(citizen: string, packUsd: number, over: Record<string, unknown> = {}) {
  seq += 1;
  return {
    id: `evt_test_${seq}`,
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_test_${seq}`,
        object: "checkout.session",
        mode: "payment",
        payment_status: "paid",
        currency: "usd",
        amount_total: packUsd * 100,
        client_reference_id: citizen,
        customer: "cus_test_1",
        payment_intent: `pi_test_${seq}`,
        metadata: { citizen, holo_kind: "tokens", pack_usd: String(packUsd) },
      },
    },
    ...over,
  };
}

function duesEvent(citizen: string, amountPaid: number) {
  seq += 1;
  return {
    id: `evt_test_${seq}`,
    type: "invoice.paid",
    livemode: false,
    data: {
      object: {
        id: `in_test_${seq}`,
        object: "invoice",
        currency: "usd",
        amount_paid: amountPaid,
        customer: "cus_test_1",
        parent: { subscription_details: { subscription: "sub_test_1", metadata: { citizen, holo_kind: "dues" } } },
        lines: { data: [{ period: { start: 1_800_000_000, end: 1_802_592_000 } }] },
      },
    },
  };
}

async function deliver(t: World, event: unknown, opts: { secret?: string; at?: number; header?: string | null } = {}) {
  const body = JSON.stringify(event);
  const at = opts.at ?? Math.floor(Date.now() / 1000);
  const sig = await signWebhook(body, at, opts.secret ?? WEBHOOK_SECRET);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const header = opts.header === undefined ? `t=${at},v1=${sig}` : opts.header;
  if (header !== null) headers["Stripe-Signature"] = header;
  const res = await t.fetch("/stripe/webhook", { method: "POST", headers, body });
  return { status: res.status, message: ((await res.json()) as { message: string }).message };
}

async function books(t: World) {
  return await t.run(async (ctx) => ({
    treasury: await ctx.db.query("treasury").collect(),
    reserve: await ctx.db.query("reserve").collect(),
    balances: await ctx.db.query("tokenBalances").collect(),
    entries: await ctx.db.query("tokenEntries").collect(),
    events: await ctx.db.query("events").collect(),
  }));
}

test("a token purchase splits three ways: reserve first, surcharge to the treasury, cost to the citizen's balance only", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect(await deliver(t, tokenEvent(andy.id, 5))).toEqual({ status: 200, message: "recorded tokens.purchased" });
  const b = await books(t);
  const split = tokenSplit(500, LAW.civil.money.tokenSurcharge, LAW.civil.money.reserveShare);
  // A dollar paid is a dollar of balance; the books split exactly as before.
  expect(split).toMatchObject({ reserveCents: 50, surchargeCents: 65, creditMicros: 5_000_000, costCents: 385 });
  expect(b.reserve.map((r) => [r.kind, r.amountCents, r.stripe?.mode])).toEqual([["reserve_share", 50, "sandbox"]]);
  expect(b.treasury.map((r) => [r.kind, r.amountCents, r.stripe?.mode])).toEqual([["surcharge", 65, "sandbox"]]);
  expect(b.reserve[0]!._creationTime).toBeLessThanOrEqual(b.treasury[0]!._creationTime);
  // The cost part (385 cents) is in no ledger: only the reserve's share and the surcharge are.
  expect(b.treasury.reduce((s, r) => s + r.amountCents, 0) + b.reserve.reduce((s, r) => s + r.amountCents, 0)).toBe(500 - split.costCents);
  expect(b.balances.map((r) => r.micros)).toEqual([5_000_000]);
  const event = b.events.find((e) => e.kind === "tokens.purchased")!;
  // Stripe caused it, so Stripe is the author; the citizen is named in the payload.
  expect(event.author).toEqual({ kind: "system", name: "stripe" });
  expect(event.payload.citizen).toBe(andy.id);
  expect(event.visibility).toBe("private");
  expect(b.treasury[0]!.event).toBe(event._id);
  const account = await andy.as.query(api.payments.account, {});
  expect(account).toMatchObject({ open: true, mode: "sandbox", balanceMicros: 5_000_000, treasuryCents: 65, reserveCents: 50 });
});

test("dues: the reserve's share first, the rest as dues; a $0 month posts nothing but still counts", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect((await deliver(t, duesEvent(andy.id, 0))).message).toBe("recorded dues.paid");
  let b = await books(t);
  expect([b.treasury.length, b.reserve.length]).toEqual([0, 0]);
  expect(b.events.filter((e) => e.kind === "dues.paid")).toHaveLength(1);
  expect((await andy.as.query(api.payments.account, {}))?.dues.paidThrough).toBe(1_802_592_000_000);

  expect((await deliver(t, duesEvent(andy.id, 100))).message).toBe("recorded dues.paid");
  b = await books(t);
  expect(b.reserve.map((r) => [r.kind, r.amountCents])).toEqual([["reserve_share", 10]]);
  expect(b.treasury.map((r) => [r.kind, r.amountCents])).toEqual([["dues", 90]]);
  expect(b.reserve[0]!._creationTime).toBeLessThanOrEqual(b.treasury[0]!._creationTime);
});

test("a replayed webhook changes nothing, and neither does a second event for the same checkout", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const event = tokenEvent(andy.id, 10);
  await deliver(t, event);
  const before = await books(t);
  expect(await deliver(t, event)).toEqual({ status: 200, message: "duplicate" });
  const again = { ...event, id: "evt_test_other", type: "checkout.session.async_payment_succeeded" };
  expect((await deliver(t, again)).message).toMatch(/^duplicate of cs_test_/);
  const after = await books(t);
  for (const key of ["treasury", "reserve", "balances", "entries", "events"] as const) expect(after[key]).toEqual(before[key]);
});

test("a forged, stale or missing signature is refused before anything is read", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const before = await books(t);
  expect((await deliver(t, tokenEvent(andy.id, 5), { secret: "whsec_someone_else" })).status).toBe(400);
  expect((await deliver(t, tokenEvent(andy.id, 5), { at: Math.floor(Date.now() / 1000) - 301 })).status).toBe(400);
  expect((await deliver(t, tokenEvent(andy.id, 5), { at: Math.floor(Date.now() / 1000) + 301 })).status).toBe(400);
  expect((await deliver(t, tokenEvent(andy.id, 5), { header: null })).status).toBe(400);
  expect((await deliver(t, tokenEvent(andy.id, 5), { header: "t=1,v1=deadbeef" })).status).toBe(400);
  // A body changed after signing.
  const body = JSON.stringify(tokenEvent(andy.id, 5));
  const at = Math.floor(Date.now() / 1000);
  const sig = await signWebhook(body, at, WEBHOOK_SECRET);
  const tampered = body.replace('"amount_total":500', '"amount_total":2500');
  const res = await t.fetch("/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": `t=${at},v1=${sig}` }, body: tampered });
  expect(res.status).toBe(400);
  const after = await books(t);
  expect(after.events).toEqual(before.events);
  expect(await t.run((ctx) => ctx.db.query("stripeEvents").collect())).toEqual([]);
});

test("sandbox money is never recorded as live, and live never as sandbox", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect(keyMode("sk_test_x")).toBe("sandbox");
  expect(keyMode("rk_test_x")).toBe("sandbox");
  expect(keyMode("sk_live_x")).toBe("live");
  expect(keyMode("pk_live_x")).toBeNull();
  expect(keyMode(undefined)).toBeNull();
  // A sandbox deployment refuses an event that claims to be live.
  expect((await deliver(t, tokenEvent(andy.id, 5, { livemode: true }))).status).toBe(400);
  // A live deployment refuses a sandbox event.
  process.env.STRIPE_SECRET_KEY = "sk_live_charter_not_a_real_key";
  expect((await deliver(t, tokenEvent(andy.id, 5))).status).toBe(400);
  expect((await books(t)).events.filter((e) => e.kind === "tokens.purchased")).toEqual([]);
  // What a sandbox deployment does record is marked sandbox, in the log and the ledgers.
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
  await deliver(t, tokenEvent(andy.id, 5));
  const b = await books(t);
  expect(b.events.find((e) => e.kind === "tokens.purchased")?.payload.mode).toBe("sandbox");
  for (const row of [...b.treasury, ...b.reserve]) expect(row.stripe?.mode).toBe("sandbox");
});

test("no key, no payments: every payment function says payments are not open, and the webhook records nothing", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  delete process.env.STRIPE_SECRET_KEY;
  await expect(andy.as.action(api.payments.startTokenCheckout, { packUsd: 5, origin: "http://localhost:3000" })).rejects.toThrow(
    /Payments are not open yet/,
  );
  await expect(andy.as.action(api.payments.startDuesCheckout, { origin: "http://localhost:3000" })).rejects.toThrow(/Payments are not open yet/);
  expect((await andy.as.query(api.payments.account, {}))?.open).toBe(false);
  expect((await deliver(t, tokenEvent(andy.id, 5))).status).toBe(503);
  // Visitors cannot start a payment or read any account or fund.
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
  await expect(t.action(api.payments.startTokenCheckout, { packUsd: 5, origin: "http://localhost:3000" })).rejects.toThrow(/NOT_A_CITIZEN/);
  expect(await t.query(api.payments.account, {})).toBeNull();
});

test("a build draws down only what the balance holds, and a short balance refuses the whole change", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "friends and family" });
  const before = await books(t);
  expect(before.treasury).toEqual([]); // a gift brings no money in
  expect(before.reserve).toEqual([]);
  expect(before.events.find((e) => e.kind === "tokens.granted")?.author).toEqual({ kind: "system", name: "sovereign" });
  // Drawn at cost plus the surcharge: 400,000 of cost takes 520,000.
  expect((await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 400_000, memo: "a palm" })).balanceMicros).toBe(480_000);
  const mid = await books(t);
  await expect(t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 369_231, memo: "too big" })).rejects.toThrow(
    /INSUFFICIENT_BALANCE/,
  );
  const after = await books(t);
  expect(after.events).toEqual(mid.events); // the refused build left no event
  expect(after.balances).toEqual(mid.balances);
  expect((await andy.as.query(api.payments.account, {}))?.recent.map((e) => [e.kind, e.micros])).toEqual([
    ["draw", -520_000],
    ["grant", 1_000_000],
  ]);
});

test("every balance rebuilds from the log alone", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await deliver(t, tokenEvent(andy.id, 25));
  await deliver(t, tokenEvent(andy.id, 5));
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 2.5, memo: "gift" });
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 1_234_567, memo: "a palm" });
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 1, memo: "a pebble" });
  await expect(t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 10 ** 12, memo: "a city" })).rejects.toThrow();
  const b = await books(t);
  const rebuilt = replayBalances(b.events);
  // A built-in session gives the unused part of its hold back to the citizen.
  expect(Object.keys(CREDIT_KINDS).sort()).toEqual(["agent.settled", "invite.cancelled", "invite.expired", "invite.gift", "tokens.granted", "tokens.purchased", "tokens.restated"]);
  // Starting a built-in session draws the entire hold.
  expect(Object.keys(DRAW_KINDS).sort()).toEqual(["agent.reserved", "check.charged", "invite.made", "tokens.drawn"]);
  expect(Object.fromEntries(rebuilt)).toEqual(Object.fromEntries(b.balances.map((r) => [r.citizen, r.micros])));
  // $25 + $5 paid, $2.50 given, two builds at cost plus 30%, rounded up to the micro-dollar.
  expect(rebuilt.get(andy.id)).toBe(25_000_000 + 5_000_000 + 2_500_000 - 1_604_938 - 2);
  // And each entry points at the event that made it.
  for (const entry of b.entries) expect(b.events.some((e) => e._id === entry.event)).toBe(true);
});

test("static: nothing in convex/ pays a citizen, refunds, or lowers a ledger for a citizen", () => {
  const forbidden = /\/v1\/(refunds|payouts|transfers|credit_notes|topups|customers\/[^"'`]*\/(balance_transactions|cash_balance))/;
  const sources = [
    ...serverSources(),
    { file: "scripts/stripe-setup.mjs", code: readFileSync(path.join(process.cwd(), "scripts", "stripe-setup.mjs"), "utf8") },
  ];
  for (const { file, code } of sources) {
    expect(code, file).not.toMatch(forbidden);
    // Holo records refunds Stripe reports; nothing here starts one.
    expect(code, file).not.toMatch(/\b(payouts?|refunds?\.create|create_?refunds?)\b/i);
  }
  // Every POST this server makes to Stripe goes to an allowed path: customers, checkout pages and portal sessions.
  expect([...STRIPE_POST_PATHS]).toEqual(["/v1/customers", "/v1/checkout/sessions", "/v1/billing_portal/sessions"]);
  for (const { file, code } of serverSources()) {
    for (const m of code.matchAll(/stripeRequest(?:<[^>]*>)?\(\s*"POST",\s*("[^"]*"|`[^`]*`|[^,]+),/g)) {
      expect(STRIPE_POST_PATHS as readonly string[], file).toContain(JSON.parse(m[1]!));
    }
  }
  // Only the steward's spending kinds can lower a ledger, and only kinds.ts posts to the ledgers.
  for (const { file, code } of serverSources()) {
    if (/\bpost(Treasury|Reserve)\(/.test(code)) expect(["kinds.ts", "ledger.ts"]).toContain(file);
    if (file === "payments.ts" || file === "tokens.ts" || file === "stripe.ts" || file === "http.ts") {
      for (const kind of [...TREASURY_OUT, ...RESERVE_OUT]) expect(code, file).not.toMatch(new RegExp(`\\bkind:\\s*"${kind}"`));
    }
  }
});

test("behaviour: buying, gifts and building never lower either ledger", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const totals = async () => {
    const b = await books(t);
    return [b.treasury.at(-1)?.balanceAfterCents ?? 0, b.reserve.at(-1)?.balanceAfterCents ?? 0];
  };
  let last = await totals();
  const steps = [
    () => deliver(t, tokenEvent(andy.id, 10)),
    () => deliver(t, duesEvent(andy.id, 100)),
    () => t.mutation(internal.tokens.grant, { name: "andy", usd: 3, memo: "gift" }),
    () => t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 5_000_000, memo: "a house" }),
  ];
  for (const step of steps) {
    await step();
    const now = await totals();
    expect(now[0]).toBeGreaterThanOrEqual(last[0]!);
    expect(now[1]).toBeGreaterThanOrEqual(last[1]!);
    last = now;
  }
  const b = await books(t);
  for (const row of b.treasury) expect(["dues", "surcharge", "subsidy"]).toContain(row.kind);
  for (const row of b.reserve) expect(row.kind).toBe("reserve_share");
});

test("the price of tokens never falls below cost for any law values the parser accepts", () => {
  let accepted = 0;
  let rng = 12345;
  const rand = () => ((rng = (rng * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = 0; i < 3000; i++) {
    const surcharge = Math.round(rand() * 300) / 100; // 0 to 3
    const reserve = Math.round(rand() * 99) / 100; // 0 to 0.99
    const packs = [1 + Math.floor(rand() * 200), 201 + Math.floor(rand() * 9800)];
    let law;
    try {
      law = moneyLawFrom({ dues_usd_per_month: 1, token_surcharge: surcharge, reserve_share: reserve, token_packs_usd: packs, check_usd_per_second: 0.0001, builtin_agent_hold_usd: 2 });
    } catch (e) {
      expect(String(e)).toMatch(/surcharge would fall below zero|cannot be below zero|"reserve_share" must be above zero/);
      continue;
    }
    accepted += 1;
    for (const usd of law.tokenPacksUsd) {
      const s = tokenSplit(usd * 100, law.tokenSurcharge, law.reserveShare);
      expect(s.surchargeCents).toBeGreaterThanOrEqual(0);
      expect(s.reserveCents + s.surchargeCents + s.costCents).toBe(usd * 100);
      // A dollar paid is a dollar of balance, and spending all of it at cost plus the surcharge buys no more computing than the cost part kept for it.
      expect(s.creditMicros).toBe(usd * 100 * MICROS_PER_CENT);
      expect(s.costCents * MICROS_PER_CENT).toBeGreaterThanOrEqual(Math.floor(s.creditMicros / (1 + law.tokenSurcharge)));
      // And whatever building uses is drawn at no less than its cost.
      for (const cost of [0, 1, 7, 999, 1_234_567]) expect(priceMicros(cost, law.tokenSurcharge)).toBeGreaterThanOrEqual(cost);
    }
  }
  expect(accepted).toBeGreaterThan(100);
  // A negative surcharge, or a reserve share bigger than the surcharge's part, stops `pnpm law`.
  const texts = readLawTexts();
  texts["civil/money.md"] = "---\ndues_usd_per_month: 1\ntoken_surcharge: 0.30\nreserve_share: 0.5\ntoken_packs_usd: [5]\ncheck_usd_per_second: 0.0001\nbuiltin_agent_hold_usd: 2\n---\n";
  expect(() => lawFrom(parseLawFiles(texts))).toThrow(/surcharge would fall below zero/);
  texts["civil/money.md"] = "---\ndues_usd_per_month: 1\ntoken_surcharge: -0.1\nreserve_share: 0\ntoken_packs_usd: [5]\ncheck_usd_per_second: 0.0001\nbuiltin_agent_hold_usd: 2\n---\n";
  expect(() => lawFrom(parseLawFiles(texts))).toThrow(/cannot be below zero/);
});

test("a webhook for a citizen the server did not name records nothing", async () => {
  const t = world();
  await signedInAndy(t);
  const stranger = "k57stranger00000000000000000000" as Id<"citizens">;
  const res = await deliver(t, tokenEvent(stranger, 5, {}));
  expect(res.message).toMatch(/set aside/);
  expect((await books(t)).events.filter((e) => e.kind === "tokens.purchased")).toEqual([]);
});
