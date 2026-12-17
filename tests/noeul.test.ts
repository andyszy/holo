// @vitest-environment node
import { Box3, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Scene, Vector3 } from "three";
import { expect, test, vi } from "vitest";
import { LAW } from "../convex/law";
import { key, tiles } from "../src/hooks/caves";
import { groundHeight } from "../src/hooks/terrain";
import { mount } from "../src/world/hanok/village";
import { Walker } from "../src/world/walker";

test("Noeul clears the protected tree and the east cave, with an open lane past the dogs", () => {
  // Only the leaf cutouts and painted name board need a canvas.
  const paint = new Proxy({}, { get: () => () => {} });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => paint }) });
  const scene = new Scene();
  const village = mount(scene, groundHeight);
  try {
    scene.updateMatrixWorld();
    const tree = LAW.civil.protected.find(p => p.id === "monkeypod")!;
    const trunk = new Vector3(tree.center[0], 0, tree.center[1]);
    const box = new Box3(), matrix = new Matrix4();
    let clearance = Infinity, north = Infinity;
    function check() {
      box.min.y = box.max.y = 0;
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
    const floor = (x: number, z: number) => village.height(x, z) ?? groundHeight(x, z);
    const cave = tiles({ mouth: [17, -3], floor: -2, height: 2.5, cells: [[17, -10]] });
    const passages = new Map(cave.map(tile => [key(tile.i, tile.j), tile]));
    const walker = new Walker(new PerspectiveCamera(), LAW.natural.movement, floor, passages);
    walker.blocked = village.blocked;
    walker.standAt(39, 37, 39, 4);
    walker.setPad(1, 0);
    for (let i = 0; i < 480; i++) walker.update(1 / 60);
    expect(walker.feet.z).toBeGreaterThan(0);
    expect(walker.feet.z).toBeLessThan(2);
    expect(village.blocked(37.95, 8.85)).toBe(true);
    expect(village.blocked(39.95, 2)).toBe(true);
    expect(village.blocked(33.04, 5.06)).toBe(true);
  } finally {
    village.dispose();
    vi.unstubAllGlobals();
  }
});
