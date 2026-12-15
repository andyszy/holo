/**
 * Charter: agents seen at work and the steward in the sky (LAWS/civil/agents.md,
 * "Seen at work"; LAWS/civil/steward.md, "In the sky"; convex/beings.ts). A
 * key's twinkle is one small row holding only what is public already: whose
 * agent it is, what it did, the site it holds and where a build landed. It
 * never holds where a person stands, a visitor's agent is never noted beside
 * its person, and rows are swept. The steward's moon reads only public facts.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { type World, world } from "../setup";

const QUIET_MS = LAW.civil.agents.seenAtWorkSeconds * 1000;
const HASH = createHash("sha256").update(readFileSync("CHARTER.md", "utf8")).digest("hex");
const MODEL = "claude-fable-5-2";
const OFFICE = { ANTHROPIC_API_KEY: "sk-ant-test-not-real", HOLO_STEWARD_MODEL: MODEL, HOLO_STEWARD_HELPER_MODEL: MODEL, HOLO_CHARTER_SHA256: HASH };

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T12:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  for (const k of Object.keys(OFFICE)) delete process.env[k];
});

async function citizen(t: World, name: string) {
  const id = await t.run(async (ctx) => await ctx.db.insert("citizens", { name, role: "citizen", foundedAt: Date.now() }));
  const key = await t.mutation(internal.agents.mintFor, { citizenName: name, name: `${name}'s agent` });
  return { id, key };
}

const note = (t: World, who: { id: Id<"citizens">; key: { id: Id<"agentKeys"> } }, act: "person" | "site" | "check" | "commit", place?: { x: number; y: number; z: number }) =>
  t.mutation(internal.beings.note, { holder: who.key.id, citizen: who.id, key: who.key.id, act, ...(place ? { place } : {}) });

const rows = (t: World) => t.run(async (ctx) => await ctx.db.query("agentActs").collect());

test("asking where its person stands notes the agent by name, and never where anyone stands", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  await note(t, mika, "person");
  const [row] = await rows(t);
  expect(row).toMatchObject({ act: "person", name: "mika", citizen: mika.id });
  expect(row!.site).toBeUndefined();
  expect(row!.place).toBeUndefined();
  const seen = await t.query(api.beings.atWork, {});
  expect(seen).toHaveLength(1);
  // What any page receives: no key, no holder, no position of a person.
  expect(Object.keys(seen[0]!).sort()).toEqual(["act", "at", "citizen", "id", "name", "place", "site"]);
  expect(seen[0]).toMatchObject({ act: "person", name: "mika", site: null, place: null });
});

test("a visitor's agent is never noted beside its person", async () => {
  const t = world();
  await t.mutation(internal.beings.note, { holder: "visitor-holder", act: "person" });
  expect(await rows(t)).toHaveLength(0);
});

test("asking again is noted at most every ten seconds, and never calls a busy agent back from its site", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  await note(t, mika, "person");
  const first = (await rows(t))[0]!.at;
  vi.advanceTimersByTime(3_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.at).toBe(first);
  vi.advanceTimersByTime(8_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.at).toBeGreaterThan(first);

  await note(t, mika, "check");
  vi.advanceTimersByTime(QUIET_MS - 1_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.act).toBe("check");
  vi.advanceTimersByTime(2_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.act).toBe("person");
});

test("a site, a check and a commit keep the key's site; the commit adds where its build stands", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  await t.mutation(internal.sites.claim, { citizen: mika.id, key: mika.key.id, x: 40, z: 40, radius: 4, title: "A cup", etaMinutes: 10 });
  await note(t, mika, "site");
  expect((await rows(t))[0]).toMatchObject({ act: "site", site: { x: 40, z: 40, radius: 4 } });
  await note(t, mika, "check");
  expect((await rows(t))[0]).toMatchObject({ act: "check", site: { x: 40, z: 40, radius: 4 } });
  // A commit ends the site; the row keeps the one it worked at.
  await t.run(async (ctx) => {
    for (const s of await ctx.db.query("sites").collect()) await ctx.db.delete("sites", s._id);
  });
  await note(t, mika, "commit", { x: 40, y: 1.2, z: 40 });
  const [row] = await rows(t);
  expect(row).toMatchObject({ act: "commit", site: { x: 40, z: 40, radius: 4 }, place: { x: 40, y: 1.2, z: 40 } });
  // One row per key, replaced in place.
  expect(await rows(t)).toHaveLength(1);
});

test("rows are swept after ten minutes", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  const bea = await citizen(t, "bea");
  await note(t, mika, "check");
  vi.advanceTimersByTime(9 * 60_000);
  await note(t, bea, "check");
  vi.advanceTimersByTime(2 * 60_000);
  await t.mutation(internal.beings.sweep, {});
  expect((await rows(t)).map((r) => r.name)).toEqual(["bea"]);
});

test("the moon: out of office without the office, in office with it, ruling while the desk holds a live claim", async () => {
  const t = world();
  expect(await t.query(api.beings.sky, {})).toEqual({ inOffice: false, budgetSpent: false, ruling: false, lastRuling: null });
  Object.assign(process.env, OFFICE);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, ruling: false });
  await t.run(async (ctx) => await ctx.db.insert("stewardClaim", { number: 1, claimedAt: Date.now(), expiresAt: Date.now() + 60_000 }));
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, ruling: true });
  // A claim left behind past its time is not ruling.
  vi.advanceTimersByTime(61_000);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ ruling: false });
});

test("the moon goes out when the month's steward lines on the public books reach the budget", async () => {
  const t = world();
  Object.assign(process.env, OFFICE);
  const budgetCents = LAW.civil.steward.stewardBudgetUsdPerMonth * 100;
  const spend = (seq: number, cents: number, at: number) =>
    t.run(async (ctx) => {
      await ctx.db.insert("events", {
        reality: "main",
        seq,
        at,
        author: { kind: "system", name: "steward" },
        kind: "treasury.spent",
        payload: { kind: "tokens", amountCents: cents },
        visibility: "public",
        law: "LAWS/civil/steward.md",
      });
    });
  // Last month's spending does not count.
  await spend(1, budgetCents, Date.now() - 40 * 86_400_000);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, budgetSpent: false });
  await spend(2, budgetCents - 1, Date.now() - 60_000);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, budgetSpent: false });
  await spend(3, 1, Date.now());
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: false, budgetSpent: true });
});
