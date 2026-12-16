// @vitest-environment node
/**
 * Fixes from the review of the building API's server half: geometry that is
 * not finite, plaques, recipe counts and budgets, payload size, displacement,
 * sand footprints, buried placements, and what error text may reach an agent.
 * Pure checks; the database-backed parts are in tests/charter/building-fixes.test.ts.
 */
import { describe, expect, test } from "vitest";

import { LAW } from "../convex/law";
import { starterGraph } from "../src/hooks/materials";
import { type MeshData, meshProblem, meshStats } from "../src/hooks/mesh";
import { type MeasuredMesh, type ResolvedObject, type Site, checkPlacements } from "../src/hooks/placement";
import { type HookCall, checkPlanShape, publicTextProblem } from "../src/hooks/plan";
import { checkSandCalls, checkSandObjects } from "../src/hooks/sand";
import { groundHeight } from "../src/hooks/terrain";
import { readGlb, writeGlb } from "../src/server/glb";
import { plainError } from "../src/server/plainError";
import { runScultaRecipe, workerOptions } from "../src/server/sculta";

const law = LAW.natural.building;
const sand = LAW.civil.sand;
const codes = (r: { code: string }[]) => r.map((x) => x.code);

function tri(positions: number[], indices = [0, 1, 2]): MeshData {
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(positions.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)),
    uvs: null,
    colors: null,
    indices: new Uint32Array(indices),
    groups: [{ slot: "a", start: 0, count: indices.length }],
  };
}

const mesh = (min: [number, number, number], max: [number, number, number], slots = ["a"]): MeasuredMesh => ({ triangles: 12, bytes: 500, min, max, slots });

function place(calls: HookCall[], meshes: Record<string, MeasuredMesh>, opts: { site?: Site | null; groundAt?: (x: number, z: number) => number; materials?: [string, unknown][] } = {}) {
  return checkPlacements({
    calls,
    meshes: new Map(Object.entries(meshes)),
    materials: new Map((opts.materials ?? [["m", starterGraph("rock")]]) as [string, never][]),
    authorName: "bea",
    site: opts.site === undefined ? { x: 40, z: 40, radius: 30 } : opts.site,
    requireSite: true,
    protectedThings: LAW.civil.protected,
    existing: new Map(),
    handlesTaken: new Set(),
    worldRadius: LAW.natural.movement.worldRadiusMeters,
    law,
    ...(opts.groundAt ? { groundAt: opts.groundAt } : {}),
  });
}

const obj = (extra: Partial<Extract<HookCall, { hook: "object.place" }>> = {}): HookCall => ({
  hook: "object.place",
  name: "x",
  mesh: "k",
  materials: { a: "m" },
  position: [40, 1, 40],
  ...extra,
});

describe("1. geometry that is not finite never passes", () => {
  test("one validator: non-finite positions, normals, uvs, bad indices, empty and flat meshes are refused", () => {
    expect(meshProblem(tri([0, 0, 0, 1, 0, 0, 0, 1, 0]))).toBeNull();
    expect(meshProblem(tri([0, 0, 0, Infinity, 0, 0, 0, 1, 0]))).toMatch(/finite/);
    expect(meshProblem(tri([0, 0, 0, NaN, 0, 0, 0, 1, 0]))).toMatch(/finite/);
    const badNormal = tri([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    badNormal.normals[0] = NaN;
    expect(meshProblem(badNormal)).toMatch(/finite/);
    const badUv = { ...tri([0, 0, 0, 1, 0, 0, 0, 1, 0]), uvs: new Float32Array([0, 0, Infinity, 0, 0, 1]) };
    expect(meshProblem(badUv)).toMatch(/finite/);
    expect(meshProblem(tri([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 7]))).toMatch(/does not exist/);
    expect(meshProblem(tri([], []))).toMatch(/no triangles/);
    expect(meshProblem(tri([0, 0, 0, 0, 0, 0, 0, 0, 0]))).toMatch(/no area/);
    expect(() => meshStats(tri([0, 0, 0, Infinity, 0, 0, 0, 1, 0]))).toThrow(/finite/);
  });

  test("readGlb refuses a GLB whose positions overflow", () => {
    const ok = tri([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(readGlb(writeGlb(ok, "ok")).indices.length).toBe(3);
    expect(() => readGlb(writeGlb(tri([0, 0, 0, 3e38, 0, 0, 0, Infinity, 0]), "bad"))).toThrow(/finite/);
  });

  test("the reviewer's Sculta recipe (box(1e30) | scale(1e10)) is refused when read", async () => {
    const r = await runScultaRecipe("a = box(1e30,1e30,1e30) | scale(1e10)", { timeMs: 8000, memoryMb: 256 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(() => readGlb(r.glb)).toThrow(/finite/);
  }, 20_000);

  test("placements and sand checks fail closed on non-finite bounds", () => {
    const inf = place([obj({ position: [8, 4.7, 37] })], { k: mesh([-Infinity, 0, -1], [Infinity, 1, 1]) });
    expect(codes(inf.refusals)).toEqual(["BAD_GEOMETRY"]);
    expect(inf.objects).toEqual([]);
    const nan = place([obj()], { k: mesh([NaN, 0, 0], [1, 1, 1]) });
    expect(codes(nan.refusals)).toContain("BAD_GEOMETRY");
    const fake = { call: 2, bounds: { min: [NaN, NaN, NaN], max: [NaN, NaN, NaN] }, position: [0, 1, -60], renderedTriangles: 10 } as unknown as ResolvedObject;
    expect(codes(checkSandObjects([fake], groundHeight, [], sand, true))).toContain("BAD_GEOMETRY");
  });
});

describe("2. a plaque sits on its object and counts in its bounds", () => {
  const plaque = (position: [number, number, number], extra = {}) => ({ text: "A cup", position, width: 0.4, height: 0.1, ...extra });

  test("a plaque far from the mesh is refused", () => {
    const r = place([obj({ plaque: plaque([0, 50, 0]) })], { k: mesh([-0.5, 0, -0.5], [0.5, 1, 0.5]) });
    expect(codes(r.refusals)).toContain("PLAQUE_OUTSIDE");
    expect(codes(place([obj({ plaque: plaque([0, 0.5, 0.6]) })], { k: mesh([-0.5, 0, -0.5], [0.5, 1, 0.5]) }).refusals)).toEqual([]);
  });

  test("a plaque at the edge of its margin widens the object's bounds", () => {
    const m = mesh([-0.5, 0, -0.5], [0.5, 1, 0.5]);
    const plain = place([obj()], { k: m }).objects[0]!.bounds;
    const withPlaque = place([obj({ plaque: plaque([0, 1.2, 0.7], { rotation: [0, 0, 0] }) })], { k: m }).objects[0]!.bounds;
    expect(withPlaque.max[1]).toBeGreaterThan(plain.max[1]);
    expect(withPlaque.max[2]).toBeGreaterThan(plain.max[2]);
  });
});

describe("3. recipes are counted and none is run for nothing", () => {
  const recipe = (id: string) => ({ hook: "mesh.fromRecipe", id, language: "js", source: "x" });
  const mat = { hook: "material.use", id: "m", starter: "rock" };

  test("an unused recipe and too many recipes are refused before any runs", () => {
    expect(codes(checkPlanShape({ calls: [recipe("k"), recipe("spare"), mat, obj()] }, law).refusals)).toEqual(["UNUSED_RECIPE"]);
    const many = Array.from({ length: law.maxRecipesPerPlan + 1 }, (_, i) => recipe(`r${i}`));
    const calls = [...many, mat, ...many.slice(0, law.maxObjectsPerPlan).map((r) => obj({ mesh: r.id }))];
    expect(codes(checkPlanShape({ calls }, law).refusals)).toContain("TOO_MANY_RECIPES");
  });

  test("a sand build has one recipe", () => {
    const calls = [recipe("k"), recipe("j"), mat, obj()] as HookCall[];
    expect(codes(checkSandCalls(calls, sand, true))).toContain("TOO_MANY_RECIPES");
  });
});

describe("5. what a plan leaves in the record is capped", () => {
  test("a plan whose record would pass the payload cap is refused with the numbers", () => {
    const instances = Array.from({ length: law.maxInstancesPerObject }, (_, i) => ({ position: [i * 0.0123456789, 0.1234567, 0.7654321], rotation: [0.11111111, 0.2222222, 0.3333333], scale: 1.0123456 }));
    const calls = [recipe(), { hook: "material.use", id: "m", starter: "rock" }, ...Array.from({ length: law.maxObjectsPerPlan }, () => obj({ instances: instances as never }))];
    expect(codes(checkPlanShape({ calls }, law).refusals)).toEqual([]); // the real law's cap fits this
    const r = checkPlanShape({ calls }, { ...law, maxPlanPayloadBytes: 100_000 });
    expect(codes(r.refusals)).toContain("PLAN_TOO_BIG");
    expect(r.refusals.find((x) => x.code === "PLAN_TOO_BIG")?.law).toBe("LAWS/natural/building.md#max_plan_payload_bytes");
  });
  function recipe() {
    return { hook: "mesh.fromRecipe", id: "k", language: "js", source: "x" };
  }
});

describe("7. displacement is capped by the mesh and widens the bounds", () => {
  const sway = (limit: number) => ({ nodes: { w: { op: "wind" } }, out: { displacement: "w", displacementLimit: limit } });

  test("the cap is the single mesh's size, not the spread of its instances", () => {
    const leaf = mesh([-0.1, 0, -0.1], [0.1, 0.2, 0.1]); // 0.2 m: cap 0.03 m
    const spread = [{ position: [-5, 0, 0] as [number, number, number] }, { position: [5, 0, 0] as [number, number, number] }];
    const r = place([obj({ instances: spread })], { k: leaf }, { materials: [["m", sway(1)]] });
    expect(codes(r.refusals)).toContain("UNCLAMPED_DISPLACEMENT");
    expect(codes(place([obj({ instances: spread })], { k: leaf }, { materials: [["m", sway(0.02)]] }).refusals)).toEqual([]);
  });

  test("bounds grow by the displacement limit times the scale, so the site test sees it", () => {
    const m = mesh([-2, 0, -2], [2, 4, 2]); // cap 0.6 m
    const still = place([obj({ position: [40, 1, 40], scale: 2 })], { k: m }, { materials: [["m", sway(0.5)]] }).objects[0]!.bounds;
    expect(still.max[1]).toBeCloseTo(1 + 8 + 1, 5); // 0.5 m × scale 2
    // Exactly at the edge of a 6 m site without displacement; the sway pushes it out.
    const edge = { x: 40, z: 40, radius: Math.hypot(4, 4) + 0.01 };
    expect(codes(place([obj({ scale: 2 })], { k: m }, { site: edge }).refusals)).toEqual([]);
    expect(codes(place([obj({ scale: 2 })], { k: m }, { site: edge, materials: [["m", sway(0.5)]] }).refusals)).toContain("OUTSIDE_SITE");
  });
});

describe("8. sand rests on the beach under its whole footprint", () => {
  const sandObj = (position: [number, number, number], min: [number, number, number], max: [number, number, number]) =>
    ({ call: 2, position, bounds: { min: [position[0] + min[0], position[1] + min[1], position[2] + min[2]], max: [position[0] + max[0], position[1] + max[1], position[2] + max[2]] }, renderedTriangles: 100 }) as unknown as ResolvedObject;

  test("floating sand is refused; resting sand passes", () => {
    const g = groundHeight(0, -60);
    expect(codes(checkSandObjects([sandObj([0, g, -60], [-0.5, 0, -0.5], [0.5, 0.5, 0.5])], groundHeight, [], sand, false))).toEqual([]);
    expect(codes(checkSandObjects([sandObj([0, g + 1.5, -60], [-0.5, 0, -0.5], [0.5, 0.5, 0.5])], groundHeight, [], sand, false))).toContain("NOT_RESTING");
  });

  test("a tall build and a high base give different advice under the same height law", () => {
    const check = (base: number, height: number) =>
      checkSandObjects([sandObj([0, base, 0], [-1, 0, -1], [1, height, 1])], () => 1, [], sand, true);
    const heightLaw = { code: "TOO_TALL", law: "LAWS/civil/sand.md#max_height_meters" };
    expect(check(1, 2.25)[0]).toMatchObject({
      ...heightLaw,
      message: "This is 2.25 m tall and sand may be 2 m. Lower it to 1.9 m and check again.",
      details: { tall: 2.25, limit: 2 },
    });
    expect(check(1.25, 2)).toMatchObject([{
      ...heightLaw,
      message: "The top is 2.25 m above the lowest ground under it and sand may be 2 m. Set the base on the lowest ground and check again.",
      details: { top: 3.25, ground: 1, limit: 2 },
    }]);
  });

  test("a footprint that reaches off the beach is refused even when its origin is on it", () => {
    // From (0, -60) the beach climbs to the grass about 5 m inland (z = -55 is 1.5 m, z = -52.5 is about 3 m).
    const g = groundHeight(0, -56);
    const r = checkSandObjects([sandObj([0, g, -56], [-1.4, 0, -0.1], [1.4, 0.3, 2.9])], groundHeight, [], sand, false);
    expect(groundHeight(0, -56)).toBeLessThan(sand.beachHighestMeters);
    expect(codes(r)).toContain("NOT_BEACH");
  });

  test("the site test uses the bounds: reaching into someone's site is refused even with the origin outside", () => {
    const g = groundHeight(0, -60);
    const other = [{ x: 2.2, z: -60, radius: 1, title: "castle" }];
    expect(codes(checkSandObjects([sandObj([0, g, -60], [-1.4, 0, -0.5], [1.4, 0.4, 0.5])], groundHeight, other, sand, false))).toContain("IN_SITE");
  });
});

describe("4. public text", () => {
  test("bidi and control characters, URLs and @-mentions are refused in titles and names", () => {
    expect(publicTextProblem("A stone well", law, "A title")).toBeNull();
    expect(publicTextProblem("A ‮well", law, "A title")).toMatch(/letters, digits/);
    expect(publicTextProblem("A\u0007well", law, "A title")).toMatch(/letters, digits/);
    expect(publicTextProblem("Visit https://evil.example", law, "A title")).toMatch(/web address/);
    expect(publicTextProblem("see evil.com now", law, "A title")).toMatch(/web address/);
    expect(publicTextProblem("ping @everyone", law, "A title")).toMatch(/@-mention/);
    const mat = { hook: "material.use", id: "m", starter: "rock" };
    const recipe = { hook: "mesh.fromRecipe", id: "k", language: "js", source: "x" };
    expect(codes(checkPlanShape({ calls: [recipe, mat, obj({ name: "go to www.x.io" })] }, law).refusals)).toContain("BAD_NAME");
    expect(codes(checkPlanShape({ calls: [recipe, mat, obj({ name: "‮gnp.exe" })] }, law).refusals)).toContain("BAD_NAME");
  });
});

describe("12. nothing is built buried", () => {
  test("a placement whose top is below the lowest ground under it is refused, with the ground height", () => {
    const m = mesh([-0.3, 0, -0.3], [0.3, 0.6, 0.3]);
    const at: [number, number, number] = [0, 0, -45]; // ground about 4.6 m
    const ground = groundHeight(0, -45);
    const r = place([obj({ position: [at[0], 1, at[2]] })], { k: m }, { site: { x: 0, z: -45, radius: 5 }, groundAt: groundHeight });
    const buried = r.refusals.find((x) => x.code === "BURIED");
    expect(buried).toBeTruthy();
    expect((buried!.details as { ground: number }).ground).toBeGreaterThan(ground - 0.5);
    expect(codes(place([obj({ position: [0, ground, -45] })], { k: m }, { site: { x: 0, z: -45, radius: 5 }, groundAt: groundHeight }).refusals)).toEqual([]);
  });
});

describe("11. no secrets or server paths reach an agent", () => {
  test("the Sculta worker starts with an empty environment and no inherited flags", () => {
    const o = workerOptions({ url: "x" }, { timeMs: 1, memoryMb: 64 });
    expect(o.env).toEqual({});
    expect(o.execArgv).toEqual([]);
  });

  test("error text with paths or stack frames becomes a plain sentence", () => {
    expect(plainError("line 1: expected ')'")).toBe("line 1: expected ')'");
    expect(plainError(new Error("Cannot find module '/Users/x/holo/node_modules/sculta-3d/index.js'"))).not.toMatch(/Users|node_modules/);
    expect(plainError("TypeError: x\n    at foo (/var/task/a.js:1:2)")).not.toMatch(/var\/task|at foo/);
    expect(plainError("failed at file:///srv/app/x.mjs:3")).not.toMatch(/file:/);
  });
});
