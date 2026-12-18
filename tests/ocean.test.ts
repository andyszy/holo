// @vitest-environment node
import { PerspectiveCamera, Vector3 } from "three";
import { expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { contactPoint, intersects, poseAt } from "../src/hooks/motion";
import { checkPlanShape, type Vec3 } from "../src/hooks/plan";
import { checkPlacements, type PlacementInput } from "../src/hooks/placement";
import { ObjectsLayer } from "../src/world/objects/ObjectsLayer";
import { Surfaces } from "../src/world/surfaces";
import { Walker } from "../src/world/walker";
import { sessionIdentity, world } from "./setup";

const route = { radius: 320, period: 86400, phase: 0, bow: 0 };
const motion = { ...route, yaw: 0, inner: 316, outer: 321, blocked: false };

test("the same mesh, emissive slot and pick bounds turn together without more draws", async () => {
  const layer = new ObjectsLayer(() => -16);
  const camera = new PerspectiveCamera();
  const ship = {
    id: "ship", position: [0, 0, 275] as Vec3, rotationY: Math.PI, motion: { ...motion, yaw: -Math.PI },
    mesh: {
      positions: new Float32Array([-2, 1, 0, 2, 1, 0, 0, 1, -4]),
      normals: new Float32Array(9), colors: null, uvs: null, indices: new Uint32Array([0, 1, 2]),
      groups: [{ slot: "lamp", start: 0, count: 3 }],
    },
    slots: { lamp: { nodes: {}, out: { emissive: [1, 1, 1] as Vec3 } } },
  };
  layer.setObjects([ship]);
  await layer.whenLoaded();
  layer.update(0, camera);
  const stats = layer.stats();
  layer.update(21600, camera);
  const frame = layer.frameOf("ship")!;
  const bow = new Vector3(2, 0, 0).applyMatrix4(frame.matrixWorld);
  expect(bow.x).toBeCloseTo(320);
  expect(bow.z).toBeCloseTo(-2);
  expect(layer.stats()).toEqual(stats);
  expect(layer.bounds("ship")!.min.x).toBeCloseTo(316);
  layer.dispose();
});

test("new routes fail closed on incomplete surveys, protected circles, overlap or a fourth ship", () => {
  const input: PlacementInput = {
    calls: [{ hook: "object.place", name: "Deck", mesh: "deck", position: [0, 0, 275], materials: {}, route }],
    meshes: new Map([["deck", { min: [-2, 0, -4], max: [2, 1, 0], slots: [], triangles: 1, bytes: 100 }]]),
    materials: new Map(), existing: new Map(), handlesTaken: new Set(), authorName: "andy",
    protectedThings: [], site: { x: 0, z: 275, radius: 10 }, requireSite: true, worldRadius: 400,
    law: LAW.natural.building,
  };
  const survey = { standing: [], caves: [], present: [], incomplete: false, body: 1.75, beach: 1 };
  const check = (changes: Partial<PlacementInput>) => checkPlacements({ ...input, caveContext: survey, ...changes });
  expect(check({}).objects[0]?.motion?.inner).toBe(316);
  expect(check({ caveContext: { ...survey, incomplete: true } }).refusals[0]?.code).toBe("BAD_ROUTE");
  expect(check({ protectedThings: [{ ...LAW.civil.protected[0]!, center: [320, 0] }] }).refusals[0]?.message).toMatch(/protected/);
  const box = { min: [0, 0, 210] as Vec3, max: [1, 1, 212] as Vec3, motion };
  expect(check({ caveContext: { ...survey, standing: [box] } }).refusals[0]?.message).toMatch(/overlap/);
  const standing = [220, 240, 260].map(inner => ({ ...box, motion: { ...motion, inner, outer: inner + 5 } }));
  expect(check({ caveContext: { ...survey, standing } }).refusals[0]?.message).toMatch(/Three/);
});

test("a shared-clock lap closes, follows the tangent and checks the continuous swept band", () => {
  const east = poseAt(motion, 21600);
  expect(east.x).toBeCloseTo(320);
  expect(east.z).toBeCloseTo(0);
  expect(east.yaw).toBeCloseTo(Math.PI / 2);
  expect(poseAt({ ...motion, phase: 0.25 }, 0)).toEqual(east);
  expect(poseAt(motion, 1797500000)).toEqual(poseAt(motion, 1797586400));
  expect(intersects(motion, { min: [310, 0, 71], max: [310.01, 0, 71.01] })).toBe(true);
  expect(intersects(motion, { min: [-5, 0, 321], max: [5, 0, 330] })).toBe(true);
  for (const bad of [{ phase: 1 }, { period: Infinity }, { radius: -1 }, { bow: NaN }, { blocked: true }]) {
    const calls = [{ hook: "object.revise", object: "mine", route: { ...route, ...bad } }];
    expect(checkPlanShape({ calls }, LAW.natural.building).refusals[0]?.code).toBe("BAD_ROUTE");
  }
});

test("a swimmer boards only a moving marked edge, rides through a turn, then loses support on blockage", () => {
  const surfaces = new Surfaces();
  const ship = { id: "ship", position: [0, 0, 275] as Vec3, motion, revision: "one",
    walkable: [{ face: 0, edge: 0, a: [-2, 1, 275] as Vec3, b: [2, 1, 275] as Vec3, c: [0, 1, 271] as Vec3 }] };
  surfaces.set([ship]);
  const w = new Walker(new PerspectiveCamera(), LAW.natural.movement, () => -16, undefined, surfaces);
  w.standAt(0, 320.15, 0, 310);
  surfaces.advance(0, w.feet);
  expect(surfaces.supports(0, 1, 274)).toBe(false);
  w.update(0.1);
  w.setPad(1, 0);
  w.jump();
  w.update(0.2);
  w.setPad(0, 0);
  expect(w.support).toBe("ship");
  const rider = { x: w.feet.x, y: w.feet.y, z: w.feet.z - 45 };
  surfaces.set([ship]);
  surfaces.advance(21600, w.feet, w.support);
  w.update(0.1);
  expect(w.support).toBe("ship");
  expect(w.feet.z).toBeCloseTo(0);
  const remote = { ...rider };
  expect(surfaces.ride("ship", "one", remote)).toBe(true);
  expect(remote.x).toBeCloseTo(w.feet.x);
  const local = contactPoint(w.feet, { x: 0, y: 0, z: 275 }, motion, surfaces.sample(w.support), 21600.1);
  expect(local!.z).toBeCloseTo(rider.z);
  surfaces.set([{ ...ship, motion: { ...motion, blocked: true } }]);
  surfaces.advance(21601, w.feet, w.support);
  w.update(0.1);
  expect(w.support).toBeUndefined();
  expect(w.feet.x).toBeGreaterThan(318);
  expect(w.feet.y).toBeLessThan(1);
  expect(surfaces.supports(0, 1, 274)).toBe(true);
});

test("maker opt-in binds a lap preview, checks riders and yields permanently to later builds", { timeout: 90000 }, async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const claim = await t.mutation(api.claim.claim, { code });
  if (claim.status !== "complete") throw Error("claim failed");
  const me = t.withIdentity(sessionIdentity(claim.tokens.accessToken));
  const citizen = (await t.run(ctx => ctx.db.query("citizens").first()))!._id;
  const { id: key } = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "Builder" });
  const site = (z: number) => t.mutation(internal.sites.claim, { citizen, key, x: 0, z, radius: 10, title: "Deck", etaMinutes: 10 });
  const run = (calls: object[], mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key, plan: { calls }, mode });
  const commit = async (calls: object[]) => {
    const result = await run(calls, "commit");
    if (!result.ok) throw Error(JSON.stringify(result.refusals));
    return result.event!.objects[0]!;
  };
  const build = async (calls: object[]) => {
    const checked = await run(calls, "check");
    if (!checked.ok) throw Error(JSON.stringify(checked.refusals));
    return commit(calls);
  };
  const deck = (z: number) => [
    { hook: "mesh.fromRecipe", id: "deck", language: "js", source: 'const m=part("wood"); m.tri(m.vertex([-2,1,0]),m.vertex([2,1,0]),m.vertex([0,1,-4]));' },
    { hook: "material.use", id: "m", starter: "rock" },
    { hook: "object.place", name: "Deck", position: [0, 0, z], mesh: "deck", materials: { wood: "m" }, walkable: [{ face: 0, board: 0 }] },
  ];
  await site(275);
  const object = await build(deck(275));
  const live = async () => {
    const o = (await t.query(api.world.objects, { reality: "main" }))[0]!;
    if (!("feature" in o)) throw Error("Missing checked deck");
    return o;
  };
  expect((await live()).motion).toBeUndefined();
  const revise = { hook: "object.revise", object, route };
  await site(275);
  for (const params of [{ radius: 150 }, { radius: 400 }, { period: 100 }]) {
    expect(await run([{ ...revise, route: { ...route, ...params } }], "check")).toMatchObject({ ok: false, refusals: [{ code: "BAD_ROUTE" }] });
  }
  expect(await run([revise], "commit")).toMatchObject({ ok: false });
  const check = await run([revise], "check");
  if (!check.ok) throw Error(JSON.stringify(check.refusals));
  expect(check.draft!.previews["0:Deck"]?.lap).toBeTruthy();
  await commit([revise]);
  const moving = (await live()).motion!;
  expect(moving.blocked).toBe(false);
  const near = () => t.query(internal.builds.near, { x: 320, z: 0, radius: 1 });
  expect(await near()).toMatchObject([{ id: object, motion: { blocked: false } }]);
  const sample = Date.now() / 1000, p = poseAt(moving, sample);
  const step = { reality: "main" as const, heading: 0, support: object, sample,
    position: { x: p.x - p.s, y: 1, z: p.z - p.c } };
  await me.mutation(api.presence.move, step);
  expect((await t.query(api.presence.here, { reality: "main" }))[0]?.rider?.feet.z).toBeCloseTo(274);
  await expect(me.mutation(api.presence.move, { ...step, sample: sample - 1 })).rejects.toThrow(/BAD_POSITION/);
  await expect(me.mutation(api.presence.move, { ...step, position: { x: 0, y: 1, z: 274 } })).rejects.toThrow(/BAD_POSITION/);
  await site(320);
  const blocker = await build(deck(320));
  expect((await live()).motion?.blocked).toBe(true);
  expect(await near()).toEqual([]);
  await site(275);
  expect(await run([revise], "check")).toMatchObject({ ok: false, refusals: [{ code: "BAD_ROUTE" }] });
  await site(320);
  await build([{ hook: "object.remove", object: blocker }]);
  expect((await live()).motion?.blocked).toBe(true);
  await site(275);
  await build([revise]);
  expect((await live()).motion?.blocked).toBe(false);
  await site(275);
  await build([{ ...revise, route: null }]);
  expect((await live()).motion).toBeUndefined();
  expect((await live()).feature?.faces).toHaveLength(1);
});
