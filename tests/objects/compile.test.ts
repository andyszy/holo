// @vitest-environment node
import { describe, expect, it } from "vitest";

import { STARTERS, starterGraph } from "@/hooks/materials";
import { compileMaterial, graphHash, releaseMaterial } from "@/world/objects/compile";
import { palmSlots } from "@/world/objects/source";

describe("material compiler", () => {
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

  it("compiles the palm fixture's slots", () => {
    for (const g of Object.values(palmSlots())) releaseMaterial(compileMaterial(g));
  });

  it("refuses a graph that does not validate, and never runs graph text", () => {
    expect(() => compileMaterial({ nodes: { x: { op: "eval", code: "alert(1)" } }, out: { baseColor: "x" } })).toThrow(/refused/);
  });

  it("hashes graphs independent of key order", () => {
    expect(graphHash({ nodes: {}, out: { roughness: 0.5, metalness: 0 } })).toBe(graphHash({ out: { metalness: 0, roughness: 0.5 }, nodes: {} }));
  });
});
