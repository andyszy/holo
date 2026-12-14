/**
 * The mechanical review: loose pieces found by welding and touching boxes, and
 * the plain sentences of advice returned with every build check.
 */
import { describe, expect, it, test } from "vitest";

import type { MeshData } from "../src/hooks/mesh";
import type { Vec3 } from "../src/hooks/plan";
import { loosePieces, reviewObject, standLink } from "../src/hooks/review";

/** Axis-aligned boxes as one mesh, each box its own 8 vertices and 12 triangles. */
function boxes(list: { min: Vec3; max: Vec3 }[]): MeshData {
  const positions: number[] = [];
  const indices: number[] = [];
  const faces = [
    [0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4],
    [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5],
  ];
  for (const { min, max } of list) {
    const o = positions.length / 3;
    for (let k = 0; k < 8; k++) positions.push(k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]);
    for (const f of faces) indices.push(o + f[0]!, o + f[1]!, o + f[2]!);
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(positions.length),
    uvs: null,
    colors: null,
    indices: new Uint32Array(indices),
    groups: [{ slot: "a", start: 0, count: indices.length }],
  };
}

const flat = () => 0;
const base = { renderedTriangles: 5000, slots: 3, sand: false, groundAt: flat, bodyHeight: 1.75 };

describe("loosePieces", () => {
  it("finds a small box floating apart from two touching boxes", () => {
    const r = loosePieces(
      boxes([
        { min: [0, 0, 0], max: [1, 1, 1] },
        { min: [1, 0, 0], max: [2, 1, 1] },
        { min: [0.5, 3, 0.5], max: [0.54, 3.04, 0.54] },
      ]),
    );
    expect(r?.pieces).toBe(1);
    expect(r?.first?.across).toBeCloseTo(0.04, 5);
    expect(r?.first?.center[0]).toBeCloseTo(0.52, 5);
    expect(r?.first?.center[1]).toBeCloseTo(3.02, 5);
    expect(r?.first?.center[2]).toBeCloseTo(0.52, 5);
  });

  it("does not count a piece that rests on the base", () => {
    const r = loosePieces(boxes([{ min: [0, 0, 0], max: [1, 1, 1] }, { min: [5, 0.02, 5], max: [5.1, 0.1, 5.1] }]));
    expect(r).toEqual({ pieces: 0, first: null });
  });

  it("does not count pieces whose boxes touch (within 2 cm)", () => {
    const r = loosePieces(
      boxes([
        { min: [0, 0, 0], max: [1, 1, 1] },
        { min: [0.2, 1.03, 0.2], max: [0.3, 1.5, 0.3] },
        { min: [0.2, 1.53, 0.2], max: [0.3, 2, 0.3] },
      ]),
    );
    expect(r?.pieces).toBe(0);
  });

  it("joins triangles that share a position but not a vertex index", () => {
    // Two boxes meeting at one corner (1, 1, 1), the second a hair off: welded at 1 mm they are one piece.
    const m = boxes([{ min: [0, 0, 0], max: [1, 1, 1] }, { min: [1.0002, 1, 1], max: [2, 2, 2] }]);
    expect(loosePieces(m, { maxComponents: 1 })).toEqual({ pieces: 0, first: null });
    const apart = boxes([{ min: [0, 0, 0], max: [1, 1, 1] }, { min: [1.01, 1, 1], max: [2, 2, 2] }]);
    expect(loosePieces(apart, { maxComponents: 1 })).toBeNull();
  });

  it("finds many floating pieces among thousands quickly", () => {
    const list: { min: Vec3; max: Vec3 }[] = [{ min: [0, 0, 0], max: [1, 1, 1] }];
    for (let i = 0; i < 3000; i++) {
      const x = (i % 60) * 0.2, z = Math.floor(i / 60) * 0.2;
      list.push({ min: [x, 2, z], max: [x + 0.05, 2.05, z + 0.05] });
    }
    const t = performance.now();
    const r = loosePieces(boxes(list));
    expect(performance.now() - t).toBeLessThan(500);
    expect(r?.pieces).toBe(3000);
  });

  it("counts a floating group of touching parts as one piece", () => {
    const r = loosePieces(
      boxes([
        { min: [0, 0, 0], max: [1, 1, 1] },
        { min: [5, 2, 5], max: [5.1, 2.1, 5.1] },
        { min: [5.11, 2, 5], max: [5.3, 2.1, 5.1] },
        { min: [9, 2, 9], max: [9.1, 2.1, 9.1] },
      ]),
    );
    expect(r?.pieces).toBe(2);
    expect(r?.first?.across).toBeCloseTo(0.3, 5);
    expect(r?.first?.center[0]).toBeCloseTo(5.15, 5);
  });

  it("skips a mesh of more pieces than the cap", () => {
    const list = Array.from({ length: 10 }, (_, i) => ({ min: [i * 2, 1, 0] as Vec3, max: [i * 2 + 1, 2, 1] as Vec3 }));
    expect(loosePieces(boxes(list), { maxComponents: 5 })).toBeNull();
    expect(loosePieces(boxes(list), { maxComponents: 10 })).not.toBeNull();
  });
});

describe("reviewObject", () => {
  const tree = { min: [0, 0, 0] as Vec3, max: [6, 6, 5.9] as Vec3 };

  it("puts the scale first", () => {
    const notes = reviewObject({ ...base, bounds: tree });
    expect(notes[0]).toBe("6.0 m tall, 6.0 m by 5.9 m on the ground (x by z). A person in Holo is 1.75 m tall.");
    expect(notes).toHaveLength(1);
    expect(reviewObject({ ...base, bounds: { min: [0, 0, 0], max: [0.3, 0.45, 0.2] } })[0]).toBe(
      "0.45 m tall, 0.30 m by 0.20 m on the ground (x by z). A person in Holo is 1.75 m tall.",
    );
  });

  it("names loose pieces, singular and plural", () => {
    const one = reviewObject({ ...base, bounds: tree, loose: { pieces: 1, first: { across: 0.04, center: [0.2, 3.1, -0.4] } } });
    expect(one[1]).toBe("1 piece touches nothing else and hangs in the air; it is 0.04 m across near [0.2, 3.1, -0.4] (mesh coordinates).");
    const many = reviewObject({ ...base, bounds: tree, loose: { pieces: 3, first: { across: 0.04, center: [0.2, 3.1, -0.4] } } });
    expect(many[1]).toBe("3 pieces touch nothing else and hang in the air; the first is 0.04 m across near [0.2, 3.1, -0.4] (mesh coordinates).");
    expect(reviewObject({ ...base, bounds: tree, loose: { pieces: 0, first: null } })).toHaveLength(1);
    expect(reviewObject({ ...base, bounds: tree, loose: null })).toHaveLength(1);
  });

  it("says how far a thing hangs above the ground, except on sand", () => {
    const high = { min: [0, 0.42, 0] as Vec3, max: [6, 6, 5.9] as Vec3 };
    const sloped = (x: number) => x * 0.01; // 0 to 0.06 m under it: the smallest gap is 0.36
    const notes = reviewObject({ ...base, bounds: high, groundAt: sloped });
    expect(notes).toContain("Its lowest point is 0.36 m above the ground everywhere under it: lower y so it stands on the ground.");
    expect(reviewObject({ ...base, bounds: high, sand: true }).some((s) => s.startsWith("Its lowest point"))).toBe(false);
    // Touching the ground at any one sample is standing.
    const partly = reviewObject({ ...base, bounds: high, groundAt: (x) => (x > 5 ? 0.42 : 0) });
    expect(partly.some((s) => s.startsWith("Its lowest point"))).toBe(false);
    expect(reviewObject({ ...base, bounds: { min: [0, 0.04, 0], max: [1, 1, 1] } }).some((s) => s.startsWith("Its lowest point"))).toBe(false);
    // A crown resting on its trunk, another object of the same plan, is not hanging.
    const trunk = { min: [2, 0, 2] as Vec3, max: [4, 0.43, 4] as Vec3 };
    expect(reviewObject({ ...base, bounds: high, others: [trunk] }).some((s) => s.startsWith("Its lowest point"))).toBe(false);
    const far = { min: [20, 0, 20] as Vec3, max: [21, 3, 21] as Vec3 };
    expect(reviewObject({ ...base, bounds: high, others: [far] }).some((s) => s.startsWith("Its lowest point"))).toBe(true);
  });

  it("warns about too few triangles for the size", () => {
    const coarse = (renderedTriangles: number, size: number) =>
      reviewObject({ ...base, renderedTriangles, bounds: { min: [0, 0, 0], max: [size, size, size] } }).some((s) => s.startsWith("Only"));
    expect(coarse(200, 0.6)).toBe(true);
    expect(coarse(200, 0.4)).toBe(false);
    expect(coarse(400, 0.6)).toBe(false);
    expect(coarse(1500, 3.5)).toBe(true);
    expect(coarse(2500, 3.5)).toBe(false);
    expect(reviewObject({ ...base, renderedTriangles: 1500, bounds: { min: [0, 0, 0], max: [4, 4, 4] } })).toContain(
      "Only 1,500 triangles at this size: any curves will show flat facets.",
    );
  });

  it("asks for more than one material on a large thing", () => {
    const one = "It uses one material for everything: real things of this size are made of several (wood and iron, bark and leaf), each its own slot.";
    expect(reviewObject({ ...base, slots: 1, bounds: tree })).toContain(one);
    expect(reviewObject({ ...base, slots: 2, bounds: tree })).not.toContain(one);
    expect(reviewObject({ ...base, slots: 1, sand: true, bounds: tree })).not.toContain(one);
    expect(reviewObject({ ...base, slots: 1, instances: 600, bounds: tree })).not.toContain(one);
    expect(reviewObject({ ...base, slots: 1, bounds: { min: [0, 0, 0], max: [0.9, 0.9, 0.9] } })).not.toContain(one);
  });

  it("keeps its sentences in order", () => {
    const notes = reviewObject({
      ...base,
      slots: 1,
      renderedTriangles: 100,
      bounds: { min: [0, 1, 0], max: [4, 5, 4] },
      loose: { pieces: 2, first: { across: 0.1, center: [0, 0, 0] } },
    });
    expect(notes.map((s) => s.split(" ")[0])).toEqual(["4.0", "2", "Its", "Only", "It"]);
  });
});

describe("standLink: where the visit link stands a person", () => {
  test("stands 4.5 m beyond the edge, on the side the object faces when the ground is level", () => {
    const flat = () => 2;
    const r = standLink({ min: [-1, 2, -1], max: [1, 4, 1] }, [0, 0, 0], flat);
    expect(r.stand[0]).toBeCloseTo(0);
    expect(r.stand[1]).toBeCloseTo(5.5);
    expect(r.path).toBe("/?start=0,5.5,0,0");
  });

  test("turned a quarter turn, +z faces +x", () => {
    const r = standLink({ min: [-1, 2, -1], max: [1, 4, 1] }, [0, Math.PI / 2, 0], () => 2);
    expect(r.stand[0]).toBeCloseTo(5.5);
    expect(r.stand[1]).toBeCloseTo(0);
  });

  test("never in the sea when dry ground is near, and on ground close to the base", () => {
    const shore = (x: number) => (x < 3 ? 2 : -1);
    const r = standLink({ min: [-1, 2, -1], max: [1, 4, 1] }, [0, Math.PI / 2, 0], shore);
    expect(r.stand[0]).toBeLessThan(3);
  });
});
