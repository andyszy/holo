// @vitest-environment node
import { describe, expect, it } from "vitest";

import { type GraphNode, type MaterialGraph, NODES, type Ref, STARTERS, starterGraph } from "@/hooks/materials";
import { compileMaterial, graphHash, releaseMaterial } from "@/world/objects/compile";
import { palmSlots } from "@/world/objects/source";
import { daylightFromSun } from "@/world/clock";
import { setShaderSun, shaderDaylight, shaderSunHeight } from "@/world/shaderTime";

describe("material compiler", () => {
  it("keeps a glowing decoration separate from sunlit copies of its material", () => {
    const graph = starterGraph("emissive-lamp");
    const outdoors = compileMaterial(graph);
    const cave = compileMaterial(graph, { covered: true });
    expect(outdoors.lights).toBe(true);
    expect(cave.lights).toBe(false);
    expect(cave.emissiveNode).toBeTruthy();
    releaseMaterial(cave);
    releaseMaterial(outdoors);
  });

  it("compiles every starter without error and caches by graph", () => {
    for (const name of Object.keys(STARTERS)) {
      const g = starterGraph(name);
      const a = compileMaterial(g, { hasUv: true, hasColor: true });
      const b = compileMaterial(starterGraph(name), { hasUv: true, hasColor: true });
      expect(a).toBe(b);
      expect(a.colorNode ?? a.emissiveNode).toBeTruthy();
      releaseMaterial(a);
      releaseMaterial(b);
    }
  });

  it("has a compiler rule for every node in the catalogue", () => {
    const sample = { float: 0.5, vec2: [0.5, 0.5], vec3: [0.5, 0.5, 0.5], any: [0.5, 0.5, 0.5] } as const;
    for (const [op, spec] of Object.entries(NODES)) {
      const node: GraphNode = { op, in: Object.fromEntries(Object.entries(spec.inputs).map(([k, t]) => [k, sample[t] as Ref])) };
      if (op === "colorRamp") node.stops = [{ at: 0, color: [0, 0, 0] }];
      const graph: MaterialGraph = { nodes: { n: node, s: { op: "split", in: { x: "n" } } }, out: { roughness: "s" } };
      expect(() => releaseMaterial(compileMaterial(graph, { hasUv: true })), op).not.toThrow();
    }
  });

  it("compiles the palm fixture's slots", () => {
    for (const g of Object.values(palmSlots())) releaseMaterial(compileMaterial(g));
  });

  it("reads daylight and the sun from one shared uniform each, set from the sun's height", () => {
    const g = starterGraph("emissive-lamp", { followDaylight: 1 });
    releaseMaterial(compileMaterial(g));
    releaseMaterial(compileMaterial(starterGraph("lit-windows"), { hasUv: true }));
    setShaderSun(0.95);
    expect(shaderDaylight.value).toBe(1);
    expect(shaderSunHeight.value).toBe(0.95);
    setShaderSun(-0.95);
    expect(shaderDaylight.value).toBe(0);
    setShaderSun(-0.01);
    expect(shaderDaylight.value).toBeGreaterThan(0.4);
    expect(shaderDaylight.value).toBeLessThan(0.6);
    expect(daylightFromSun(0.12)).toBe(1);
    expect(daylightFromSun(-0.14)).toBe(0);
  });

  it("refuses a graph that does not validate, and never runs graph text", () => {
    expect(() => compileMaterial({ nodes: { x: { op: "eval", code: "alert(1)" } }, out: { baseColor: "x" } })).toThrow(/refused/);
  });

  it("hashes graphs independent of key order", () => {
    expect(graphHash({ nodes: {}, out: { roughness: 0.5, metalness: 0 } })).toBe(graphHash({ out: { metalness: 0, roughness: 0.5 }, nodes: {} }));
  });
});
