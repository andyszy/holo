// @vitest-environment node
import { DoubleSide, PerspectiveCamera, Raycaster, Vector3, BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial } from "three";
import { expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { type Cave, type CaveContext, caveTriangles, key, tiles } from "../src/hooks/caves";
import { type PlacementInput, checkPlacements } from "../src/hooks/placement";
import { checkPlanShape } from "../src/hooks/plan";
import { checkSandCalls } from "../src/hooks/sand";
import { groundHeight, TERRAIN_SEED } from "../src/hooks/terrain";
import { Island } from "../src/world/island";
import { Walker } from "../src/world/walker";
import { world } from "./setup";

const cave: Cave = { mouth: [-7, 1], floor: 6.6, height: 2.4, cells: [[-7, -6], [-7, -7], [-8, -7], [-7, -8], [-8, -8], [-7, -9]] };
const call = { hook: "cave.carve" as const, ...cave };
const site = { x: -12, z: -6, radius: 11 };
const x = -11.375;
const law = LAW.natural.building;
const survey: CaveContext = { caves: [], standing: [], present: [], incomplete: false, body: 1.75, beach: 2.5 };
const input: PlacementInput = {
  calls: [call], law, worldRadius: 400, meshes: new Map(), materials: new Map(), existing: new Map(), handlesTaken: new Set(),
  authorName: "bea", site, requireSite: true, protectedThings: LAW.civil.protected, caveContext: survey, groundAt: groundHeight,
};

test("only checked, connected, dry cuts under intact cover", () => {
  expect(checkPlacements(input).refusals).toEqual([]);
  const bad = (opts: Partial<PlacementInput>) => expect(checkPlacements({ ...input, ...opts }).refusals.length).toBeGreaterThan(0);
  for (const patch of [{ floor: -11 }, { floor: 0 }, { floor: 1 }, { height: 1.8 }, { height: 4 }, { cells: [[-7, -6], [-8, -7]] as Cave["cells"] }])
    bad({ calls: [{ ...call, ...patch }] });
  bad({ site: null });
  bad({ site: { ...site, radius: 8 } });
  bad({ protectedThings: [{ ...LAW.civil.protected[0]!, center: [x, -10] }] });
  bad({ caveContext: { ...survey, incomplete: true } });
  bad({ caveContext: { ...survey, beach: 12 } });
  bad({ caveContext: { ...survey, standing: [{ min: [-30, 25, -12], max: [-13, 30, -11] }] } });
  bad({ caveContext: { ...survey, caves: [{ id: "other", mine: true, cave }] } });
  expect(checkSandCalls([call], LAW.civil.sand, true)[0]?.code).toBe("NEEDS_CITIZENSHIP");
  for (const calls of [[call, call], [{ ...call, cells: [null] }], [{ ...call, height: Infinity }], [{ hook: "cave.refill" }]])
    expect(checkPlanShape({ calls }, law).refusals[0]?.code).toBe("BAD_CAVE");
});

test("only the maker's entire overhead decoration fits; even the surface above is reserved", () => {
  function place(y: number, mine = true, width = 0.1) {
    return checkPlacements({
      ...input, caveContext: { ...survey, caves: [{ id: "c", mine, cave }] },
      meshes: new Map([["a", { min: [0, 0, 0], max: [width, 0.1, 0.1], bytes: 80, triangles: 4, slots: [] }]]),
      calls: [{ hook: "object.place", mesh: "a", name: "Stone", materials: {}, position: [x, y, -10] }],
    }).refusals;
  }
  expect(place(8.7)).toEqual([]);
  for (const refusals of [place(8.7, false), place(8.7, true, 1), place(7), place(13)])
    expect(refusals.map(r => r.code)).toContain("CAVE_RESERVED");
});

test("terrain triangles really go away, and the walker's ramp matches a ray through the cut", { timeout: 60000 }, () => {
  const island = new Island(TERRAIN_SEED, 160);
  const list = tiles(cave);
  const holes = new Set(list.filter(t => t.open).map(t => key(t.i, t.j)));
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(caveTriangles(cave), 3));
  const rock = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  const ray = (z: number) => new Raycaster(new Vector3(x, 30, z), new Vector3(0, -1, 0));
  expect(ray(-3).intersectObject(island.mesh)).not.toHaveLength(0);
  island.setSegments(160, holes);
  expect(ray(-3).intersectObject(island.mesh)).toHaveLength(0);
  expect(ray(-11).intersectObject(island.mesh)).not.toHaveLength(0);
  const map = new Map(list.map(t => [key(t.i, t.j), t]));
  const walker = new Walker(new PerspectiveCamera(), LAW.natural.movement, groundHeight, map);
  const walk = (forward: number, right: number, frames: number) => {
    walker.setPad(forward, right);
    for (let i = 0; i < frames; i++) walker.update(1 / 60);
  };
  walker.standAt(x, 2, x, -10);
  walk(1, 0, 60);
  expect(walker.feet.y).toBeCloseTo(ray(walker.feet.z).intersectObject(rock)[0]!.point.y);
  walk(1, 0, 102);
  expect(walker.feet.y).toBeCloseTo(cave.floor);
  walk(0, -1, 60);
  expect(walker.feet.x).toBeGreaterThan(-14);
  expect(walker.feet.x).toBeLessThan(-12.25);
  walker.jump();
  walk(0, 0, 10);
  expect(walker.feet.y).toBeLessThanOrEqual(cave.floor + 0.15);
  walk(0, 1, 60);
  walk(-1, 0, 180);
  expect(walker.inCave).toBe(false);
  expect(walker.feet.z).toBeGreaterThan(2);
  walker.standAt(x, -11, x, -12);
  walk(1, 0, 10);
  expect(walker.feet.y).toBeGreaterThan(9);
  walker.standAt(x, 2, x, -10);
  walk(1, 0, 165);
  expect(walker.inCave).toBe(true);
  map.clear();
  walk(0, 0, 1);
  expect(walker.feet.y).toBeCloseTo(groundHeight(x, walker.feet.z));
  island.setSegments(160, new Set());
  expect(ray(-3).intersectObject(island.mesh)).not.toHaveLength(0);
  island.dispose();
  geometry.dispose();
  rock.material.dispose();
});

test("checked preview, persistence, ownership, occupancy race and refill", { timeout: 60000 }, async () => {
  const t = world();
  const citizen = await t.run(ctx => ctx.db.insert("citizens", { name: "bea", role: "citizen", foundedAt: Date.now() }));
  const other = await t.run(ctx => ctx.db.insert("citizens", { name: "ali", role: "citizen", foundedAt: Date.now() }));
  const { id: key } = await t.mutation(internal.agents.mintFor, { citizenName: "bea", name: "Builder" });
  const claim = () => t.mutation(internal.sites.claim, { citizen, key, ...site, title: "Tunnel", etaMinutes: 10 });
  const run = (one: object, mode: "check" | "commit") =>
    t.action(internal.buildNode.run, { citizen, key, keyName: "Builder", plan: { calls: [one] }, mode });
  await claim();
  const checked = await run(call, "check");
  if (!checked.ok) throw Error(JSON.stringify(checked.refusals));
  expect(checked.draft?.previews["0:Cave"]?.section).toBeTruthy();
  const committed = await run(call, "commit");
  if (!committed.ok) throw Error(JSON.stringify(committed.refusals));
  expect(committed.link).toBe("/?start=-11.375,2.625,-11.375,1.75");
  const object = committed.event!.objects[0]!;
  const live = () => t.query(api.world.objects, { reality: "main" });
  expect(await live()).toMatchObject([{ id: object, carved: true, data: cave }]);
  await claim();
  const revise = { ...call, object, height: 2.3 };
  expect((await run(revise, "check")).ok).toBe(true);
  expect((await run(revise, "commit")).ok).toBe(true);
  expect(await live()).toMatchObject([{ id: object, data: { height: 2.3 } }]);
  await claim();
  const refill = { hook: "cave.refill", object };
  const stone = (y: number) => ({ calls: [
    { hook: "mesh.fromRecipe", id: "drop", language: "js", source: 'lathe("stone", [[0,0],[0.06,0],[0.06,0.1],[0,0.1]], {segments: 12});' },
    { hook: "material.use", id: "m", starter: "rock" },
    { hook: "object.place", name: "Stone", mesh: "drop", materials: { stone: "m" }, position: [x, y, -10] },
  ] });
  const build = (y: number, mode: "check" | "commit") =>
    t.action(internal.buildNode.run, { citizen, key, plan: stone(y), mode });
  expect(await build(13, "check")).toMatchObject({ ok: false, refusals: [{ code: "CAVE_RESERVED" }] });
  expect((await build(8.6, "check")).ok).toBe(true);
  const decoration = await build(8.6, "commit");
  if (!decoration.ok) throw Error(JSON.stringify(decoration.refusals));
  await claim();
  expect(await run(refill, "check")).toMatchObject({ ok: false, refusals: [{ message: expect.stringMatching(/decorations/) }] });
  const remove = { hook: "object.remove", object: decoration.event!.objects[0]! };
  expect((await run(remove, "check")).ok).toBe(true);
  expect((await run(remove, "commit")).ok).toBe(true);
  await claim();
  expect((await run({ hook: "object.remove", object }, "check")).ok).toBe(false);
  expect((await run(refill, "check")).ok).toBe(true);
  const row = await t.run(ctx => ctx.db.insert("presence", { citizen: other, reality: "main", position: { x, y: 6.6, z: -10 }, heading: 0, at: Date.now() }));
  const land = () => t.mutation(internal.builds.land, { citizen, key, calls: [refill], meshes: {}, materials: {} });
  expect(await land()).toMatchObject({ ok: false, refusals: [{ message: expect.stringMatching(/Someone/) }] });
  await t.run(ctx => ctx.db.delete("presence", row));
  expect(checkPlacements({ ...input, calls: [{ hook: "cave.refill", object }], caveContext: { ...survey, caves: [{ id: object, mine: false, cave }] } }).refusals[0]?.message).toMatch(/maker/);
  expect((await run(refill, "commit")).ok).toBe(true);
  expect(await live()).toEqual([]);
  await claim();
  expect((await build(13, "check")).ok).toBe(true);
  expect((await build(13, "commit")).ok).toBe(true);
  await claim();
  expect(await run(call, "check")).toMatchObject({ ok: false, refusals: [{ message: expect.stringMatching(/existing builds/) }] });
});
