/**
 * Charter: no money out, and the reserve is walled off. No function pays a
 * citizen, the ledgers accept only the entries the charter allows, a share of
 * every payment posts to the reserve first, and nothing draws on the reserve
 * while the treasury has funds.
 */
import { afterEach, beforeEach, expect, test } from "vitest";

import { internal } from "../../convex/_generated/api";
import { LAW } from "../../convex/law";
import { RESERVE_IN, RESERVE_OUT, TREASURY_IN, TREASURY_OUT } from "../../convex/ledgerKinds";
import schema from "../../convex/schema";
import { world } from "../setup";
import { serverSources, tableCalls } from "./source";

// The books are kept per mode (live or sandbox), from the deployment's Stripe key: a made-up sandbox key here.
beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
});
afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
});

test("the ledgers' entry kinds are exactly the charter's", () => {
  expect([...TREASURY_IN]).toEqual(["dues", "surcharge", "subsidy"]);
  // `reversal` records money Stripe took back (a refund or dispute). It pays no citizen.
  expect([...TREASURY_OUT]).toEqual(["compute", "storage", "tokens", "reversal"]);
  expect([...RESERVE_IN]).toEqual(["reserve_share"]);
  expect([...RESERVE_OUT]).toEqual(["emergency_compute", "emergency_storage", "emergency_tokens"]);
  const json = JSON.stringify(schema.tables.treasury.validator.fields.kind) + JSON.stringify(schema.tables.reserve.validator.fields.kind);
  expect(json).toContain("compute");
  for (const kind of ["payout", "withdrawal", "transfer", "refund", "reward", "grant"]) expect(json).not.toContain(kind);
});

test("static: only convex/ledger.ts writes the ledgers, and never edits an entry", () => {
  for (const table of ["treasury", "reserve"]) {
    expect(tableCalls("insert").filter((c) => c.table === table).map((c) => c.file)).toEqual(["ledger.ts"]);
    for (const m of ["patch", "replace", "delete"] as const) expect(tableCalls(m).filter((c) => c.table === table)).toEqual([]);
  }
});

test("static: no server code pays anyone or moves money out", () => {
  for (const { file, code } of serverSources()) {
    expect(code, file).not.toMatch(/\b(payouts?|transfers?\.create|refunds?\.create|pay(Citizen|Out))\b/i);
  }
});

const sovereign = { kind: "system" as const, name: "sovereign" as const };
const steward = { kind: "system" as const, name: "steward" as const };

test("a payment posts the reserve's share first, the rest to the treasury", async () => {
  const t = world();
  await t.mutation(internal.log.append, {
    reality: "main",
    author: sovereign,
    kind: "payment.received",
    payload: { source: "subsidy", amountCents: 1000, memo: "Hadean subsidy" },
    visibility: "public",
  });
  const reserve = await t.run((ctx) => ctx.db.query("reserve").collect());
  const treasury = await t.run((ctx) => ctx.db.query("treasury").collect());
  const share = Math.ceil(1000 * LAW.civil.money.reserveShare);
  expect(reserve.map((r) => [r.kind, r.amountCents])).toEqual([["reserve_share", share]]);
  expect(treasury.map((r) => [r.kind, r.amountCents])).toEqual([["subsidy", 1000 - share]]);
  expect(reserve[0]!._creationTime).toBeLessThanOrEqual(treasury[0]!._creationTime);
});

test("nothing draws on the reserve while the treasury has funds", async () => {
  const t = world();
  await t.mutation(internal.log.append, {
    reality: "main",
    author: sovereign,
    kind: "payment.received",
    payload: { source: "dues", amountCents: 100, memo: "dues" },
    visibility: "public",
  });
  const spend = (kind: string, ledger: "treasury.spent" | "reserve.spent", amountCents: number) =>
    t.mutation(internal.log.append, {
      reality: "main",
      author: steward,
      kind: ledger,
      payload: { kind, amountCents, memo: "model tokens" },
      visibility: "public",
    });
  await expect(spend("emergency_compute", "reserve.spent", 5)).rejects.toThrow(/RESERVE_WALLED/);
  await spend("tokens", "treasury.spent", 90); // empties the treasury
  await expect(spend("tokens", "treasury.spent", 1)).rejects.toThrow(/INSUFFICIENT_FUNDS/);
  await spend("emergency_compute", "reserve.spent", 5); // now the reserve may keep the world running
  await expect(spend("payout", "treasury.spent", 1)).rejects.toThrow(/BAD_LEDGER_KIND/);
});

test("only the sovereign records money in, only the steward spends, and no citizen can", async () => {
  const t = world();
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: steward,
      kind: "payment.received",
      payload: { source: "dues", amountCents: 100, memo: "x" },
      visibility: "public",
    }),
  ).rejects.toThrow(/NOT_PERMITTED/);
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: sovereign,
      kind: "treasury.spent",
      payload: { kind: "tokens", amountCents: 1, memo: "x" },
      visibility: "public",
    }),
  ).rejects.toThrow(/NOT_PERMITTED/);
});
