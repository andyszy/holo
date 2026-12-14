// @vitest-environment node
/**
 * Charter properties the building review touched: a plan lands whole or not at
 * all and leaves no files behind; a revoked key does nothing even mid-plan; the
 * protected monkeypod is placed by its keeper only, once; visitors stay on the
 * beach, leave nothing in the log, and cannot crowd others out; one key cannot
 * take more than its share.
 */
import { describe, expect, test, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { groundHeight } from "../../src/hooks/terrain";
import { type World, world } from "../setup";
import { markChecked, vouched } from "./vouch";

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;
const ANDY_PLAQUE = LAW.civil.protected[0]!.plaque;

async function citizen(t: World, name: string): Promise<Id<"citizens">> {
  return await t.run(async (ctx) => await ctx.db.insert("citizens", { name, role: "citizen", foundedAt: Date.now() }));
}

async function setup() {
  const t = world();
  const andy = await citizen(t, "andy");
  const bea = await citizen(t, "bea");
  const andyKey = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "andy's agent" });
  const beaKey = await t.mutation(internal.agents.mintFor, { citizenName: "bea", name: "bea's agent" });
  return { t, andy, bea, andyKey, beaKey };
}

const counts = (t: World) =>
  t.run(async (ctx) => ({
    events: (await ctx.db.query("events").collect()).length,
    objects: (await ctx.db.query("objects").collect()).length,
    files: (await ctx.db.system.query("_storage").collect()).length,
  }));

const cup = (position: [number, number, number], extra: Record<string, unknown> = {}) => ({ hook: "object.place", name: "Cup", mesh: "cup", materials: { glaze: "g" }, position, ...extra });
const plan = (...objects: object[]) => ({
  calls: [{ hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP }, { hook: "material.use", id: "g", starter: "glass" }, ...objects],
});

const run = async (t: World, who: { citizen: Id<"citizens">; key: { id: Id<"agentKeys"> }; keyName: string }, p: object, mode: "check" | "commit") => {
  const plan = vouched(p);
  if (mode === "commit") await markChecked(t, plan, { citizen: who.citizen, key: who.key.id });
  return await t.action(internal.buildNode.run, { citizen: who.citizen, key: who.key.id, keyName: who.keyName, plan, mode });
};

describe("whole or nothing, and no files left behind", () => {
  test("a refusal thrown inside appendEvent drops every file the plan stored", async () => {
    const { t, andy, andyKey } = await setup();
    await t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 100, z: 0, radius: 6, title: "Deep cup", etaMinutes: 10 });
    // The building law allows this (base -9 m, above the sea floor), but the movement law refuses an origin 25 m down,
    // and only the event kind's own check inside appendEvent says so.
    const deep = { calls: [{ hook: "mesh.fromRecipe", id: "cup", language: "js", source: `lathe("glaze", [[0, 16], [0.3, 16], [0.3, 17], [0, 17]], { segments: 12 });` }, { hook: "material.use", id: "g", starter: "glass" }, cup([100, -25, 0])] };
    const r = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, deep, "commit");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusals[0]?.code).toBe("OUT_OF_BOUNDS");
    expect(await counts(t)).toEqual({ events: 0, objects: 0, files: 0 });
  });

  test("a key revoked after its plan was checked lands nothing (land looks again)", async () => {
    const { t, andy, andyKey } = await setup();
    await t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 40, z: 40, radius: 6, title: "A cup", etaMinutes: 10 });
    await t.run((ctx) => ctx.db.patch("agentKeys", andyKey.id, { revokedAt: Date.now() }));
    const r = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, plan(cup([40, groundHeight(40, 40), 40])), "commit");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusals[0]?.code).toBe("BAD_KEY");
    expect(await counts(t)).toEqual({ events: 0, objects: 0, files: 0 });
  });

  test("a maximal legal plan (8 things × 600 instances, 6 materials each) fits in one event and lands", async () => {
    const { t, andy, andyKey } = await setup();
    await t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: -40, z: -40, radius: 20, title: "Many cups", etaMinutes: 10 });
    const starters = ["glass", "rock", "glass", "rock", "glass", "rock"];
    const mats = starters.map((s, i) => ({ hook: "material.use", id: `m${i}`, starter: s }));
    // Six slots: six lathes of one cup, each its own slot.
    const source = Array.from({ length: 6 }, (_, i) => `lathe("s${i}", [[0, ${i * 0.1}], [0.05, ${i * 0.1}], [0.05, ${i * 0.1 + 0.08}], [0, ${i * 0.1 + 0.08}]], { segments: 6 });`).join("\n");
    const instances = Array.from({ length: LAW.natural.building.maxInstancesPerObject }, (_, i) => ({
      position: [((i % 25) - 12) * 0.2 + 0.0123456, 0, (Math.floor(i / 25) - 12) * 0.2 + 0.0654321],
      rotation: [0, i * 0.123456789, 0],
      scale: 1 + (i % 7) * 0.0123456,
    }));
    const objects = Array.from({ length: LAW.natural.building.maxObjectsPerPlan }, (_, k) => {
      const x = -48 + (k % 4) * 5, z = -44 + Math.floor(k / 4) * 8;
      return { hook: "object.place", name: `Cups ${k}`, mesh: "cups", materials: Object.fromEntries(starters.map((_, i) => [`s${i}`, `m${i}`])), position: [x, groundHeight(x, z) + 0.5, z], instances };
    });
    const r = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, { calls: [{ hook: "mesh.fromRecipe", id: "cups", language: "js", source }, ...mats, ...objects] }, "commit");
    if (!r.ok) throw new Error(JSON.stringify(r.refusals.slice(0, 3)));
    const ev = await t.run(async (ctx) => (await ctx.db.query("events").collect())[0]!);
    expect(new TextEncoder().encode(JSON.stringify(ev)).length).toBeLessThan(1024 * 1024);
  }, 30_000);
});

describe("the keeper places the protected monkeypod, once", () => {
  const trunk = (extra: Record<string, unknown> = {}) => cup([8, 4.7, 37], { name: "Trunk", handle: "monkeypod", plaque: { text: ANDY_PLAQUE, position: [0, 0.2, 0.3], width: 0.4, height: 0.1 }, ...extra });
  const canopy = () =>
    cup([8, 4.7, 37], {
      name: "Canopy",
      handle: "monkeypod",
      instances: Array.from({ length: 600 }, (_, i) => {
        const a = i * 2.39996, r = 16 * Math.sqrt((i + 0.5) / 600);
        return { position: [Math.cos(a) * r, 14 + (i % 7), Math.sin(a) * r] };
      }),
    });

  test("andy claims the keeper's site, places it in one commit; then nothing more", async () => {
    const { t, andy, andyKey } = await setup();
    await t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 8, z: 37, radius: 20, title: "The monkeypod tree", etaMinutes: 30 });
    const done = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, plan(trunk(), canopy()), "commit");
    if (!done.ok) throw new Error(JSON.stringify(done.refusals.slice(0, 3)));
    const objects = await t.run((ctx) => ctx.db.query("objects").collect());
    expect(objects.map((o) => o.handle)).toEqual(["monkeypod", "monkeypod"]);
    // A second attempt: no keeper's site any more, and no ordinary site over it either.
    await expect(t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 8, z: 37, radius: 20, title: "Again", etaMinutes: 30 })).rejects.toThrow(/PROTECTED_AREA/);
    const again = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, plan(trunk()), "commit");
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.refusals.map((r) => r.code)).toContain("PROTECTED");
    for (const o of objects) {
      const change = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, { calls: [{ hook: "object.remove", object: o._id }] }, "commit");
      expect(change.ok).toBe(false);
    }
    expect((await counts(t)).events).toBe(1);
  }, 30_000);

  test("a non-keeper may not claim the keeper's site or place it", async () => {
    const { t, bea, beaKey } = await setup();
    await expect(t.mutation(internal.sites.claim, { citizen: bea, key: beaKey.id, x: 8, z: 37, radius: 20, title: "Mine", etaMinutes: 30 })).rejects.toThrow(/PROTECTED_AREA/);
    await t.mutation(internal.sites.claim, { citizen: bea, key: beaKey.id, x: 40, z: 40, radius: 6, title: "A cup", etaMinutes: 10 });
    const r = await run(t, { citizen: bea, key: beaKey, keyName: "bea's agent" }, plan(trunk({ position: [40, groundHeight(40, 40), 40] })), "commit");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusals.map((x) => x.code)).toContain("PROTECTED");
    expect((await counts(t)).events).toBe(0);
  });

  test("inside the keeper's site only things with that handle, and only with the law's plaque text", async () => {
    const { t, andy, andyKey } = await setup();
    await t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 8, z: 37, radius: 20, title: "The monkeypod tree", etaMinutes: 30 });
    const who = { citizen: andy, key: andyKey, keyName: "andy's agent" };
    const otherHandle = await run(t, who, plan(trunk(), cup([10, 4.7, 37], { name: "Bench" })), "commit");
    expect(otherHandle.ok).toBe(false);
    if (!otherHandle.ok) expect(otherHandle.refusals.map((x) => x.code)).toContain("PROTECTED");
    const wrongText = await run(t, who, plan(trunk({ plaque: { text: "Holo, founded by me", position: [0, 0.2, 0.3], width: 0.4, height: 0.1 } })), "commit");
    expect(wrongText.ok).toBe(false);
    if (!wrongText.ok) expect(wrongText.refusals.map((x) => x.code)).toContain("PROTECTED_PLAQUE");
    const noPlaque = await run(t, who, plan(trunk({ plaque: undefined })), "commit");
    expect(noPlaque.ok).toBe(false);
    expect((await counts(t)).events).toBe(0);
  });
});

describe("visitors and sites", () => {
  async function visitorKey(t: World) {
    const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
    return { key, id: (await t.query(internal.sand.resolveVisitor, { key }))!.visitorKey };
  }
  const claimV = (t: World, visitorKey: Id<"visitorKeys">, x: number, z: number, radius = 1.5) =>
    t.mutation(internal.sites.claim, { visitorKey, x, z, radius, title: "Castle", etaMinutes: 10 });

  test("a visitor's site is on the beach, ends soon, and the beach holds only so many", async () => {
    const t = world();
    const v = await visitorKey(t);
    await expect(claimV(t, v.id, 0, 0)).rejects.toThrow(/NOT_BEACH/); // the peak
    await expect(claimV(t, v.id, 40, 80)).rejects.toThrow(/NOT_BEACH|OUT_OF_BOUNDS/);
    const ok = await claimV(t, v.id, 0, -60);
    expect(ok.expiresAt - Date.now()).toBeLessThanOrEqual(LAW.civil.sand.visitorSiteMinutes * 60_000 + 1000);
    await t.run(async (ctx) => {
      for (let i = 0; i < LAW.civil.sand.maxVisitorSites; i++) {
        const vk = await ctx.db.insert("visitorKeys", { hash: `h${i}`, createdAt: Date.now(), expiresAt: Date.now() + 3_600_000 });
        await ctx.db.insert("sites", { reality: "main", visitorKey: vk, x: 300 + i * 3, z: 0, radius: 1, title: "x", etaMinutes: 5, startedAt: Date.now(), expiresAt: Date.now() + 600_000 });
      }
    });
    const other = await visitorKey(t);
    await expect(claimV(t, other.id, -40, -40)).rejects.toThrow(/SITES_FULL.*shortly|shortly/);
  });

  test("overlap checks are exact past 500 sites, and the world caps live sites", async () => {
    const { t, bea, beaKey } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 600; i++) {
        await ctx.db.insert("sites", { reality: "main", x: -300 + (i % 30) * 2, z: 200 + Math.floor(i / 30) * 2, radius: 0.5, title: "x", etaMinutes: 5, startedAt: Date.now(), expiresAt: Date.now() + 600_000 });
      }
      await ctx.db.insert("sites", { reality: "main", x: 40, z: 40, radius: 3, title: "Last one", etaMinutes: 5, startedAt: Date.now(), expiresAt: Date.now() + 600_000 });
    });
    await expect(t.mutation(internal.sites.claim, { citizen: bea, key: beaKey.id, x: 42, z: 40, radius: 3, title: "Mine", etaMinutes: 5 })).rejects.toThrow(/SITE_OVERLAP/);
    await t.run(async (ctx) => {
      for (let i = 0; i < LAW.natural.building.maxLiveSites - 601; i++) {
        await ctx.db.insert("sites", { reality: "main", x: 300, z: -100 + i * 0.1, radius: 0.01, title: "x", etaMinutes: 5, startedAt: Date.now(), expiresAt: Date.now() + 600_000 });
      }
    });
    await expect(t.mutation(internal.sites.claim, { citizen: bea, key: beaKey.id, x: -100, z: -100, radius: 3, title: "Mine", etaMinutes: 5 })).rejects.toThrow(/SITES_FULL/);
  }, 30_000);

  test("titles and key names carry no bidi characters, links or mentions", async () => {
    const { t, bea, beaKey } = await setup();
    for (const title of ["A ‮well", "Visit evil.com", "hi @everyone"]) {
      await expect(t.mutation(internal.sites.claim, { citizen: bea, key: beaKey.id, x: 40, z: 40, radius: 3, title, etaMinutes: 5 })).rejects.toThrow(/BAD_TITLE/);
    }
    await expect(t.mutation(internal.agents.mintFor, { citizenName: "bea", name: "my bot https://x.io" })).rejects.toThrow(/BAD_NAME/);
    await expect(t.mutation(internal.agents.mintFor, { citizenName: "bea", name: "bot\u0000" })).rejects.toThrow(/BAD_NAME/);
  });

  test("the visitor-key count says it is shared by everyone", async () => {
    vi.useFakeTimers();
    try {
      const t = world();
      for (let i = 0; i < LAW.civil.sand.visitorKeysPerMinute; i++) await t.mutation(internal.sand.issueVisitorKey, {});
      const res = await t.fetch("/api/v1/visitor", { method: "POST" });
      expect(res.status).toBe(429);
      expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/everyone together/);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("one key cannot take more than its share", () => {
  test("a visitor key gets 429 with Retry-After past its checks a minute; nothing reaches the log", async () => {
    const t = world();
    const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
    const send = () => t.fetch("/api/v1/builds/check", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: "{}" });
    for (let i = 0; i < LAW.civil.sand.visitorChecksPerMinute; i++) expect((await send()).status).toBe(422);
    const over = await send();
    expect(over.status).toBe(429);
    expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
    const body = (await over.json()) as { error: { code: string; law: string; message: string; beyondSand?: string } };
    expect(body.error).toMatchObject({ code: "SLOW_DOWN", law: "LAWS/civil/sand.md#visitor_checks_per_minute" });
    expect(body.error.beyondSand).toContain(LAW.civil.sand.needsCitizenship);
    expect(await t.run(async (ctx) => (await ctx.db.query("events").collect()).length)).toBe(0);
  });

  test("a citizen key gets 429 past its commits an hour, and one request at a time", async () => {
    const { t, andyKey, beaKey } = await setup();
    const commit = (key: string) => t.fetch("/api/v1/builds", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: "{}" });
    for (let i = 0; i < LAW.natural.building.commitsPerHour; i++) expect((await commit(andyKey.key)).status).toBe(422);
    const over = await commit(andyKey.key);
    expect(over.status).toBe(429);
    expect(over.headers.get("retry-after")).toBeTruthy();
    // bea's key is unaffected, until a request of hers is in flight.
    expect((await commit(beaKey.key)).status).toBe(422);
    await t.run((ctx) => ctx.db.insert("keyUse", { holder: beaKey.id, kind: "flight", at: Date.now(), expiresAt: Date.now() + 60_000, n: 1 }));
    const busy = await commit(beaKey.key);
    expect(busy.status).toBe(429);
    expect(((await busy.json()) as { error: { code: string } }).error.code).toBe("BUSY");
  });

  test("a citizen places at most the law's number of things a day", async () => {
    const { t, andy, andyKey } = await setup();
    await t.run((ctx) => ctx.db.insert("keyUse", { holder: andy, kind: "objects", at: Date.now(), expiresAt: Date.now() + 86_400_000, n: LAW.natural.building.maxObjectsPerCitizenPerDay }));
    await t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 40, z: 40, radius: 6, title: "A cup", etaMinutes: 10 });
    const r = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, plan(cup([40, groundHeight(40, 40), 40])), "commit");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusals[0]).toMatchObject({ code: "DAILY_LIMIT", law: "LAWS/natural/building.md#max_objects_per_citizen_per_day" });
    expect(await counts(t)).toEqual({ events: 0, objects: 0, files: 0 });
  });

  test("a plan's recipes share one time budget", async () => {
    const { t, andy, andyKey } = await setup();
    const loops = Array.from({ length: 4 }, (_, i) => ({ hook: "mesh.fromRecipe", id: `l${i}`, language: "js", source: "while (true) {}" }));
    const p = { calls: [...loops, { hook: "material.use", id: "g", starter: "glass" }, ...loops.map((l, i) => cup([40 + i, 1, 40], { mesh: l.id, name: `Cup ${i}` }))] };
    const started = Date.now();
    const r = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, p, "check");
    expect(Date.now() - started).toBeLessThan(LAW.natural.building.planSandboxTimeMs + 5000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusals.map((x) => x.code)).toContain("PLAN_TIME");
  }, 45_000);
});

describe("12. buried placements", () => {
  test("a cup committed below the ground is refused with the ground height", async () => {
    const { t, andy, andyKey } = await setup();
    await t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 0, z: -45, radius: 5, title: "A cup", etaMinutes: 10 });
    const r = await run(t, { citizen: andy, key: andyKey, keyName: "andy's agent" }, plan(cup([0, 1, -45])), "commit");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const buried = r.refusals.find((x) => x.code === "BURIED");
      expect((buried?.details as { ground: number }).ground).toBeGreaterThan(3);
    }
    expect(await counts(t)).toEqual({ events: 0, objects: 0, files: 0 });
  });
});
