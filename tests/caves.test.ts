// @vitest-environment node
import { DoubleSide, PerspectiveCamera, Raycaster, Vector3, BufferGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial } from "three";
import { expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { type Cave, type CaveContext, CELL, atCell, capHeight, capTiles, caveTriangleCount, caveTriangles, key, tileHeight, tiles } from "../src/hooks/caves";
import { type PlacementInput, checkPlacements } from "../src/hooks/placement";
import { checkPlanShape } from "../src/hooks/plan";
import { checkSandCalls } from "../src/hooks/sand";
import { groundHeight, TERRAIN_SEED } from "../src/hooks/terrain";
import { Island } from "../src/world/island";
import { Flashlight } from "../src/world/flashlight";
import { fixtureSource } from "../src/world/objects/source";
import { Walker } from "../src/world/walker";
import { world } from "./setup";

const cave: Cave = { mouth: [-14, 8], floor: 3.5, height: 2.3, cells: [[-14, 1], [-14, 0], [-15, 0], [-14, -1], [-13, -1], [-14, -2]] };
const call = { hook: "cave.carve" as const, ...cave };
const site = { x: -24, z: 7, radius: 12 };
const x = -23.625;
const law = LAW.natural.building;
const survey: CaveContext = { caves: [], standing: [], present: [], incomplete: false, body: 1.75, beach: 2.5 };
const input: PlacementInput = {
  calls: [call], law, worldRadius: 400, meshes: new Map(), materials: new Map(), existing: new Map(), handlesTaken: new Set(),
  authorName: "bea", site, requireSite: true, protectedThings: LAW.civil.protected, caveContext: survey, groundAt: groundHeight,
};

test("the preview fits a real site and the old top-down entrance is refused", () => {
  const source = fixtureSource({ names: ["cave"], ground: groundHeight, now: 0 });
  source.watchObjects(([object]) => {
    const fixture = object!.cave!;
    expect(checkPlacements({ ...input, site: { ...site, x: -21, z: 4, radius: 15.5 },
      calls: [{ hook: "cave.carve", ...fixture }] }).refusals).toEqual([]);
  })();
  const old: typeof call = { ...call, mouth: [-7, 1], floor: 6.6, cells: [[-7, -6]] };
  expect(checkPlacements({ ...input, calls: [old], site: { ...site, x: -12, z: -3 } }).refusals[0]?.message).toMatch(/uphill/);
});

test("only checked, connected cuts under intact cover", () => {
  expect(checkPlacements(input).refusals).toEqual([]);
  const bad = (opts: Partial<PlacementInput>) => expect(checkPlacements({ ...input, ...opts }).refusals.length).toBeGreaterThan(0);
  for (const patch of [{ floor: -11 }, { floor: 0 }, { floor: 1 }, { height: 1.8 }, { height: 4 }, { cells: [[-14, 1], [-13, 0]] as Cave["cells"] }])
    bad({ calls: [{ ...call, ...patch }] });
  bad({ site: null });
  bad({ site: { ...site, radius: 8 } });
  bad({ protectedThings: [{ ...LAW.civil.protected[0]!, center: [x, 2] }] });
  bad({ caveContext: { ...survey, incomplete: true } });
  bad({ caveContext: { ...survey, beach: 12 } });
  bad({ caveContext: { ...survey, standing: [{ min: [-28, 25, 12], max: [-27, 30, 13] }] } });
  bad({ caveContext: { ...survey, caves: [{ id: "other", mine: true, cave }] } });
  expect(checkSandCalls([call], LAW.civil.sand, true)[0]?.code).toBe("NEEDS_CITIZENSHIP");
  for (const calls of [[call, call], [{ ...call, cells: [null] }], [{ ...call, height: Infinity }], [{ hook: "cave.refill" }]])
    expect(checkPlanShape({ calls }, law).refusals[0]?.code).toBe("BAD_CAVE");
});

test("a cave past the 160-cell law reports the real limit before placement", () => {
  const cells: Cave["cells"] = Array.from({ length: 161 }, (_, i) => [i % 70, -1 - Math.floor(i / 70)]);
  const atLimit = checkPlanShape({ calls: [{ ...call, cells: cells.slice(0, 160) }] }, law);
  expect(atLimit.refusals).toEqual([]);
  const beyond = checkPlanShape({ calls: [{ ...call, cells }] }, law);
  expect(beyond.refusals).toMatchObject([{
    hook: "cave.carve", code: "TOO_MANY_CAVE_CELLS", law: "LAWS/natural/building.md",
    details: { cells: 161, limit: 160 },
  }]);
  expect(beyond.refusals[0]?.message).toMatch(/larger one needs a change to the law/);
});

test("covered secret branches are legal when edge-connected, not when joined only diagonally", () => {
  expect(checkPlacements(input).refusals).toEqual([]);
  const diagonal = checkPlacements({ ...input, calls: [{
    ...call, cells: [[-14, 1], [-14, 0], [-15, -1]] as Cave["cells"],
  }] });
  expect(diagonal.refusals[0]).toMatchObject({ hook: "cave.carve", code: "BAD_CAVE" });
  expect(diagonal.refusals[0]?.message).toContain("edge-connected");
});

const wet: typeof call = { ...call, mouth: [-17, 10], floor: 0.25,
  cells: [[-17, 3], [-17, 2], [-17, 1]], profile: [[-0.55, 3], [-1.4, 3.8], [-1.9, 4.2]] };

test("a flooded route needs continuous air, gentle banks and a way out", () => {
  const check = (patch: Partial<Cave>) => checkPlacements({ ...input, site: { x: -29, z: 11, radius: 12 },
    calls: [{ ...wet, ...patch }] }).refusals;
  expect(check({})).toEqual([]);
  expect(check({ profile: [[-0.55, 3], [-1.4, 3.8], [-1.9, 3.8]] })[0]?.message).toMatch(/air/);
  expect(check({ profile: [[-0.55, 3], [-1.5, 3.8], [-1.9, 4.2]] })[0]?.message).toMatch(/one in two/);
  expect(check({ profile: [] })[0]?.message).toMatch(/row/);
  expect(check({ cells: [[-17, 3], [-16, 2], [-16, 1]] })[0]?.message).toMatch(/daylight/);
});

test("a swimmer can reach dry ground and return through the rendered passage with air the whole way", () => {
  const route: Cave = { mouth: [-17, 10], floor: 0.25, height: 2.3,
    cells: [[-17, 3], [-17, 2], [-17, 1], [-17, 0], [-17, -1], [-17, -2], [-17, -3], [-16, 1]],
    profile: [[-0.55, 2.55], [-1.3, 3.3], [-1.8, 3.8], [-1.8, 3.8], [-1, 3], [-0.2, 2.2], [0.6, 2.1]] };
  expect(checkPlacements({ ...input, site: { x: -29, z: 7, radius: 16 },
    calls: [{ hook: "cave.carve", ...route }] }).refusals).toEqual([]);
  const map = new Map(tiles(route).map(t => [key(t.i, t.j), t]));
  const rock = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ side: DoubleSide }));
  const shading: number[] = [];
  const positions = caveTriangles(route, shading);
  rock.geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  const down = new Vector3(0, -1, 0);
  for (const t of map.values()) {
    for (const offset of [0.3, 0.5, 0.7]) {
      const x = (t.i + 0.5) * CELL, z = (t.j + offset) * CELL;
      const floor = tileHeight(t, x, z);
      const from = new Vector3(x, Math.max(0, floor) + 1, z);
      const below = new Raycaster(from, down).intersectObject(rock)[0]!;
      const above = new Raycaster(from, down.clone().negate()).intersectObject(rock)[0]!;
      expect(below.point.y).toBeCloseTo(floor);
      expect(above.distance).toBeGreaterThanOrEqual(1 - 1e-5);
      const light = shading[below.face!.a * 3 + 2]!;
      if (t.mouth) expect(light).toBeGreaterThan(0.6);
      if (!t.slope) expect(light).toBeLessThan(0.11);
    }
  }
  const camera = new PerspectiveCamera();
  const walker = new Walker(camera, LAW.natural.movement, groundHeight, map);
  const middle = -16.5 * CELL;
  walker.standAt(middle, 11 * CELL, middle, 0);
  for (const direction of [1, -1]) {
    walker.setPad(direction, 0);
    const modes = new Set<string>();
    for (let i = 0; i < 1100; i++) {
      walker.update(1 / 60);
      const { x, z } = walker.feet;
      if (!walker.inCave) {
        if (direction < 0) break;
        continue;
      }
      const floor = tileHeight(map.get(atCell(x, z))!, x, z);
      expect(walker.swimming).toBe(floor < -1.3);
      expect(camera.position.y).toBeGreaterThan(0.1);
      modes.add(walker.swimming ? "swim" : floor < 0 ? "wade" : "walk");
      if (direction > 0 && z < -4.55) break;
    }
    expect(modes.size).toBe(3);
    expect(walker.inCave).toBe(direction > 0);
    expect(walker.feet.y).toBeGreaterThan(0);
    if (direction > 0) expect(walker.feet.z).toBeLessThan(-4.55);
    else expect(walker.feet.z).toBeGreaterThanOrEqual(10 * CELL);
  }
  rock.geometry.dispose();
  rock.material.dispose();
});

test("the flashlight rises only inside, stays up swimming and lowers in daylight", () => {
  const camera = new PerspectiveCamera(65, 1.6, 0.5, 30000);
  const map = new Map(tiles(wet).map(t => [key(t.i, t.j), t]));
  const walker = new Walker(camera, LAW.natural.movement, groundHeight, map);
  const torch = new Flashlight();
  const frame = (tier: "high" | "medium" | "low" = "high") => {
    walker.update(1 / 60);
    torch.update(walker, 1 / 60, tier);
    camera.updateMatrixWorld();
    return torch.mesh.position.clone().project(camera);
  };
  const until = (done: () => boolean) => {
    for (let i = 0; i < 900 && !done(); i++) frame();
    expect(done()).toBe(true);
  };
  try {
    const x = (wet.mouth[0] + 0.5) * CELL;
    const lip = wet.mouth[1] * CELL;
    walker.standAt(x, lip - 4 * CELL, x, 0);
    frame();
    expect(torch.mesh.visible).toBe(false);
    walker.standAt(x, lip + CELL, x, 0);
    walker.setPad(1, 0);
    until(() => walker.inCave);
    const entering = frame().y;
    for (let i = 0; i < 18; i++) frame();
    const raised = frame();
    expect(raised.y).toBeGreaterThan(entering);
    expect(raised.y).toBeGreaterThan(-1);
    expect(raised.x).toBeGreaterThan(0);
    expect(raised.x).toBeLessThan(1);
    until(() => walker.swimming);
    expect(torch.mesh.visible).toBe(true);
    const high = torch.mesh.geometry.getAttribute("position").count;
    walker.yaw += 0.4;
    walker.pitch -= 0.3;
    walker.setPad(0, 0);
    for (const tier of ["medium", "low"] as const) {
      expect(frame(tier).distanceTo(raised)).toBeLessThan(1e-5);
      expect(torch.mesh.geometry.getAttribute("position").count).toBeLessThan(high);
      expect(torch.mesh.visible).toBe(true);
    }
    walker.yaw -= 0.4;
    walker.setPad(-1, 0);
    until(() => !walker.inCave);
    expect(torch.mesh.visible).toBe(true);
    expect(frame().y).toBeLessThan(raised.y);
    for (let i = 0; i < 18; i++) frame();
    expect(torch.mesh.visible).toBe(false);
  } finally {
    torch.dispose();
  }
});

test("only the maker's entire overhead decoration fits; even the surface above is reserved", () => {
  function place(y: number, mine = true, width = 0.1) {
    return checkPlacements({
      ...input, caveContext: { ...survey, caves: [{ id: "c", mine, cave }] },
      meshes: new Map([["a", { min: [0, 0, 0], max: [width, 0.1, 0.1], bytes: 80, triangles: 4, slots: [] }]]),
      calls: [{ hook: "object.place", mesh: "a", name: "Stone", materials: {}, position: [x, y, 2.5] }],
    }).refusals;
  }
  expect(place(5.5)).toEqual([]);
  for (const refusals of [place(5.5, false), place(5.5, true, 1), place(4), place(13)])
    expect(refusals.map(r => r.code)).toContain("CAVE_RESERVED");
});

test("terrain triangles really go away, and the walker's ramp matches a ray through the cut", { timeout: 60000 }, () => {
  const island = new Island(TERRAIN_SEED, 160);
  const list = tiles(cave);
  const holes = new Set(capTiles(cave).map(t => key(t.i, t.j)));
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(caveTriangles(cave), 3));
  const rock = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  const ray = (z: number) => new Raycaster(new Vector3(x, 30, z), new Vector3(0, -1, 0));
  expect(geometry.attributes.position!.count / 3).toBe(caveTriangleCount(cave));
  expect(ray(13).intersectObject(island.mesh)).not.toHaveLength(0);
  island.setSegments(160, holes);
  expect(ray(13).intersectObject(island.mesh)).toHaveLength(0);
  expect(ray(4).intersectObject(island.mesh)).not.toHaveLength(0);
  const map = new Map(list.map(t => [key(t.i, t.j), t]));
  const walker = new Walker(new PerspectiveCamera(), LAW.natural.movement, groundHeight, map);
  const walk = (forward: number, right: number, frames: number) => {
    walker.setPad(forward, right);
    for (let i = 0; i < frames; i++) walker.update(1 / 60);
  };
  walker.standAt(x, 15.75, x, 0);
  const approach = walker.feet.y;
  walk(1, 0, 25);
  expect(walker.inCave).toBe(true);
  const threshold = walker.feet.y;
  expect(threshold).toBeGreaterThan(approach);
  walk(1, 0, 14);
  expect(walker.feet.y).toBeCloseTo(threshold);
  const hits = ray(walker.feet.z).intersectObject(rock);
  const brow = capTiles(cave).find(t => t.i === -14 && t.j === 7)!;
  expect(hits[0]!.point.y).toBeCloseTo(capHeight(brow, x, walker.feet.z));
  expect(hits[0]!.point.y).toBeGreaterThan(threshold + cave.height + 0.5);
  expect(hits[1]!.point.y).toBeGreaterThanOrEqual(threshold + cave.height);
  walk(1, 0, 45);
  expect(walker.feet.y).toBeLessThan(threshold);
  expect(walker.feet.y).toBeCloseTo(ray(walker.feet.z).intersectObject(rock).at(-1)!.point.y);
  walk(1, 0, 94);
  expect(walker.feet.y).toBeCloseTo(cave.floor);
  walk(0, -1, 60);
  expect(walker.feet.x).toBeGreaterThan(-26.25);
  expect(walker.feet.x).toBeLessThan(-24.5);
  walk(1, 0, 20);
  // At the west wall the rounded end stops us before the old square corner.
  expect(walker.feet.z).toBeGreaterThan(0.55);
  walk(-1, 0, 4);
  walker.jump();
  walk(0, 0, 10);
  expect(walker.feet.y).toBeLessThanOrEqual(cave.floor + 0.15);
  walk(0, 1, 60);
  walk(-1, 0, 190);
  expect(walker.inCave).toBe(false);
  expect(walker.feet.z).toBeGreaterThan(15.75);
  walker.standAt(x, 4, x, 0);
  walk(1, 0, 10);
  expect(walker.feet.y).toBeGreaterThan(8);
  expect(walker.inCave).toBe(false);
  walker.standAt(x, 15.75, x, 0);
  walk(1, 0, 165);
  expect(walker.inCave).toBe(true);
  map.clear();
  walk(0, 0, 1);
  expect(walker.feet.y).toBeCloseTo(groundHeight(x, walker.feet.z));
  island.setSegments(160, new Set());
  expect(ray(13).intersectObject(island.mesh)).not.toHaveLength(0);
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
  expect(committed.link).toBe("/?start=-23.625,14.875,-23.625,14");
  const object = committed.event!.objects[0]!;
  const live = () => t.query(api.world.objects, { reality: "main" });
  expect(await live()).toMatchObject([{ id: object, carved: true, data: cave }]);
  await claim();
  const revise = { ...call, object, height: 2.2 };
  expect((await run(revise, "check")).ok).toBe(true);
  expect((await run(revise, "commit")).ok).toBe(true);
  expect(await live()).toMatchObject([{ id: object, data: { height: 2.2 } }]);
  await claim();
  const refill = { hook: "cave.refill", object };
  const stone = (y: number) => ({ calls: [
    { hook: "mesh.fromRecipe", id: "drop", language: "js", source: 'lathe("stone", [[0,0],[0.06,0],[0.06,0.1],[0,0.1]], {segments: 12});' },
    { hook: "material.use", id: "m", starter: "rock" },
    { hook: "object.place", name: "Stone", mesh: "drop", materials: { stone: "m" }, position: [x, y, 2.5] },
  ] });
  const build = (y: number, mode: "check" | "commit") =>
    t.action(internal.buildNode.run, { citizen, key, plan: stone(y), mode });
  expect(await build(13, "check")).toMatchObject({ ok: false, refusals: [{ code: "CAVE_RESERVED" }] });
  expect((await build(5.5, "check")).ok).toBe(true);
  const decoration = await build(5.5, "commit");
  if (!decoration.ok) throw Error(JSON.stringify(decoration.refusals));
  await claim();
  expect(await run(refill, "check")).toMatchObject({ ok: false, refusals: [{ message: expect.stringMatching(/decorations/) }] });
  const remove = { hook: "object.remove", object: decoration.event!.objects[0]! };
  expect((await run(remove, "check")).ok).toBe(true);
  expect((await run(remove, "commit")).ok).toBe(true);
  await claim();
  expect((await run({ hook: "object.remove", object }, "check")).ok).toBe(false);
  expect((await run(refill, "check")).ok).toBe(true);
  const row = await t.run(ctx => ctx.db.insert("presence", { citizen: other, reality: "main", position: { x, y: 3.5, z: 2.5 }, heading: 0, at: Date.now() }));
  const land = () => t.mutation(internal.builds.land, { citizen, key, calls: [refill], meshes: {}, materials: {} });
  expect(await land()).toMatchObject({ ok: false, refusals: [{ message: expect.stringMatching(/Someone/) }] });
  await t.run(ctx => ctx.db.delete("presence", row));
  await t.run(async (ctx) => {
    const event = (await ctx.db.query("events").first())!._id;
    await ctx.db.insert("acts", {
      reality: "main", number: 1, sha: "a".repeat(40), petition: 10,
      petitionEvent: event, pr: 1, event, at: Date.now(),
    });
  });
  const guest = await t.mutation(api.visitors.report, { publicId: crypto.randomUUID() });
  if (!guest) throw new Error("visitor did not arrive");
  await t.mutation(api.visitors.move, { row: guest, position: { x, y: 3.5, z: 2.5 }, heading: 0 });
  expect(await land()).toMatchObject({ ok: false, refusals: [{ message: expect.stringMatching(/Someone/) }] });
  await t.mutation(api.visitors.leave, { row: guest });
  expect(checkPlacements({ ...input, calls: [{ hook: "cave.refill", object }], caveContext: { ...survey, caves: [{ id: object, mine: false, cave }] } }).refusals[0]?.message).toMatch(/maker/);
  expect((await run(refill, "commit")).ok).toBe(true);
  expect(await live()).toEqual([]);
  await claim();
  expect((await build(13, "check")).ok).toBe(true);
  expect((await build(13, "commit")).ok).toBe(true);
  await claim();
  expect(await run(call, "check")).toMatchObject({ ok: false, refusals: [{ message: expect.stringMatching(/existing builds/) }] });
});
