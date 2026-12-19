/**
 * Picking: which object a ray from the eye meets first. Plain maths on numbers
 * and three's types, run for clicks, taps and plaque sightlines.
 *
 * Bounds first, then triangles. An object is a candidate only when the ray
 * meets its box, and it is picked only when the ray meets one of its
 * triangles, so a click through the gap between a tree's branches passes on to
 * whatever stands behind. Objects are tried nearest box first, and a box that
 * starts beyond the nearest hit so far is never opened.
 *
 * A big mesh is split once into runs of triangles in the order they are
 * stored, each run with its own box, and the split is kept per geometry. A
 * recipe lays its triangles down part by part, so the runs are small in space
 * and a ray passes through few of them: a click under a tree of 774,000
 * triangles tests a few thousand. A budget caps the triangles one pick may
 * test, so no mesh can stall a frame.
 */
import type { Box3, BufferAttribute, BufferGeometry, InterleavedBufferAttribute, Matrix4, Ray } from "three";

/** One drawn mesh of an object. */
export interface PickMesh {
  geometry: BufferGeometry;
  /** The mesh's own space to the world. */
  matrixWorld: Matrix4;
  /** Per-instance matrices, 16 floats each (column-major), in the mesh's own space. Absent: one copy. */
  instances?: ArrayLike<number> | null;
  /** How many instances to try (an InstancedMesh may draw fewer than it holds). */
  instanceCount?: number;
}

/** One object, as picking sees it. */
export interface PickTarget {
  id: string;
  meshes: PickMesh[];
  /** The whole object's box in world space. */
  bounds: Box3;
}

export interface PickHit {
  id: string;
  /** Metres from the ray's origin, along its direction. */
  distance: number;
}

export interface PickResult {
  hit: PickHit | null;
  /** Triangles tested. */
  triangles: number;
  /** The budget ran out before every candidate was tried. */
  exhausted: boolean;
}

/** The host's own geometry can hide a plaque, so matching just its id isn't enough. */
export function visibleInscription(face: (PickHit & { text: string }) | null, result: PickResult): string | undefined {
  if (!face || result.exhausted || result.hit?.id !== face.id) return undefined;
  return Math.abs(result.hit.distance - face.distance) < 1e-5 ? face.text : undefined;
}

export interface PickOptions {
  /** Nothing farther than this is picked, metres. */
  far?: number;
  /** The most triangles one pick may test. */
  budget?: number;
}

/**
 * The most triangles one pick tests. Measured in V8 on an M-series Mac (Dec 2026): 150,000 triangles in
 * about 1.5 ms once the code is warm, 10 to 15 ms the first times it runs. Real clicks on the dev world
 * test at most about 4,000.
 */
export const PICK_BUDGET = 150_000;
/** Triangles per run. */
export const RUN = 64;

interface Positions {
  data: ArrayLike<number>;
  stride: number;
  offset: number;
}

interface Runs {
  /** minX, minY, minZ, maxX, maxY, maxZ per run. */
  boxes: Float32Array;
  count: number;
  triangles: number;
  positions: Positions;
  index: ArrayLike<number> | null;
}

const runsCache = new WeakMap<BufferGeometry, Runs>();

/** Plain float positions, read straight from the buffer. Packed or normalised positions are copied out once. */
function positionsOf(attribute: BufferAttribute | InterleavedBufferAttribute): Positions {
  const interleaved = (attribute as InterleavedBufferAttribute).isInterleavedBufferAttribute === true;
  if (!attribute.normalized) {
    if (interleaved) {
      const a = attribute as InterleavedBufferAttribute;
      return { data: a.data.array as ArrayLike<number>, stride: a.data.stride, offset: a.offset };
    }
    if (attribute.itemSize === 3) return { data: attribute.array as ArrayLike<number>, stride: 3, offset: 0 };
  }
  const out = new Float32Array(attribute.count * 3);
  for (let i = 0; i < attribute.count; i++) {
    out[i * 3] = attribute.getX(i);
    out[i * 3 + 1] = attribute.getY(i);
    out[i * 3 + 2] = attribute.getZ(i);
  }
  return { data: out, stride: 3, offset: 0 };
}

/** The geometry's triangles in runs of RUN, each with its box. Made once per geometry. */
export function runsOf(geometry: BufferGeometry): Runs {
  const hit = runsCache.get(geometry);
  if (hit) return hit;
  const positions = positionsOf(geometry.getAttribute("position"));
  const index = geometry.index ? (geometry.index.array as ArrayLike<number>) : null;
  const vertexCount = geometry.getAttribute("position").count;
  const triangles = Math.floor((index ? index.length : vertexCount) / 3);
  const count = Math.ceil(triangles / RUN);
  const boxes = new Float32Array(count * 6);
  const { data, stride, offset } = positions;
  for (let r = 0; r < count; r++) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    const end = Math.min(triangles, (r + 1) * RUN) * 3;
    for (let k = r * RUN * 3; k < end; k++) {
      const p = (index ? index[k]! : k) * stride + offset;
      const x = data[p]!, y = data[p + 1]!, z = data[p + 2]!;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    boxes.set([x0, y0, z0, x1, y1, z1], r * 6);
  }
  const runs: Runs = { boxes, count, triangles, positions, index };
  runsCache.set(geometry, runs);
  return runs;
}

/**
 * Where a ray (origin o, direction d with its reciprocal i) enters a box, as a
 * distance along d: 0 when it starts inside, Infinity when it misses.
 */
function enter(ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  let lo = (x0 - ox) * ix, hi = (x1 - ox) * ix;
  if (lo > hi) [lo, hi] = [hi, lo];
  let a = (y0 - oy) * iy, b = (y1 - oy) * iy;
  if (a > b) [a, b] = [b, a];
  if (a > lo) lo = a;
  if (b < hi) hi = b;
  a = (z0 - oz) * iz;
  b = (z1 - oz) * iz;
  if (a > b) [a, b] = [b, a];
  if (a > lo) lo = a;
  if (b < hi) hi = b;
  // NaN (a ray along a face) counts as a miss.
  if (!(hi >= lo) || hi < 0) return Infinity;
  return lo > 0 ? lo : 0;
}

/** Where a ray meets a triangle (Möller and Trumbore), either side, as a distance along d; -1 when it misses. */
function meet(
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
  ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number,
): number {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (det > -1e-12 && det < 1e-12) return -1;
  const inv = 1 / det;
  const sx = ox - ax, sy = oy - ay, sz = oz - az;
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return -1;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < 0 || u + v > 1) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 1e-6 ? t : -1;
}

/** Column-major 4x4 product a * b into out. */
function multiply(a: ArrayLike<number>, b: ArrayLike<number>, bOffset: number, out: Float64Array): void {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[bOffset + c * 4 + k]!;
      out[c * 4 + r] = s;
    }
  }
}

/** Inverse of a column-major affine 4x4 into out. False when it cannot be inverted. */
function invertAffine(m: Float64Array, out: Float64Array): boolean {
  const a = m[0]!, b = m[4]!, c = m[8]!, d = m[1]!, e = m[5]!, f = m[9]!, g = m[2]!, h = m[6]!, i = m[10]!;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-18) return false;
  const k = 1 / det;
  const r00 = A * k, r01 = (c * h - b * i) * k, r02 = (b * f - c * e) * k;
  const r10 = B * k, r11 = (a * i - c * g) * k, r12 = (c * d - a * f) * k;
  const r20 = C * k, r21 = (b * g - a * h) * k, r22 = (a * e - b * d) * k;
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  out[0] = r00; out[4] = r01; out[8] = r02; out[12] = -(r00 * tx + r01 * ty + r02 * tz);
  out[1] = r10; out[5] = r11; out[9] = r12; out[13] = -(r10 * tx + r11 * ty + r12 * tz);
  out[2] = r20; out[6] = r21; out[10] = r22; out[14] = -(r20 * tx + r21 * ty + r22 * tz);
  out[3] = 0; out[7] = 0; out[11] = 0; out[15] = 1;
  return true;
}

const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/**
 * The object the ray meets first, if any, within `far`. The ray's direction
 * must be of unit length; distances are in its units.
 */
export function pickNearest(ray: Ray, targets: readonly PickTarget[], options: PickOptions = {}): PickResult {
  const budget = options.budget ?? PICK_BUDGET;
  let best = options.far ?? Infinity;
  let bestId: string | null = null;
  let tested = 0;
  let exhausted = false;

  const o = ray.origin;
  const d = ray.direction;
  const order: { target: PickTarget; at: number }[] = [];
  for (const target of targets) {
    if (target.bounds.isEmpty()) continue;
    const b = target.bounds;
    const at = enter(o.x, o.y, o.z, 1 / d.x, 1 / d.y, 1 / d.z, b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z);
    if (at < best) order.push({ target, at });
  }
  order.sort((a, b) => a.at - b.at);

  const world = new Float64Array(16);
  const local = new Float64Array(16);
  outer: for (const { target, at } of order) {
    if (at >= best) break;
    for (const mesh of target.meshes) {
      const geometry = mesh.geometry;
      if (!geometry.getAttribute("position")) continue;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const gb = geometry.boundingBox!;
      const copies = mesh.instances ? Math.min(mesh.instanceCount ?? Infinity, Math.floor(mesh.instances.length / 16)) : 1;
      for (let n = 0; n < copies; n++) {
        multiply(mesh.matrixWorld.elements, mesh.instances ?? IDENTITY, mesh.instances ? n * 16 : 0, world);
        if (!invertAffine(world, local)) continue;
        // The ray in the mesh's own space. The direction is not normalised, so a
        // distance along it is the same number as a distance along the world ray.
        const m = local;
        const ox = m[0]! * o.x + m[4]! * o.y + m[8]! * o.z + m[12]!;
        const oy = m[1]! * o.x + m[5]! * o.y + m[9]! * o.z + m[13]!;
        const oz = m[2]! * o.x + m[6]! * o.y + m[10]! * o.z + m[14]!;
        const dx = m[0]! * d.x + m[4]! * d.y + m[8]! * d.z;
        const dy = m[1]! * d.x + m[5]! * d.y + m[9]! * d.z;
        const dz = m[2]! * d.x + m[6]! * d.y + m[10]! * d.z;
        const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
        if (enter(ox, oy, oz, ix, iy, iz, gb.min.x, gb.min.y, gb.min.z, gb.max.x, gb.max.y, gb.max.z) >= best) continue;
        const runs = runsOf(geometry);
        const { boxes, index, positions } = runs;
        const { data, stride, offset } = positions;
        for (let r = 0; r < runs.count; r++) {
          const q = r * 6;
          if (enter(ox, oy, oz, ix, iy, iz, boxes[q]!, boxes[q + 1]!, boxes[q + 2]!, boxes[q + 3]!, boxes[q + 4]!, boxes[q + 5]!) >= best) continue;
          const first = r * RUN;
          const last = Math.min(runs.triangles, first + RUN);
          if (tested + (last - first) > budget) {
            exhausted = true;
            break outer;
          }
          tested += last - first;
          for (let t = first; t < last; t++) {
            const k = t * 3;
            const a = (index ? index[k]! : k) * stride + offset;
            const b = (index ? index[k + 1]! : k + 1) * stride + offset;
            const c = (index ? index[k + 2]! : k + 2) * stride + offset;
            const s = meet(ox, oy, oz, dx, dy, dz, data[a]!, data[a + 1]!, data[a + 2]!, data[b]!, data[b + 1]!, data[b + 2]!, data[c]!, data[c + 1]!, data[c + 2]!);
            if (s >= 0 && s < best) {
              best = s;
              bestId = target.id;
            }
          }
        }
      }
    }
  }
  return { hit: bestId === null ? null : { id: bestId, distance: best }, triangles: tested, exhausted };
}

/**
 * True when the ground rises over the ray before it has gone `distance`
 * metres: what was hit stands behind a hill. Samples get sparser with
 * distance, and the last half metre before the hit is not tested, so the
 * foot of a thing standing on the ground does not hide it.
 */
export function groundBlocks(ray: Ray, distance: number, ground: (x: number, z: number) => number): boolean {
  const o = ray.origin;
  const d = ray.direction;
  const end = distance - 0.5;
  for (let s = 0.5; s < end; s += Math.max(0.5, s * 0.02)) {
    const y = o.y + d.y * s;
    if (y < ground(o.x + d.x * s, o.z + d.z * s)) return true;
  }
  return false;
}
