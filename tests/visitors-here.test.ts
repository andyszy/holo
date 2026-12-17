/** Visits count under the old law; only proclaimed avatar visits expose a current pose. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { COUNT_STEP_MS } from "../convex/visitors";
import { VISITOR_COUNT_STEP_MS, visitorsSince } from "@/app/ui/counts";
import { guestName, guestRows } from "@/world/people/guest";
import { sessionIdentity, type World, world } from "./setup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const seenMs = LAW.natural.presence.visitorSeenSeconds * 1000;
const count = (t: World) => t.query(api.visitors.count, { since: visitorsSince(Date.now()) });
const here = (t: World) => t.query(api.visitors.here, { since: Date.now() - LAW.natural.presence.presenceTimeoutSeconds * 1000 });

async function proclaim(t: World) {
  await t.run(async (ctx) => {
    const act = (await ctx.db.query("acts").collect()).find((row) => row.reality === "main" && row.petition === 10);
    if (act) return;
    const event = await ctx.db.insert("events", {
      reality: "main", seq: 0, at: Date.now(), author: { kind: "system", name: "sovereign" },
      kind: "act.enacted", payload: {}, visibility: "public", law: "test fixture",
    });
    await ctx.db.insert("acts", {
      reality: "main", number: 1, sha: "a".repeat(40), petition: 10,
      petitionEvent: event, pr: 1, event, at: Date.now(),
    });
  });
}

async function arrive(t: World, enacted = false) {
  if (enacted) await proclaim(t);
  const row = await t.mutation(api.visitors.report, { publicId: crypto.randomUUID() });
  if (row === null) throw new Error("The visitor got no row.");
  return row;
}

test("pages round the oldest time up to the same report interval under the law of presence", () => {
  expect(LAW.natural.presence.visitorSeenSeconds).toBe(60);
  expect(LAW.natural.presence.visitorReportSeconds).toBe(20);
  expect(VISITOR_COUNT_STEP_MS).toBe(COUNT_STEP_MS);
  expect(visitorsSince(100_000)).toBe(40_000);
  expect(visitorsSince(100_001)).toBe(45_000);
});

test("a quiet page counts for most of a minute and never past it", async () => {
  const t = world();
  vi.setSystemTime(1_002_000);
  await arrive(t);
  vi.setSystemTime(1_002_000 + seenMs - COUNT_STEP_MS);
  expect(await count(t)).toBe(1);
  vi.setSystemTime(1_002_000 + seenMs + 1);
  expect(await count(t)).toBe(0);
});

test("the count answers only in whole steps, so no one can read a report's exact time", async () => {
  const t = world();
  vi.setSystemTime(1_002_000);
  await arrive(t);
  expect(await t.query(api.visitors.count, { since: 1_000_000 })).toBe(1);
  expect(await t.query(api.visitors.count, { since: 1_000_001 })).toBe(0);
  expect(await t.query(api.visitors.count, { since: 1_001_999 })).toBe(0);
});

test("a second report moves the time on the same row and a second page counts separately", async () => {
  const t = world();
  const row = await arrive(t);
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  expect(await count(t)).toBe(1);
  expect(await t.run((ctx) => ctx.db.get("visitorsHere", row))).toEqual({ _id: row, _creationTime: expect.any(Number), at: Date.now() });
  vi.advanceTimersByTime(LAW.natural.presence.visitorReportSeconds * 1000);
  expect(await t.mutation(api.visitors.report, { row })).toBe(row);
  expect(await count(t)).toBe(1);
  expect(await t.query(api.visitors.count, { since: Date.now() - COUNT_STEP_MS })).toBe(1);
  await arrive(t);
  expect(await count(t)).toBe(2);
  expect(await t.run((ctx) => ctx.db.query("events").collect())).toEqual(events);
});

test("a quiet page falls out of the count before the sweep", async () => {
  const t = world();
  await arrive(t);
  expect(await count(t)).toBe(1);
  vi.advanceTimersByTime(seenMs + 1);
  expect(await count(t)).toBe(0);
});

test("leaving drops the row at once, and a report that crosses the leave does not bring it back", async () => {
  const t = world();
  const row = await arrive(t);
  await t.mutation(api.visitors.leave, { row });
  expect(await count(t)).toBe(0);
  expect(await t.mutation(api.visitors.leave, { row })).toBeNull();
  expect(await t.mutation(api.visitors.report, { row })).toBeNull();
  expect(await count(t)).toBe(0);
  // The page's next report starts a new row.
  await arrive(t);
  expect(await count(t)).toBe(1);
});

test("a signed-in citizen never counts and clears the row their page held as a visitor", async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const r = await t.mutation(api.claim.claim, { code });
  if (r.status !== "complete") throw new Error("claim failed");
  const andy = t.withIdentity(sessionIdentity(r.tokens.accessToken));
  const row = await arrive(t);
  expect(await andy.mutation(api.visitors.report, {})).toBeNull();
  expect(await count(t)).toBe(1);
  expect(await andy.mutation(api.visitors.report, { row })).toBeNull();
  expect(await count(t)).toBe(0);
});

test("the sweep deletes only rows older than the timeout", async () => {
  const t = world();
  const old = await arrive(t);
  vi.advanceTimersByTime(1);
  const edge = await arrive(t);
  vi.advanceTimersByTime(seenMs);
  const fresh = await arrive(t);
  await t.mutation(internal.visitors.sweep, {});
  expect(await t.run((ctx) => ctx.db.get("visitorsHere", old))).toBeNull();
  expect(await t.run((ctx) => ctx.db.get("visitorsHere", edge))).not.toBeNull();
  expect(await t.run((ctx) => ctx.db.get("visitorsHere", fresh))).not.toBeNull();
});

test("a sweep with a full batch runs again until every quiet row is gone", async () => {
  const t = world();
  await t.run(async (ctx) => {
    for (let i = 0; i < 501; i++) await ctx.db.insert("visitorsHere", { at: Date.now() - seenMs - 1 });
  });
  await t.mutation(internal.visitors.sweep, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await t.run((ctx) => ctx.db.query("visitorsHere").collect())).toEqual([]);
});

test("two anonymous pages see each other's current pose, never a private row id or a history event", async () => {
  const t = world();
  const a = await arrive(t, true);
  const b = await arrive(t, true);
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  const [aVisit, bVisit] = await t.run(async (ctx) => [await ctx.db.get("visitorsHere", a), await ctx.db.get("visitorsHere", b)]);
  expect(aVisit?.publicId).not.toBe(bVisit?.publicId);
  expect(guestName(aVisit!.publicId!)).toMatch(/^Visitor · /);
  await t.mutation(api.visitors.move, { row: a, position: { x: 0, y: 1, z: 0 }, heading: 1 });
  await t.mutation(api.visitors.move, { row: b, position: { x: 1, y: 1, z: 0 }, heading: 2 });
  expect(await here(t)).toEqual(expect.arrayContaining([
    { publicId: aVisit!.publicId, position: { x: 0, y: 1, z: 0 }, heading: 1, at: expect.any(Number) },
    { publicId: bVisit!.publicId, position: { x: 1, y: 1, z: 0 }, heading: 2, at: expect.any(Number) },
  ]));
  const rows = await here(t);
  expect(guestRows(rows, aVisit!.publicId)).toMatchObject([{
    citizen: `visitor:${bVisit!.publicId}`,
    visitor: true,
    appearance: bVisit!.publicId,
    name: guestName(bVisit!.publicId!),
  }]);
  expect(JSON.stringify(await here(t))).not.toContain(a);
  vi.advanceTimersByTime(1000);
  await t.mutation(api.visitors.move, { row: a, position: { x: 2, y: 1, z: 0 }, heading: 1 });
  expect((await here(t)).find((p) => p.publicId === aVisit!.publicId)?.position.x).toBe(2);
  expect(await t.run((ctx) => ctx.db.query("visitorPresence").collect())).toHaveLength(2);
  expect(await t.run((ctx) => ctx.db.query("events").collect())).toEqual(events);
});

test("a visit counted before proclamation remains invisible afterward", async () => {
  const t = world();
  const old = await arrive(t, false);
  expect(await count(t)).toBe(1);
  expect((await t.run((ctx) => ctx.db.get("visitorsHere", old)))?.publicId).toBeUndefined();
  expect(await here(t)).toEqual([]);
  await expect(t.mutation(api.visitors.move, { row: old, position: { x: 0, y: 1, z: 0 }, heading: 0 })).rejects.toThrow();
  await proclaim(t);
  expect(await t.mutation(api.visitors.report, { row: old })).toBe(old);
  expect(await here(t)).toEqual([]);
  const fresh = await arrive(t, true);
  await t.mutation(api.visitors.move, { row: fresh, position: { x: 0, y: 1, z: 0 }, heading: 0 });
  expect(await here(t)).toHaveLength(1);
});

test("leaving, signing in, a stale report and expiry cannot keep a visitor pose visible", async () => {
  const t = world();
  const a = await arrive(t, true);
  await t.mutation(api.visitors.move, { row: a, position: { x: 0, y: 1, z: 0 }, heading: 0 });
  await t.mutation(api.visitors.leave, { row: a });
  expect(await here(t)).toEqual([]);
  await expect(t.mutation(api.visitors.move, { row: a, position: { x: 0, y: 1, z: 0 }, heading: 0 })).rejects.toThrow("ended");
  const b = await arrive(t, true);
  await t.mutation(api.visitors.move, { row: b, position: { x: 0, y: 1, z: 0 }, heading: 0 });
  const { code } = await t.mutation(internal.claim.mint, {});
  const claim = await t.mutation(api.claim.claim, { code });
  if (claim.status !== "complete") throw new Error("claim failed");
  const citizen = t.withIdentity(sessionIdentity(claim.tokens.accessToken));
  expect(await citizen.mutation(api.visitors.report, { row: b })).toBeNull();
  expect(await here(t)).toEqual([]);
  await expect(citizen.mutation(api.visitors.move, { row: b, position: { x: 0, y: 1, z: 0 }, heading: 0 })).rejects.toThrow("Citizens");
  const c = await arrive(t, true);
  await t.mutation(api.visitors.move, { row: c, position: { x: 0, y: 1, z: 0 }, heading: 0 });
  vi.advanceTimersByTime(LAW.natural.presence.presenceTimeoutSeconds * 1000 + 1);
  expect(await here(t)).toEqual([]);
  vi.advanceTimersByTime(seenMs);
  await t.mutation(internal.visitors.sweep, {});
  expect(await t.run((ctx) => ctx.db.query("visitorPresence").collect())).toEqual([]);
});

test("visitor moves obey bounds and running speed, and clearing a jump removes the old pose", async () => {
  const t = world();
  const row = await arrive(t, true);
  await t.mutation(api.visitors.move, { row, position: { x: 0, y: 1, z: 0 }, heading: 0 });
  await expect(t.mutation(api.visitors.move, { row, position: { x: 100, y: 1, z: 0 }, heading: 0 })).rejects.toThrow("too fast");
  await expect(t.mutation(api.visitors.move, { row, position: { x: 0, y: 1, z: 0 }, heading: Number.NaN })).rejects.toThrow();
  await t.mutation(api.visitors.clearPosition, { row });
  expect(await here(t)).toEqual([]);
  await t.mutation(api.visitors.move, { row, position: { x: 100, y: 1, z: 0 }, heading: 0 });
  expect((await here(t))[0]?.position.x).toBe(100);
});
