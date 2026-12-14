// @vitest-environment node
/**
 * Charter: the waitlist (LAWS/civil/citizenship.md). A visitor may leave an
 * email address and nothing else; it is kept once, never logged, seen by no
 * public function, deleted on request, and the list holds at most the law's number.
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

test("a good address lands once, trimmed and lowercase; twice is still one row", async () => {
  const t = world();
  const res = await send(t, { email: "  Kai@Example.org " });
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ status: "ok" });
  expect((await send(t, { email: "kai@example.org" })).status).toBe(201);
  await t.mutation(internal.waitlist.join, { email: "KAI@EXAMPLE.ORG" });
  const all = await rows(t);
  expect(all).toHaveLength(1);
  expect(all[0]!.email).toBe("kai@example.org");
  expect(Object.keys(all[0]!).sort()).toEqual(["_creationTime", "_id", "at", "email"]);
});

test("bad addresses are refused with BAD_EMAIL under the law of citizenship", async () => {
  const t = world();
  for (const email of ["", "kai", "kai@", "@example.org", "kai@example", "kai@@example.org", "kai@exa mple.org", "kai@.org", "kai@example.", `${"a".repeat(250)}@x.org`]) {
    expect(cleanEmail(email), email).toBeNull();
    const res = await send(t, { email });
    expect(res.status, email).toBe(422);
    const body = (await res.json()) as { error: { code: string; law: string; message: string } };
    expect(body.error).toMatchObject({ code: "BAD_EMAIL", law: "LAWS/civil/citizenship.md" });
    expect(body.error.message).not.toContain(email.length > 0 ? email : "\u0000");
  }
  expect((await send(t, { email: 42 })).status).toBe(422);
  expect((await send(t, {})).status).toBe(422);
  expect(await rows(t)).toEqual([]);
});

test("the cap refuses a new address with FULL, but one already on the list still succeeds", async () => {
  const t = world();
  const max = LAW.civil.citizenship.waitlistMax;
  const longAgo = Date.now() - 3_600_000;
  await t.run(async (ctx) => {
    for (let i = 0; i < max; i++) await ctx.db.insert("waitlist", { email: `p${i}@example.org`, at: longAgo + i });
  });
  const res = await send(t, { email: "late@example.org" });
  expect(res.status).toBe(422);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe("FULL");
  expect((await send(t, { email: "p7@example.org" })).status).toBe(201);
  expect(await rows(t)).toHaveLength(max);
});

test("more than 20 new addresses a minute, from anyone, is refused with 429 until the minute passes", async () => {
  const t = world();
  for (let i = 0; i < 20; i++) expect((await send(t, { email: `p${i}@example.org` })).status).toBe(201);
  const res = await send(t, { email: "p20@example.org" });
  expect(res.status).toBe(429);
  expect(res.headers.get("retry-after")).toBeTruthy();
  expect(((await res.json()) as { error: { code: string; law: string } }).error).toMatchObject({ code: "SLOW_DOWN", law: "LAWS/civil/citizenship.md" });
  vi.setSystemTime(Date.now() + 61_000);
  expect((await send(t, { email: "p20@example.org" })).status).toBe(201);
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
