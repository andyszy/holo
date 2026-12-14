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

export function meshStats(mesh: MeshData): MeshStats {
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
  if (p.length === 0) {
    min.fill(0);
    max.fill(0);
  }
  return {
    vertices: p.length / 3,
    triangles: mesh.indices.length / 3,
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    slots: mesh.groups.map((g) => ({ slot: g.slot, triangles: g.count / 3 })),
  };
}
