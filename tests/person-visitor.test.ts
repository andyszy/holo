// @vitest-environment node
/**
 * A visitor's page tells its own agent where the visitor stands
 * (LAWS/natural/presence.md, LAWS/civil/agents.md). The page reports with the
 * visitor key it put in the copied line; only that key reads it back. No one
 * else sees the visitor: presence, the population and the log are untouched,
 * and the reading goes with the key.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { VISITOR_AWAY_MESSAGE } from "../convex/person";
import { groundHeight } from "../src/hooks/terrain";
import { type World, world } from "./setup";

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

const BEACH: [number, number] = [-10, 58];

async function report(t: World, key: string | null, body: unknown, method: "PUT" | "DELETE" = "PUT") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  const res = await t.fetch("/api/v1/visitor/where", { method, headers, body: method === "PUT" ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

async function ask(t: World, key: string) {
  const res = await t.fetch("/api/v1/person", { headers: { authorization: `Bearer ${key}` } });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const at = (x: number, z: number, heading = 0) => ({ position: [x, Math.max(groundHeight(x, z), 0), z], heading });

describe("a visitor's page reports where the visitor stands", () => {
  test("its own key reads it back, like a citizen's", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    expect((await report(t, visitor.key, at(BEACH[0], BEACH[1], Math.PI))).status).toBe(204);
    const { status, body } = await ask(t, visitor.key);
    expect(status).toBe(200);
    expect(body.here).toBe(true);
    expect(body.position).toEqual([BEACH[0], expect.any(Number), BEACH[1]]);
    expect(body.facing).toEqual([0, 1]);
    expect(body.ahead).toEqual([BEACH[0], BEACH[1] + 3]);
  });

  test("another visitor's key and a citizen's key cannot read it", async () => {
    const t = world();
    const first = await t.mutation(internal.sand.issueVisitorKey, {});
    const second = await t.mutation(internal.sand.issueVisitorKey, {});
    await t.run(async (ctx) => await ctx.db.insert("citizens", { name: "andy", role: "citizen", foundedAt: Date.now() }));
    const andy = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "andy's agent" });
    await report(t, first.key, at(BEACH[0], BEACH[1]));
    const other = await ask(t, second.key);
    expect(other.body).toEqual({ here: false, message: VISITOR_AWAY_MESSAGE });
    const citizen = await ask(t, andy.key);
    expect(citizen.body.here).toBe(false);
    expect(JSON.stringify(citizen.body)).not.toContain(String(BEACH[1]));
  });

  test("no one else sees the visitor: presence, the population and the log are unchanged", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    const seen = async () => ({
      here: await t.query(api.presence.here, { reality: "main" }),
      population: await t.query(api.citizens.population, {}),
      events: await t.run(async (ctx) => (await ctx.db.query("events").collect()).length),
      presenceRows: await t.run(async (ctx) => (await ctx.db.query("presence").collect()).length),
    });
    const before = await seen();
    await report(t, visitor.key, at(BEACH[0], BEACH[1]));
    await report(t, visitor.key, at(BEACH[0] + 1, BEACH[1]));
    expect(await seen()).toEqual(before);
  });

  test("one reading per key, overwritten in place", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    await report(t, visitor.key, at(BEACH[0], BEACH[1]));
    await report(t, visitor.key, at(BEACH[0] + 1, BEACH[1]));
    const rows = await t.run(async (ctx) => await ctx.db.query("visitorKeys").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]!.reading?.position.x).toBe(BEACH[0] + 1);
    expect((await ask(t, visitor.key)).body.position).toEqual([BEACH[0] + 1, expect.any(Number), BEACH[1]]);
  });

  test("leaving the page deletes the reading", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    await report(t, visitor.key, at(BEACH[0], BEACH[1]));
    expect((await report(t, visitor.key, null, "DELETE")).status).toBe(204);
    expect((await ask(t, visitor.key)).body).toEqual({ here: false, message: VISITOR_AWAY_MESSAGE });
    const rows = await t.run(async (ctx) => await ctx.db.query("visitorKeys").collect());
    expect(rows[0]!.reading).toBeUndefined();
  });

  test("a reading older than the law's presence timeout no longer counts", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    await report(t, visitor.key, at(BEACH[0], BEACH[1]));
    vi.setSystemTime(Date.now() + LAW.natural.presence.presenceTimeoutSeconds * 1000);
    expect((await ask(t, visitor.key)).body).toEqual({ here: false, message: VISITOR_AWAY_MESSAGE });
  });

  test("the reading is gone with the key once its lifetime is over", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    await report(t, visitor.key, at(BEACH[0], BEACH[1]));
    vi.setSystemTime(visitor.expiresAt + 1);
    expect((await ask(t, visitor.key)).status).toBe(401);
    expect((await report(t, visitor.key, at(BEACH[0], BEACH[1]))).status).toBe(401);
    const id = await t.run(async (ctx) => (await ctx.db.query("visitorKeys").first())!._id);
    await t.mutation(internal.sand.forgetVisitorKey, { id });
    expect(await t.run(async (ctx) => await ctx.db.query("visitorKeys").collect())).toEqual([]);
  });

  test("only a visitor key reports, and only a place in the world", async () => {
    const t = world();
    await t.run(async (ctx) => await ctx.db.insert("citizens", { name: "andy", role: "citizen", foundedAt: Date.now() }));
    const andy = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "andy's agent" });
    expect((await report(t, null, at(BEACH[0], BEACH[1]))).status).toBe(401);
    expect((await report(t, andy.key, at(BEACH[0], BEACH[1]))).status).toBe(403);
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    expect((await report(t, visitor.key, { position: [9999, 0, 0], heading: 0 })).status).toBe(422);
    expect((await report(t, visitor.key, { position: [0, 0], heading: 0 })).status).toBe(400);
    expect((await report(t, visitor.key, { position: [0, 0, 0], heading: "north" })).status).toBe(400);
  });

  test("reporting does not count against the key's checks a minute", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    for (let i = 0; i < LAW.civil.sand.visitorChecksPerMinute + 2; i++) expect((await report(t, visitor.key, at(BEACH[0], BEACH[1]))).status).toBe(204);
    expect((await ask(t, visitor.key)).status).toBe(200);
  });
});

describe("the law", () => {
  test("presence discloses the visitor's current pose, while their own agent still has its private reading", async () => {
    const { LAW_TEXTS } = await import("../convex/law");
    const presence = LAW_TEXTS["natural/presence.md"]!;
    expect(presence).toContain("Others see only their current place and facing while they are present");
    expect(presence).toContain("the page may still tell that agent alone where the visitor stands, for as long as the visitor's key lasts");
    const agents = LAW_TEXTS["civil/agents.md"]!;
    expect(agents).toMatch(/the citizen whose key it holds, or the visitor whose page gave it a visitor key/);
    expect(agents).toMatch(/The answer is free/);
    expect(agents).toMatch(/Building what lasts still takes a citizen's key/);
    expect(LAW_TEXTS["civil/sand.md"]).toMatch(/ask where its own person stands/);
  });
});

