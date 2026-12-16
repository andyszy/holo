// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Mesh, PerspectiveCamera, Sprite } from "three";
import { ObjectsLayer } from "@/world/objects/ObjectsLayer";

import { type GraphNode, type MaterialGraph, NODES, type Ref, STARTERS, starterGraph } from "@/hooks/materials";
import { compileMaterial, graphHash, releaseMaterial } from "@/world/objects/compile";
import { palmSlots } from "@/world/objects/source";
import { daylightFromSun } from "@/world/clock";
import { setShaderSun, shaderDaylight, shaderSunHeight } from "@/world/shaderTime";

describe("material compiler", () => {
  it("adds a depth-tested halo and floor spill only for steady cave emission", async () => {
    const layer = new ObjectsLayer(() => 8, { caveFloor: p => p.x < 1 ? 0.5 : undefined });
    const graph: MaterialGraph = {
      nodes: {
        tint: { op: "vertexColor" }, edge: { op: "fresnel", power: 2 },
        glow: { op: "multiply", in: { a: "tint", b: 2 } },
        sum: { op: "add", in: { a: "glow", b: "edge" } },
      },
      out: { emissive: "sum" },
    };
    const mesh = {
      positions: new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]),
      normals: new Float32Array(9), colors: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      uvs: null, indices: new Uint32Array([0, 1, 2]), groups: [{ slot: "glass", start: 0, count: 3 }],
    };
    layer.setObjects([
      { id: "inside", position: [0, 3, 0], mesh, slots: { glass: graph } },
      { id: "outside", position: [3, 9, 0], mesh, slots: { glass: graph } },
      { id: "night", position: [-3, 3, 0], mesh, slots: { glass: starterGraph("emissive-lamp", { followDaylight: 1 }) } },
    ]);
    await layer.whenLoaded();
    layer.update(10, new PerspectiveCamera());
    layer.group.updateMatrixWorld();
    const effects = layer.group.children.flatMap(g => g.children).filter(o => o instanceof Sprite ||
      (o instanceof Mesh && o.geometry.type === "PlaneGeometry"));
    expect(effects).toHaveLength(2);
    for (const o of effects) {
      if (!(o instanceof Sprite || o instanceof Mesh)) throw Error("missing glow");
      expect(o.material.color.toArray()).toEqual([0, 0, 1]);
      expect(o.material.depthTest).toBe(true);
      expect(o.material.depthWrite).toBe(false);
      expect(o.matrixWorld.elements[13]).toBeCloseTo(o instanceof Sprite ? 3.5 : 0.505);
    }
    expect(layer.pickTargets().every(t => t.meshes.length === 1)).toBe(true);
    layer.setObjects([]);
    expect(layer.group.children).toHaveLength(0);
    layer.dispose();
  });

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
