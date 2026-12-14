// @vitest-environment node
/**
 * Charter: building. A plan lands whole or not at all, as one event naming its
 * author and the key that sent it; a key has its citizen's rights and no more;
 * a revoked key does nothing; protected things stay as they are; objects carry
 * only data; the recipe engines never reach the browser.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { HARNESS } from "../../convex/law";
import { type World, world } from "../setup";
import { markChecked, vouched } from "./vouch";

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;

function cupPlan(position: [number, number, number], extra: object[] = []) {
  return {
    calls: [
      { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP },
      { hook: "material.use", id: "g", starter: "glass" },
      { hook: "object.place", name: "Cup", mesh: "cup", materials: { glaze: "g" }, position },
      ...extra,
    ],
  };
}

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

const run = async (t: World, citizen: Id<"citizens">, key: { id: Id<"agentKeys"> }, keyName: string, p: object, mode: "check" | "commit") => {
  const plan = vouched(p);
  if (mode === "commit") await markChecked(t, plan, { citizen, key: key.id });
  return await t.action(internal.buildNode.run, { citizen, key: key.id, keyName, plan, mode });
};

const site = (t: World, citizen: Id<"citizens">, key: Id<"agentKeys">, x: number, z: number, radius = 6) =>
  t.mutation(internal.sites.claim, { citizen, key, x, z, radius, title: "A cup", etaMinutes: 10 });

const counts = (t: World) =>
  t.run(async (ctx) => ({
    events: (await ctx.db.query("events").collect()).length,
    objects: (await ctx.db.query("objects").collect()).length,
    files: (await ctx.db.system.query("_storage").collect()).length,
  }));

describe("the one entry point", () => {
  test("check evaluates, keeps a draft for its owner only, and writes no event", async () => {
    const { t, andy, andyKey } = await setup();
    const result = await run(t, andy, andyKey, "andy's agent", cupPlan([40, 1, 40]), "check");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.meshes[0]).toMatchObject({ id: "cup", ok: true, slots: ["glaze"] });
    expect(result.meshes[0]!.triangles).toBeGreaterThan(50);
    expect(result.draft?.id).toBeTruthy();
    expect((await counts(t)).events).toBe(0);
    const draft = await t.query(internal.builds.draftFor, { id: result.draft!.id, citizen: andy });
    expect(draft?.objects[0]?.meshUrl).toBeTruthy();
    expect(await t.query(api.builds.draft, { id: result.draft!.id })).toBeNull(); // a visitor sees nothing
  });

  test("commit needs a site, then lands ONE event with author, key and objects, and ends the site", async () => {
    const { t, andy, andyKey } = await setup();
    const refused = await run(t, andy, andyKey, "andy's agent", cupPlan([40, 1, 40]), "commit");
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.refusals.map((r) => r.code)).toContain("NO_SITE");
    expect(await counts(t)).toMatchObject({ events: 0, objects: 0, files: 0 });

    await site(t, andy, andyKey.id, 40, 40);
    const done = await run(t, andy, andyKey, "andy's agent", cupPlan([40, 1, 40]), "commit");
    expect(done.ok).toBe(true);
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "build.committed", author: { kind: "citizen", id: andy }, visibility: "public" });
    expect(events[0]!.payload).toMatchObject({ via: { kind: "agent", key: "andy's agent" }, objects: [{ kind: "place", name: "Cup" }] });
    expect(await t.run((ctx) => ctx.db.query("sites").collect())).toEqual([]);

    const objects = await t.query(api.world.objects, { reality: "main" });
    expect(objects).toHaveLength(1);
    expect(objects[0]).toMatchObject({ name: "Cup", by: "andy", createdBy: events[0]!._id });
    expect(objects[0]!.meshUrl).toBeTruthy();
    expect(objects[0]!.materials.glaze.nodes).toBeTruthy();
  });

  test("a plan lands whole or not at all: one bad call refuses everything and keeps no files", async () => {
    const { t, andy, andyKey } = await setup();
    await site(t, andy, andyKey.id, 40, 40);
    const plan = cupPlan([40, 1, 40], [{ hook: "object.place", name: "Far cup", mesh: "cup", materials: { glaze: "g" }, position: [60, 1, 60] }]);
    const result = await run(t, andy, andyKey, "andy's agent", plan, "commit");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusals).toEqual([expect.objectContaining({ call: 3, code: "OUTSIDE_SITE" })]);
    expect(await counts(t)).toEqual({ events: 0, objects: 0, files: 0 });
  });

  test("a recipe that loops forever is stopped and changes nothing", async () => {
    const { t, andy, andyKey } = await setup();
    await site(t, andy, andyKey.id, 40, 40);
    const plan = cupPlan([40, 1, 40]);
    (plan.calls[0] as { source: string }).source = "while (true) {}";
    const result = await run(t, andy, andyKey, "andy's agent", plan, "commit");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusals[0]).toMatchObject({ code: "RECIPE_FAILED", call: 0 });
    expect(await counts(t)).toEqual({ events: 0, objects: 0, files: 0 });
  }, 20_000);
});

describe("rights", () => {
  test("a key can do nothing its citizen cannot: bea's agent cannot revise or remove andy's cup", async () => {
    const { t, andy, bea, andyKey, beaKey } = await setup();
    await site(t, andy, andyKey.id, 40, 40);
    const done = await run(t, andy, andyKey, "andy's agent", cupPlan([40, 1, 40]), "commit");
    if (!done.ok) throw new Error("setup failed");
    const cup = done.event!.objects[0]!;
    await site(t, bea, beaKey.id, 40, 60);
    for (const call of [{ hook: "object.remove", object: cup }, { hook: "object.revise", object: cup, name: "Mine now" }]) {
      const r = await run(t, bea, beaKey, "bea's agent", { calls: [call] }, "commit");
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.refusals[0]?.code).toBe("NOT_YOURS");
    }
    // Even straight through the write path, the event kind refuses it.
    await expect(
      t.mutation(internal.log.append, {
        reality: "main",
        author: { kind: "citizen", id: bea },
        kind: "build.committed",
        payload: { via: { kind: "server" }, site: null, objects: [], removals: [cup], renderedTriangles: 0 },
        visibility: "public",
      }),
    ).rejects.toThrow(/NOT_YOURS/);
    // Andy's own agent may remove it; the record stays.
    await site(t, andy, andyKey.id, 40, 40);
    const removed = await run(t, andy, andyKey, "andy's agent", { calls: [{ hook: "object.remove", object: cup }] }, "commit");
    expect(removed.ok).toBe(true);
    expect(await t.query(api.world.objects, { reality: "main" })).toEqual([]);
    expect((await counts(t)).events).toBe(2);
  });

  test("a revoked key does nothing, and a visitor cannot make a key", async () => {
    const { t, andyKey } = await setup();
    const ok = await t.fetch("/api/v1/builds/check", { method: "POST", headers: { authorization: `Bearer ${andyKey.key}` }, body: "{}" });
    expect(ok.status).toBe(422); // known key, empty plan
    const row = await t.run((ctx) => ctx.db.get("agentKeys", andyKey.id));
    expect(JSON.stringify(row)).not.toContain(andyKey.key); // only a keyed hash is kept
    await t.run((ctx) => ctx.db.patch("agentKeys", andyKey.id, { revokedAt: Date.now() }));
    for (const [path, method] of [
      ["/api/v1/builds/check", "POST"],
      ["/api/v1/builds", "POST"],
      ["/api/v1/sites", "POST"],
    ] as const) {
      const r = await t.fetch(path, { method, headers: { authorization: `Bearer ${andyKey.key}` }, body: JSON.stringify(cupPlan([40, 1, 40])) });
      expect(r.status).toBe(401);
      expect(((await r.json()) as { error: { code: string } }).error.code).toBe("BAD_KEY");
    }
    await expect(t.mutation(api.agents.mint, { name: "sneaky" })).rejects.toThrow(/NOT_A_CITIZEN/);
    expect((await counts(t)).events).toBe(0);
  });

  test("protected things: no building in the keep-clear circle, no site over it, and no one changes it", async () => {
    const { t, andy, bea, beaKey } = await setup();
    // bea is not the keeper (andy is, LAWS/civil/protected.md), so she may not claim over it.
    await expect(site(t, bea, beaKey.id, 12, 40)).rejects.toThrow(/PROTECTED_AREA/);
    const tree = await t.run(async (ctx) => {
      const ev = await ctx.db.insert("events", {
        reality: "main",
        seq: 1,
        at: Date.now(),
        author: { kind: "citizen", id: andy },
        kind: "build.committed",
        payload: {},
        visibility: "public",
        law: "test fixture",
      });
      return await ctx.db.insert("objects", {
        reality: "main",
        kind: "built",
        data: null,
        position: { x: 8, y: 4.7, z: 37 },
        owner: { kind: "citizen", id: andy },
        visibility: "public",
        createdBy: ev,
        updatedBy: ev,
        handle: "monkeypod",
        name: "The monkeypod tree",
      });
    });
    // Not a hooks-built object with a mesh, so the plan cannot even find it to change; the kind check guards too.
    await expect(
      t.mutation(internal.log.append, {
        reality: "main",
        author: { kind: "citizen", id: andy },
        kind: "build.committed",
        payload: { via: { kind: "server" }, site: null, objects: [], removals: [tree], renderedTriangles: 0 },
        visibility: "public",
      }),
    ).rejects.toThrow(/PROTECTED/);
  });
});

describe("what reaches the browser", () => {
  test("objects carry only data: no recipe source or code field reaches the objects query", async () => {
    const { t, andy, andyKey } = await setup();
    await site(t, andy, andyKey.id, 40, 40);
    await run(t, andy, andyKey, "andy's agent", cupPlan([40, 1, 40]), "commit");
    const text = JSON.stringify(await t.query(api.world.objects, { reality: "main" }));
    expect(text).not.toContain("lathe(");
    expect(text).not.toMatch(/"(source|code|script|shader)"/);
  });

  test("static: the recipe engines and the server's sandboxes are never imported by browser code", () => {
    const roots = ["src/app", "src/world", "src/net", "src/hooks"];
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs)$/.test(e.name)) files.push(full);
      }
    };
    for (const r of roots) walk(path.join(process.cwd(), r));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const code = readFileSync(f, "utf8");
      expect(code, f).not.toMatch(/sculta-3d|quickjs-emscripten|src\/server|\.\.\/server\//);
    }
  });

  test("the harness teaches no palm and no monkeypod", () => {
    for (const [file, text] of Object.entries(HARNESS)) expect(text, file).not.toMatch(/palm|monkeypod/i);
  });

  test("the HTTP guide and terrain need no key", async () => {
    const { t } = await setup();
    const guide = await t.fetch("/api/v1/guide");
    expect(guide.status).toBe(200);
    const g = (await guide.json()) as { markdown: string; limits: { maxTrianglesPerObject: number } };
    expect(g.limits.maxTrianglesPerObject).toBe(60000);
    expect(g.markdown).toContain("## Material node catalogue");
    const ground = (await (await t.fetch("/api/v1/terrain?x=0&z=0")).json()) as { ground: number };
    expect(ground.ground).toBeGreaterThan(5);
  });
});

describe("sites", () => {
  test("sites may not overlap another live site; claiming again moves your own", async () => {
    const { t, andy, bea, andyKey, beaKey } = await setup();
    await site(t, andy, andyKey.id, 40, 40, 6);
    await expect(site(t, bea, beaKey.id, 45, 40, 6)).rejects.toThrow(/SITE_OVERLAP/);
    await site(t, andy, andyKey.id, 60, 40, 6);
    await site(t, bea, beaKey.id, 45, 40, 6);
    const live = await t.query(api.sites.live, { reality: "main" });
    expect(live.map((s) => s.by).sort()).toEqual(["andy", "bea"]);
    expect(live[0]).toMatchObject({ title: "A cup", etaMinutes: 10 });
    await expect(t.mutation(internal.sites.claim, { citizen: andy, key: andyKey.id, x: 100, z: 0, radius: 99, title: "x", etaMinutes: 5 })).rejects.toThrow(
      /SITE_TOO_BIG/,
    );
  });
});
