import type { CheckedFace, MeshCheck } from "./gameplay";
import type { Vec3 } from "./plan";

export interface Mark {
  face: number;
  board?: number;
}

/** World vertices in winding order, starting at the boarding edge if present. */
export type Surface = CheckedFace;

export const SWIM_EYE = 0.14;
export const SOLE = 0.02;
const EPS = 1e-8;

export function heightAt({ a, b, c }: Surface, x: number, z: number, extend = false) {
  const bx = b[0] - a[0], bz = b[2] - a[2], cx = c[0] - a[0], cz = c[2] - a[2];
  const det = bz * cx - bx * cz;
  if (!(det > EPS)) return -Infinity;
  const u = ((z - a[2]) * cx - (x - a[0]) * cz) / det;
  const v = ((x - a[0]) * bz - (z - a[2]) * bx) / det;
  if (!extend && (u < -EPS || v < -EPS || u + v > 1 + EPS)) return -Infinity;
  return a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
}

function touches(a: Vec3, b: Vec3, x: number, z: number) {
  const dx = b[0] - a[0], dz = b[2] - a[2];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz)));
  return (x - a[0] - t * dx) ** 2 + (z - a[2] - t * dz) ** 2 <= SOLE ** 2;
}

export function footHeight(f: Surface, x: number, z: number) {
  const { a, b, c } = f;
  if (x < Math.min(a[0], b[0], c[0]) - SOLE || x > Math.max(a[0], b[0], c[0]) + SOLE ||
      z < Math.min(a[2], b[2], c[2]) - SOLE || z > Math.max(a[2], b[2], c[2]) + SOLE) return -Infinity;
  const h = heightAt(f, x, z);
  if (h !== -Infinity) return h;
  return touches(a, b, x, z) || touches(b, c, x, z) || touches(c, a, x, z) ? heightAt(f, x, z, true) : -Infinity;
}

export function underfoot(faces: Surface[], x: number, y: number, z: number) {
  for (const f of faces) if (Math.abs(footHeight(f, x, z) - y) <= 0.001) return true;
  return false;
}

/** Individual valid triangles can still fold over one another or float above
 * the approach. Another object may supply the landing, so this is advice. */
export function reviewAccess(faces: Surface[], ground: (x: number, z: number) => number) {
  if (!faces.length) return "This clears foot support. Do not commit a survey with walkable: [] unless removal is intentional.";
  const edges = new Map<string, number>();
  for (const { a, b, c, face } of faces) {
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      const key = `${p}:${q}`;
      const other = edges.get(key);
      if (other !== undefined) return `Walkable faces ${other} and ${face} share an edge on the same side. Check for a folded turn or missing landing; test both sides of the path in both directions.`;
      edges.set(key, face);
    }
  }
  if (faces.some(f => f.edge !== undefined)) return;
  let lowest = Infinity;
  for (const { a, b, c, face } of faces) {
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      if (edges.has(`${q}:${p}`)) continue;
      const left = p[1] - ground(p[0], p[2]), right = q[1] - ground(q[0], q[2]);
      lowest = Math.min(lowest, left, right);
      if (Math.min(left, right) <= 0 && Math.max(left, right) > 0.001)
        return `Face ${face} has an outside edge partly above and partly in sampled terrain. If this is an entrance, extend the ramp into the ground across its full width; test both sides.`;
    }
  }
  if (Number.isFinite(lowest) && lowest > 0.001) return `Marked boundary vertices sit at least ${lowest.toFixed(3)} m above sampled terrain. Verify a connecting surface or extend a marked ramp into the ground. Walking underneath cannot lift feet onto a floor.`;
}

function edgeFrame({ a, b }: Surface) {
  const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const dx = (b[0] - a[0]) / length, dz = (b[2] - a[2]) / length;
  const x = (a[0] + b[0]) / 2, z = (a[2] + b[2]) / 2;
  return {
    length, x, z,
    along: (px: number, pz: number) => (px - x) * dx + (pz - z) * dz,
    inward: (px: number, pz: number) => (px - x) * dz - (pz - z) * dx,
  };
}

/** A running step can pass a ramp crest in one tick. Only transfer where
 * the two planes meet within the sole's reach of both actual triangles. */
export function crossesCrest(floor: Surface, next: Surface, oldX: number, oldZ: number, x: number, z: number) {
  const gap = heightAt(next, oldX, oldZ, true) - heightAt(floor, oldX, oldZ, true);
  const rise = heightAt(floor, x, z, true) - heightAt(next, x, z, true);
  if (gap <= 0 || rise < 0) return false;
  const t = gap / (gap + rise);
  const px = oldX + t * (x - oldX), pz = oldZ + t * (z - oldZ);
  return Number.isFinite(footHeight(floor, px, pz)) && Number.isFinite(footHeight(next, px, pz));
}

export function boarding(f: Surface, oldX: number, oldZ: number, x: number, z: number, reach: number) {
  if (f.edge === undefined) return false;
  const edge = edgeFrame(f);
  return edge.inward(oldX, oldZ) < 0 && edge.inward(x, z) >= 0 &&
    Math.hypot(oldX - edge.x, oldZ - edge.z) <= reach && Math.hypot(x - edge.x, z - edge.z) <= reach;
}

// Clip a triangle against the boarding corridor in edge coordinates. A vertex
// test alone misses a broad overhang or a rail crossing the whole corridor.
function clip(points: Vec3[], axis: number, bound: number, sign: number) {
  const out: Vec3[] = [];
  let p = points.at(-1)!;
  for (const q of points) {
    const d = (p[axis]! - bound) * sign, e = (q[axis]! - bound) * sign;
    if ((d >= 0) !== (e >= 0)) {
      const t = d / (d - e);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])]);
    }
    if (e >= 0) out.push(q);
    p = q;
  }
  return out;
}

export function checkFaces({ feature, vertex, triangles, building: law, movement }: MeshCheck,
  ground: (x: number, z: number) => number): string | undefined {
  for (const f of feature.faces) {
    const { a, b, c } = f;
    const grade = Math.hypot(heightAt(f, a[0] + 1, a[2], true) - a[1], heightAt(f, a[0], a[2] + 1, true) - a[1]);
    if (!(grade <= law.maxWalkableGrade + EPS)) return `Face ${f.face} must face up and rise at most ${law.maxWalkableGrade} m per metre.`;
    if (f.edge === undefined) continue;
    const frame = edgeFrame(f), reach = movement.boardingReachMeters;
    if (frame.length < 2 * reach || Math.max(Math.abs(a[1] - b[1]), Math.abs(a[1] - c[1])) > EPS ||
        a[1] < 0 || a[1] > law.boardingHeightMeters || !(ground(frame.x, frame.z) < -movement.swimDepthMeters))
      return `Board at a flat face 0 to ${law.boardingHeightMeters} m above swimming water along an edge at least ${2 * reach} m long.`;
    const local = (i: number): Vec3 => {
      const [x, y, z] = vertex(i);
      return [frame.along(x, z), y, frame.inward(x, z)];
    };
    for (let i = 0; i < triangles * 3; i += 3) {
      let poly = [local(i), local(i + 1), local(i + 2)];
      for (const axis of [0, 2]) {
        poly = clip(clip(poly, axis, -reach, 1), axis, reach, -1);
      }
      poly = clip(poly, 1, a[1] + movement.bodyHeightMeters, -1);
      if (poly.some(p => p[1] > a[1] + EPS) ||
          clip(poly, 1, SWIM_EYE - movement.eyeHeightMeters, 1).some(p => p[2] < -EPS))
        return `Triangle ${i / 3} obstructs boarding. Choose a clear outside edge.`;
    }
  }
}
