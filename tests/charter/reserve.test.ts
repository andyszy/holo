/**
 * Charter, article 3.4: a fixed share of everything paid in goes to the
 * reserve first, and neither law nor the sovereign can reach it.
 * tests/charter/money.test.ts covers the share posting first and the reserve
 * staying shut while the treasury has funds. These cover who may draw on it,
 * and whether law can starve it.
 */
import { afterEach, beforeEach, expect, test } from "vitest";

import { internal } from "../../convex/_generated/api";
import { SYSTEM_ACTORS } from "../../convex/model";
import { readLawTexts } from "../../src/law/files";
import { lawFrom, parseLawFiles } from "../../src/law/parse";
import { world } from "../setup";

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
});
afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
});

test("with the treasury empty, no one but the steward draws on the reserve: not the sovereign, not Stripe, not a citizen", async () => {
  const t = world();
  const bea = await t.run(async (ctx) => await ctx.db.insert("citizens", { name: "bea", role: "citizen", foundedAt: Date.now() }));
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "sovereign" },
    kind: "payment.received",
    payload: { source: "subsidy", amountCents: 1000, memo: "seed" },
    visibility: "public",
  });
  const spend = (author: Parameters<typeof t.mutation<typeof internal.log.append>>[1]["author"], kind: "treasury.spent" | "reserve.spent", what: string, amountCents: number) =>
    t.mutation(internal.log.append, { reality: "main", author, kind, payload: { kind: what, amountCents, memo: "running costs" }, visibility: "public" });
  const steward = { kind: "system" as const, name: "steward" as const };
  await spend(steward, "treasury.spent", "compute", 900); // the treasury is empty now
  const reserveBefore = await t.run(async (ctx) => (await ctx.db.query("reserve").collect()).length);
  for (const author of [{ kind: "citizen" as const, id: bea }, ...SYSTEM_ACTORS.filter((n) => n !== "steward").map((name) => ({ kind: "system" as const, name }))]) {
    await expect(spend(author, "reserve.spent", "emergency_compute", 10), JSON.stringify(author)).rejects.toThrow(/NOT_PERMITTED/);
  }
  expect(await t.run(async (ctx) => (await ctx.db.query("reserve").collect()).length)).toBe(reserveBefore);
  await spend(steward, "reserve.spent", "emergency_compute", 10);
});

// Charter 3.4: "a fixed share of everything paid in goes to it first". The
// share is `reserve_share` in LAWS/civil/money.md; with a share of 0 nothing
// would be posted to the reserve again, so the parser refuses zero or less.
for (const share of ["0", "-0.05"]) {
  test(`no law can set the reserve's share to ${share}`, () => {
    const texts = readLawTexts();
    texts["civil/money.md"] = texts["civil/money.md"]!.replace(/^reserve_share:.*$/m, `reserve_share: ${share}`);
    expect(texts["civil/money.md"]).toMatch(new RegExp(`^reserve_share: ${share}$`, "m"));
    expect(() => lawFrom(parseLawFiles(texts))).toThrow(/civil\/money\.md: "reserve_share" must be above zero, because the charter/);
  });
}
