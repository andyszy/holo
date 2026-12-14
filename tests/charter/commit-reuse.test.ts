// @vitest-environment node
/**
 * Charter: agents (LAWS/civil/agents.md), check before commit. A commit after
 * a passing check of the identical plan uses the meshes that check built
 * instead of running the recipes again, and lands exactly what a fresh commit
 * would. Everything that depends on the world at commit time is still checked
 * at commit time. The files outlive the draft, a draft's meshes are used once,
 * and a draft missing its files falls back to running the recipes.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { groundHeight } from "../../src/hooks/terrain";
import { type World, world } from "../setup";
import { markChecked, vouched } from "./vouch";

const runs = vi.hoisted(() => ({ js: 0 }));
vi.mock("../../src/server/jsRecipe", async (original) => {
  const real = await original<typeof import("../../src/server/jsRecipe")>();
  return {
    ...real,
    runJsRecipe: (...args: Parameters<typeof real.runJsRecipe>) => {
      runs.js++;
      return real.runJsRecipe(...args);
    },
  };
});

beforeEach(() => {
  runs.js = 0;
});

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;

function cupPlan(x = 40, z = 40) {
  return vouched({
    calls: [
      { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP },
      { hook: "material.use", id: "g", starter: "glass" },
      { hook: "object.place", name: "Cup", mesh: "cup", materials: { glaze: "g" }, position: [x, groundHeight(x, z), z] },
    ],
  });
}

async function andy(t: World) {
  await t.run(async (ctx) => await ctx.db.insert("citizens", { name: "andy", role: "citizen", foundedAt: Date.now() }));
  const citizen = (await t.run(async (ctx) => await ctx.db.query("citizens").first()))!._id;
  const key = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "andy's agent" });
  const site = (x = 40, z = 40) => t.mutation(internal.sites.claim, { citizen, key: key.id, x, z, radius: 6, title: "A cup", etaMinutes: 10 });
  await site();
  const run = (plan: unknown, mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key: key.id, keyName: "andy's agent", plan, mode });
  return { citizen, key, run, site };
}

const codes = (r: { ok: boolean; refusals?: { code: string }[] }) => (r.ok ? [] : (r.refusals ?? []).map((x) => x.code));
const drafts = (t: World) => t.run((ctx) => ctx.db.query("drafts").collect());
const builtObjects = (t: World) => t.run((ctx) => ctx.db.query("objects").collect());
async function exists(t: World, id: Id<"_storage">): Promise<boolean> {
  return await t.run(async (ctx) => (await ctx.storage.get(id)) !== null);
}
async function bytes(t: World, id: Id<"_storage">): Promise<number[]> {
  return await t.run(async (ctx) => Array.from(new Uint8Array(await (await ctx.storage.get(id))!.arrayBuffer())));
}

describe("a commit reuses its check", () => {
  test("a commit after a check runs no recipe, and lands what a fresh commit would", async () => {
    const t = world();
    const { run } = await andy(t);
    const plan = cupPlan();
    const check = await run(plan, "check");
    expect(check.ok).toBe(true);
    expect(runs.js).toBe(1);
    const [draft] = await drafts(t);
    const committed = await run(plan, "commit");
    expect(committed.ok).toBe(true);
    expect(runs.js).toBe(1);
    if (!committed.ok || !check.ok) return;
    // The same answer as the check gave about its meshes, with the commit's own objects and link.
    expect(committed.meshes).toEqual(check.meshes);
    expect(committed.objects[0]).toMatchObject({ name: "Cup", triangles: check.objects[0]!.triangles, review: check.objects[0]!.review });
    const [object] = await builtObjects(t);
    const stored = (draft!.meshes as { stored: Record<string, { glb: string; source: string }> }).stored.cup!;
    expect(object!.mesh).toMatchObject({ glb: stored.glb, source: stored.source });

    // The same plan committed fresh, in another world with no draft of its meshes, stores the same bytes and the same object.
    const fresh = world();
    const other = await andy(fresh);
    await markChecked(fresh, plan, { citizen: other.citizen, key: other.key.id });
    runs.js = 0;
    expect((await other.run(plan, "commit")).ok).toBe(true);
    expect(runs.js).toBe(1);
    const [freshObject] = await builtObjects(fresh);
    const strip = (o: NonNullable<typeof object>) => {
      const { _id, _creationTime, createdBy, updatedBy, owner, mesh, ...rest } = o;
      void [_id, _creationTime, createdBy, updatedBy, owner];
      const { glb, source, ...measured } = mesh!;
      void [glb, source];
      return { ...rest, measured };
    };
    expect(strip(object!)).toEqual(strip(freshObject!));
    expect(await bytes(t, object!.mesh!.glb)).toEqual(await bytes(fresh, freshObject!.mesh!.glb));
    expect(await bytes(t, object!.mesh!.source)).toEqual(await bytes(fresh, freshObject!.mesh!.source));
    const payload = async (w: World) => {
      const e = (await w.run((ctx) => ctx.db.query("events").collect())).find((x) => x.kind === "build.committed")!;
      const p = e.payload as { objects: { mesh: Record<string, unknown> }[] };
      return { ...p, objects: p.objects.map((o) => ({ ...o, mesh: { ...o.mesh, glb: null, source: null } })) };
    };
    expect(await payload(t)).toEqual(await payload(fresh));
  });

  test("the committed object's files outlive the draft's expiry", async () => {
    const t = world();
    const { run } = await andy(t);
    const plan = cupPlan();
    expect((await run(plan, "check")).ok).toBe(true);
    expect((await run(plan, "commit")).ok).toBe(true);
    const [draft] = await drafts(t);
    const [object] = await builtObjects(t);
    expect(draft!.spent).toBeGreaterThan(0);
    expect(draft!.files).not.toContain(object!.mesh!.glb);
    expect(draft!.files).not.toContain(object!.mesh!.source);
    await t.mutation(internal.builds.dropDraft, { id: draft!._id });
    expect(await drafts(t)).toEqual([]);
    expect(await exists(t, object!.mesh!.glb)).toBe(true);
    expect(await exists(t, object!.mesh!.source)).toBe(true);
    // The draft's preview pictures went with it.
    for (const f of draft!.files) expect(await exists(t, f)).toBe(false);
  });

  test("a draft's meshes go into one commit; committing the plan again runs the recipes, as a fresh commit would", async () => {
    const t = world();
    const { run, site } = await andy(t);
    const plan = cupPlan();
    expect((await run(plan, "check")).ok).toBe(true);
    expect((await run(plan, "commit")).ok).toBe(true);
    expect(runs.js).toBe(1);
    // Without a new site the second commit is refused, exactly as it is today.
    expect(codes(await run(plan, "commit"))).toContain("NO_SITE");
    await site();
    expect((await run(plan, "commit")).ok).toBe(true);
    expect(runs.js).toBe(3);
    const objects = await builtObjects(t);
    expect(objects).toHaveLength(2);
    expect(objects[0]!.mesh!.glb).not.toBe(objects[1]!.mesh!.glb);
  });

  test("a draft whose files are missing falls back to running the recipes", async () => {
    const t = world();
    const { run } = await andy(t);
    const plan = cupPlan();
    expect((await run(plan, "check")).ok).toBe(true);
    const [draft] = await drafts(t);
    const stored = (draft!.meshes as { stored: Record<string, { glb: Id<"_storage"> }> }).stored.cup!;
    await t.run((ctx) => ctx.storage.delete(stored.glb));
    const done = await run(plan, "commit");
    expect(done.ok).toBe(true);
    expect(runs.js).toBe(2);
    const [object] = await builtObjects(t);
    expect(object!.mesh!.glb).not.toBe(stored.glb);
    expect(await exists(t, object!.mesh!.glb)).toBe(true);
  });

  test("a visitor's sand commit reuses its check too, and the sand owns the files", async () => {
    const t = world();
    const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
    const visitorKey = (await t.query(internal.sand.resolveVisitor, { key }))!.visitorKey as Id<"visitorKeys">;
    const [x, z] = [0, -60];
    const plan = {
      calls: [
        { hook: "mesh.fromRecipe", id: "mound", language: "js", source: `lathe("sand", [[0, 0], [0.6, 0], [0.5, 0.3], [0.3, 0.5], [0, 0.55]], { segments: 24 });` },
        { hook: "material.use", id: "s", starter: "wet-sand" },
        { hook: "object.place", name: "Sandcastle", mesh: "mound", materials: { sand: "s" }, position: [x, groundHeight(x, z), z] },
      ],
    };
    expect((await t.action(internal.buildNode.run, { visitorKey, plan, mode: "check" })).ok).toBe(true);
    expect(runs.js).toBe(1);
    expect((await t.action(internal.buildNode.run, { visitorKey, plan, mode: "commit" })).ok).toBe(true);
    expect(runs.js).toBe(1);
    const [sand] = await t.run((ctx) => ctx.db.query("sandBuilds").collect());
    const [draft] = await drafts(t);
    expect(draft!.files).not.toContain(sand!.mesh.glb);
    await t.mutation(internal.builds.dropDraft, { id: draft!._id });
    expect(await exists(t, sand!.mesh.glb)).toBe(true);
  });
});

describe("the world is still checked at commit time", () => {
  test("a site released since the check refuses the commit, without running a recipe", async () => {
    const t = world();
    const { run, citizen } = await andy(t);
    const plan = cupPlan();
    expect((await run(plan, "check")).ok).toBe(true);
    await t.run(async (ctx) => {
      for (const s of await ctx.db.query("sites").collect()) await ctx.db.delete("sites", s._id);
    });
    expect(codes(await run(plan, "commit"))).toContain("NO_SITE");
    expect(runs.js).toBe(1);
    expect(await builtObjects(t)).toEqual([]);
    // The draft keeps its files for a later commit.
    expect((await drafts(t))[0]!.spent).toBeUndefined();
    void citizen;
  });

  test("a site moved elsewhere since the check refuses the commit", async () => {
    const t = world();
    const { run, site } = await andy(t);
    const plan = cupPlan();
    expect((await run(plan, "check")).ok).toBe(true);
    await site(-40, -40);
    expect(codes(await run(plan, "commit")).length).toBeGreaterThan(0);
    expect(runs.js).toBe(1);
    expect(await builtObjects(t)).toEqual([]);
  });

  test("the daily limit is counted at commit time", async () => {
    const t = world();
    const { run, citizen } = await andy(t);
    const plan = cupPlan();
    expect((await run(plan, "check")).ok).toBe(true);
    // Placements recorded since the check use up the day.
    await t.run(async (ctx) => {
      await ctx.db.insert("keyUse", { holder: citizen, kind: "objects", at: Date.now(), expiresAt: Date.now() + 86_400_000, n: 10_000 });
    });
    expect(codes(await run(plan, "commit"))).toEqual(["DAILY_LIMIT"]);
    expect(runs.js).toBe(1);
  });

  test("a key revoked since the check builds nothing", async () => {
    const t = world();
    const { run, key } = await andy(t);
    const plan = cupPlan();
    expect((await run(plan, "check")).ok).toBe(true);
    await t.run((ctx) => ctx.db.patch("agentKeys", key.id, { revokedAt: Date.now() }));
    expect(codes(await run(plan, "commit"))).toEqual(["BAD_KEY"]);
    expect(await builtObjects(t)).toEqual([]);
  });
});
