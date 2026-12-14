// @vitest-environment node
/**
 * What the interface reads beyond the scene: the population, the public books,
 * a citizen's own construction sites, and when each agent key was last used.
 */
import { afterEach, expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { sessionIdentity, world, type World } from "../setup";

afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
});

async function signedInAndy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  const id = (await t.run((ctx) => ctx.db.query("citizens").first()))!._id;
  return { id, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

async function citizen(t: World, name: string): Promise<Id<"citizens">> {
  return await t.run(async (ctx) => await ctx.db.insert("citizens", { name, role: "citizen", foundedAt: Date.now() }));
}

test("population counts citizens, for anyone", async () => {
  const t = world();
  expect(await t.query(api.citizens.population, {})).toBe(0);
  await signedInAndy(t);
  expect(await t.query(api.citizens.population, {})).toBe(1);
  await citizen(t, "bea");
  expect(await t.query(api.citizens.population, {})).toBe(2);
});

test("the books are closed and zero with no money mode", async () => {
  const t = world();
  expect(await t.query(api.payments.books, {})).toEqual({ open: false, treasuryCents: 0, reserveCents: 0 });
});

test("with a mode, the books report that mode's ledgers to anyone", async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
  const t = world();
  expect(await t.query(api.payments.books, {})).toEqual({ open: true, treasuryCents: 0, reserveCents: 0 });
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "sovereign" },
    kind: "payment.received",
    payload: { source: "subsidy", amountCents: 1000, memo: "seed money" },
    visibility: "public",
  });
  const last = await t.run(async (ctx) => ({
    treasury: (await ctx.db.query("treasury").order("desc").first())?.balanceAfterCents ?? 0,
    reserve: (await ctx.db.query("reserve").order("desc").first())?.balanceAfterCents ?? 0,
  }));
  expect(last.treasury + last.reserve).toBe(1000);
  expect(await t.query(api.payments.books, {})).toEqual({ open: true, treasuryCents: last.treasury, reserveCents: last.reserve });
  // Live books are separate: a live key reads none of the sandbox money.
  process.env.STRIPE_SECRET_KEY = "sk_live_charter_not_a_real_key";
  expect(await t.query(api.payments.books, {})).toEqual({ open: true, treasuryCents: 0, reserveCents: 0 });
});

test("live marks the caller's own sites, and releaseMine releases only those", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const bea = await citizen(t, "bea");
  const mine = await t.mutation(internal.sites.claim, { citizen: andy.id, x: 100, z: 0, radius: 6, title: "Andy's cup", etaMinutes: 10 });
  const hers = await t.mutation(internal.sites.claim, { citizen: bea, x: -100, z: 0, radius: 6, title: "Bea's cup", etaMinutes: 10 });

  const seen = await andy.as.query(api.sites.live, { reality: "main" });
  expect(Object.fromEntries(seen.map((s) => [s.title, s.mine]))).toEqual({ "Andy's cup": true, "Bea's cup": false });
  expect((await t.query(api.sites.live, { reality: "main" })).every((s) => !s.mine)).toBe(true);

  await expect(t.mutation(api.sites.releaseMine, { id: mine.id })).rejects.toThrow(/NOT_A_CITIZEN/);
  await expect(andy.as.mutation(api.sites.releaseMine, { id: hers.id })).rejects.toThrow("You hold no such site.");
  expect(await andy.as.mutation(api.sites.releaseMine, { id: mine.id })).toBeNull();
  await expect(andy.as.mutation(api.sites.releaseMine, { id: mine.id })).rejects.toThrow("You hold no such site.");
  expect((await t.query(api.sites.live, { reality: "main" })).map((s) => s.title)).toEqual(["Bea's cup"]);
});

test("a key's last use is recorded when it takes a request slot, and listed for its citizen", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const { id } = await andy.as.mutation(api.agents.mint, { name: "Claude Code on my laptop" });
  expect((await andy.as.query(api.agents.list, {}))[0]).toMatchObject({ id, lastUsedAt: null });
  const before = Date.now();
  const slot = await t.mutation(internal.limits.begin, { holder: id, mode: "check", visitor: false });
  expect(slot.ok).toBe(true);
  const listed = (await andy.as.query(api.agents.list, {}))[0]!;
  expect(listed.lastUsedAt).toBeGreaterThanOrEqual(before);
  // A visitor key's use touches no agent key.
  await t.mutation(internal.limits.begin, { holder: "not-an-agent-key", mode: "check", visitor: true });
});
