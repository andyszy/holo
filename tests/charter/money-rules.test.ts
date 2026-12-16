/**
 * Charter: the money law's newer rules (LAWS/civil/money.md, agents.md,
 * citizenship.md). A dollar paid is a dollar of building balance, and
 * building draws at cost plus the surcharge; balances bought before that are
 * restated once, in the citizen's favour; a check by a citizen's agent is
 * paid from the balance by how long it ran, and waits when the balance is
 * short; an invitation carries the law's gift to each person who joins on it,
 * paid by its maker. Every balance still rebuilds from the log.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { checkPrice, longestCheckMs } from "../../convex/kinds";
import { LAW } from "../../convex/law";
import { signWebhook } from "../../convex/stripe";
import { RESTATED_MEMO } from "../../convex/tokens";
import { groundHeight } from "../../src/hooks/terrain";
import { MICROS_PER_CENT, priceMicros } from "../../src/law/money";
import { sessionIdentity, type World, world } from "../setup";
import { replayBooks } from "./replay";

const SECRET = "whsec_test_money_rules_0123456789";
const GIFT = LAW.civil.citizenship.inviteGiftUsd * 1_000_000;

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_money_rules_not_a_real_key";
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

// Helpers ------------------------------------------------------------------

async function sovereign(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  return { id: result.tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

async function join(t: World, code: string, name: string) {
  const result = await t.mutation(api.claim.redeemInvite, { code, name });
  if (result.status !== "complete") throw new Error(`redeem failed: ${JSON.stringify(result)}`);
  return { id: result.tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

async function payDues(t: World, citizen: Id<"citizens">) {
  const now = Date.now();
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "stripe" },
    kind: "dues.paid",
    payload: {
      citizen,
      mode: "sandbox",
      amountCents: 100,
      periodStart: now - 1000,
      periodEnd: now + 30 * 86_400_000,
      stripeAt: Math.floor(now / 1000),
      stripe: { eventId: `evt_dues_${citizen}`, invoiceId: "in_1", customerId: "cus_1", subscriptionId: `sub_${citizen}` },
    },
    visibility: "private",
  });
}

let n = 0;
const next = () => (n += 1);

function pack(citizen: string, usd: number) {
  const i = next();
  return {
    id: `evt_pack_${i}`,
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_pack_${i}`,
        object: "checkout.session",
        mode: "payment",
        payment_status: "paid",
        currency: "usd",
        amount_total: usd * 100,
        client_reference_id: citizen,
        customer: "cus_1",
        payment_intent: `pi_pack_${i}`,
        metadata: { citizen, holo_kind: "tokens", pack_usd: String(usd) },
      },
    },
  };
}

function giftCheckout(citizen: string, uses: number, cents = uses * LAW.civil.citizenship.inviteGiftUsd * 100) {
  const i = next();
  return {
    id: `evt_gifts_${i}`,
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_gifts_${i}`,
        object: "checkout.session",
        mode: "payment",
        payment_status: "paid",
        currency: "usd",
        amount_total: cents,
        client_reference_id: citizen,
        customer: "cus_1",
        payment_intent: `pi_gifts_${i}`,
        metadata: { citizen, holo_kind: "invite_gift", uses: String(uses), price_cents: String(cents) },
      },
    },
  };
}

const refunded = (paymentIntent: string, amount: number) => ({
  id: `evt_ref_${next()}`,
  type: "charge.refunded",
  livemode: false,
  created: 1_950_000_000,
  data: { object: { id: `ch_for_${paymentIntent}`, payment_intent: paymentIntent, amount_refunded: amount } },
});

async function deliver(t: World, event: unknown): Promise<string> {
  const body = JSON.stringify(event);
  const at = Math.floor(Date.now() / 1000);
  const res = await t.fetch("/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": `t=${at},v1=${await signWebhook(body, at, SECRET)}` }, body });
  expect(res.status).toBe(200);
  return ((await res.json()) as { message: string }).message;
}

const balanceOf = (t: World, citizen: Id<"citizens">) =>
  t.run(async (ctx) => (await ctx.db.query("tokenBalances").withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", "sandbox")).unique())?.micros ?? 0);

const events = (t: World) => t.run(async (ctx) => await ctx.db.query("events").collect());

/**
 * Every balance and every gift held for a place that the server keeps is the
 * one the log rebuilds, and the books add up: what came in is on a balance,
 * held, spent or taken back, and no reversal left a shortfall it could have taken.
 */
async function expectRebuilds(t: World) {
  const { log, balances, invites, paid, payments } = await t.run(async (ctx) => ({
    log: await ctx.db.query("events").collect(),
    balances: await ctx.db.query("tokenBalances").collect(),
    invites: await ctx.db.query("invites").collect(),
    paid: await ctx.db.query("invitePayments").collect(),
    payments: await ctx.db.query("stripePayments").collect(),
  }));
  const books = replayBooks(log, {
    inviteOfMade: new Map(invites.map((i) => [i.made as string, i._id as string])),
    paidOfFunded: new Map(paid.map((r) => [r.event as string, r._id as string])),
    eventOfPayment: new Map(payments.map((r) => [r._id as string, r.event as string])),
  });
  expect(books.problems).toEqual([]);
  for (const b of balances) expect(books.balances.get(b.citizen) ?? 0, `balance of ${b.citizen}`).toBe(b.micros);
  for (const i of invites) if (i.gift && i.gift.funding !== "sovereign") expect(books.held.get(i._id) ?? 0, `held on code ${i._id}`).toBe(i.gift.heldMicros);
  for (const r of paid) if (r.madeBy === undefined) expect(books.held.get(r._id) ?? 0, `held on payment ${r._id}`).toBe(r.heldMicros);
}

/**
 * Turns a purchase and a build recorded under this law back into how the
 * books recorded them before (2b6fa91): the pack credited at cost
 * (3,846,153 for $5, with its rounding) and the build drawn at cost.
 */
async function makeHistoric(t: World, citizen: Id<"citizens">, drawCost: number) {
  await t.run(async (ctx) => {
    const purchase = (await ctx.db.query("events").withIndex("by_kind", (q) => q.eq("reality", "main").eq("kind", "tokens.purchased")).first())!;
    await ctx.db.patch("events", purchase._id, { payload: { ...purchase.payload, creditMicros: 3_846_153, roundingMicros: 3_847 } });
    const row = (await ctx.db.query("stripePayments").collect()).find((r) => r.event === purchase._id)!;
    await ctx.db.patch("stripePayments", row._id, { creditMicros: 3_846_153 });
    let balance = 0;
    for (const entry of await ctx.db.query("tokenEntries").withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", "sandbox")).collect()) {
      const event = (await ctx.db.get("events", entry.event))!;
      let micros = entry.micros;
      if (event.kind === "tokens.purchased") micros = 3_846_153;
      if (event.kind === "tokens.drawn") {
        const rest = { ...(event.payload as Record<string, unknown>) };
        delete rest.chargedMicros;
        await ctx.db.patch("events", event._id, { payload: rest });
        micros = -drawCost;
      }
      balance += micros;
      await ctx.db.patch("tokenEntries", entry._id, { micros, balanceAfterMicros: balance });
    }
    const b = (await ctx.db.query("tokenBalances").withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", "sandbox")).unique())!;
    await ctx.db.patch("tokenBalances", b._id, { micros: balance });
  });
}

// 1. A dollar paid is a dollar of balance -----------------------------------

describe("a dollar paid is a dollar of balance", () => {
  test("a $5 pack credits $5 and the books split as before: 50 cents to the reserve, 65 to the treasury", async () => {
    const t = world();
    const a = await sovereign(t);
    expect(await deliver(t, pack(a.id, 5))).toBe("recorded tokens.purchased");
    expect(await balanceOf(t, a.id)).toBe(5_000_000);
    const [reserve, treasury] = await t.run(async (ctx) => [await ctx.db.query("reserve").collect(), await ctx.db.query("treasury").collect()]);
    expect(reserve.map((r) => r.amountCents)).toEqual([50]);
    expect(treasury.map((r) => r.amountCents)).toEqual([65]);
  });

  test("building draws its cost times 1.3, rounded up to the micro-dollar", async () => {
    const t = world();
    const a = await sovereign(t);
    await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "x" });
    await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 100_001, memo: "a shell" });
    expect(await balanceOf(t, a.id)).toBe(1_000_000 - 130_002);
    const drawn = (await events(t)).find((e) => e.kind === "tokens.drawn")!.payload;
    expect(drawn).toMatchObject({ modelCostMicros: 100_001, chargedMicros: 130_002 });
    for (const cost of [0, 1, 3, 10, 77, 100_000, 999_999]) {
      expect(priceMicros(cost, 0.3)).toBe(Math.ceil((cost * 13) / 10));
    }
    await expectRebuilds(t);
  });
});

// 2. The restatement ---------------------------------------------------------

describe("the restatement", () => {
  test("restates an old balance dollar for dollar, once, prints only counts, and never lowers a balance", async () => {
    const t = world();
    const a = await sovereign(t);
    await deliver(t, pack(a.id, 5));
    await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 1_000_000, memo: "a house" });
    await makeHistoric(t, a.id, 1_000_000);
    expect(await balanceOf(t, a.id)).toBe(3_846_153 - 1_000_000);
    await expectRebuilds(t);

    // A citizen whose books are already dollar for dollar gets nothing.
    const { code } = await a.as.mutation(api.invites.make, {});
    const bea = await join(t, code, "bea");
    await deliver(t, pack(bea.id, 5));

    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void logged.push(args.join(" ")));
    try {
      const dry = await t.mutation(internal.tokens.restate, { dryRun: true });
      expect(dry).toEqual({ mode: "sandbox", citizens: 2, restated: 1, unchanged: 1, alreadyRestated: 0, dryRun: true });
      expect(await balanceOf(t, a.id)).toBe(2_846_153);

      const done = await t.mutation(internal.tokens.restate, {});
      expect(done).toMatchObject({ restated: 1, unchanged: 1, dryRun: false });
      // $5 at face, less the house at cost plus 30%.
      expect(await balanceOf(t, a.id)).toBe(5_000_000 - 1_300_000);
      expect(await balanceOf(t, bea.id)).toBe(5_000_000 + GIFT);
      const restated = (await events(t)).filter((e) => e.kind === "tokens.restated");
      expect(restated).toHaveLength(1);
      expect(restated[0]!.payload).toMatchObject({ citizen: a.id, micros: 853_847, mode: "sandbox", memo: RESTATED_MEMO });
      expect(restated[0]!.author).toEqual({ kind: "system", name: "steward" });

      const again = await t.mutation(internal.tokens.restate, {});
      expect(again).toMatchObject({ restated: 0, alreadyRestated: 1 });
      expect((await events(t)).filter((e) => e.kind === "tokens.restated")).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
    // What it prints is counts: no names, ids or amounts.
    expect(logged.join("\n")).not.toMatch(/andy|bea|853|citizens:/);
    for (const line of logged) expect(line).toMatch(/^restate \(sandbox(, dry run)?\): \{[^}]*\}$/);
    await expectRebuilds(t);
    // The citizen reads it on Billing in plain words.
    const rows = (await a.as.query(api.billing.transactions, {}))!.rows;
    expect(rows[0]).toMatchObject({ kind: "gift", micros: 853_847, note: RESTATED_MEMO });
  });

  test("an old purchase refunded before the restatement takes back what it credited, no more", async () => {
    const t = world();
    const a = await sovereign(t);
    const p = pack(a.id, 5);
    await deliver(t, p);
    await makeHistoric(t, a.id, 0);
    await deliver(t, refunded(p.data.object.payment_intent, 500));
    const reversal = (await events(t)).find((e) => e.kind === "payment.reversed")!.payload;
    expect(reversal).toMatchObject({ clawbackMicros: 3_846_153, shortfallMicros: 0 });
    expect(await balanceOf(t, a.id)).toBe(0);
    // And a restatement afterwards adds nothing for a purchase that was refunded.
    expect(await t.mutation(internal.tokens.restate, {})).toMatchObject({ restated: 0 });
    expect(await balanceOf(t, a.id)).toBe(0);
    await expectRebuilds(t);
  });

  test("an old purchase refunded after the restatement takes back what it is now worth, all of it", async () => {
    const t = world();
    const a = await sovereign(t);
    const p = pack(a.id, 5);
    await deliver(t, p);
    await makeHistoric(t, a.id, 0);
    await t.mutation(internal.tokens.restate, {});
    expect(await balanceOf(t, a.id)).toBe(5_000_000);
    await deliver(t, refunded(p.data.object.payment_intent, 500));
    const reversal = (await events(t)).find((e) => e.kind === "payment.reversed")!.payload;
    expect(reversal).toMatchObject({ clawbackMicros: 5_000_000, shortfallMicros: 0 });
    expect(await balanceOf(t, a.id)).toBe(0);
    await expectRebuilds(t);
  });
});

// 3. Checks are paid from the balance -----------------------------------------

const CUP = (r: number) => `lathe("glaze", [[0, 0], [${r}, 0], [${r + 0.05}, 0.1], [${r + 0.02}, 0.4], [0, 0.4]], { segments: 24 });`;
const cupPlan = (name: string, r = 0.2) => ({
  calls: [
    { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP(r) },
    { hook: "material.use", id: "g", starter: "glass" },
    { hook: "object.place", name, mesh: "cup", materials: { glaze: "g" }, position: [40, groundHeight(40, 40), 40] },
  ],
});

async function builder(t: World) {
  const a = await sovereign(t);
  const key = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "andy's agent" });
  await t.mutation(internal.sites.claim, { citizen: a.id, key: key.id, x: 40, z: 40, radius: 6, title: "Cups", etaMinutes: 10 });
  const check = (plan: unknown) => t.action(internal.buildNode.run, { citizen: a.id, key: key.id, keyName: "andy's agent", plan, mode: "check" });
  return { ...a, key, check };
}

const waitingRows = (t: World) => t.run(async (ctx) => await ctx.db.query("waitingChecks").collect());
const charges = async (t: World) => (await events(t)).filter((e) => e.kind === "check.charged");

describe("checks are paid from the balance", () => {
  test("the gate is the longest a check may run, priced at the law's rate plus the surcharge", () => {
    expect(longestCheckMs()).toBe(LAW.natural.building.requestLockSeconds * 1000);
    const p = checkPrice(longestCheckMs());
    expect(p.costMicros).toBe(Math.ceil(longestCheckMs() * LAW.civil.money.checkUsdPerSecond * 1000));
    expect(p.priceMicros).toBe(priceMicros(p.costMicros, LAW.civil.money.tokenSurcharge));
  });

  test("a check with enough balance runs at once and is charged once for the time it ran", async () => {
    const t = world();
    const a = await builder(t);
    await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "x" });
    const r = await a.check(cupPlan("Cup"));
    expect(r.ok).toBe(true);
    const [c] = await charges(t);
    expect(c!.author).toEqual({ kind: "citizen", id: a.id });
    const p = c!.payload as { ms: number; costMicros: number; priceMicros: number; drawnMicros: number; shortfallMicros: number; name: string };
    expect(p.name).toBe("Cup");
    expect(p.ms).toBeGreaterThanOrEqual(0);
    expect(p).toMatchObject({ ...checkPrice(p.ms), drawnMicros: p.priceMicros, shortfallMicros: 0 });
    expect(await balanceOf(t, a.id)).toBe(1_000_000 - p.priceMicros);
    expect((await a.as.query(api.billing.transactions, {}))!.rows[0]).toMatchObject({ kind: "check", note: "Cup", micros: -p.priceMicros });
    await expectRebuilds(t);
  });

  test("a short balance keeps the plan and refuses with NEEDS_BALANCE; asking again keeps one plan and charges nothing", async () => {
    const t = world();
    const a = await builder(t);
    const r = await a.check(cupPlan("Cup"));
    expect(r.ok).toBe(false);
    const held = (r as { held?: { status: number; code: string; message: string; details: Record<string, unknown> } }).held!;
    expect(held).toMatchObject({ status: 402, code: "NEEDS_BALANCE", details: { balanceMicros: 0, neededMicros: checkPrice(longestCheckMs()).priceMicros, waiting: true } });
    expect(held.message).toBe(
      "Your plan is saved and waiting. Checking it needs $0.0156 in your building balance, and the balance holds $0.00. Add to it on the Billing page in Holo. The plan is then checked by itself, and sending it again returns the result. If your key is revoked first, the plan is dropped.",
    );
    expect((await a.check(cupPlan("Cup")) as { held?: { code: string } }).held?.code).toBe("NEEDS_BALANCE");
    expect(await waitingRows(t)).toHaveLength(1);
    expect(await charges(t)).toEqual([]);
    const mine = (await a.as.query(api.checks.mine, {}))!;
    expect(mine.plans.map((p) => [p.name, p.keyName, p.state])).toEqual([["Cup", "andy's agent", "waiting"]]);
  });

  test("at most three plans wait; a fourth is refused with WAITING_FULL and not kept", async () => {
    const t = world();
    const a = await builder(t);
    for (const name of ["One", "Two", "Three"]) expect((await a.check(cupPlan(name)) as { held?: { code: string } }).held?.code).toBe("NEEDS_BALANCE");
    const fourth = (await a.check(cupPlan("Four"))) as { held?: { status: number; code: string; message: string } };
    expect(fourth.held).toMatchObject({ status: 429, code: "WAITING_FULL" });
    expect(fourth.held!.message).toBe(
      "3 plans are already waiting for your balance, the most the law keeps. This one was not saved. Add to your balance on the Billing page in Holo, then send it again.",
    );
    expect((await waitingRows(t)).map((r) => r.name).sort()).toEqual(["One", "Three", "Two"]);
    // The stored plan files of refused plans are not kept either.
    const files = await t.run(async (ctx) => await ctx.db.system.query("_storage").collect());
    expect(files).toHaveLength(3);
  });

  test("a plan that waited past the law's 72 hours is dropped, and the next ask counts as new", async () => {
    const t = world();
    const a = await builder(t);
    await a.check(cupPlan("Cup"));
    const [row] = await waitingRows(t);
    expect(row!.expiresAt - row!.createdAt).toBe(LAW.civil.agents.waitingCheckLifetimeHours * 3_600_000);
    await t.run(async (ctx) => await ctx.db.patch("waitingChecks", row!._id, { expiresAt: Date.now() - 1, createdAt: 1 }));
    await a.check(cupPlan("Cup"));
    const rows = await waitingRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]!._id).not.toBe(row!._id);
    expect(rows[0]!.createdAt).toBeGreaterThan(1);
  });

  test("balance arriving runs the waiting plans, oldest first; asking again returns the stored answer, charged once", async () => {
    const t = world();
    const a = await builder(t);
    for (const name of ["First", "Second"]) await a.check(cupPlan(name));
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("waitingChecks").collect();
      for (const [i, r] of rows.sort((x, y) => x.name.localeCompare(y.name)).entries()) await ctx.db.patch("waitingChecks", r._id, { createdAt: i === 0 ? 1000 : 500 });
    });
    // "Second" is now the older plan.
    await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "x" });
    const scheduled = await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.map((s) => s.name)).toContain("buildNode:runWaiting");
    expect(await t.action(internal.buildNode.runWaiting, { citizen: a.id })).toBe(2);
    expect((await charges(t)).map((c) => (c.payload as { name: string }).name)).toEqual(["Second", "First"]);
    expect((await waitingRows(t)).map((r) => r.state)).toEqual(["done", "done"]);
    const after = await balanceOf(t, a.id);

    const again = await a.check(cupPlan("First"));
    expect(again.ok).toBe(true);
    expect(await charges(t)).toHaveLength(2);
    expect(await balanceOf(t, a.id)).toBe(after);
    // A commit counts the waiting plan's check as this key's check.
    expect((await t.action(internal.buildNode.run, { citizen: a.id, key: a.key.id, keyName: "andy's agent", plan: cupPlan("First"), mode: "commit" })).ok).toBe(true);
    await expectRebuilds(t);
  });

  test("a visitor's sand check is free, and so is every check while payments are closed", async () => {
    const t = world();
    const a = await builder(t);
    delete process.env.STRIPE_SECRET_KEY;
    expect((await a.check(cupPlan("Cup"))).ok).toBe(true);
    expect(await charges(t)).toEqual([]);
    expect(await waitingRows(t)).toEqual([]);
    process.env.STRIPE_SECRET_KEY = "sk_test_money_rules_not_a_real_key";
    const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
    const visitorKey = (await t.query(internal.sand.resolveVisitor, { key }))!.visitorKey;
    const sand = {
      calls: [
        { hook: "mesh.fromRecipe", id: "m", language: "sculta", source: `lathe("sand", [[0, 0], [0.6, 0], [0.5, 0.3], [0.3, 0.5], [0, 0.55]], { segments: 24 });` },
        { hook: "material.use", id: "s", starter: "sand" },
        { hook: "object.place", name: "Mound", mesh: "m", materials: { sand: "s" }, position: [0, groundHeight(0, -60), -60] },
      ],
    };
    await t.action(internal.buildNode.run, { visitorKey, plan: sand, mode: "check" });
    expect(await charges(t)).toEqual([]);
  });

  test("checks.mine shows only the signed-in citizen's own plans, and nothing to a visitor", async () => {
    const t = world();
    const a = await builder(t);
    await a.check(cupPlan("Cup"));
    const { code } = await a.as.mutation(api.invites.make, {});
    const bea = await join(t, code, "bea");
    expect((await bea.as.query(api.checks.mine, {}))!.plans).toEqual([]);
    expect(await t.query(api.checks.mine, {})).toBeNull();
    await expect(a.as.query(api.checks.mine, { citizen: bea.id } as never)).rejects.toThrow();
  });
});

// 4. Invitations carry a gift -------------------------------------------------

describe("invitations carry a gift", () => {
  test("the sovereign's invitation carries the gift free; the new citizen gets it and is told who gave it", async () => {
    const t = world();
    const a = await sovereign(t);
    const { id, code } = await a.as.mutation(api.invites.make, { uses: 2 });
    const invite = await t.run(async (ctx) => await ctx.db.get("invites", id));
    expect(invite!.gift).toMatchObject({ micros: GIFT, mode: "sandbox", funding: "sovereign", given: [] });
    expect(await balanceOf(t, a.id)).toBe(0);
    const bea = await join(t, code, "bea");
    expect(await balanceOf(t, bea.id)).toBe(GIFT);
    const gift = (await bea.as.query(api.invites.myGift, {}))!;
    expect(gift).toMatchObject({ from: "andy", micros: GIFT });
    const rows = (await bea.as.query(api.billing.transactions, {}))!.rows;
    expect(rows.map((r) => [r.kind, r.who ?? null, r.micros])).toEqual([["giftIn", "andy", GIFT]]);
    expect((await a.as.query(api.billing.transactions, {}))!.rows.map((r) => [r.kind, r.who ?? null])).toEqual([["giftGiven", "bea"]]);
    // Nobody else reads it.
    expect(await a.as.query(api.invites.myGift, {})).toBeNull();
    expect(await t.query(api.invites.myGift, {})).toBeNull();
    await expectRebuilds(t);
  });

  test("the sovereign names his gift: nothing is paid or set aside, each person who joins gets exactly it once, and untaken places cost nothing", async () => {
    const t = world();
    const a = await sovereign(t);
    const books = () => t.run(async (ctx) => ({ treasury: (await ctx.db.query("treasury").collect()).length, reserve: (await ctx.db.query("reserve").collect()).length }));
    const before = await books();
    const { id, code } = await a.as.mutation(api.invites.make, { uses: 3, giftUsd: 20 });
    const invite = await t.run(async (ctx) => await ctx.db.get("invites", id));
    expect(invite!.gift).toMatchObject({ micros: 20_000_000, mode: "sandbox", funding: "sovereign", heldMicros: 0, given: [] });
    expect(invite!.gift!.payment).toBeUndefined();
    expect(await balanceOf(t, a.id)).toBe(0);
    expect((await events(t)).find((e) => e.kind === "invite.made")!.payload).not.toHaveProperty("setAsideMicros");
    expect(await t.run(async (ctx) => await ctx.db.query("invitePayments").collect())).toEqual([]);

    const bea = await join(t, code, "bea");
    const cal = await join(t, code, "cal");
    expect(await balanceOf(t, bea.id)).toBe(20_000_000);
    expect(await balanceOf(t, cal.id)).toBe(20_000_000);
    expect(await bea.as.query(api.invites.myGift, {})).toMatchObject({ from: "andy", micros: 20_000_000 });
    expect((await bea.as.query(api.billing.transactions, {}))!.rows.map((r) => [r.kind, r.who ?? null, r.micros])).toEqual([["giftIn", "andy", 20_000_000]]);
    // One gift for each person, and none twice.
    expect((await events(t)).filter((e) => e.kind === "invite.gift").map((e) => (e.payload as { micros: number }).micros)).toEqual([20_000_000, 20_000_000]);
    await expect(
      t.mutation(internal.log.append, {
        reality: "main",
        author: { kind: "system", name: "registrar" },
        kind: "invite.gift",
        payload: { invite: id, citizen: bea.id, giver: a.id, micros: 20_000_000, mode: "sandbox" },
        visibility: "private",
      }),
    ).rejects.toThrow(/ALREADY_GIVEN/);
    expect(await balanceOf(t, bea.id)).toBe(20_000_000);

    // The place no one took: cancelling returns nothing, and neither does running out.
    await a.as.mutation(api.invites.cancel, { id });
    expect(await balanceOf(t, a.id)).toBe(0);
    const two = await a.as.mutation(api.invites.make, { uses: 2, giftUsd: 7 });
    await t.run(async (ctx) => await ctx.db.patch("invites", two.id, { expiresAt: Date.now() - 1 }));
    await t.mutation(internal.invites.returnWhenRunOut, { id: two.id });
    expect(await balanceOf(t, a.id)).toBe(0);
    expect((await events(t)).filter((e) => e.kind === "invite.expired")).toEqual([]);
    // No money came in, so neither fund moved.
    expect(await books()).toEqual(before);
    await expectRebuilds(t);
  });

  test("the command line names the sovereign's gift too; left out, his code carries the law's", async () => {
    const t = world();
    await sovereign(t);
    const { code } = await t.mutation(internal.invites.makeForSovereign, { uses: 1, giftUsd: 40 });
    const bea = await join(t, code, "bea");
    expect(await balanceOf(t, bea.id)).toBe(40_000_000);
    const plain = await t.mutation(internal.invites.makeForSovereign, {});
    const cal = await join(t, plain.code, "cal");
    expect(await balanceOf(t, cal.id)).toBe(GIFT);
    await expect(t.mutation(internal.invites.makeForSovereign, { giftUsd: LAW.civil.citizenship.inviteGiftMaxUsd + 1 })).rejects.toThrow(/BAD_GIFT/);
  });

  test("a gift outside whole dollars from 1 to the law's most is refused, and nothing is made", async () => {
    const t = world();
    const a = await sovereign(t);
    const most = LAW.civil.citizenship.inviteGiftMaxUsd;
    for (const giftUsd of [0, -5, 2.5, most + 1, 1e9]) {
      await expect(a.as.mutation(api.invites.make, { uses: 1, giftUsd })).rejects.toThrow(/BAD_GIFT/);
    }
    expect(await t.run(async (ctx) => await ctx.db.query("invites").collect())).toEqual([]);
    for (const giftUsd of [1, most]) await a.as.mutation(api.invites.make, { uses: 1, giftUsd });
    // The log's own check holds the same line, whoever writes the event.
    for (const micros of [0, 20_500_000, (most + 1) * 1_000_000]) {
      await expect(
        t.mutation(internal.log.append, {
          reality: "main",
          author: { kind: "citizen", id: a.id },
          kind: "invite.made",
          payload: { expiresAt: Date.now() + 86_400_000, uses: 1, gift: { micros, funding: "sovereign" } },
          visibility: "private",
        }),
      ).rejects.toThrow(/BAD_GIFT/);
    }
  });

  test("a citizen who is not the sovereign cannot name a gift; their flow is the law's gift, unchanged", async () => {
    const t = world();
    const a = await sovereign(t);
    const { code } = await a.as.mutation(api.invites.make, {});
    const bea = await join(t, code, "bea");
    await payDues(t, bea.id);
    await deliver(t, pack(bea.id, 25));
    const start = await balanceOf(t, bea.id);
    await expect(bea.as.mutation(api.invites.make, { uses: 1, giftUsd: 20 })).rejects.toThrow(/NOT_PERMITTED/);
    await expect(bea.as.mutation(api.invites.make, { uses: 1, giftUsd: LAW.civil.citizenship.inviteGiftUsd })).rejects.toThrow(/NOT_PERMITTED/);
    // Nor by writing the event herself, as the sovereign's or from her balance.
    for (const gift of [
      { micros: 20_000_000, funding: "sovereign" },
      { micros: 20_000_000, funding: "balance" },
    ]) {
      await expect(
        t.mutation(internal.log.append, {
          reality: "main",
          author: { kind: "citizen", id: bea.id },
          kind: "invite.made",
          payload: { expiresAt: Date.now() + 86_400_000, uses: 1, gift, ...(gift.funding === "balance" ? { setAsideMicros: 20_000_000 } : {}) },
          visibility: "private",
        }),
      ).rejects.toThrow(/BAD_PAYLOAD/);
    }
    expect(await balanceOf(t, bea.id)).toBe(start);
    const made = await bea.as.mutation(api.invites.make, { uses: 1 });
    const invite = await t.run(async (ctx) => await ctx.db.get("invites", made.id));
    expect(invite!.gift).toMatchObject({ micros: GIFT, funding: "balance", heldMicros: GIFT });
    expect(await balanceOf(t, bea.id)).toBe(start - GIFT);
    await expectRebuilds(t);
  });

  test("a citizen whose balance covers the gifts sets them aside; unused places come back on cancel and when the code runs out", async () => {
    const t = world();
    const a = await sovereign(t);
    const { code } = await a.as.mutation(api.invites.make, {});
    const bea = await join(t, code, "bea");
    await payDues(t, bea.id);
    await deliver(t, pack(bea.id, 25));
    const start = GIFT + 25_000_000;
    expect(await balanceOf(t, bea.id)).toBe(start);

    const one = await bea.as.mutation(api.invites.make, { uses: 3 });
    expect(await balanceOf(t, bea.id)).toBe(start - 3 * GIFT);
    await join(t, one.code, "cal");
    await bea.as.mutation(api.invites.cancel, { id: one.id });
    expect(await balanceOf(t, bea.id)).toBe(start - GIFT);

    const two = await bea.as.mutation(api.invites.make, { uses: 2 });
    expect(await balanceOf(t, bea.id)).toBe(start - 3 * GIFT);
    await t.run(async (ctx) => await ctx.db.patch("invites", two.id, { expiresAt: Date.now() - 1 }));
    await t.mutation(internal.invites.returnWhenRunOut, { id: two.id });
    await t.mutation(internal.invites.returnWhenRunOut, { id: two.id });
    expect(await balanceOf(t, bea.id)).toBe(start - GIFT);
    expect((await events(t)).filter((e) => e.kind === "invite.expired")).toHaveLength(1);

    const labels = (await bea.as.query(api.billing.transactions, {}))!.rows.map((r) => [r.kind, r.micros]);
    expect(labels).toEqual([
      ["giftBack", 2 * GIFT],
      ["setAside", -2 * GIFT],
      ["giftBack", 2 * GIFT],
      ["giftGiven", GIFT],
      ["setAside", -3 * GIFT],
      ["pack", 25_000_000],
      ["dues", -1_000_000],
      ["giftIn", GIFT],
    ]);
    await expectRebuilds(t);
  });

  test("a citizen whose balance cannot cover the gifts pays at Stripe; the code exists only after the payment is recorded, and once", async () => {
    const t = world();
    const a = await sovereign(t);
    const { code } = await a.as.mutation(api.invites.make, {});
    const bea = await join(t, code, "bea");
    await payDues(t, bea.id);
    await expect(bea.as.mutation(api.invites.make, { uses: 2 })).rejects.toThrow(/NEEDS_PAYMENT/);
    expect(await balanceOf(t, bea.id)).toBe(GIFT);

    // Two tabs: the second payment page is refused while the first is open.
    await t.mutation(internal.payments.holdInviteCheckout, { citizen: bea.id, mode: "sandbox", uses: 2 });
    await expect(t.mutation(internal.payments.holdInviteCheckout, { citizen: bea.id, mode: "sandbox", uses: 2 })).rejects.toThrow(/ALREADY_PAYING/);

    const before = (await t.run(async (ctx) => await ctx.db.query("invites").collect())).length;
    expect(await deliver(t, giftCheckout(bea.id, 2))).toBe("recorded invite.funded");
    expect((await t.run(async (ctx) => await ctx.db.query("invites").collect())).length).toBe(before);
    // The payment's books split like any $10 payment, and the payer's balance is untouched.
    const [reserve, treasury] = await t.run(async (ctx) => [await ctx.db.query("reserve").collect(), await ctx.db.query("treasury").collect()]);
    expect(reserve.at(-1)!.amountCents).toBe(100);
    expect(treasury.at(-1)!.amountCents).toBe(130);
    expect(await balanceOf(t, bea.id)).toBe(GIFT);
    // The hold is gone, and a second paid invitation waits until this one's code is shown.
    await expect(t.mutation(internal.payments.holdInviteCheckout, { citizen: bea.id, mode: "sandbox", uses: 1 })).rejects.toThrow(/CODE_WAITING/);

    const mine = (await bea.as.query(api.invites.mine, {}))!;
    expect(mine.paidWaiting).toHaveLength(1);
    const payment = mine.paidWaiting[0]!.id;
    const made = await bea.as.mutation(api.invites.reveal, { payment });
    expect(made.code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);
    await expect(bea.as.mutation(api.invites.reveal, { payment })).rejects.toThrow(/ALREADY_MADE/);
    const invite = await t.run(async (ctx) => await ctx.db.get("invites", made.id));
    expect(invite).toMatchObject({ uses: 2, gift: { funding: "payment", micros: GIFT } });

    await join(t, made.code, "cal");
    expect((await bea.as.query(api.billing.transactions, {}))!.rows.map((r) => r.kind)).toEqual(["giftGiven", "giftsPaid", "dues", "giftIn"]);
    // The paid places that no one took come back to the payer's balance.
    await bea.as.mutation(api.invites.cancel, { id: made.id });
    expect(await balanceOf(t, bea.id)).toBe(2 * GIFT);
    await expectRebuilds(t);
  });

  test("a gift payment that does not match the law's gift for its places is set aside", async () => {
    const t = world();
    const a = await sovereign(t);
    expect(await deliver(t, giftCheckout(a.id, 2, 700))).toMatch(/not the law's gift/);
    expect(await t.run(async (ctx) => await ctx.db.query("invitePayments").collect())).toEqual([]);
  });

  test("a refunded gift payment closes the places still held first; what was already given is recorded as a shortfall", async () => {
    const t = world();
    const a = await sovereign(t);
    const { code } = await a.as.mutation(api.invites.make, {});
    const bea = await join(t, code, "bea");
    await payDues(t, bea.id);
    const paid = giftCheckout(bea.id, 3);
    await deliver(t, paid);
    const payment = (await bea.as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
    const made = await bea.as.mutation(api.invites.reveal, { payment });
    await join(t, made.code, "cal");

    // Stripe takes back $10 of the $15: the two places no one took close.
    await deliver(t, refunded(paid.data.object.payment_intent, 1000));
    let invite = await t.run(async (ctx) => await ctx.db.get("invites", made.id));
    expect(invite!.uses).toBe(1);
    await expect(join(t, made.code, "dee")).rejects.toThrow();
    // Then the rest: cal's gift was given, so that is the shortfall.
    await deliver(t, refunded(paid.data.object.payment_intent, 1500));
    const reversals = (await events(t)).filter((e) => e.kind === "payment.reversed").map((e) => e.payload);
    expect(reversals.map((p) => [p.for, p.clawbackMicros, p.shortfallMicros])).toEqual([
      ["gifts", 2 * GIFT, 0],
      ["gifts", GIFT, GIFT],
    ]);
    invite = await t.run(async (ctx) => await ctx.db.get("invites", made.id));
    expect(invite!.uses).toBe(1);
    await expectRebuilds(t);
  });

  test("refunded before its code was made, the paid invitation closes and no code can be made", async () => {
    const t = world();
    const a = await sovereign(t);
    const { code } = await a.as.mutation(api.invites.make, {});
    const bea = await join(t, code, "bea");
    await payDues(t, bea.id);
    const paid = giftCheckout(bea.id, 1);
    await deliver(t, paid);
    const payment = (await bea.as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
    await deliver(t, refunded(paid.data.object.payment_intent, 500));
    await expect(bea.as.mutation(api.invites.reveal, { payment })).rejects.toThrow(/CLOSED|NO_SUCH_PAYMENT/);
    expect(MICROS_PER_CENT).toBe(10_000);
  });
});

// 5. What the review of the money rules found --------------------------------

/** A citizen with paid dues who joined on the sovereign's invitation, holding its gift. */
async function citizenWithDues(t: World) {
  const a = await sovereign(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  const bea = await join(t, code, "bea");
  await payDues(t, bea.id);
  return { a, bea };
}

const inviteRow = (t: World, id: Id<"invites">) => t.run(async (ctx) => (await ctx.db.get("invites", id))!);
const reversals = async (t: World) => (await events(t)).filter((e) => e.kind === "payment.reversed").map((e) => e.payload as Record<string, unknown>);

describe("refunds never make money (review)", () => {
  test("1. a refunded pack whose balance was set aside for codes takes back the gifts still held, oldest code first, closing the places it empties", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    const p = pack(bea.id, 25);
    await deliver(t, p);
    // $30: the $5 she arrived with and the pack. Two codes for 3 places each set all of it aside.
    const older = await bea.as.mutation(api.invites.make, { uses: 3 });
    const younger = await bea.as.mutation(api.invites.make, { uses: 3 });
    expect(await balanceOf(t, bea.id)).toBe(0);
    // Cal takes one place on the older code: that gift is given, and given stays given.
    const cal = await join(t, older.code, "cal");
    expect(await balanceOf(t, cal.id)).toBe(GIFT);

    // Stripe takes back $23 of the $25: the older code's $10, then $13 of the younger's $15.
    await deliver(t, refunded(p.data.object.payment_intent, 2300));
    expect((await reversals(t))[0]).toMatchObject({ clawbackMicros: 23_000_000, shortfallMicros: 0, fromBalanceMicros: 0 });
    expect(await inviteRow(t, older.id)).toMatchObject({ uses: 1, gift: { heldMicros: 0 } });
    // The younger code's $13 empties 2 places and part of the third, whose last $2 comes back to her balance.
    expect(await inviteRow(t, younger.id)).toMatchObject({ uses: 0, gift: { heldMicros: 0 } });
    expect(await balanceOf(t, bea.id)).toBe(2_000_000);
    expect(await balanceOf(t, cal.id)).toBe(GIFT);
    // The rest of the pack comes from her balance.
    await deliver(t, refunded(p.data.object.payment_intent, 2500));
    expect((await reversals(t))[1]).toMatchObject({ clawbackMicros: 2_000_000, shortfallMicros: 0, fromBalanceMicros: 2_000_000, fromHolds: [] });
    expect(await balanceOf(t, bea.id)).toBe(0);
    // Both codes are spent now, so cancelling returns nothing: no balance was bought twice.
    await expect(bea.as.mutation(api.invites.cancel, { id: younger.id })).rejects.toThrow();
    expect(await balanceOf(t, bea.id)).toBe(0);
    await expectRebuilds(t);
  });

  test("1. the review's case: $25 back while $30 is set aside leaves one place, no shortfall, and cancelling returns only that place", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    const p = pack(bea.id, 25);
    await deliver(t, p);
    const code = await bea.as.mutation(api.invites.make, { uses: 6 });
    await deliver(t, refunded(p.data.object.payment_intent, 2500));
    expect((await reversals(t))[0]).toMatchObject({ clawbackMicros: 25_000_000, shortfallMicros: 0 });
    expect(await inviteRow(t, code.id)).toMatchObject({ uses: 1, gift: { heldMicros: GIFT } });
    await bea.as.mutation(api.invites.cancel, { id: code.id });
    expect(await balanceOf(t, bea.id)).toBe(GIFT);
    await expectRebuilds(t);
  });

  for (const how of ["cancel", "expire"] as const) {
    test(`2. a paid invitation refunded after its code was ${how === "cancel" ? "cancelled" : "run out"} takes back what the code returned to the balance`, async () => {
      const t = world();
      const { bea } = await citizenWithDues(t);
      const paid = giftCheckout(bea.id, 5);
      await deliver(t, paid);
      const payment = (await bea.as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
      const made = await bea.as.mutation(api.invites.reveal, { payment });
      if (how === "cancel") {
        await bea.as.mutation(api.invites.cancel, { id: made.id });
      } else {
        await t.run(async (ctx) => await ctx.db.patch("invites", made.id, { expiresAt: Date.now() - 1 }));
        await t.mutation(internal.invites.returnWhenRunOut, { id: made.id });
      }
      expect(await balanceOf(t, bea.id)).toBe(GIFT + 25_000_000);
      await deliver(t, refunded(paid.data.object.payment_intent, 2500));
      expect((await reversals(t))[0]).toMatchObject({ clawbackMicros: 25_000_000, shortfallMicros: 0, fromBalanceMicros: 25_000_000 });
      expect(await balanceOf(t, bea.id)).toBe(GIFT);
      await expectRebuilds(t);
    });
  }

  test("2. from the balance, never more than the code returned: what was given and what she spent of it is the shortfall", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    const paid = giftCheckout(bea.id, 2);
    await deliver(t, paid);
    const payment = (await bea.as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
    const made = await bea.as.mutation(api.invites.reveal, { payment });
    await join(t, made.code, "cal");
    await bea.as.mutation(api.invites.cancel, { id: made.id });
    // The code returned $5. She then spends $7.80 of the $10 she holds.
    await t.mutation(internal.tokens.draw, { name: "bea", modelCostMicros: 6_000_000, memo: "a wall" });
    expect(await balanceOf(t, bea.id)).toBe(2 * GIFT - 7_800_000);
    await deliver(t, refunded(paid.data.object.payment_intent, 1000));
    // $10 back: cal's $5 was given, and of the $5 returned her balance still holds $2.20.
    expect((await reversals(t))[0]).toMatchObject({ clawbackMicros: 10_000_000, fromBalanceMicros: 2_200_000, shortfallMicros: 7_800_000 });
    expect(await balanceOf(t, bea.id)).toBe(0);
    await expectRebuilds(t);
  });

  test("3. a part refund of a paid invitation sends the part below one place back to the balance", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    const paid = giftCheckout(bea.id, 2);
    await deliver(t, paid);
    const payment = (await bea.as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
    const made = await bea.as.mutation(api.invites.reveal, { payment });
    await deliver(t, refunded(paid.data.object.payment_intent, 300));
    expect(await inviteRow(t, made.id)).toMatchObject({ uses: 1, gift: { heldMicros: GIFT } });
    expect((await reversals(t))[0]).toMatchObject({ clawbackMicros: 3_000_000, shortfallMicros: 0, fromBalanceMicros: 0 });
    expect(await balanceOf(t, bea.id)).toBe(GIFT + 2_000_000);
    await expectRebuilds(t);
  });

  test("3. refunding the rest afterwards takes back the part that went to the balance, with no shortfall", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    const paid = giftCheckout(bea.id, 2);
    await deliver(t, paid);
    const payment = (await bea.as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
    const made = await bea.as.mutation(api.invites.reveal, { payment });
    await deliver(t, refunded(paid.data.object.payment_intent, 300));
    await deliver(t, refunded(paid.data.object.payment_intent, 1000));
    expect(await inviteRow(t, made.id)).toMatchObject({ uses: 0, gift: { heldMicros: 0 } });
    expect((await reversals(t)).map((r) => r.shortfallMicros)).toEqual([0, 0]);
    expect(await balanceOf(t, bea.id)).toBe(GIFT);
    await expectRebuilds(t);
  });

  test("3. the same before the code is made: the paid invitation keeps whole places, the rest goes to the balance", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    const paid = giftCheckout(bea.id, 2);
    await deliver(t, paid);
    await deliver(t, refunded(paid.data.object.payment_intent, 300));
    const row = await t.run(async (ctx) => (await ctx.db.query("invitePayments").collect())[0]!);
    expect(row).toMatchObject({ uses: 1, heldMicros: GIFT });
    expect(await balanceOf(t, bea.id)).toBe(GIFT + 2_000_000);
    await expectRebuilds(t);
  });

  test("4. places on a payment page still open count against the allowance, and the hold outlives Stripe's page", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    await t.mutation(internal.payments.holdInviteCheckout, { citizen: bea.id, mode: "sandbox", uses: LAW.civil.citizenship.invitesPerPaidCitizen });
    await expect(bea.as.mutation(api.invites.make, { uses: 1 })).rejects.toThrow(/NO_INVITES_LEFT/);
    const payments = (await import("../../convex/payments")) as unknown as { INVITE_SESSION_MINUTES: number; INVITE_HOLD_MINUTES: number };
    expect(payments.INVITE_SESSION_MINUTES).toBeGreaterThanOrEqual(30);
    expect(payments.INVITE_HOLD_MINUTES - payments.INVITE_SESSION_MINUTES).toBeGreaterThanOrEqual(10);
    const [hold] = await t.run(async (ctx) => await ctx.db.query("inviteHolds").collect());
    expect(hold!.until - Date.now()).toBeGreaterThan((payments.INVITE_SESSION_MINUTES + 5) * 60_000);
  });

  test("5. a check's price is rounded up once: 61 ms is 8 micro-dollars, and cost never exceeds price", () => {
    expect(checkPrice(61)).toMatchObject({ priceMicros: 8 });
    const rate = LAW.civil.money.checkUsdPerSecond * 1_000_000;
    const s = LAW.civil.money.tokenSurcharge;
    for (const ms of [0, 1, 7, 10, 61, 100, 999, 1000, 4567, longestCheckMs(), longestCheckMs() + 5000]) {
      const p = checkPrice(ms);
      const exact = (Math.min(ms, longestCheckMs()) / 1000) * rate * (1 + s);
      expect(p.priceMicros, `${ms} ms`).toBe(Math.abs(exact - Math.round(exact)) < 1e-9 ? Math.round(exact) : Math.ceil(exact));
      expect(p.costMicros, `${ms} ms`).toBeLessThanOrEqual(p.priceMicros);
    }
  });

  test("6. a waiting plan that keeps failing gives way after two tries, and one whose file is gone is dropped at once", async () => {
    const t = world();
    const a = await builder(t);
    for (const name of ["Broken", "Gone", "Fine"]) await a.check(cupPlan(name));
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("waitingChecks").collect();
      const at: Record<string, number> = { Broken: 100, Gone: 200, Fine: 300 };
      for (const r of rows) await ctx.db.patch("waitingChecks", r._id, { createdAt: at[r.name]! });
      const broken = rows.find((r) => r.name === "Broken")!;
      await ctx.storage.delete(broken.plan);
      await ctx.db.patch("waitingChecks", broken._id, { plan: await ctx.storage.store(new Blob(["{ not a plan"])) });
      await ctx.storage.delete(rows.find((r) => r.name === "Gone")!.plan);
    });
    await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "x" });
    await t.action(internal.buildNode.runWaiting, { citizen: a.id });
    const rows = await waitingRows(t);
    expect(rows.find((r) => r.name === "Gone")).toBeUndefined();
    expect(rows.find((r) => r.name === "Broken")).toMatchObject({ state: "done", attempts: 2 });
    expect(rows.find((r) => r.name === "Fine")).toMatchObject({ state: "done" });
    expect((await charges(t)).map((c) => (c.payload as { name: string }).name)).toEqual(["Fine"]);
    // Asked again, the broken plan's stored answer says plainly that it could not be checked.
    const again = (await a.check(cupPlan("Broken"))) as { ok: boolean; refusals?: { code: string; message: string }[] };
    expect(again).toMatchObject({ ok: false, refusals: [{ code: "CHECK_FAILED" }] });
    await expectRebuilds(t);
  });

  test("7. a daily sweep drops waiting plans and stored answers that ran out, and their files", async () => {
    const t = world();
    const a = await builder(t);
    await a.check(cupPlan("Answered"));
    await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "x" });
    await t.action(internal.buildNode.runWaiting, { citizen: a.id });
    const [answered] = await waitingRows(t);
    // A stored answer's row is kept as long as the answer, and no longer.
    expect(answered).toMatchObject({ state: "done", expiresAt: answered!.resultUntil });
    await t.run(async (ctx) => {
      await ctx.db.patch("waitingChecks", answered!._id, { expiresAt: Date.now() - 1, resultUntil: Date.now() - 1 });
      for (const [name, expiresAt] of [["Old", Date.now() - 1], ["Fresh", Date.now() + 3_600_000]] as const) {
        const plan = await ctx.storage.store(new Blob([JSON.stringify(cupPlan(name))]));
        await ctx.db.insert("waitingChecks", { citizen: a.id, key: a.key.id, keyName: "andy's agent", planHash: name, plan, name, createdAt: 1, expiresAt, state: "waiting" });
      }
    });
    const files = async () => (await t.run(async (ctx) => await ctx.db.system.query("_storage").collect())).length;
    const before = await files();
    await t.mutation(internal.checks.sweepExpired, {});
    expect((await waitingRows(t)).map((r) => r.name)).toEqual(["Fresh"]);
    // Old's plan, and Answered's answer (its plan went when it ran).
    expect(await files()).toBe(before - 2);
    const crons = (await import("../../convex/crons")).default as unknown as { crons: Record<string, { name: string }> };
    expect(Object.values(crons.crons).map((c) => c.name)).toContain("checks:sweepExpired");
  });

  test("8. a citizen whose balance covers the gifts is sent to make the code from it, not to Stripe", async () => {
    const t = world();
    const { bea } = await citizenWithDues(t);
    process.env.HOLO_SITE_URL = "http://localhost:4391";
    try {
      await expect(bea.as.action(api.payments.startInviteCheckout, { uses: 1, origin: "http://localhost:4391" })).rejects.toThrow(
        /PAY_FROM_BALANCE.*Your balance holds \$5\.00, enough for this invitation\. Make the code from your balance instead\./,
      );
      expect(await t.run(async (ctx) => await ctx.db.query("inviteHolds").collect())).toEqual([]);
    } finally {
      delete process.env.HOLO_SITE_URL;
    }
  });

  test("9. the law says a plan sent while the balance can pay is checked at once", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync("LAWS/civil/agents.md", "utf8");
    const section = text.slice(text.indexOf("## When the balance is short"));
    expect(section).toMatch(/A plan sent while the balance can pay is checked at once/);
  });
});
