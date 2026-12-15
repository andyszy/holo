// @vitest-environment node
/** The hooks' pure checks: material graphs, plan shapes, placements, limits, terrain, and the Sculta sandbox. */
import { describe, expect, test } from "vitest";

import { LAW } from "../convex/law";
import { NODES, STARTERS, starterGraph, validateGraph } from "../src/hooks/materials";
import { type MeasuredMesh, type Site, checkPlacements } from "../src/hooks/placement";
import { type HookCall, checkPlanShape } from "../src/hooks/plan";
import { groundHeight, TERRAIN_SEED } from "../src/hooks/terrain";
import { runScultaRecipe } from "../src/server/sculta";
import { IslandShape } from "../src/world/island";

const law = LAW.natural.building;
const graphLimits = { maxNodes: law.maxMaterialNodes, maxGraphBytes: law.maxMaterialGraphBytes };
const codes = (problems: { code: string }[]) => problems.map((p) => p.code);

describe("material graphs", () => {
  test("every starter is valid against the catalogue", () => {
    for (const name of Object.keys(STARTERS)) expect(validateGraph(starterGraph(name), graphLimits), name).toEqual([]);
  });

  test("an unknown node, a cycle, too many nodes, a type clash and unclamped displacement are refused", () => {
    expect(codes(validateGraph({ nodes: { a: { op: "glsl" } }, out: { baseColor: "a" } }, graphLimits))).toContain("UNKNOWN_NODE");
    expect(
      codes(validateGraph({ nodes: { a: { op: "add", in: { a: "b", b: 1 } }, b: { op: "add", in: { a: "a", b: 1 } } }, out: { roughness: "a" } }, graphLimits)),
    ).toContain("CYCLE");
    const many = Object.fromEntries(Array.from({ length: law.maxMaterialNodes + 1 }, (_, i) => [`n${i}`, { op: "time" }]));
    expect(codes(validateGraph({ nodes: many, out: {} }, graphLimits))).toContain("TOO_MANY_NODES");
    expect(codes(validateGraph({ nodes: { u: { op: "uv" } }, out: { baseColor: "u" } }, graphLimits))).toContain("BAD_TYPE");
    const sway = { nodes: { w: { op: "wind" } }, out: { displacement: "w" } };
    expect(codes(validateGraph(sway, graphLimits))).toContain("UNCLAMPED_DISPLACEMENT");
    expect(codes(validateGraph({ ...sway, out: { ...sway.out, displacementLimit: 5 } }, graphLimits, 0.3))).toContain("UNCLAMPED_DISPLACEMENT");
    expect(validateGraph({ ...sway, out: { ...sway.out, displacementLimit: 0.2 } }, graphLimits, 0.3)).toEqual([]);
    expect(codes(validateGraph({ nodes: { f: { op: "fresnel" } }, out: { displacement: "f", displacementLimit: 0.1 } }, graphLimits))).toContain("BAD_GRAPH");
  });

  test("a leaf card: a procedural mask with alpha cutout, double-sided", () => {
    const mask = {
      nodes: {
        uv: { op: "uv" },
        u: { op: "split", in: { x: "uv" }, component: "x" },
        v: { op: "split", in: { x: "uv" }, component: "y" },
        du: { op: "subtract", in: { a: "u", b: 0.5 } },
        adu: { op: "abs", in: { x: "du" } },
        vv: { op: "multiply", in: { a: "v", b: 3.14159 } },
        w: { op: "sin", in: { x: "vv" } },
        half: { op: "multiply", in: { a: "w", b: 0.5 } },
        edge: { op: "smoothstep", in: { edge0: "half", edge1: "adu", x: "adu" } },
        m: { op: "oneMinus", in: { x: "edge" } },
      },
      out: { baseColor: [0.1, 0.4, 0.1], opacity: "m", alphaCutoff: 0.5, doubleSided: true, translucency: 0.5 },
    };
    expect(validateGraph(mask, graphLimits)).toEqual([]);
  });

  test("the catalogue documents every node", () => {
    for (const [op, spec] of Object.entries(NODES)) expect(spec.meaning.length, op).toBeGreaterThan(10);
  });

  test("daylight and sunHeight are float inputs in the catalogue", () => {
    for (const op of ["daylight", "sunHeight"]) {
      expect(NODES[op], op).toMatchObject({ family: "input", inputs: {}, output: "float" });
    }
    expect(NODES.daylight!.meaning).toMatch(/1 while the sun/);
    expect(validateGraph({ nodes: { d: { op: "daylight" }, n: { op: "oneMinus", in: { x: "d" } }, g: { op: "multiply", in: { a: [1, 0.6, 0.3], b: "n" } } }, out: { emissive: "g" } }, graphLimits)).toEqual([]);
  });

  test("lit-windows expands to a valid graph that reads daylight, the sun and uv, within the node limit", () => {
    const g = starterGraph("lit-windows");
    expect(validateGraph(g, graphLimits)).toEqual([]);
    const ops = new Set(Object.values(g.nodes).map((n) => n.op));
    for (const op of ["daylight", "sunHeight", "uv", "objectSeed", "noise"]) expect(ops.has(op), op).toBe(true);
    expect(Object.keys(g.nodes).length).toBeLessThanOrEqual(law.maxMaterialNodes);
    const custom = starterGraph("lit-windows", { columns: 12, rows: 5, share: 0.4, strength: 8, light: [1, 0.9, 0.7] });
    expect(validateGraph(custom, graphLimits)).toEqual([]);
    expect(() => starterGraph("lit-windows", { strength: 25 })).toThrow(/strength/);
    expect(() => starterGraph("lit-windows", { columns: 0 })).toThrow(/columns/);
  });

  test("emissive-lamp keeps its old graph unless it follows daylight", () => {
    const before = {
      nodes: {
        t: { op: "time" },
        t3: { op: "multiply", in: { a: "t", b: 3.1 } },
        s: { op: "sin", in: { x: "t3" } },
        k: { op: "remap", in: { x: "s", inMin: -1, inMax: 1, outMin: 1 - 0.15, outMax: 1 } },
        e: { op: "multiply", in: { a: [1, 0.62, 0.25], b: "k" } },
        e2: { op: "multiply", in: { a: "e", b: 4 } },
      },
      out: { baseColor: [1, 0.62, 0.25], emissive: "e2", roughness: 0.4 },
    };
    expect(starterGraph("emissive-lamp")).toEqual(before);
    expect(starterGraph("emissive-lamp", { followDaylight: 0 })).toEqual(before);
    const follows = starterGraph("emissive-lamp", { followDaylight: 1 });
    expect(validateGraph(follows, graphLimits)).toEqual([]);
    expect(Object.values(follows.nodes).some((n) => n.op === "daylight")).toBe(true);
    expect(follows.out.emissive).not.toBe("e2");
  });

  test("a plan with lit-windows, a lamp that follows daylight and a custom night glow passes the plan check", () => {
    const calls = [
      { hook: "material.use", id: "windows", starter: "lit-windows", params: { columns: 4, rows: 2 } },
      { hook: "material.use", id: "lamp", starter: "emissive-lamp", params: { followDaylight: 1 } },
      {
        hook: "material.define",
        id: "night-glow",
        graph: { nodes: { d: { op: "daylight" }, n: { op: "oneMinus", in: { x: "d" } }, g: { op: "multiply", in: { a: [1, 0.6, 0.3], b: "n" } } }, out: { emissive: "g" } },
      },
    ];
    const check = checkPlanShape({ calls }, law);
    expect(check.refusals).toEqual([]);
    expect([...check.materials.keys()].sort()).toEqual(["lamp", "night-glow", "windows"]);
  });
});

const mesh = (triangles: number, size = 1, slots = ["a"]): MeasuredMesh => ({
  triangles,
  bytes: triangles * 40,
  min: [-size / 2, 0, -size / 2],
  max: [size / 2, size, size / 2],
  slots,
});

function place(calls: HookCall[], meshes: Record<string, MeasuredMesh>, site: Site = { x: 40, z: 40, radius: 30 }) {
  return checkPlacements({
    calls,
    meshes: new Map(Object.entries(meshes)),
    materials: new Map([["m", starterGraph("rock")]]),
    authorName: "andy",
    site,
    requireSite: true,
    protectedThings: LAW.civil.protected,
    existing: new Map(),
    handlesTaken: new Set(),
    worldRadius: LAW.natural.movement.worldRadiusMeters,
    law,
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

describe("every limit refuses when exceeded", () => {
  const shape = (calls: unknown[]) => codes(checkPlanShape({ calls }, law).refusals);
  const recipe = { hook: "mesh.fromRecipe", id: "k", language: "js", source: "x" };
  const mat = { hook: "material.use", id: "m", starter: "rock" };

  test("plan shape limits", () => {
    expect(shape([])).toContain("BAD_PLAN");
    expect(shape(Array.from({ length: law.maxCallsPerPlan + 1 }, (_, i) => ({ ...mat, id: `m${i}` })))).toContain("TOO_MANY_CALLS");
    expect(shape([{ ...recipe, source: "x".repeat(law.maxRecipeSourceBytes + 1) }])).toContain("RECIPE_TOO_LONG");
    expect(shape([recipe, mat, ...Array.from({ length: law.maxObjectsPerPlan + 1 }, () => obj())])).toContain("TOO_MANY_OBJECTS");
    const sevenMats = Array.from({ length: law.maxMaterialsPerObject + 1 }, (_, i) => ({ ...mat, id: `m${i}` }));
    expect(shape([recipe, ...sevenMats, obj({ materials: Object.fromEntries(sevenMats.map((m, i) => [`s${i}`, m.id])) })])).toContain("TOO_MANY_MATERIALS");
    const instances = Array.from({ length: law.maxInstancesPerObject + 1 }, () => ({ position: [0, 0, 0] }));
    expect(shape([recipe, mat, obj({ instances: instances as never })])).toContain("TOO_MANY_INSTANCES");
    const plaque = { position: [0, 1, 0], width: 1, height: 0.3 };
    expect(shape([recipe, mat, obj({ plaque: { ...plaque, text: "x".repeat(law.maxPlaqueCharacters + 1) } as never })])).toContain("PLAQUE_TOO_LONG");
    expect(shape([recipe, mat, obj({ plaque: { ...plaque, text: "<script>" } as never })])).toContain("PLAQUE_CHARACTERS");
    expect(shape([recipe, mat, obj({ plaque: { ...plaque, text: "Holo · founded 12/14/2026 by Andy Szybalski" } as never })])).toEqual([]);
    expect(shape([{ hook: "world.delete" }])).toContain("UNKNOWN_HOOK");
    expect(shape([recipe, mat, obj({ mesh: "nope" })])).toContain("BAD_REFERENCE");
  });

  test("placement limits", () => {
    expect(codes(place([obj()], { k: mesh(100, 1, ["a", "b"]) }).refusals)).toContain("UNMATCHED_SLOTS");
    expect(codes(place([obj()], { k: mesh(100, law.maxObjectSizeMeters + 1) }).refusals)).toContain("TOO_BIG");
    expect(codes(place([obj({ position: [40, law.highestTopMeters, 40] })], { k: mesh(100) }).refusals)).toContain("TOO_HIGH");
    expect(codes(place([obj({ position: [40, law.lowestBaseMeters - 1, 40] })], { k: mesh(100) }).refusals)).toContain("TOO_LOW");
    expect(codes(place([obj({ position: [80, 1, 40] })], { k: mesh(100) }).refusals)).toContain("OUTSIDE_SITE");
    expect(codes(place([obj({ position: [18, 5, 37] })], { k: mesh(100) }, { x: 18, z: 37, radius: 30 }).refusals)).toContain("PROTECTED_AREA");
    // The keeper places the protected thing from the keeper's site for it, carrying its plaque (LAWS/civil/protected.md).
    const keeperSite = { x: 8, z: 37, radius: 20, protectedId: "monkeypod" };
    const lawPlaque = { text: LAW.civil.protected[0]!.plaque, position: [0, 0.5, 0.5] as [number, number, number], width: 0.8, height: 0.3 };
    expect(codes(place([obj({ handle: "monkeypod", position: [8, 4.7, 37], plaque: lawPlaque })], { k: mesh(100) }, keeperSite).refusals)).toEqual([]);
    const many = Array.from({ length: 500 }, (_, i) => ({ position: [(i % 20) * 0.5, 0, Math.floor(i / 20) * 0.5] as [number, number, number] }));
    const big = place([obj({ instances: many })], { k: mesh(law.maxTrianglesPerObject, 0.2) });
    expect(codes(big.refusals)).toContain("TOO_MANY_TRIANGLES");
    expect(big.renderedTriangles).toBe(500 * law.maxTrianglesPerObject);
  });

  test("the monkeypod fits the law: 22 m tall, 35 m across, a 60k-triangle trunk and 600 leaf clusters of 1,800 triangles", () => {
    const plaque = { text: LAW.civil.protected[0]!.plaque, position: [0, 1.2, 1] as [number, number, number], width: 1, height: 0.3 };
    const trunk = obj({ handle: "monkeypod", name: "trunk", position: [8, 4.7, 37], plaque });
    const clusters = Array.from({ length: 600 }, (_, i) => {
      const a = i * 2.39996, r = 16 * Math.sqrt(((i % 600) + 0.5) / 600);
      return { position: [Math.cos(a) * r, 14 + (i % 7), Math.sin(a) * r] as [number, number, number] };
    });
    const result = place(
      [trunk, obj({ handle: "monkeypod", mesh: "leaves", name: "canopy", position: [8, 4.7, 37], instances: clusters })],
      { k: { ...mesh(60_000, 1), min: [-17, 0, -17], max: [17, 20, 17] }, leaves: mesh(1_800, 1.5) },
      // The keeper's site for it; this test is about the triangle budget, and its trunk box is generous (±17 m), so the circle is too.
      { x: 8, z: 37, radius: 30, protectedId: "monkeypod" },
    );
    expect(result.refusals).toEqual([]);
    expect(result.renderedTriangles).toBe(60_000 + 600 * 1_800);
  });
});

test("the server's terrain is the browser's island", () => {
  const island = new IslandShape(TERRAIN_SEED);
  for (let x = -150; x <= 150; x += 37) for (let z = -150; z <= 150; z += 41) expect(groundHeight(x, z)).toBe(island.heightAt(x, z));
});

test("a Sculta recipe past its time cap is stopped", async () => {
  const r = await runScultaRecipe("a = sphere(1, segs=256) | subsurf(2)", { timeMs: 5, memoryMb: 64 });
  expect(r).toMatchObject({ ok: false });
  if (!r.ok) expect(r.error).toMatch(/stopped|engine/);
  const ok = await runScultaRecipe("a = box(1, 1, 1) | mat(\"stone\")", { timeMs: 5000, memoryMb: 128 });
  expect(ok.ok).toBe(true);
}, 20_000);
