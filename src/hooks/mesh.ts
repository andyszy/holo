/**
 * The checked mesh every recipe language produces: "recipe in, checked mesh
 * out". Y-up, metres, triangles. Shared by the server (which builds and
 * checks it) and the browser (which draws the GLB made from it).
 */

/** One material slot: a run of triangles (indices start..start+count) drawn with one material. */
export interface MeshGroup {
  /** Slot name, e.g. "bark". `object.place` maps each slot to a material id. */
  slot: string;
  /** First index (into `indices`) of this group. A multiple of 3. */
  start: number;
  /** Number of indices in this group. A multiple of 3. */
  count: number;
}

export interface MeshData {
  /** x, y, z per vertex. Y is up, units are metres. */
  positions: Float32Array;
  /** Unit normal per vertex (x, y, z). */
  normals: Float32Array;
  /** u, v per vertex, or null. */
  uvs: Float32Array | null;
  /** Linear r, g, b per vertex in 0..1, or null. */
  colors: Float32Array | null;
  /** Three indices per triangle. */
  indices: Uint32Array;
  /** Material slots, covering `indices` in order without gaps. */
  groups: MeshGroup[];
}

export interface MeshStats {
  vertices: number;
  triangles: number;
  /** Axis-aligned bounds, Y-up metres, in the mesh's own space. */
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  slots: { slot: string; triangles: number }[];
}

/**
 * The one check every recipe language's mesh passes before anything measures
 * it: finite numbers, matching array lengths, indices that point at real
 * vertices, groups that cover every triangle, and some size. Returns a plain
 * sentence for the agent, or null when the mesh is sound.
 */
export function meshProblem(mesh: MeshData): string | null {
  const p = mesh.positions;
  const n = p.length / 3;
  if (!Number.isInteger(n)) return "The mesh's positions are not whole x, y, z triples.";
  if (mesh.indices.length === 0 || n === 0) return "The mesh has no triangles.";
  if (mesh.indices.length % 3 !== 0) return "The mesh's indices are not whole triangles.";
  if (mesh.normals.length !== p.length) return "The mesh has a different number of normals and positions.";
  if (mesh.uvs && mesh.uvs.length !== n * 2) return "The mesh has a different number of uvs and positions.";
  if (mesh.colors && mesh.colors.length !== n * 3) return "The mesh has a different number of colours and positions.";
  const finite = (a: Float32Array | null) => {
    if (!a) return true;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
    return true;
  };
  if (!finite(p)) return "The mesh has a vertex position that is not a finite number (too large, or a division by zero); keep every coordinate a finite number of metres.";
  if (!finite(mesh.normals) || !finite(mesh.uvs) || !finite(mesh.colors)) return "The mesh has a normal, uv or colour that is not a finite number.";
  for (let i = 0; i < mesh.indices.length; i++) if (!(mesh.indices[i]! < n)) return "The mesh has a triangle that points at a vertex that does not exist.";
  let next = 0;
  for (const g of mesh.groups) {
    if (g.start !== next || !(g.count > 0) || g.count % 3 !== 0) return "The mesh's material slots do not cover its triangles in order.";
    next += g.count;
  }
  if (next !== mesh.indices.length) return "The mesh's material slots do not cover every triangle.";
  let area = 0;
  for (let t = 0; t < mesh.indices.length && area === 0; t += 3) {
    const a = mesh.indices[t]! * 3, b = mesh.indices[t + 1]! * 3, c = mesh.indices[t + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const cross = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (Number.isFinite(cross)) area += cross;
  }
  if (!(area > 0)) return "Every triangle of the mesh has no area; give the shape some size.";
  return null;
}

/** Measure a mesh. Throws with a plain sentence if the mesh is not sound (see meshProblem). */
export function meshStats(mesh: MeshData): MeshStats {
  const problem = meshProblem(mesh);
  if (problem) throw new Error(problem);
  const p = mesh.positions;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const value = p[i + k] as number;
      if (value < min[k]!) min[k] = value;
      if (value > max[k]!) max[k] = value;
    }
  }
  if (![...min, ...max].every(Number.isFinite)) throw new Error("The mesh's bounds are not finite numbers.");
  return {
    vertices: p.length / 3,
    triangles: mesh.indices.length / 3,
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    slots: mesh.groups.map((g) => ({ slot: g.slot, triangles: g.count / 3 })),
  };
}
