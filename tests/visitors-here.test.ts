/** Each visitor's page counts once and leaves only a time until it goes (LAWS/natural/presence.md). */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { COUNT_STEP_MS } from "../convex/visitors";
import { VISITOR_COUNT_STEP_MS, visitorsSince } from "@/app/ui/counts";
import { sessionIdentity, type World, world } from "./setup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const seenMs = LAW.natural.presence.visitorSeenSeconds * 1000;
const count = (t: World) => t.query(api.visitors.count, { since: visitorsSince(Date.now()) });

async function arrive(t: World) {
  const row = await t.mutation(api.visitors.report, {});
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
  expect(await count(t)).toBe(1);
  expect(await t.run((ctx) => ctx.db.get("visitorsHere", row))).toEqual({ _id: row, _creationTime: expect.any(Number), at: Date.now() });
  vi.advanceTimersByTime(LAW.natural.presence.visitorReportSeconds * 1000);
  expect(await t.mutation(api.visitors.report, { row })).toBe(row);
  expect(await count(t)).toBe(1);
  expect(await t.query(api.visitors.count, { since: Date.now() - COUNT_STEP_MS })).toBe(1);
  await arrive(t);
  expect(await count(t)).toBe(2);
  expect(await t.run((ctx) => ctx.db.query("events").collect())).toEqual([]);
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
