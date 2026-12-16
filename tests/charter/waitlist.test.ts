// @vitest-environment node
/**
 * Charter: the waitlist is closed. Addresses left before it closed stay
 * private and can still be deleted on request.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { LAW } from "../../convex/law";
import { cleanEmail } from "../../convex/waitlist";
import { type World, world } from "../setup";
import { serverSources } from "./source";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

const rows = (t: World) => t.run((ctx) => ctx.db.query("waitlist").collect());
const events = (t: World) => t.run(async (ctx) => (await ctx.db.query("events").collect()).length);

const send = (t: World, body: unknown) =>
  t.fetch("/api/v1/waitlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the closed endpoint directs everyone to /claim without reading out or adding addresses", async () => {
  const t = world();
  await t.mutation(internal.waitlist.join, { email: "kai@example.org" });
  const before = await rows(t);
  for (const body of [{ email: "kai@example.org" }, { email: "new@example.org" }, {}]) {
    const res = await send(t, body);
    expect(res.status).toBe(410);
    const answer = await res.json();
    expect(answer).toMatchObject({ error: { code: "CLOSED", message: expect.stringMatching(/waitlist is closed.*\/claim/) } });
    expect(JSON.stringify(answer)).not.toContain("example.org");
  }
  expect(await rows(t)).toEqual(before);
});

test("the internal list keeps a good address once, trimmed and lowercase", async () => {
  const t = world();
  await t.mutation(internal.waitlist.join, { email: "  Kai@Example.org " });
  await t.mutation(internal.waitlist.join, { email: "KAI@EXAMPLE.ORG" });
  const all = await rows(t);
  expect(all).toHaveLength(1);
  expect(all[0]!.email).toBe("kai@example.org");
  expect(Object.keys(all[0]!).sort()).toEqual(["_creationTime", "_id", "at", "email"]);
});

test("the internal list refuses bad addresses", async () => {
  const t = world();
  for (const email of ["", "kai", "kai@", "@example.org", "kai@example", "kai@@example.org", "kai@exa mple.org", "kai@.org", "kai@example.", `${"a".repeat(250)}@x.org`]) {
    expect(cleanEmail(email), email).toBeNull();
    await expect(t.mutation(internal.waitlist.join, { email })).rejects.toThrow(/BAD_EMAIL/);
  }
  expect(await rows(t)).toEqual([]);
});

test("the cap refuses a new address with FULL, but one already on the list still succeeds", async () => {
  const t = world();
  const max = LAW.civil.citizenship.waitlistMax;
  const longAgo = Date.now() - 3_600_000;
  await t.run(async (ctx) => {
    for (let i = 0; i < max; i++) await ctx.db.insert("waitlist", { email: `p${i}@example.org`, at: longAgo + i });
  });
  await expect(t.mutation(internal.waitlist.join, { email: "late@example.org" })).rejects.toThrow(/FULL/);
  await t.mutation(internal.waitlist.join, { email: "p7@example.org" });
  expect(await rows(t)).toHaveLength(max);
});

test("the internal list still limits new addresses to 20 a minute", async () => {
  const t = world();
  for (let i = 0; i < 20; i++) await t.mutation(internal.waitlist.join, { email: `p${i}@example.org` });
  await expect(t.mutation(internal.waitlist.join, { email: "p20@example.org" })).rejects.toThrow(/SLOW_DOWN/);
  vi.setSystemTime(Date.now() + 61_000);
  await t.mutation(internal.waitlist.join, { email: "p20@example.org" });
  expect(await rows(t)).toHaveLength(21);
});

test("remove deletes an address, and all lists them newest first", async () => {
  const t = world();
  await t.mutation(internal.waitlist.join, { email: "a@example.org" });
  vi.setSystemTime(Date.now() + 1000);
  await t.mutation(internal.waitlist.join, { email: "b@example.org" });
  expect((await t.query(internal.waitlist.all, {})).map((r) => r.email)).toEqual(["b@example.org", "a@example.org"]);
  expect(await t.mutation(internal.waitlist.remove, { email: " A@example.org" })).toBe(true);
  expect(await t.mutation(internal.waitlist.remove, { email: "a@example.org" })).toBe(false);
  expect((await t.query(internal.waitlist.all, {})).map((r) => r.email)).toEqual(["b@example.org"]);
});

test("nothing about the waitlist is an event", async () => {
  const t = world();
  await send(t, { email: "kai@example.org" });
  await send(t, { email: "nope" });
  await t.mutation(internal.waitlist.remove, { email: "kai@example.org" });
  expect(await events(t)).toBe(0);
});

test("static: every waitlist function is internal, and only waitlist.ts touches the table", async () => {
  const mod = (await import("../../convex/waitlist")) as Record<string, unknown>;
  for (const [name, fn] of Object.entries(mod)) {
    if (typeof fn === "function" && "isPublic" in fn) expect((fn as { isPublic?: boolean }).isPublic, name).toBeFalsy();
  }
  for (const { file, code } of serverSources()) {
    if (file === "waitlist.ts" || file === "schema.ts") continue;
    expect(code, `${file} reads the waitlist`).not.toMatch(/["']waitlist["']/);
  }
});

test("no public query returns an address", async () => {
  const t = world();
  await t.mutation(internal.waitlist.join, { email: "secret.person@example.org" });
  // Every public query that takes no arguments, or only a reality or channel, as a visitor sees it.
  const answers = [
    await t.query(api.citizens.population, {}),
    await t.query(api.payments.books, {}),
    await t.query(api.chat.list, { channel: "general" }),
    await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 100, cursor: null } }),
    await t.query(api.world.objects, { reality: "main" }),
    await t.query(api.sites.live, { reality: "main" }),
    await t.query(api.presence.here, { reality: "main" }),
    await t.query(api.citizens.whoAmI, {}),
    await t.query(api.agents.list, {}),
    await t.query(api.payments.account, {}),
  ];
  expect(JSON.stringify(answers)).not.toContain("secret.person");
});
