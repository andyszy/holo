/**
 * A plain standing person for the check's preview pictures, so a builder sees
 * the size of what it made. In the pictures only: never stored, never in a
 * draft or the world. One grey slot, a few simple shapes, no face.
 */
import type { MeshData } from "../hooks/mesh";
import type { Vec3 } from "../hooks/plan";

/** The figure's slot name, one no recipe is likely to use. */
export const FIGURE_SLOT = "holo-scale-figure";
export const FIGURE_GREY: [number, number, number] = [0.42, 0.42, 0.44];

interface Parts {
  p: number[];
  n: number[];
  i: number[];
}

/** A closed lathe about a vertical axis at (cx, cz): profile of [radius, y] from bottom to top. */
function lathe(out: Parts, cx: number, cz: number, profile: [number, number][], segs = 16): void {
  const base = out.p.length / 3;
  for (let r = 0; r < profile.length; r++) {
    const [rad, y] = profile[r]!;
    const prev = profile[Math.max(0, r - 1)]!, next = profile[Math.min(profile.length - 1, r + 1)]!;
    // Normal from the profile's slope: (dy, -dr) in the radial plane.
    let nr = next[1] - prev[1], ny = -(next[0] - prev[0]);
    const l = Math.hypot(nr, ny) || 1;
    nr /= l;
    ny /= l;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      out.p.push(cx + rad * Math.cos(a), y, cz + rad * Math.sin(a));
      out.n.push(nr * Math.cos(a), ny, nr * Math.sin(a));
    }
  }
  const row = segs + 1;
  for (let r = 0; r < profile.length - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = base + r * row + s, b = a + 1, d = a + row, c = d + 1;
      out.i.push(a, c, b, a, d, c);
    }
  }
}

/** A tilted limb: a lathe along the segment from top to bottom (both [x, y, z]), radius r. */
function limb(out: Parts, top: Vec3, bottom: Vec3, r: number): void {
  const start = out.p.length / 3;
  const len = Math.hypot(top[0] - bottom[0], top[1] - bottom[1], top[2] - bottom[2]);
  lathe(out, 0, 0, [[0, 0], [r * 0.8, 0.01], [r, r], [r * 0.9, len - r], [r * 0.7, len - 0.01], [0, len]], 10);
  // Rotate +Y onto (top - bottom), then move to bottom.
  const d: Vec3 = [(top[0] - bottom[0]) / len, (top[1] - bottom[1]) / len, (top[2] - bottom[2]) / len];
  const axis: Vec3 = [d[2], 0, -d[0]]; // (0,1,0) x d
  const sin = Math.hypot(axis[0], axis[2]), cos = d[1];
  const k: Vec3 = sin > 1e-9 ? [axis[0] / sin, 0, axis[2] / sin] : [1, 0, 0];
  const rot = (v: Vec3): Vec3 => {
    const dot = k[0] * v[0] + k[2] * v[2];
    const cr: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
    return [v[0] * cos + cr[0] * sin + k[0] * dot * (1 - cos), v[1] * cos + cr[1] * sin, v[2] * cos + cr[2] * sin + k[2] * dot * (1 - cos)];
  };
  for (let v = start; v < out.p.length / 3; v++) {
    const p = rot([out.p[v * 3]!, out.p[v * 3 + 1]!, out.p[v * 3 + 2]!]);
    const n = rot([out.n[v * 3]!, out.n[v * 3 + 1]!, out.n[v * 3 + 2]!]);
    out.p[v * 3] = p[0] + bottom[0];
    out.p[v * 3 + 1] = p[1] + bottom[1];
    out.p[v * 3 + 2] = p[2] + bottom[2];
    out.n[v * 3] = n[0];
    out.n[v * 3 + 1] = n[1];
    out.n[v * 3 + 2] = n[2];
  }
}

/** A person `height` metres tall standing at (x, y, z), facing +z, in one slot. */
export function figureMesh(height: number, at: Vec3): MeshData {
  const out: Parts = { p: [], n: [], i: [] };
  const k = height / 1.75;
  const [x, y, z] = at;
  const P = (dx: number, dy: number, dz: number): Vec3 => [x + dx * k, y + dy * k, z + dz * k];
  // Legs, hips to feet.
  limb(out, P(-0.1, 0.92, 0), P(-0.11, 0, 0.02), 0.075 * k);
  limb(out, P(0.1, 0.92, 0), P(0.11, 0, 0.02), 0.075 * k);
  // Body: hips to shoulders, a little wider at the chest.
  const body = out.p.length / 3;
  lathe(out, 0, 0, [[0, 0.86], [0.15, 0.88], [0.16, 1.0], [0.19, 1.3], [0.17, 1.43], [0.07, 1.48], [0, 1.49]], 16);
  for (let v = body; v < out.p.length / 3; v++) {
    out.p[v * 3] = x + out.p[v * 3]! * k;
    out.p[v * 3 + 1] = y + out.p[v * 3 + 1]! * k;
    out.p[v * 3 + 2] = z + out.p[v * 3 + 2]! * 0.65 * k;
  }
  // Arms, shoulders to hands, hanging.
  limb(out, P(-0.2, 1.42, 0), P(-0.26, 0.78, 0.02), 0.05 * k);
  limb(out, P(0.2, 1.42, 0), P(0.26, 0.78, 0.02), 0.05 * k);
  // Neck and head.
  limb(out, P(0, 1.56, 0), P(0, 1.46, 0), 0.05 * k);
  const head = out.p.length / 3;
  const ring: [number, number][] = [];
  for (let j = 0; j <= 10; j++) {
    const t = (j / 10) * Math.PI;
    ring.push([Math.sin(t) * 0.1, 1.645 - Math.cos(t) * 0.115]);
  }
  lathe(out, 0, 0, ring, 14);
  for (let v = head; v < out.p.length / 3; v++) {
    out.p[v * 3] = x + out.p[v * 3]! * k;
    out.p[v * 3 + 1] = y + out.p[v * 3 + 1]! * k;
    out.p[v * 3 + 2] = z + out.p[v * 3 + 2]! * k;
  }
  return {
    positions: new Float32Array(out.p),
    normals: new Float32Array(out.n),
    uvs: null,
    colors: null,
    indices: new Uint32Array(out.i),
    groups: [{ slot: FIGURE_SLOT, start: 0, count: out.i.length }],
  };
}

/**
 * The figure for a mesh drawn alone at the object's scale: a person of the
 * world's height (divided by the scale, since the pictures show the mesh in its
 * own metres), standing on the mesh's base level just outside its box at the
 * +x, -z corner, where the front, right and iso views all show it beside the
 * object rather than in front of it. Null when the object is under `minSize` metres.
 */
export function figureFor(min: Vec3, max: Vec3, scale: number, height: number, minSize = 0.8): MeshData | null {
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * scale;
  if (!(size >= minSize) || !(scale > 0)) return null;
  const h = height / scale;
  const gap = 0.35 * (h / 1.75) + 0.02 * Math.max(max[0] - min[0], max[2] - min[2]);
  return figureMesh(h, [max[0] + gap + 0.25 * (h / 1.75), min[1], min[2] - gap]);
}

/** One mesh holding both (the second's slots last). Where only the first has colours or uvs, the second gets grey and zeros. */
export function mergeMeshes(a: MeshData, b: MeshData): MeshData {
  const na = a.positions.length / 3;
  const indices = new Uint32Array(a.indices.length + b.indices.length);
  indices.set(a.indices);
  for (let i = 0; i < b.indices.length; i++) indices[a.indices.length + i] = b.indices[i]! + na;
  const positions = new Float32Array(a.positions.length + b.positions.length);
  positions.set(a.positions);
  positions.set(b.positions, a.positions.length);
  const normals = new Float32Array(a.normals.length + b.normals.length);
  normals.set(a.normals);
  normals.set(b.normals, a.normals.length);
  const nb = b.positions.length / 3;
  const join = (x: Float32Array | null, y: Float32Array | null, width: number, fill: number[]): Float32Array | null => {
    if (!x && !y) return null;
    const out = new Float32Array((na + nb) * width);
    if (x) out.set(x);
    else for (let v = 0; v < na; v++) out.set(fill, v * width);
    if (y) out.set(y, na * width);
    else for (let v = 0; v < nb; v++) out.set(fill, (na + v) * width);
    return out;
  };
  return {
    positions,
    normals,
    uvs: join(a.uvs, b.uvs, 2, [0, 0]),
    colors: join(a.colors, b.colors, 3, [1, 1, 1]),
    indices,
    groups: [...a.groups, ...b.groups.map((g) => ({ ...g, start: g.start + a.indices.length }))],
  };
}
