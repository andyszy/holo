// @vitest-environment node
import { expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { sessionIdentity, world } from "./setup";

vi.mock("../src/hooks/portals", async original => ({
  ...await original<typeof import("../src/hooks/portals")>(), portalsEnabled: false,
}));

test("disabled portals reject plans and crossings without moving the citizen", async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw Error("claim failed");
  const me = t.withIdentity(sessionIdentity(result.tokens.accessToken));
  const citizen = (await t.run(ctx => ctx.db.query("citizens").first()))!._id;
  const { id: key } = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "Builder" });
  const calls = [
    { hook: "mesh.fromRecipe", id: "deck", language: "js", source: `
      const m=part("wood"), a=m.vertex([-2,0,2]), b=m.vertex([2,0,2]), c=m.vertex([2,0,-2]), d=m.vertex([-2,0,-2]);
      m.tri(a,b,c); m.tri(a,c,d);` },
    { hook: "material.use", id: "m", starter: "rock" },
    { hook: "object.place", name: "Deck", portal: "harbour", position: [200, 1, 0],
      walkable: [{ face: 0 }, { face: 1 }], mesh: "deck", materials: { wood: "m" } },
  ];
  for (const mode of ["check", "commit"] as const) {
    expect(await t.action(internal.buildNode.run, { citizen, key, plan: { calls }, mode }))
      .toMatchObject({ ok: false, refusals: [{ code: "BAD_PORTAL" }] });
  }
  const move = { reality: "main" as const, position: { x: 0, y: 1, z: 0 }, heading: 0 };
  await me.mutation(api.presence.move, move);
  const before = await t.query(api.presence.here, { reality: "main" });
  await expect(me.mutation(api.presence.move, { ...move, crossing: { outside: move.position, destination: "closed" } }))
    .rejects.toThrow(/Portal travel is not available/);
  expect(await t.query(api.presence.here, { reality: "main" })).toEqual(before);
});
