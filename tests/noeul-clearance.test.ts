// @vitest-environment node
import { Box3, InstancedMesh, Matrix4, Mesh, Scene, Triangle, Vector3 } from "three";
import { expect, test, vi } from "vitest";
import { LAW } from "../convex/law";
import { CELL } from "../src/hooks/caves";
import { TERRAIN_HALF_SIZE, TERRAIN_SEED } from "../src/hooks/terrain";
import { mount } from "../src/world/hanok/village";
import { Island } from "../src/world/island";
import { Ground } from "../src/world/scatter";
import existing from "./noeul-existing.json";
import standing from "./noeul-standing.json";

// 59e2bf2, public snapshot 2026-12-18 UTC. Retire cleared hits; refreshing the
// envelopes must never silently approve a new build, revision or instance.
const baseline = new Map(Object.entries(existing));

function nativeParts(scene: Scene) {
  const parts: { mesh: Mesh; matrix: Matrix4; box: Box3 }[] = [];
  scene.traverse(mesh => {
    if (!(mesh instanceof Mesh)) return;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const copies = mesh instanceof InstancedMesh ? mesh.count : 1;
    for (let i = 0; i < copies; i++) {
      const matrix = new Matrix4();
      if (mesh instanceof InstancedMesh) {
        mesh.getMatrixAt(i, matrix);
        matrix.premultiply(mesh.matrixWorld);
      } else matrix.copy(mesh.matrixWorld);
      parts.push({ mesh, matrix, box: geometry.boundingBox!.clone().applyMatrix4(matrix) });
    }
  });
  return parts;
}

function touches(parts: ReturnType<typeof nativeParts>, bounds: Box3) {
  // The combined box around all six roofs would flag empty streets as occupied.
  const triangle = new Triangle();
  return parts.some(({ mesh, matrix, box }) => {
    if (!box.intersectsBox(bounds)) return false;
    const geometry = mesh.geometry;
    const index = geometry.index;
    const count = index?.count ?? geometry.attributes.position!.count;
    for (let j = 0; j < count; j += 3) {
      mesh.getVertexPosition(index ? index.getX(j) : j, triangle.a).applyMatrix4(matrix);
      mesh.getVertexPosition(index ? index.getX(j + 1) : j + 1, triangle.b).applyMatrix4(matrix);
      mesh.getVertexPosition(index ? index.getX(j + 2) : j + 2, triangle.c).applyMatrix4(matrix);
      if (bounds.intersectsTriangle(triangle)) return true;
    }
    return false;
  });
}

test("Noeul introduces no new conflicts with standing public builds", { timeout: 30000 }, () => {
  const paint = new Proxy({}, { get: () => () => {} });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => paint }) });
  const scene = new Scene();
  const island = new Island(TERRAIN_SEED, 2 * TERRAIN_HALF_SIZE / CELL);
  const ground = new Ground(island.mesh.geometry);
  const village = mount(scene, (x, z) => ground.sample(x, z));
  try {
    scene.updateMatrixWorld();
    const parts = nativeParts(scene);
    const region = new Box3().setFromObject(scene);
    const conflicts = [];
    const strict = process.env.HOLO_STRICT_CLEARANCE;
    expect(standing.length).toBeGreaterThan(0);
    if (strict && strict !== "1") expect(standing.map(row => row.id), "Unknown clearance target").toContain(strict);
    for (const row of standing) {
      const known = baseline.get(`${row.id}:${row.revision}`) ?? [];
      const hits: number[] = [];
      for (const [i, coords] of row.boxes.entries()) {
        const box = new Box3(new Vector3().fromArray(coords), new Vector3().fromArray(coords, 3));
        box.min.divideScalar(1000);
        box.max.divideScalar(1000);
        if (!region.intersectsBox(box)) continue;
        const center = box.getCenter(new Vector3());
        const floor = village.height(center.x, center.z) ?? ground.sample(center.x, center.z);
        const blocked = village.blocked(center.x, center.z) &&
          box.min.y <= floor + LAW.natural.movement.bodyHeightMeters && box.max.y >= floor;
        if (blocked || touches(parts, box)) hits.push(i);
      }
      const legacy = hits.filter(i => known.includes(i));
      if (legacy.length) console.warn(`Existing Noeul overlap: ${row.name} (${legacy.length}/${row.boxes.length} copies)`);
      const review = strict === "1" || strict === row.id ? hits : hits.filter(i => !known.includes(i));
      if (review.length) conflicts.push(`${row.name} (${row.id}) copies: ${review.join(",")}`);
    }
    expect(conflicts, "Review native geometry and walker blockers against public envelopes").toEqual([]);
  } finally {
    village.dispose();
    island.dispose();
    vi.unstubAllGlobals();
  }
});
