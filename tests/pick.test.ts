/** Picking: bounds first, then triangles; nearest wins; instances are one object; nothing hit is nothing. */
import { Box3, BoxGeometry, BufferAttribute, BufferGeometry, Matrix4, Ray, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { groundBlocks, pickNearest, runsOf, RUN, visibleInscription, type PickMesh, type PickTarget } from "@/world/pick";

const IDENTITY = new Matrix4();

/** A target from meshes, with its world box worked out the way the objects layer does. */
function target(id: string, meshes: PickMesh[]): PickTarget {
  const bounds = new Box3();
  for (const m of meshes) {
    m.geometry.computeBoundingBox();
    const copies = m.instances ? m.instances.length / 16 : 1;
    for (let i = 0; i < copies; i++) {
      const world = m.matrixWorld.clone();
      if (m.instances) world.multiply(new Matrix4().fromArray(Array.from(m.instances), i * 16));
      bounds.union(m.geometry.boundingBox!.clone().applyMatrix4(world));
    }
  }
  return { id, meshes, bounds };
}

const at = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);
const towardMinusZ = (x = 0, y = 0) => new Ray(new Vector3(x, y, 10), new Vector3(0, 0, -1));

/** Two upright quads, at x in [-2, -0.5] and [0.5, 2], with a gap between: a tree's two branches. */
function fork(): BufferGeometry {
  const g = new BufferGeometry();
  const quad = (x0: number, x1: number) => [x0, -1, 0, x1, -1, 0, x1, 1, 0, x0, -1, 0, x1, 1, 0, x0, 1, 0];
  g.setAttribute("position", new BufferAttribute(new Float32Array([...quad(-2, -0.5), ...quad(0.5, 2)]), 3));
  return g;
}

describe("picking", () => {
  it("reads only the exposed plaque, not through its host, another object or an incomplete pick", () => {
    const face = { id: "bridge", distance: 9, text: "Moon Bridge · Inspired by West Lake First Snow by @evanpunk2077" };
    const panel = { geometry: new BoxGeometry(2, 2, 2), matrixWorld: IDENTITY };
    const rail = { geometry: new BoxGeometry(1, 1, 1), matrixWorld: at(0, 0, 2) };
    const bridge = target(face.id, [panel]);
    const ray = towardMinusZ();
    const direct = pickNearest(ray, [bridge]);
    expect(visibleInscription(face, direct)).toBe(face.text);
    expect(visibleInscription(face, { ...direct, exhausted: true })).toBeUndefined();
    expect(visibleInscription(face, pickNearest(ray, [target(face.id, [panel, rail])]))).toBeUndefined();
    expect(visibleInscription(face, pickNearest(ray, [bridge, target("wall", [rail])]))).toBeUndefined();
  });

  it("hits a box and reports how far", () => {
    const result = pickNearest(towardMinusZ(), [target("box", [{ geometry: new BoxGeometry(2, 2, 2), matrixWorld: IDENTITY }])]);
    expect(result.hit?.id).toBe("box");
    expect(result.hit?.distance).toBeCloseTo(9, 5);
  });

  it("passes through the gap between branches, though the ray is inside the bounds", () => {
    const tree = target("tree", [{ geometry: fork(), matrixWorld: IDENTITY }]);
    expect(tree.bounds.containsPoint(new Vector3(0, 0, 0))).toBe(true);
    expect(pickNearest(towardMinusZ(0, 0), [tree]).hit).toBeNull();
    expect(pickNearest(towardMinusZ(1, 0), [tree]).hit?.id).toBe("tree");
  });

  it("through the gap, picks what stands behind", () => {
    const tree = target("tree", [{ geometry: fork(), matrixWorld: IDENTITY }]);
    const rock = target("rock", [{ geometry: new BoxGeometry(1, 1, 1), matrixWorld: at(0, 0, -5) }]);
    expect(pickNearest(towardMinusZ(0, 0), [tree, rock]).hit?.id).toBe("rock");
  });

  it("the nearest wins, whatever order the objects come in", () => {
    const near = target("near", [{ geometry: new BoxGeometry(1, 1, 1), matrixWorld: at(0, 0, 2) }]);
    const far = target("far", [{ geometry: new BoxGeometry(4, 4, 4), matrixWorld: at(0, 0, -6) }]);
    expect(pickNearest(towardMinusZ(), [far, near]).hit?.id).toBe("near");
    expect(pickNearest(towardMinusZ(), [near, far]).hit?.id).toBe("near");
    expect(pickNearest(towardMinusZ(), [far, near]).hit?.distance).toBeCloseTo(7.5, 5);
  });

  it("an instanced object is one object, hit through any copy", () => {
    const copies = new Float32Array(32);
    at(-5, 0, 0).toArray(copies, 0);
    at(5, 0, 0).toArray(copies, 16);
    const grove = target("grove", [{ geometry: new BoxGeometry(1, 1, 1), matrixWorld: at(0, 0, -3), instances: copies }]);
    expect(pickNearest(towardMinusZ(5, 0), [grove]).hit).toEqual({ id: "grove", distance: expect.closeTo(12.5, 5) });
    expect(pickNearest(towardMinusZ(-5, 0), [grove]).hit?.id).toBe("grove");
    // Between the copies, inside the object's bounds, there is nothing.
    expect(pickNearest(towardMinusZ(0, 0), [grove]).hit).toBeNull();
    // An InstancedMesh drawing only its first copy hides the second.
    expect(pickNearest(towardMinusZ(5, 0), [{ ...grove, meshes: [{ ...grove.meshes[0]!, instanceCount: 1 }] }]).hit).toBeNull();
  });

  it("a scaled, turned object reports the distance in the world's metres", () => {
    const m = at(0, 0, -10).multiply(new Matrix4().makeRotationY(Math.PI / 4)).multiply(new Matrix4().makeScale(3, 3, 3));
    const hit = pickNearest(towardMinusZ(), [target("big", [{ geometry: new BoxGeometry(1, 1, 1), matrixWorld: m }])]).hit;
    // The box's corner faces the eye: half a diagonal of a 3 m square in front of its centre.
    expect(hit?.distance).toBeCloseTo(20 - 1.5 * Math.SQRT2, 4);
  });

  it("nothing hit is nothing: the sky, a ray pointing away, or beyond the far limit", () => {
    const box = target("box", [{ geometry: new BoxGeometry(2, 2, 2), matrixWorld: IDENTITY }]);
    expect(pickNearest(new Ray(new Vector3(0, 0, 10), new Vector3(0, 1, 0)), [box]).hit).toBeNull();
    expect(pickNearest(new Ray(new Vector3(0, 0, 10), new Vector3(0, 0, 1)), [box]).hit).toBeNull();
    expect(pickNearest(towardMinusZ(), [box], { far: 5 }).hit).toBeNull();
    expect(pickNearest(towardMinusZ(), []).hit).toBeNull();
  });

  it("a ray along an axis, with zero in its direction, still works", () => {
    const box = target("box", [{ geometry: new BoxGeometry(2, 2, 2), matrixWorld: IDENTITY }]);
    expect(pickNearest(new Ray(new Vector3(0, 10, 0), new Vector3(0, -1, 0)), [box]).hit?.distance).toBeCloseTo(9, 5);
  });

  it("splits a mesh into runs once, and keeps them per geometry", () => {
    const g = new BoxGeometry(1, 1, 1, 10, 10, 10);
    const runs = runsOf(g);
    expect(runs.triangles).toBe(g.index!.count / 3);
    expect(runs.count).toBe(Math.ceil(runs.triangles / RUN));
    expect(runsOf(g)).toBe(runs);
  });
});

describe("the budget", () => {
  /** A sheet of `n` thin vertical slivers in a row along x, stored in order: like a tree's leaves. */
  function slivers(n: number): BufferGeometry {
    const p = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const x = i * 0.001;
      p.set([x, -1, 0, x + 0.0004, -1, 0, x, 1, 0], i * 9);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(p, 3));
    return g;
  }

  it("a ray through a big mesh tests only the runs it passes", () => {
    const sheet = target("sheet", [{ geometry: slivers(800_000), matrixWorld: IDENTITY }]);
    const result = pickNearest(towardMinusZ(400.0001, 0), [sheet]);
    expect(result.hit?.id).toBe("sheet");
    expect(result.triangles).toBeLessThanOrEqual(2 * RUN);
    expect(result.exhausted).toBe(false);
  });

  it("stops when the budget runs out, and says so", () => {
    // A stack of triangles along the ray, each with the ray inside its box and outside the triangle.
    const p = new Float32Array(10_000 * 9);
    for (let i = 0; i < 10_000; i++) p.set([-1, -1, -i * 0.01, 1, -1, -i * 0.01, -1, 0.5, -i * 0.01], i * 9);
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(p, 3));
    const result = pickNearest(towardMinusZ(0, 0), [target("wall", [{ geometry: g, matrixWorld: IDENTITY }])], { budget: 1000 });
    expect(result.exhausted).toBe(true);
    expect(result.triangles).toBeLessThanOrEqual(1000);
  });
});

describe("the ground in the way", () => {
  const ray = new Ray(new Vector3(0, 2, 0), new Vector3(1, 0, 0));
  it("a hill between the eye and the hit hides it", () => {
    expect(groundBlocks(ray, 50, (x) => (x > 20 && x < 30 ? 5 : 0))).toBe(true);
  });
  it("flat ground below the ray does not", () => {
    expect(groundBlocks(ray, 50, () => 0)).toBe(false);
  });
  it("the ground at the foot of what was hit does not", () => {
    expect(groundBlocks(ray, 50, (x) => (x > 49.7 ? 3 : 0))).toBe(false);
  });
});
