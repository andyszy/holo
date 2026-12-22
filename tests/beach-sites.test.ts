// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { castlePlan } from "../src/app/build/quickstart";
import { lowestGround } from "../src/hooks/placement";
import type { Vec3 } from "../src/hooks/plan";
import { groundHeight } from "../src/hooks/terrain";
import { type World, world } from "./setup";

const sand = LAW.civil.sand;
const AUTO = { auto: true, title: "A sandcastle", etaMinutes: 10 };
const MANUAL = { x: 0, z: -60, radius: 2, title: "A sandcastle", etaMinutes: 10 };

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T12:00:00Z") }));
afterEach(() => vi.useRealTimers());

function post(t: World, key: string, body: object, path = "/api/v1/sites") {
  return t.fetch(path, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function claim(t: World, key: string, radius?: number) {
  const res = await post(t, key, { ...AUTO, radius });
  const body = (await res.json()) as { site: { id: string; expiresAt: number }; position: Vec3; radius: number; next: string };
  expect(res.status, JSON.stringify(body)).toBe(201);
  return body;
}

test("only new refusals after publication appear, with no claim or key details, at most once per five minutes", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const claim = { ...MANUAL, x: 8.123, z: 37, title: "Private playground" };
  const recent = () => t.query(api.sites.recentRefusals, {});
  expect((await post(t, key, claim)).status).toBe(422);
  await t.mutation(internal.acts.deployed, { sha: "a".repeat(40) });
  vi.setSystemTime(Date.now() + 1000);
  expect(await recent()).toEqual([]);
  expect((await post(t, key, { ...claim, title: "" })).status).toBe(422);
  expect(await recent()).toEqual([]);
  for (let i = 0; i < 2; i++) {
    expect(await (await post(t, key, claim)).json()).toMatchObject({ error: { code: "PROTECTED_AREA" } });
  }
  expect(await recent()).toEqual([{
    id: expect.any(String), at: expect.any(Number), lead: "Site claim refused by the monkeypod",
    file: "civil/protected.md", reason: "Protected things: The ground within 26 meters of its trunk is kept clear.",
  }]);
  vi.setSystemTime(Date.now() + 301_000);
  expect((await post(t, key, claim)).status).toBe(422);
  expect(await recent()).toHaveLength(2);
});

test("sand checks and commits share a cooldown and never quote the plan; citizen claims are anonymous too", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  await t.run(ctx => ctx.db.insert("citizens", { name: "bea", role: "citizen", foundedAt: Date.now() }));
  const agent = await t.mutation(internal.agents.mintFor, { citizenName: "bea", name: "Private agent" });
  await t.mutation(internal.acts.deployed, { sha: "b".repeat(40) });
  vi.setSystemTime(Date.now() + 1000);
  await post(t, key, { calls: [{}] }, "/api/v1/builds/check");
  expect(await t.query(api.sites.recentRefusals, {})).toEqual([]);
  const plan = { calls: castlePlan([0, 0, -60.123]).calls.map(c => c.id === "packed-sand" ? { hook: "material.use", id: c.id, starter: "glass" } : c) };
  for (const path of ["/api/v1/builds/check", "/api/v1/builds"]) {
    expect((await post(t, key, plan, path)).status).toBe(422);
  }
  await post(t, agent.key, { ...MANUAL, radius: 35, title: "Private title" });
  const rows = await t.query(api.sites.recentRefusals, {});
  expect(rows).toMatchObject([
    { lead: "Site claim refused in the north", file: "natural/building.md" },
    { lead: "Plan check refused in the north", file: "civil/sand.md", reason: expect.stringContaining("wet-sand") },
  ]);
  expect(JSON.stringify(rows)).not.toMatch(/Private|bea\b|glass|castle|60\.123|holo_vk_/i);
  const other = await t.mutation(internal.sand.issueVisitorKey, {});
  expect((await post(t, other.key, plan, "/api/v1/builds")).status).toBe(422);
  expect((await t.query(api.sites.recentRefusals, {}))[0]?.lead).toBe("Build refused in the north");
});

test("a visitor's cave is refused under sand law, unlike a plan that simply places nothing", async () => {
  const t = world();
  await t.mutation(internal.acts.deployed, { sha: "d".repeat(40) });
  vi.setSystemTime(Date.now() + 1000);
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const check = (call: object) => post(t, key, { calls: [call] }, "/api/v1/builds/check");
  await check({ hook: "material.use", id: "sand", starter: "wet-sand" });
  expect(await t.query(api.sites.recentRefusals, {})).toEqual([]);
  const res = await check({ hook: "cave.carve", mouth: [-14, 8], floor: 3.5, height: 2.3, cells: [[-14, 1], [-14, 0]] });
  expect(res.status).toBe(422);
  expect(await t.query(api.sites.recentRefusals, {})).toMatchObject([
    { file: "civil/sand.md", lead: "Plan check refused in the west", reason: "Sand: Anything beyond sand on the beach needs citizenship." },
  ]);
});

test("the claimed beach fits the example castle at the returned base height", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const { site, position, radius, next } = await claim(t, key);
  expect(radius).toBe(sand.maxAcrossMeters / 2 + 0.5);
  expect(next).toBe("Write your plan with this position, then POST /api/v1/builds/check.");
  const [x, y, z] = position;
  const half = sand.maxAcrossMeters / 2;
  const min: Vec3 = [x - half, 0, z - half], max: Vec3 = [x + half, 0, z + half];
  expect(y).toBe(lowestGround(groundHeight, min, max));
  const high = -lowestGround((a, b) => -groundHeight(a, b), min, max);
  expect(y).toBeGreaterThanOrEqual(sand.waterlineMeters);
  expect(high).toBeLessThanOrEqual(sand.beachHighestMeters);
  expect(high - y).toBeLessThanOrEqual(sand.restToleranceMeters);
  expect(await t.run((ctx) => ctx.db.query("sites").unique())).toMatchObject({ _id: site.id, expiresAt: site.expiresAt, x, z, radius });
  const check = await post(t, key, castlePlan(position), "/api/v1/builds/check");
  expect(check.status, await check.text()).toBe(200);
  const manual = await post(t, key, { ...MANUAL, x, z, radius });
  expect(manual.status).toBe(201);
  expect(await manual.json()).toEqual({ site: { id: expect.any(String), expiresAt: expect.any(Number) } });
}, 30_000);

test("two keys starting on the same bearing get separate sites, including a citizen's agent", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const citizen = await t.run((ctx) => ctx.db.insert("citizens", { name: "andy", role: "citizen", foundedAt: Date.now() }));
  const agent = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "Andy's agent" });
  const a = await claim(t, key);
  const b = await claim(t, agent.key);
  expect(Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2])).toBeGreaterThanOrEqual(a.radius + b.radius);
  expect(await t.run((ctx) => ctx.db.query("sites").withIndex("by_key", (q) => q.eq("key", agent.id)).unique())).toMatchObject({ citizen, _id: b.site.id });
  for (const { position: [x, , z], radius } of [a, b]) {
    for (const p of LAW.civil.protected) expect(Math.hypot(x - p.center[0], z - p.center[1])).toBeGreaterThanOrEqual(radius + p.keepClearMeters);
  }
});

test("the same search skips a permanent object's edge and a sand build after their sites end", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const first = await claim(t, key);
  const [x, y, z] = first.position;
  const release = await t.fetch(`/api/v1/sites/${first.site.id}`, { method: "DELETE", headers: { authorization: `Bearer ${key}` } });
  expect(release.status).toBe(200);
  const mesh = await t.run(async (ctx) => {
    const glb = await ctx.storage.store(new Blob(["x"]));
    const source = await ctx.storage.store(new Blob(["x"]));
    const mesh = { glb, source, language: "js" as const, triangles: 10, bytes: 1, min: [-1, 0, -1], max: [1, 1, 1], slots: ["sand"] };
    const owner = { kind: "system" as const, name: "sovereign" as const };
    const event = await ctx.db.insert("events", {
      reality: "main", seq: 1, at: Date.now(), author: owner, kind: "build.committed", payload: {}, visibility: "public", law: "test fixture",
    });
    // The origin is clear of the first site. The scaled mesh comes within 3 m of its edge.
    await ctx.db.insert("objects", {
      reality: "main", kind: "built", data: null, position: { x: x + 7, y, z }, mesh, scale: 2,
      owner, visibility: "public", createdBy: event, updatedBy: event,
    });
    return mesh;
  });
  const second = await claim(t, key);
  const [sx, , sz] = second.position;
  const gap = (a: number, b: number, half: number) => Math.hypot(Math.max(0, Math.abs(a) - half), Math.max(0, Math.abs(b) - half));
  expect(gap(sx - (x + 7), sz - z, 2)).toBeGreaterThanOrEqual(second.radius + 4);
  const { visitorKey } = (await t.query(internal.sand.resolveVisitor, { key }))!;
  const landed = await t.mutation(internal.sand.land, {
    visitorKey, name: "A mound", position: second.position, rotation: [0, 0, 0], scale: 1, mesh, materials: {},
  });
  expect(landed.ok).toBe(true);
  const third = await claim(t, key);
  const [tx, , tz] = third.position;
  expect(gap(tx - sx, tz - sz, 1)).toBeGreaterThanOrEqual(third.radius + 4);
  expect(gap(tx - (x + 7), tz - z, 2)).toBeGreaterThanOrEqual(third.radius + 4);
});

test("auto and either coordinate are mutually exclusive", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  for (const coord of [{ x: 0 }, { z: 0 }]) {
    const res = await post(t, key, { ...AUTO, ...coord });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { message: expect.stringMatching(/either auto.*or.*x and z/) } });
  }
});

test("a blocked beach returns 409 and leaves the previous claim in place", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  expect((await post(t, key, MANUAL)).status).toBe(201);
  await t.run(async (ctx) => {
    for (let x = -80; x <= 80; x += 40) {
      for (let z = -80; z <= 80; z += 40) {
        await ctx.db.insert("sites", {
          reality: "main", x, z, radius: 30, title: "Taken", etaMinutes: 10, startedAt: Date.now(), expiresAt: Date.now() + 600_000,
        });
      }
    }
  });
  const res = await post(t, key, AUTO);
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: {
    code: "NO_FREE_BEACH",
    message: "No flat spot on the beach is free right now. Try again in a few minutes, or pick a spot yourself with /terrain and /objects.",
  } });
  const rows = await t.run((ctx) => ctx.db.query("sites").collect());
  expect(rows.filter((s) => s.visitorKey)).toMatchObject([MANUAL]);
});

test("auto replaces the key's site and shares the hand-picked radius, expiry and rate limits", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  expect((await post(t, key, MANUAL)).status).toBe(201);
  const { site, radius } = await claim(t, key, 1);
  expect(radius).toBe(1);
  const row = await t.run((ctx) => ctx.db.query("sites").unique());
  expect(row).toMatchObject({ _id: site.id, radius, expiresAt: site.expiresAt });
  expect(site.expiresAt - row!.startedAt).toBe(sand.visitorSiteMinutes * 60_000);
  const tooBig = await post(t, key, { ...AUTO, radius: sand.maxAcrossMeters + 1 });
  expect(tooBig.status).toBe(422);
  expect(await tooBig.json()).toMatchObject({ error: { code: "SITE_TOO_BIG" } });
  for (let i = 3; i < sand.visitorChecksPerMinute; i++) expect((await post(t, key, MANUAL)).status).toBe(201);
  const over = await post(t, key, AUTO);
  expect(over.status).toBe(429);
  expect(over.headers.get("retry-after")).toBeTruthy();
  expect(await over.json()).toMatchObject({ error: { code: "SLOW_DOWN" } });
});

test("visitor site capacity takes precedence over searching", async () => {
  const t = world();
  await t.mutation(internal.acts.deployed, { sha: "c".repeat(40) });
  vi.setSystemTime(Date.now() + 1000);
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  await t.run(async (ctx) => {
    for (let i = 0; i < sand.maxVisitorSites; i++) {
      const visitorKey = await ctx.db.insert("visitorKeys", { hash: `h${i}`, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 });
      await ctx.db.insert("sites", { reality: "main", visitorKey, x: 100 + 3 * i, z: 0, radius: 1, title: "Taken", etaMinutes: 10, startedAt: Date.now(), expiresAt: Date.now() + 600_000 });
    }
  });
  const res = await post(t, key, AUTO);
  expect(res.status).toBe(429);
  expect(await res.json()).toMatchObject({ error: { code: "SITES_FULL" } });
  expect(await t.query(api.sites.recentRefusals, {})).toMatchObject([
    { file: "civil/sand.md", reason: "Sand: At most 50 visitor sites stand at once." },
  ]);
});
