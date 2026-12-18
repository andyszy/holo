// @vitest-environment node
import { expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { sessionIdentity, world } from "./setup";

// Exercise the disabled transport even after a later bill enables motion.
vi.mock("../src/hooks/motion", async original => ({
  ...await original<typeof import("../src/hooks/motion")>(), motionEnabled: false,
}));

test("disabled motion refuses route plans and timed contact, and does not publish rider data", async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw Error("claim failed");
  const me = t.withIdentity(sessionIdentity(result.tokens.accessToken));
  const citizen = (await t.run(ctx => ctx.db.query("citizens").first()))!._id;
  const { id: key } = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "Builder" });
  const position = { x: 0, y: 1, z: 275 };
  const move = { reality: "main" as const, position, heading: 0 };
  await me.mutation(api.presence.move, move);
  const id = await t.run(async ctx => {
    const revision = (await ctx.db.query("events").first())!._id;
    const id = await ctx.db.insert("objects", {
      reality: "main", kind: "built", data: null, owner: { kind: "citizen", id: citizen },
      position, visibility: "public", createdBy: revision, updatedBy: revision,
      feature: { kind: "walkable", faces: [{ face: 0, a: [-2, 1, 276], b: [2, 1, 276], c: [0, 1, 272] }] },
      motion: { radius: 320, period: 86400, phase: 0, yaw: 0, inner: 318, outer: 322, blocked: false },
    });
    const row = (await ctx.db.query("presence").first())!;
    await ctx.db.patch("presence", row._id, { rider: { id, revision, feet: position } });
    return id;
  });
  const calls = [{ hook: "object.revise", object: id, route: { radius: 320, period: 86400, phase: 0, bow: 0 } }];
  expect(await t.action(internal.buildNode.run, { citizen, key, plan: { calls }, mode: "check" }))
    .toMatchObject({ ok: false, refusals: [{ code: "BAD_MOTION" }] });
  await expect(me.mutation(api.presence.move, { ...move, support: id, sample: Date.now() / 1000 })).rejects.toThrow(/BAD_POSITION/);
  await expect(me.mutation(api.presence.move, { ...move, support: id })).rejects.toThrow(/BAD_POSITION/);
  expect((await t.query(api.presence.here, { reality: "main" }))[0]).not.toHaveProperty("rider");
  expect((await t.query(api.world.objects, { reality: "main" }))[0]).not.toHaveProperty("motion");
  expect(await t.query(internal.builds.near, { x: 320, z: 0, radius: 2 })).toEqual([]);
});
