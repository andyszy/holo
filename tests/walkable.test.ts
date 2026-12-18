// @vitest-environment node
import { PerspectiveCamera } from "three";
import { expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { acceptsContact } from "../src/hooks/gameplay";
import { checkPlanShape, type Vec3 } from "../src/hooks/plan";
import { checkFaces, heightAt, reviewAccess, type Surface } from "../src/hooks/walkable";
import { reviewJoins } from "../src/server/reviewJoins";
import { Surfaces } from "../src/world/surfaces";
import { Walker } from "../src/world/walker";
import { sessionIdentity, world } from "./setup";

const { building, movement } = LAW.natural;
const water = () => -10;
const face: Surface = { face: 0, edge: 0, a: [-2, 1, 0], b: [2, 1, 0], c: [0, 1, -4] };

test("marks select only checked, upward triangles with a clear water-side edge", () => {
  const { a, b, c } = face;
  const check = (points: Vec3[], board?: number, ground = water) => {
    return checkFaces({
      feature: { kind: "walkable", faces: [{ a: points[0]!, b: points[1]!, c: points[2]!, face: 0, edge: board }] },
      bounds: { min: [-2, 0, -4], max: [2, 4, 2] }, triangles: points.length / 3, vertex: i => points[i]!, building, movement,
    }, ground);
  };
  expect(check([a, b, c], 0)).toBeUndefined();
  expect(heightAt(face, 0, -2)).toBeCloseTo(1);
  expect(heightAt(face, 2, -2)).toBe(-Infinity);
  expect(check([a, c, b])).toMatch(/face up/);
  expect(check([a, b, [0, 4, -4]])).toMatch(/rise/);
  expect(check([a, b, c], 0, () => -1)).toMatch(/swimming/);
  expect(check([a, b, c, [-2, 2, 1], [2, 2, 1], [0, 2, -2]], 0)).toMatch(/obstructs/);
  expect(check([a, b, c, b, a, [0, 1, 2]], 0)).toMatch(/obstructs/);
  for (const walkable of [null, [null], [{ face: -1 }], [{ face: 0, board: 3 }], [{ face: 0 }, { face: 0 }],
    [{ face: 0, board: 1 }, { face: 1, board: 0 }], Array.from({ length: building.maxWalkableFaces + 1 }, (_, face) => ({ face }))]) {
    expect(checkPlanShape({ calls: [{ hook: "object.revise", object: "mine", walkable }] }, building).refusals[0]?.code).toBe("BAD_WALKABLE");
  }
});

function scene(ground = water, walkable = [face]) {
  const index = new Surfaces();
  index.set([{ id: "pier", walkable }]);
  const w = new Walker(new PerspectiveCamera(), movement, ground, undefined, index);
  return { w, index };
}

test("swimmers pass under the deck unless boarding across its clear edge within reach", () => {
  for (const [x, jump] of [[0, false], [0.5, true], [0, true]] as const) {
    const { w, index } = scene();
    w.standAt(x, 0.15, x, -2);
    w.update(0.1);
    expect(w.swimming).toBe(true);
    w.setPad(1, 0);
    if (jump) w.jump();
    w.update(0.2);
    w.setPad(0, 0);
    if (!jump || x !== 0) {
      w.jump();
      w.update(0.1);
      expect(w.swimming).toBe(true);
      expect(w.support).toBeUndefined();
      continue;
    }
    expect(w.support).toBe("pier");
    expect(w.feet.y).toBe(1);
    w.jump();
    w.update(0.2);
    expect(w.feet.y).toBeGreaterThan(1);
    for (let i = 0; i < 4; i++) w.update(0.2);
    expect(w.support).toBe("pier");
    index.set([]);
    w.update(0.1);
    expect(w.feet.y).toBeGreaterThan(0);
    expect(w.grounded).toBe(false);
    for (let i = 0; i < 4; i++) w.update(0.25);
    expect(w.swimming).toBe(true);
  }
});

test("a ramp follows feet uphill, but a higher face never hoists someone standing below", () => {
  const ramp: Surface = { face: 1, a: [-2, 0, 0], b: [2, 0, 0], c: [0, 2, -4] };
  const { w, index } = scene(() => 0, [ramp]);
  w.standAt(0, 0.1, 0, -1);
  w.setPad(1, 0);
  w.update(0.2);
  expect(w.feet.y).toBeCloseTo(-w.feet.z / 2);
  expect(w.support).toBe("pier");
  index.set([{ id: "pier", walkable: [face] }]);
  w.setPad(0, 0);
  w.update(0.2);
  expect(w.feet.y).toBeLessThan(0.45);
  expect(w.support).toBeUndefined();
});

test("a running step transfers only at a reachable crest and reports valid contact on each build", () => {
  for (const { end, lift, transfer } of [
    { end: 0, lift: 0, transfer: true },
    { end: 0.019, lift: 0, transfer: true },
    { end: 0.021, lift: 0, transfer: false },
    { end: 0, lift: 0.04, transfer: false },
  ]) {
    const ramp: Surface = { face: 0, a: [-1, 1 - end / 2, end], b: [0, 0, 2], c: [1, 1 - end / 2, end] };
    const deck: Surface = { ...face, edge: undefined, a: [-1, 1 + lift, 0], b: [1, 1 + lift, 0], c: [0, 1 + lift, -2] };
    const { w, index } = scene(() => 0);
    index.set([{ id: "ramp", walkable: [ramp] }, { id: "deck", walkable: [deck] }]);
    w.standAt(0, 2.01, 0, -1);
    w.setPad(1, 0);
    for (let tick = 0; tick < 54; tick++) {
      w.update(1 / 120);
      if (transfer) {
        const onRamp = w.feet.z > 0;
        expect(w.support).toBe(onRamp ? "ramp" : "deck");
        expect(acceptsContact({ kind: "walkable", faces: [onRamp ? ramp : deck] }, w.feet, movement)).toBe(true);
      }
    }
    expect(w.feet.z).toBeCloseTo(-0.24);
    if (!transfer) {
      expect(w.support).toBeUndefined();
      expect(w.feet.y).toBeLessThan(1 + lift);
    } else {
      expect(w.support).toBe("deck");
      expect(w.feet.y).toBe(1);
      w.setPad(-1, 0);
      w.update(0.1);
      expect(w.support).toBe("ramp");
      expect(w.feet.y).toBeCloseTo(1 - w.feet.z / 2);
    }
  }
});

test("falling feet land when the uphill step crosses the ramp before gravity does", () => {
  const ramp: Surface = { face: 1, a: [-2, 0, 0], b: [2, 0, 0], c: [0, 2, -4] };
  const { w, index } = scene(() => 0, []);
  w.standAt(0, -1, 0, -2);
  w.feet.y = 0.502;
  w.update(1 / 120);
  expect(w.grounded).toBe(false);
  index.set([{ id: "pier", walkable: [ramp] }]);
  w.setPad(1, 0);
  w.update(1 / 120);
  expect(w.support).toBe("pier");
  expect(w.feet.y).toBeCloseTo(-w.feet.z / 2);
});

test("a jump directly underneath a low deck cannot lift feet through it", () => {
  const { w } = scene(() => 0.6);
  w.standAt(0, -1, 0, -2);
  w.jump();
  for (let i = 0; i < 100; i++) {
    w.update(1 / 120);
    expect(w.feet.y).toBeLessThan(1);
    expect(w.support).toBeUndefined();
  }
  expect(w.feet.y).toBe(0.6);
});

test("a foot spans plank seams across different objects, then falls into wading depth", () => {
  const strip = (start: number, end: number): Surface[] => {
    const a: Vec3 = [-1, 1, start], b: Vec3 = [1, 1, start], c: Vec3 = [1, 1, end], d: Vec3 = [-1, 1, end];
    return [{ face: 0, a, b, c }, { face: 1, a, b: c, c: d }];
  };
  const { w, index } = scene(() => -0.5);
  index.set([{ id: "near", walkable: strip(1, 0.009) }, { id: "far", walkable: strip(-0.009, -1) }]);
  w.standAt(0, 0.25, 0, -1);
  w.feet.y = 1;
  w.setPad(0.5, 0);
  for (let i = 0; i < 170; i++) {
    w.update(1 / 120);
    expect(w.feet.y).toBe(1);
    expect(w.grounded).toBe(true);
  }
  expect(w.support).toBe("far");
  w.update(0.25);
  expect(w.grounded).toBe(false);
  for (let i = 0; i < 3; i++) w.update(0.25);
  expect(w.swimming).toBe(false);
  expect(w.feet.y).toBe(-0.5);
});

test("review distinguishes a folded landing from an edge shared on opposite sides", () => {
  const first = { ...face, edge: undefined };
  const folded: Surface = { ...first, face: 1, c: [0, 1, -1] };
  expect(reviewAccess([first, folded], () => 1)).toMatch(/faces 0 and 1.*folded/);
  const joined: Surface = { face: 1, a: face.b, b: face.a, c: [0, 1, 1] };
  expect(reviewAccess([first, joined], () => 1)).toBeUndefined();
  expect(reviewAccess([first, joined], () => 0)).toMatch(/1.000 m.*ramp/);
  expect(reviewAccess([first], x => 1 + x / 10)).toMatch(/Face 0.*full width/);
  expect(reviewAccess([face], water)).toBeUndefined();
});

test("join advice follows the sole at a ramp crest and catches a gap even if feet land again", () => {
  const check = (end: number, level = false) => {
    const y = level ? 1 : 1 - end / 2;
    const ramp: Surface = { face: 4, a: [-1, y, end], b: [0, level ? 1 : 0, 2], c: [1, y, end] };
    return reviewJoins([
      { id: "r", name: "Ramp", call: 2, walkable: [ramp] },
      { id: "d", name: "Deck", call: 3, walkable: [face] },
    ], movement, water).warnings;
  };
  expect(check(0.019).size).toBe(0);
  expect(check(0.021).get(2)).toMatch(/Ramp .*face 4.*Deck .*face 0.*marked ramp/);
  expect(check(0.12, true).get(3)).toMatch(/continuous support.*0.120 m gap/);
  expect(check(1).size).toBe(0);
});

test("a checked face persists on a placement or maker revision; previews bind the standing version", { timeout: 60000 }, async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const claim = await t.mutation(api.claim.claim, { code });
  if (claim.status !== "complete") throw Error("claim failed");
  const me = t.withIdentity(sessionIdentity(claim.tokens.accessToken));
  const citizen = (await t.run(ctx => ctx.db.query("citizens").first()))!._id;
  const { id: key } = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "Builder" });
  const site = () => t.mutation(internal.sites.claim, { citizen, key, x: 200, z: 0, radius: 10, title: "Deck", etaMinutes: 10 });
  const run = (calls: object[], mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key, plan: { calls }, mode });
  const build = async (calls: object[]) => {
    const check = await run(calls, "check");
    if (!check.ok) throw Error(JSON.stringify(check.refusals));
    expect(check.draft!.previews["0:Deck"]?.walkable).toBeTruthy();
    const result = await run(calls, "commit");
    if (!result.ok) throw Error(JSON.stringify(result.refusals));
    return result.event!.objects[0]!;
  };
  const walkable = [{ face: 0, board: 0 }];
  await site();
  const recipe = [
    { hook: "mesh.fromRecipe", id: "deck", language: "js", source: 'const m=part("wood"); m.tri(m.vertex([-2,1,0]),m.vertex([2,1,0]),m.vertex([0,1,-4]));' },
    { hook: "material.use", id: "m", starter: "rock" },
  ];
  const place = { hook: "object.place", name: "Deck", position: [200, 0, 0], mesh: "deck", materials: { wood: "m" } };
  const survey = await run([...recipe, place], "check");
  if (!survey.ok) throw Error(JSON.stringify(survey.refusals));
  expect(survey.objects[0]?.review.join(" ")).toMatch(/no foot support.*walkable/);
  const object = await build([...recipe, { ...place, walkable }]);
  const live = () => t.query(api.world.objects, { reality: "main" });
  expect(await live()).toMatchObject([{ id: object, feature: { kind: "walkable", faces: [{ face: 0, edge: 0, a: [198, 1, 0] }] } }]);
  const step = (y: number) => me.mutation(api.presence.move, { reality: "main", support: object, heading: 0, position: { x: 200, y, z: -1 } });
  await step(1);
  await expect(me.mutation(api.presence.move, {
    reality: "main", support: object, heading: 0, position: { x: 200, y: 1, z: -1 }, sample: Date.now() / 1000,
  })).rejects.toThrow(/BAD_POSITION/);
  expect((await t.query(api.presence.here, { reality: "main" }))[0]).not.toHaveProperty("rider");
  expect(await t.run(ctx => ctx.db.query("presence").first())).not.toHaveProperty("rider");
  await expect(step(1.1)).rejects.toThrow(/BAD_POSITION/);
  const revise = { hook: "object.revise", object, walkable };
  const other = await t.run(ctx => ctx.db.insert("citizens", { name: "bea", role: "citizen", foundedAt: Date.now() }));
  expect(await t.action(internal.buildNode.run, { citizen: other, mode: "check", plan: { calls: [revise] } }))
    .toMatchObject({ ok: false, refusals: [{ code: "NOT_YOURS" }] });
  await site();
  const approach = { ...place, name: "Approach", rotation: [0, Math.PI, 0], position: [200, 0.04, 0], walkable: [{ face: 0 }] };
  const join = await run([...recipe, approach], "check");
  if (!join.ok) throw Error(JSON.stringify(join.refusals));
  expect(join.objects[0]?.review.join(" ")).toContain(`Deck (${object}, face 0)`);
  const copies = await t.run(async ctx => {
    const deck = (await ctx.db.query("objects").first())!;
    const fields = {
      reality: deck.reality, kind: deck.kind, data: deck.data, position: deck.position, owner: deck.owner,
      visibility: deck.visibility, createdBy: deck.createdBy, updatedBy: deck.updatedBy, mesh: deck.mesh, feature: deck.feature,
    };
    return Promise.all([
      ctx.db.insert("objects", { ...fields, visibility: "private" }),
      ctx.db.insert("objects", { ...fields, hiddenBy: deck.createdBy }),
      ctx.db.insert("objects", { ...fields, removedBy: deck.createdBy }),
      ctx.db.insert("objects", { ...fields, motion: { radius: 200, period: 500, phase: 0, yaw: 0, inner: 196, outer: 204, blocked: false } }),
    ]);
  });
  expect((await t.query(internal.builds.nearbyFloors, { boxes: [join.objects[0]!.bounds], exclude: [object] })).floors).toEqual([]);
  await t.run(async ctx => { for (const id of copies) await ctx.db.delete("objects", id); });
  const pair = await run([...recipe, { ...place, position: [200, 0, 5], walkable: [{ face: 0 }] },
    { ...approach, position: [200, 0.04, 5] }], "check");
  if (!pair.ok) throw Error(JSON.stringify(pair.refusals));
  for (const report of pair.objects) expect(report.review.join(" ")).toMatch(/Walkable join.*call 2.*call 3.*0.040 m height/);
  expect(await run([{ ...revise, walkable: [{ face: 99 }] }], "check")).toMatchObject({ ok: false, refusals: [{ code: "BAD_FEATURE" }] });
  expect(await run([{ hook: "object.revise", object, scale: 2 }], "check")).toMatchObject({ ok: false, refusals: [{ code: "BAD_FEATURE" }] });
  expect((await run([revise], "check")).ok).toBe(true);
  await build([{ ...revise, walkable: [] }]);
  expect((await live())[0]).not.toHaveProperty("feature");
  await expect(step(1)).rejects.toThrow(/BAD_POSITION/);
  await site();
  expect(await run([revise], "commit")).toMatchObject({ ok: false, refusals: [{ code: "NOT_CHECKED" }] });
  await build([revise]);
  await step(1);
});
