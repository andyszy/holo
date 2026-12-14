// @vitest-environment node
/**
 * Charter: agents (LAWS/civil/agents.md). A build is committed only after the
 * same key checked the same plan. Naming the model is optional and never
 * checked; a model the plan names is recorded with the event and the object.
 */
import { describe, expect, test } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { groundHeight } from "../../src/hooks/terrain";
import { type World, world } from "../setup";

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;

function cupPlan(agent?: { model: string; harness?: string }) {
  return {
    ...(agent ? { agent } : {}),
    calls: [
      { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP },
      { hook: "material.use", id: "g", starter: "glass" },
      { hook: "object.place", name: "Cup", mesh: "cup", materials: { glaze: "g" }, position: [40, groundHeight(40, 40), 40] },
    ],
  };
}

async function andy(t: World) {
  await t.run(async (ctx) => await ctx.db.insert("citizens", { name: "andy", role: "citizen", foundedAt: Date.now() }));
  const citizen = (await t.run(async (ctx) => await ctx.db.query("citizens").first()))!._id;
  const key = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "andy's agent" });
  await t.mutation(internal.sites.claim, { citizen, key: key.id, x: 40, z: 40, radius: 6, title: "A cup", etaMinutes: 10 });
  const run = (plan: unknown, mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key: key.id, keyName: "andy's agent", plan, mode });
  return { citizen, key, run };
}

const LONG = 1000;
const codes = (r: { ok: boolean; refusals?: { code: string }[] }) => (r.ok ? [] : (r.refusals ?? []).map((x) => x.code));

describe("which model builds", () => {
  test("a build with no model, a family name or any model at all builds, on check and on commit", async () => {
    // The placeholder and no agent record no model; the others record what they said.
    const cases: [{ model: string } | undefined, string | null][] = [
      [undefined, null],
      [{ model: "<your model's name>" }, null],
      [{ model: "Claude" }, "claude"],
      [{ model: "gpt-6-luna" }, "gpt-6-luna"],
      [{ model: "some-model-nobody-lists" }, "some-model-nobody-lists"],
    ];
    for (const [agent, recorded] of cases) {
      const t = world();
      const { run } = await andy(t);
      const plan = cupPlan(agent);
      expect(codes(await run(plan, "check"))).toEqual([]);
      expect(codes(await run(plan, "commit"))).toEqual([]);
      const objects = await t.run((ctx) => ctx.db.query("objects").collect());
      expect(objects.map((o) => o.model ?? null)).toEqual([recorded]);
    }
  });

  test("a malformed agent is still refused", async () => {
    const t = world();
    const { run } = await andy(t);
    for (const agent of ["claude", { model: 5 }, { model: "x".repeat(LONG) }]) {
      const r = await run({ ...cupPlan(), agent }, "check");
      expect(codes(r)).toEqual(["BAD_AGENT"]);
      if (!r.ok) expect(r.refusals[0]).toMatchObject({ call: null, hook: null, law: "LAWS/civil/agents.md" });
    }
  });

  test("a named model builds after a check, and its name is recorded on the event and the object", async () => {
    const t = world();
    const { run } = await andy(t);
    const plan = cupPlan({ model: "Claude Sonnet 5.5", harness: "Claude Code" });
    expect((await run(plan, "check")).ok).toBe(true);
    const done = await run(plan, "commit");
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.link).toMatch(/^\/\?start=-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+$/);
    expect(done.objects[0]!.review[0]).toContain("A person in Holo is");
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events[0]!.payload).toMatchObject({ agent: { model: "claude-sonnet-5-5", harness: "claude-code" } });
    const objects = await t.run((ctx) => ctx.db.query("objects").collect());
    expect(objects[0]!.model).toBe("claude-sonnet-5-5");
    const near = await t.fetch("/api/v1/objects?near=40,40&radius=10");
    expect((await near.json()).objects[0]).toMatchObject({ name: "Cup", model: "claude-sonnet-5-5" });
  });
});

describe("check before commit", () => {
  test("a commit without a check of the identical plan is refused", async () => {
    const t = world();
    const { run } = await andy(t);
    const plan = cupPlan({ model: "claude-opus-5" });
    expect(codes(await run(plan, "commit"))).toEqual(["NOT_CHECKED"]);
    // A check of a different plan does not count.
    expect((await run(cupPlan({ model: "claude-opus-5-5" }), "check")).ok).toBe(true);
    expect(codes(await run(plan, "commit"))).toEqual(["NOT_CHECKED"]);
    expect(await t.run(async (ctx) => (await ctx.db.query("events").collect()).length)).toBe(0);
  });

  test("a commit after a check of the same plan lands, whatever order its keys were sent in", async () => {
    const t = world();
    const { run } = await andy(t);
    const plan = cupPlan({ model: "claude-opus-5" });
    expect((await run(plan, "check")).ok).toBe(true);
    const reordered = { calls: plan.calls, agent: plan.agent };
    expect((await run(reordered, "commit")).ok).toBe(true);
  });

  test("another key's check does not count", async () => {
    const t = world();
    const { citizen, run } = await andy(t);
    const plan = cupPlan({ model: "claude-opus-5" });
    const other = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "another agent" });
    expect((await t.action(internal.buildNode.run, { citizen, key: other.id, keyName: "another agent", plan, mode: "check" })).ok).toBe(true);
    expect(codes(await run(plan, "commit"))).toEqual(["NOT_CHECKED"]);
  });
});

test("sand works the same: a visitor checks and commits a sandcastle without `agent`", async () => {
  const t = world();
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const id = (await t.query(internal.sand.resolveVisitor, { key }))!.visitorKey as Id<"visitorKeys">;
  const [x, z] = [0, -60];
  const plan = {
    calls: [
      { hook: "mesh.fromRecipe", id: "mound", language: "js", source: `lathe("sand", [[0, 0], [0.6, 0], [0.5, 0.3], [0.3, 0.5], [0, 0.55]], { segments: 24 });` },
      { hook: "material.use", id: "s", starter: "wet-sand" },
      { hook: "object.place", name: "Sandcastle", mesh: "mound", materials: { sand: "s" }, position: [x, groundHeight(x, z), z] },
    ],
  };
  expect((await t.action(internal.buildNode.run, { visitorKey: id, plan, mode: "check" })).ok).toBe(true);
  const r = await t.action(internal.buildNode.run, { visitorKey: id, plan, mode: "commit" });
  expect(r.ok).toBe(true);
  // With a model, sand records it.
  const named = { ...plan, agent: { model: "gpt-6-luna" } };
  expect((await t.action(internal.buildNode.run, { visitorKey: id, plan: named, mode: "check" })).ok).toBe(true);
  expect((await t.action(internal.buildNode.run, { visitorKey: id, plan: named, mode: "commit" })).ok).toBe(true);
  const rows = await t.run((ctx) => ctx.db.query("sandBuilds").collect());
  expect(rows.map((r) => r.model ?? null).sort()).toEqual(["gpt-6-luna", null]);
});
