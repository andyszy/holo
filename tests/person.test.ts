// @vitest-environment node
/**
 * GET /api/v1/person: where the key's own citizen stands, for "build it here"
 * (LAWS/civil/agents.md, "Where your person stands"). It answers about that
 * citizen alone, from their presence row while it is fresh by the law's
 * timeout (LAWS/natural/presence.md). It writes the key's rate-limit count
 * and the agent's twinkle row ("Seen at work"), which holds no place.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { LAW } from "../convex/law";
import { AHEAD_METERS, personAnswer, VISITOR_AWAY_MESSAGE } from "../convex/person";
import { groundHeight } from "../src/hooks/terrain";
import { type World, world } from "./setup";

const TIMEOUT_MS = LAW.natural.presence.presenceTimeoutSeconds * 1000;

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

async function citizen(t: World, name: string) {
  const id = await t.run(async (ctx) => await ctx.db.insert("citizens", { name, role: "citizen", foundedAt: Date.now() }));
  const key = await t.mutation(internal.agents.mintFor, { citizenName: name, name: `${name}'s agent` });
  return { id, key };
}

async function stand(t: World, who: Id<"citizens">, x: number, z: number, heading: number, agoMs = 0) {
  const y = Math.max(groundHeight(x, z), 0);
  await t.run(async (ctx) => {
    const row = await ctx.db.query("presence").withIndex("by_citizen", (q) => q.eq("citizen", who)).unique();
    if (row) await ctx.db.delete("presence", row._id);
    await ctx.db.insert("presence", { reality: "main", citizen: who, position: { x, y, z }, heading, at: Date.now() - agoMs });
  });
}

async function ask(t: World, key: string | null, query = "") {
  const res = await t.fetch(`/api/v1/person${query}`, key ? { headers: { authorization: `Bearer ${key}` } } : {});
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** A point on the island's grass, for the tests that need dry ground. */
const GRASS: [number, number] = [20, -24];

describe("the route", () => {
  test("answers where the key's own citizen stands while their presence is fresh", async () => {
    const t = world();
    const andy = await citizen(t, "andy");
    await stand(t, andy.id, GRASS[0], GRASS[1], 0, 2_000);
    const { status, body } = await ask(t, andy.key.key);
    expect(status).toBe(200);
    expect(body.here).toBe(true);
    const ground = groundHeight(GRASS[0], GRASS[1]);
    expect(body.position).toEqual([GRASS[0], Math.round(ground * 1000) / 1000, GRASS[1]]);
    expect(body.heading).toBe(0);
    expect(body.facing).toEqual([0, -1]);
    expect(body.ahead).toEqual([GRASS[0], GRASS[1] - AHEAD_METERS]);
    // The test world's clock moves a millisecond or two while it answers.
    expect(body.ageMs).toBeGreaterThanOrEqual(1_990);
    expect(body.ageMs).toBeLessThan(2_100);
    expect(body.swimming).toBe(false);
    expect(body.wading).toBe(false);
  });

  test("says here: false with a plain message when the reading is older than the law's timeout", async () => {
    const t = world();
    const andy = await citizen(t, "andy");
    await stand(t, andy.id, GRASS[0], GRASS[1], 0, TIMEOUT_MS + 1);
    const { status, body } = await ask(t, andy.key.key);
    expect(status).toBe(200);
    expect(body).toEqual({
      here: false,
      message: "Your person does not have Holo open right now. Ask them where to build, or choose a place yourself.",
    });
  });

  test("says here: false when the citizen has no presence at all", async () => {
    const t = world();
    const andy = await citizen(t, "andy");
    const { status, body } = await ask(t, andy.key.key);
    expect(status).toBe(200);
    expect(body.here).toBe(false);
    expect(body.message).toMatch(/does not have Holo open/);
    expect(body).not.toHaveProperty("position");
  });

  test("a visitor key no page shares a reading for gets here: false and words that say how to fix it", async () => {
    const t = world();
    const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
    const { status, body } = await ask(t, visitor.key);
    expect(status).toBe(200);
    expect(body).toEqual({ here: false, message: VISITOR_AWAY_MESSAGE });
    expect(VISITOR_AWAY_MESSAGE).toContain("Open Holo, press Build, and copy the line again: it carries a key that lets me see where you stand.");
  });

  test("a missing, unknown or revoked key is refused like every other route", async () => {
    const t = world();
    const andy = await citizen(t, "andy");
    await stand(t, andy.id, GRASS[0], GRASS[1], 0);
    expect((await ask(t, null)).status).toBe(401);
    expect(((await ask(t, null)).body.error as { code: string }).code).toBe("NO_KEY");
    expect(((await ask(t, "holo_ak_nothing_like_a_real_key")).body.error as { code: string }).code).toBe("BAD_KEY");
    await t.mutation(internal.agents.revokeFor, { id: andy.key.id });
    const revoked = await ask(t, andy.key.key);
    expect(revoked.status).toBe(401);
    expect((revoked.body.error as { code: string }).code).toBe("BAD_KEY");
    expect(revoked.body).not.toHaveProperty("position");
  });

  test("counts against the key's checks a minute", async () => {
    const t = world();
    const andy = await citizen(t, "andy");
    await stand(t, andy.id, GRASS[0], GRASS[1], 0);
    const limit = LAW.natural.building.checksPerMinute;
    for (let i = 0; i < limit; i++) expect((await ask(t, andy.key.key)).status).toBe(200);
    const over = await ask(t, andy.key.key);
    expect(over.status).toBe(429);
    expect((over.body.error as { code: string }).code).toBe("SLOW_DOWN");
  });

  test("no parameter reaches another citizen's reading", async () => {
    const t = world();
    const andy = await citizen(t, "andy");
    const bea = await citizen(t, "bea");
    await stand(t, bea.id, -30, 10, 1);
    // Andy is away; asking with bea's name or id still answers about andy alone.
    for (const q of [`?citizen=${bea.id}`, "?name=bea", `?citizen=bea&id=${bea.id}`, `?near=-30,10`]) {
      const { body } = await ask(t, andy.key.key, q);
      expect(body.here, q).toBe(false);
      expect(JSON.stringify(body), q).not.toContain("-30");
      expect(JSON.stringify(body), q).not.toContain("bea");
    }
    await stand(t, andy.id, GRASS[0], GRASS[1], 0);
    const { body } = await ask(t, andy.key.key, `?citizen=${bea.id}`);
    expect(body.position).toEqual([GRASS[0], expect.any(Number), GRASS[1]]);
    // Nothing in the answer says who else is in the world.
    expect(Object.keys(body).sort()).toEqual(["ageMs", "ahead", "facing", "heading", "here", "position", "swimming", "wading"].sort());
  });

  test("writes only the key's rate-limit count and its twinkle row, which holds no place", async () => {
    const t = world();
    const andy = await citizen(t, "andy");
    await stand(t, andy.id, GRASS[0], GRASS[1], 0.5);
    const snapshot = async () =>
      await t.run(async (ctx) => ({
        events: (await ctx.db.query("events").collect()).length,
        presence: await ctx.db.query("presence").collect(),
        keyUse: (await ctx.db.query("keyUse").collect()).map((r) => ({ holder: r.holder, kind: r.kind })),
        acts: await ctx.db.query("agentActs").collect(),
      }));
    const before = await snapshot();
    await ask(t, andy.key.key);
    const after = await snapshot();
    expect(after.events).toBe(before.events);
    expect(after.presence).toEqual(before.presence);
    expect(after.keyUse).toEqual([...before.keyUse, { holder: andy.key.id, kind: "check" }]);
    expect(before.acts).toEqual([]);
    expect(after.acts).toHaveLength(1);
    expect(after.acts[0]).toMatchObject({ act: "person", name: "andy" });
    expect(after.acts[0]!.site).toBeUndefined();
    expect(after.acts[0]!.place).toBeUndefined();
  });
});

describe("facing and ahead", () => {
  const row = (heading: number) => ({ position: { x: 10, y: 4, z: 20 }, heading, at: 1_000 });
  const cases: [string, number, [number, number]][] = [
    ["north (-z) at heading 0", 0, [0, -1]],
    ["west (-x) at a quarter turn left", Math.PI / 2, [-1, 0]],
    ["south (+z) at a half turn", Math.PI, [0, 1]],
    ["east (+x) at three quarters", (3 * Math.PI) / 2, [1, 0]],
  ];
  for (const [name, heading, facing] of cases) {
    test(name, () => {
      const a = personAnswer(row(heading), 1_500, { ground: () => 4 });
      if (!a.here) throw new Error("expected here");
      expect(a.facing[0]).toBeCloseTo(facing[0], 6);
      expect(a.facing[1]).toBeCloseTo(facing[1], 6);
      expect(Math.hypot(a.facing[0], a.facing[1])).toBeCloseTo(1, 6);
      expect(a.ahead[0]).toBeCloseTo(10 + AHEAD_METERS * facing[0], 3);
      expect(a.ahead[1]).toBeCloseTo(20 + AHEAD_METERS * facing[1], 3);
      expect(a.ageMs).toBe(500);
    });
  }

  test("a person in water deeper than the law's swim depth is swimming, and in shallower water wading", () => {
    const swim = LAW.natural.movement.swimDepthMeters;
    const deep = personAnswer(row(0), 1_000, { ground: () => -(swim + 1) });
    const shallow = personAnswer(row(0), 1_000, { ground: () => -(swim / 2) });
    const dry = personAnswer(row(0), 1_000, { ground: () => 2 });
    if (!deep.here || !shallow.here || !dry.here) throw new Error("expected here");
    expect([deep.swimming, deep.wading, deep.position[1]]).toEqual([true, false, 0]);
    expect([shallow.swimming, shallow.wading, shallow.position[1]]).toEqual([false, true, -(swim / 2)]);
    expect([dry.swimming, dry.wading, dry.position[1]]).toEqual([false, false, 2]);
  });

  test("a reading exactly the law's timeout old no longer counts", () => {
    expect(personAnswer(row(0), 1_000 + TIMEOUT_MS - 1, { ground: () => 1 }).here).toBe(true);
    expect(personAnswer(row(0), 1_000 + TIMEOUT_MS, { ground: () => 1 }).here).toBe(false);
  });
});

describe("the law", () => {
  test("the law of agents says an agent may ask where its own citizen stands, and the answer is not kept", async () => {
    const { LAW_TEXTS } = await import("../convex/law");
    const agents = LAW_TEXTS["civil/agents.md"]!;
    expect(agents).toContain("## Where your person stands");
    expect(agents).toMatch(/may ask where its own person stands in the world and which way they face, while they have Holo open/);
    expect(agents).toMatch(/about its own person and no one else/);
    expect(agents).toMatch(/is not kept/);
    expect(LAW_TEXTS["natural/presence.md"]).toContain("civil/agents.md");
  });
});
