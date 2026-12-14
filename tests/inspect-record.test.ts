// @vitest-environment node
/**
 * The inspector's record of one thing (convex/world.ts `record`): who made it,
 * when, with which key and model, and only what the viewer may already see.
 */
import { describe, expect, test } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { groundHeight } from "../src/hooks/terrain";
import { sessionIdentity, type World, world } from "./setup";

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;

const cupPlan = (agent?: { model: string }) => ({
  ...(agent ? { agent } : {}),
  calls: [
    { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP },
    { hook: "material.use", id: "g", starter: "glass" },
    { hook: "object.place", name: "Cup", mesh: "cup", materials: { glaze: "g" }, position: [40, groundHeight(40, 40), 40] },
  ],
});

/** andy, signed in through a claim code as on a real deployment. */
async function andy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  const id = (await t.run((ctx) => ctx.db.query("citizens").first()))!._id;
  return { id, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

/** A cup andy's agent built through the key "laptop": checked, then committed. */
async function buildCup(t: World, citizen: Id<"citizens">, agent?: { model: string }) {
  const key = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "laptop" });
  await t.mutation(internal.sites.claim, { citizen, key: key.id, x: 40, z: 40, radius: 6, title: "A cup", etaMinutes: 10 });
  const run = (mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key: key.id, keyName: "laptop", plan: cupPlan(agent), mode });
  expect((await run("check")).ok).toBe(true);
  const done = await run("commit");
  if (!done.ok) throw new Error(JSON.stringify(done.refusals));
  return { event: done.event!.id as Id<"events">, object: done.event!.objects[0] as Id<"objects"> };
}

describe("a citizen's build", () => {
  test("names its maker, key, model and time, to anyone, by its object or its event", async () => {
    const t = world();
    const me = await andy(t);
    const before = Date.now();
    const cup = await buildCup(t, me.id, { model: "claude-opus-5-5" });
    const record = await t.query(api.world.record, { id: cup.object });
    expect(record).toMatchObject({ kind: "built", event: cup.event, by: "andy", key: "laptop", model: "claude-opus-5-5", names: ["Cup"], visibility: "public", takenDown: null });
    expect(record?.kind === "built" && record.at).toBeGreaterThanOrEqual(before);
    expect(await t.query(api.world.record, { id: cup.event })).toEqual(record);
  });

  test("no model named: the model is null", async () => {
    const t = world();
    const me = await andy(t);
    const cup = await buildCup(t, me.id);
    expect(await t.query(api.world.record, { id: cup.object })).toMatchObject({ key: "laptop", model: null });
  });

  test("taken down: nothing about the object; the build's record keeps only who, when and the notice", async () => {
    const t = world();
    const me = await andy(t);
    const cup = await buildCup(t, me.id, { model: "claude-opus-5-5" });
    await t.mutation(internal.takedowns.takeDownFor, { target: cup.event, reason: "Spam." });
    expect(await t.query(api.world.record, { id: cup.object })).toBeNull();
    expect(await t.query(api.world.record, { id: cup.event })).toMatchObject({ by: "andy", key: null, model: null, names: [], takenDown: { reason: "Spam." } });
  });

  test("removed by its maker: nothing", async () => {
    const t = world();
    const me = await andy(t);
    const cup = await buildCup(t, me.id);
    await t.run((ctx) => ctx.db.patch("objects", cup.object, { removedBy: cup.event }));
    expect(await t.query(api.world.record, { id: cup.object })).toBeNull();
  });

  test("seen by citizens only: a visitor gets nothing, a citizen gets the record", async () => {
    const t = world();
    const me = await andy(t);
    const cup = await buildCup(t, me.id);
    await t.run(async (ctx) => {
      await ctx.db.patch("objects", cup.object, { visibility: "citizens" });
      await ctx.db.patch("events", cup.event, { visibility: "citizens" });
    });
    expect(await t.query(api.world.record, { id: cup.object })).toBeNull();
    expect(await t.query(api.world.record, { id: cup.event })).toBeNull();
    expect(await me.as.query(api.world.record, { id: cup.object })).toMatchObject({ by: "andy", visibility: "citizens" });
  });

  test("a thing placed by another kind of event has no key or model; that event is not a build's record; ids that name nothing get nothing", async () => {
    const t = world();
    const lamp = await t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "steward" },
      kind: "object.placed",
      payload: { kind: "lamp", position: { x: 0, y: 0, z: 0 } },
      visibility: "public",
    });
    expect(await t.query(api.world.record, { id: lamp.made! })).toMatchObject({ kind: "built", by: "steward", key: null, model: null, names: [] });
    expect(await t.query(api.world.record, { id: lamp.id })).toBeNull();
    expect(await t.query(api.world.record, { id: "nothing" })).toBeNull();
  });
});

test("sand: when it was built, when it washes away and the model, and no one's name", async () => {
  const t = world();
  const mesh = await t.run(async (ctx) => {
    const glb = await ctx.storage.store(new Blob(["glb"]));
    const source = await ctx.storage.store(new Blob(["src"]));
    return { glb, source, language: "js" as const, triangles: 10, bytes: 1, min: [0, 0, 0], max: [1, 1, 1], slots: ["sand"] };
  });
  const landed = await t.mutation(internal.sand.land, { name: "Sandcastle", position: [-35, 1, 42], rotation: [0, 0, 0], scale: 1, mesh, materials: {}, model: "claude-sonnet-5" });
  if (!landed.ok) throw new Error(landed.message);
  const record = await t.query(api.world.record, { id: landed.id });
  expect(record).toMatchObject({ kind: "sand", name: "Sandcastle", expiresAt: landed.expiresAt, model: "claude-sonnet-5" });
  expect(Object.keys(record!)).not.toContain("by");
});
