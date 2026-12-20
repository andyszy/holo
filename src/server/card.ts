/**
 * A share card's picture of a thing (convex/share.ts): its mesh with every
 * repeat (`instances`) put in place, so a hedge of 200 leaves is drawn as the
 * hedge and not as one leaf. Server only.
 */
import type { MeshData } from "../hooks/mesh";

/** A repeat of the mesh, as `object.place` takes it (LAWS/natural/building.md). */
interface Copy {
  position?: unknown;
  rotation?: unknown;
  scale?: unknown;
}

const vec = (x: unknown, fill: number): [number, number, number] =>
  Array.isArray(x) && x.length === 3 && x.every((n) => typeof n === "number" && Number.isFinite(n)) ? (x as [number, number, number]) : [fill, fill, fill];

/** The 3x3 rotation for radians about X, then Y, then Z (the order `object.place` applies them): Rz * Ry * Rx, row-major. */
export function rotationXYZ([rx, ry, rz]: [number, number, number]): number[] {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
}

/** The mesh with every copy in place, each slot's triangles together, or the mesh as it is when there are none. */
export function withCopies(mesh: MeshData, copies: readonly Copy[]): MeshData {
  if (copies.length === 0) return mesh;
  // Leave room for GLB encoding, the renderer and the plan already in memory.
  const bytes = mesh.positions.byteLength + mesh.normals.byteLength + mesh.indices.byteLength + (mesh.uvs?.byteLength ?? 0) + (mesh.colors?.byteLength ?? 0);
  if (bytes * copies.length > 16 * 1024 * 1024) throw new RangeError("Share picture exceeds the repeat buffer budget");
  const n = mesh.positions.length / 3;
  const positions = new Float32Array(mesh.positions.length * copies.length);
  const normals = new Float32Array(mesh.normals.length * copies.length);
  const uvs = mesh.uvs ? new Float32Array(mesh.uvs.length * copies.length) : null;
  const colors = mesh.colors ? new Float32Array(mesh.colors.length * copies.length) : null;
  copies.forEach((copy, c) => {
    const r = rotationXYZ(vec(copy.rotation, 0));
    const s = typeof copy.scale === "number" && Number.isFinite(copy.scale) && copy.scale > 0 ? copy.scale : 1;
    const t = vec(copy.position, 0);
    for (let v = 0; v < n; v++) {
      const i = 3 * v;
      const o = 3 * (c * n + v);
      const [x, y, z] = [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!];
      const [nx, ny, nz] = [mesh.normals[i] ?? 0, mesh.normals[i + 1] ?? 0, mesh.normals[i + 2] ?? 0];
      for (let k = 0; k < 3; k++) {
        positions[o + k] = s * (r[3 * k]! * x + r[3 * k + 1]! * y + r[3 * k + 2]! * z) + t[k]!;
        normals[o + k] = r[3 * k]! * nx + r[3 * k + 1]! * ny + r[3 * k + 2]! * nz;
      }
    }
    uvs?.set(mesh.uvs!, c * mesh.uvs!.length);
    colors?.set(mesh.colors!, c * mesh.colors!.length);
  });
  // Each slot's triangles from every copy in a row, so the slots stay as many as the mesh has.
  const indices = new Uint32Array(mesh.indices.length * copies.length);
  const groups: MeshData["groups"] = [];
  let at = 0;
  for (const g of mesh.groups) {
    const start = at;
    for (let c = 0; c < copies.length; c++) {
      for (let k = g.start; k < g.start + g.count; k++) indices[at++] = mesh.indices[k]! + c * n;
    }
    groups.push({ slot: g.slot, start, count: at - start });
  }
  return { positions, normals, uvs, colors, indices: indices.subarray(0, at), groups };
}
