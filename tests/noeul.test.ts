// @vitest-environment node
import { Box3, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Scene, Vector3 } from "three";
import { expect, test, vi } from "vitest";
import { LAW } from "../convex/law";
import { CELL, key, tiles } from "../src/hooks/caves";
import { groundHeight, TERRAIN_HALF_SIZE, TERRAIN_SEED } from "../src/hooks/terrain";
import { mount } from "../src/world/hanok/village";
import { Island } from "../src/world/island";
import { Ground } from "../src/world/scatter";
import { Walker } from "../src/world/walker";

test.each(["analytic", "cave grid"])("Noeul clears protected sites and connects the streets past the dogs (%s)", terrain => {
  // Only the leaf cutouts and painted name board need a canvas.
  const paint = new Proxy({}, { get: () => () => {} });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => paint }) });
  const scene = new Scene();
  const island = terrain === "cave grid" ? new Island(TERRAIN_SEED, 2 * TERRAIN_HALF_SIZE / CELL) : undefined;
  const grid = island && new Ground(island.mesh.geometry);
  const sample = grid ? (x: number, z: number) => grid.sample(x, z) : groundHeight;
  const village = mount(scene, sample);
  try {
    scene.updateMatrixWorld();
    const tree = LAW.civil.protected.find(p => p.id === "monkeypod")!;
    const trunk = new Vector3(tree.center[0], 0, tree.center[1]);
    // Tideframe's public GLB footprint in world metres, rounded outwards.
    const tideframe = new Box3(new Vector3(46.428, 0, 11.564), new Vector3(48.379, 0, 13.546));
    const approach = tideframe.clone().expandByScalar(.4);
    let overlapsTideframe = false;
    const box = new Box3(), matrix = new Matrix4();
    let clearance = Infinity, north = Infinity;
    function check() {
      box.min.y = box.max.y = 0;
      if (box.intersectsBox(approach)) overlapsTideframe = true;
      clearance = Math.min(clearance, box.distanceToPoint(trunk));
      north = Math.min(north, box.min.z);
    }
    scene.traverse(mesh => {
      if (!(mesh instanceof Mesh)) return;
      const geometry = mesh.geometry;
      geometry.computeBoundingBox();
      if (mesh instanceof InstancedMesh) {
        expect(mesh.count).toBeLessThanOrEqual(mesh.instanceMatrix.count);
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          box.copy(geometry.boundingBox!).applyMatrix4(matrix.premultiply(mesh.matrixWorld));
          check();
        }
      } else {
        // The roof faces of all six houses share a single geometry.
        const points = geometry.attributes.position;
        const point = new Vector3();
        for (let i = 0; i < points.count; i += 3) {
          box.makeEmpty();
          for (let j = i; j < Math.min(i + 3, points.count); j++)
            box.expandByPoint(point.fromBufferAttribute(points, j).applyMatrix4(mesh.matrixWorld));
          check();
        }
      }
    });
    expect(clearance).toBeGreaterThan(tree.keepClearMeters);
    expect(north).toBeGreaterThan(-5.25);
    expect(overlapsTideframe).toBe(false);
    for (const x of [tideframe.min.x, tideframe.max.x]) {
      for (const z of [tideframe.min.z, tideframe.max.z]) expect(village.blocked(x, z)).toBe(false);
    }
    expect(village.blocked(52, 15.4)).toBe(true);
    const floor = (x: number, z: number) => village.height(x, z) ?? sample(x, z);
    const cave = tiles({ mouth: [17, -3], floor: -2, height: 2.5, cells: [[17, -10]] });
    const passages = new Map(cave.map(tile => [key(tile.i, tile.j), tile]));
    const walker = new Walker(new PerspectiveCamera(), LAW.natural.movement, floor, passages);
    walker.blocked = village.blocked;
    walker.standAt(39, 13, 47, 13);
    for (const push of [1, -1]) {
      walker.setPad(push, 0);
      for (let i = 0; i < 84; i++) walker.update(1 / 60);
      expect(walker.feet.x).toBeCloseTo(push > 0 ? 46 : 39);
    }
    walker.standAt(39, 37, 39, 4);
    walker.setPad(1, 0);
    for (let i = 0; i < 480; i++) walker.update(1 / 60);
    expect(walker.feet.z).toBeGreaterThan(0);
    expect(walker.feet.z).toBeLessThan(2);
    walker.setPad(-1, 0);
    for (let i = 0; i < 480; i++) walker.update(1 / 60);
    expect(walker.feet.z).toBeGreaterThan(36);
    for (const z of [5, 13]) {
      for (const direction of [-1, 1]) {
        for (const [speed, frames] of [[1, 48], [.75, 200]] as const) {
          walker.standAt(39, z, 39 + direction, z);
          for (const push of [speed, -speed]) {
            walker.setPad(push, 0);
            for (let i = 0; i < frames; i++) {
              walker.update(1 / 60);
              expect(walker.grounded).toBe(true);
              expect(walker.feet.y).toBeCloseTo(village.height(walker.feet.x, z)!);
            }
            expect(walker.feet.x).toBeCloseTo(push > 0 ? 39 + direction * 4 : 39);
          }
        }
      }
    }
    expect(village.blocked(37.95, 8.85)).toBe(true);
    expect(village.blocked(39.95, 2)).toBe(true);
    expect(village.blocked(33.04, 5.06)).toBe(true);
  } finally {
    village.dispose();
    island?.dispose();
    vi.unstubAllGlobals();
  }
});
