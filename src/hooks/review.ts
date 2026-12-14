/**
 * The mechanical review: plain sentences of advice returned with every build
 * check, so a builder notices what a picture would show a person (the wrong
 * size, pieces floating loose, a thing hanging above the ground, flat facets,
 * one material for everything). Advice only: nothing here refuses a plan.
 * Pure, shared by the server and anything that wants to explain a build.
 */
import type { MeshData } from "./mesh";
import type { Vec3 } from "./plan";

/** Vertices closer than this (metres) count as one when finding connected pieces. */
const WELD_METERS = 0.001;
/** A piece's box grows by this much (metres) before testing what it touches. */
const TOUCH_METERS = 0.02;
/** A piece whose lowest point is within this of the mesh's lowest point rests on the base. */
const BASE_METERS = 0.05;
/** A part's box spans at most this many cells a side of its grid; larger parts go in a coarser grid. */
const MAX_CELLS_PER_AXIS = 8;

export interface LoosePieces {
  /** How many pieces hang in the air: groups of touching connected parts, none of which rests on the base. */
  pieces: number;
  /** The first such piece (in triangle order): its largest box dimension and box centre, in mesh coordinates. */
  first: { across: number; center: Vec3 } | null;
}

/**
 * Connected pieces of a mesh that touch nothing else and hang in the air.
 * Vertices are welded by position (about 1 mm); triangles sharing a welded
 * vertex form one part. Parts whose boxes, grown by 2 cm, overlap are joined
 * into one piece (a leaflet touching its rib belongs to the frond). A piece
 * hangs in the air when none of its parts has its lowest point within 5 cm of
 * the mesh's lowest point. Returns null (no advice) for a mesh of more than
 * `maxComponents` parts (default 20,000).
 */
export function loosePieces(mesh: MeshData, opts: { maxComponents?: number } = {}): LoosePieces | null {
  const maxComponents = opts.maxComponents ?? 20_000;
  const p = mesh.positions;
  const idx = mesh.indices;
  const n = Math.floor(p.length / 3);
  if (n === 0 || idx.length < 3) return { pieces: 0, first: null };

  // Weld: each vertex maps to the first vertex at its quantised position.
  const weld = new Int32Array(n);
  const packed = new Map<number, number>();
  const named = new Map<string, number>();
  const LIMIT = 1 << 16; // ±65 m at 1 mm packs into 51 bits, inside a double's exact range
  for (let v = 0; v < n; v++) {
    const qx = Math.round(p[v * 3]! / WELD_METERS);
    const qy = Math.round(p[v * 3 + 1]! / WELD_METERS);
    const qz = Math.round(p[v * 3 + 2]! / WELD_METERS);
    let rep: number | undefined;
    if (Math.abs(qx) < LIMIT && Math.abs(qy) < LIMIT && Math.abs(qz) < LIMIT) {
      const key = ((qx + LIMIT) * 2 * LIMIT + (qy + LIMIT)) * 2 * LIMIT + (qz + LIMIT);
      rep = packed.get(key);
      if (rep === undefined) packed.set(key, (rep = v));
    } else {
      const key = `${qx},${qy},${qz}`;
      rep = named.get(key);
      if (rep === undefined) named.set(key, (rep = v));
    }
    weld[v] = rep;
  }

  // Union-find over welded vertices, joined along each triangle.
  const parent = new Int32Array(n);
  for (let v = 0; v < n; v++) parent[v] = v;
  const find = (v: number): number => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]!]!;
      v = parent[v]!;
    }
    return v;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra < rb ? rb : ra] = ra < rb ? ra : rb;
  };
  const tris = Math.floor(idx.length / 3);
  for (let t = 0; t < tris; t++) {
    const a = weld[idx[t * 3]!]!;
    union(a, weld[idx[t * 3 + 1]!]!);
    union(a, weld[idx[t * 3 + 2]!]!);
  }

  // Number the pieces in order of their first triangle, and box each one.
  const piece = new Int32Array(n).fill(-1);
  let count = 0;
  for (let t = 0; t < tris; t++) {
    const r = find(weld[idx[t * 3]!]!);
    if (piece[r] === -1) {
      if (count >= maxComponents) return null;
      piece[r] = count++;
    }
  }
  const box = new Float64Array(count * 6);
  for (let c = 0; c < count; c++) box.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], c * 6);
  let base = Infinity;
  for (let t = 0; t < tris; t++) {
    const c = piece[find(weld[idx[t * 3]!]!)]!;
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k]!;
      for (let a = 0; a < 3; a++) {
        const x = p[v * 3 + a]!;
        if (x < box[c * 6 + a]!) box[c * 6 + a] = x;
        if (x > box[c * 6 + 3 + a]!) box[c * 6 + 3 + a] = x;
      }
      if (p[v * 3 + 1]! < base) base = p[v * 3 + 1]!;
    }
  }
  if (count < 2) return { pieces: 0, first: null };

  // Grow every box by the touching distance.
  for (let c = 0; c < count; c++) {
    for (let a = 0; a < 3; a++) {
      box[c * 6 + a] = box[c * 6 + a]! - TOUCH_METERS;
      box[c * 6 + 3 + a] = box[c * 6 + 3 + a]! + TOUCH_METERS;
    }
  }
  const overlaps = (i: number, j: number) => {
    for (let a = 0; a < 3; a++) {
      if (box[i * 6 + a]! > box[j * 6 + 3 + a]! || box[j * 6 + a]! > box[i * 6 + 3 + a]!) return false;
    }
    return true;
  };

  // Uniform grids, the finest sized from the median part and each next one 8 times coarser. A part goes in
  // the finest grid where it spans at most 8 cells a side, and looks for touching parts in its own grid and
  // every coarser one; a pair of parts is always found by the smaller of the two.
  const sizes = new Float64Array(count);
  for (let c = 0; c < count; c++) {
    sizes[c] = Math.max(box[c * 6 + 3]! - box[c * 6]!, box[c * 6 + 4]! - box[c * 6 + 1]!, box[c * 6 + 5]! - box[c * 6 + 2]!);
  }
  const cell0 = Math.max(Float64Array.from(sizes).sort()[count >> 1]!, TOUCH_METERS * 2);
  const grids: Map<number | string, number[]>[] = [];
  const level = new Uint8Array(count);
  const cellKey = (i: number, j: number, k: number): number | string => {
    const H = 1 << 16;
    return Math.abs(i) < H && Math.abs(j) < H && Math.abs(k) < H ? ((i + H) * 2 * H + (j + H)) * 2 * H + (k + H) : `${i},${j},${k}`;
  };
  const visit = (c: number, l: number, each: (key: number | string) => void) => {
    const size = cell0 * MAX_CELLS_PER_AXIS ** l;
    const lo = [0, 1, 2].map((a) => Math.floor(box[c * 6 + a]! / size));
    const hi = [0, 1, 2].map((a) => Math.floor(box[c * 6 + 3 + a]! / size));
    for (let i = lo[0]!; i <= hi[0]!; i++) for (let j = lo[1]!; j <= hi[1]!; j++) for (let k = lo[2]!; k <= hi[2]!; k++) each(cellKey(i, j, k));
  };
  for (let c = 0; c < count; c++) {
    let l = 0;
    while (l < 24 && sizes[c]! / (cell0 * MAX_CELLS_PER_AXIS ** l) > MAX_CELLS_PER_AXIS - 1) l++;
    level[c] = l;
    while (grids.length <= l) grids.push(new Map());
    const grid = grids[l]!;
    visit(c, l, (key) => {
      const list = grid.get(key);
      if (list) list.push(c);
      else grid.set(key, [c]);
    });
  }
  // Join touching parts into pieces; a piece hangs in the air when none of its parts rests on the base.
  const group = new Int32Array(count);
  for (let c = 0; c < count; c++) group[c] = c;
  const top = (c: number): number => {
    while (group[c] !== c) {
      group[c] = group[group[c]!]!;
      c = group[c]!;
    }
    return c;
  };
  const join = (a: number, b: number) => {
    const ra = top(a), rb = top(b);
    if (ra !== rb && overlaps(a, b)) group[ra < rb ? rb : ra] = ra < rb ? ra : rb;
  };
  for (let c = 0; c < count; c++) {
    for (let l = level[c]!; l < grids.length; l++) {
      const grid = grids[l]!;
      const own = l === level[c];
      visit(c, l, (key) => {
        for (const o of grid.get(key) ?? []) if (own ? o > c : true) join(c, o);
      });
    }
  }
  const grounded = new Uint8Array(count);
  for (let c = 0; c < count; c++) if (!(box[c * 6 + 1]! + TOUCH_METERS - base > BASE_METERS)) grounded[top(c)] = 1;

  // Each hanging group, in order of its first triangle, with its (ungrown) box.
  let pieces = 0;
  let firstGroup = -1;
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < count; c++) {
    const g = top(c);
    if (grounded[g]) continue;
    if (g === c) pieces++;
    if (firstGroup === -1) firstGroup = g;
    if (g !== firstGroup) continue;
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, box[c * 6 + a]! + TOUCH_METERS);
      hi[a] = Math.max(hi[a]!, box[c * 6 + 3 + a]! - TOUCH_METERS);
    }
  }
  const first = firstGroup === -1
    ? null
    : { across: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), center: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2] as Vec3 };
  return { pieces, first };
}

export interface ReviewInput {
  /** World bounds after scale, rotation and instances (metres). */
  bounds: { min: Vec3; max: Vec3 };
  /** Triangles drawn, counting every instance. */
  renderedTriangles: number;
  /** Number of material slots on the mesh. */
  slots: number;
  /** A sand build (LAWS/civil/sand.md already checks that it rests on the beach). */
  sand: boolean;
  /** Ground height at a world (x, z). */
  groundAt: (x: number, z: number) => number;
  /** A person's height in Holo (LAWS/natural/movement.md#body_height_meters). */
  bodyHeight: number;
  /** loosePieces() for the object's mesh, or null when it was skipped. */
  loose?: LoosePieces | null;
  /** Copies drawn (instances); a repeated part such as a leaf is judged as one thing, so one material is fine. */
  instances?: number;
  /** World bounds of the plan's other objects: one resting on another (a crown on its trunk) is not hanging. */
  others?: { min: Vec3; max: Vec3 }[];
}

/** Metres for a sentence: two decimals under a metre, one above. */
export function metres(m: number): string {
  return Math.abs(m) < 1 ? m.toFixed(2) : m.toFixed(1);
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Advice for one placed object, in plain sentences. The scale sentence always comes first. */
export function reviewObject(input: ReviewInput): string[] {
  const { min, max } = input.bounds;
  if (![...min, ...max].every(Number.isFinite)) return [];
  const notes: string[] = [];
  const x = max[0] - min[0], y = max[1] - min[1], z = max[2] - min[2];
  notes.push(`${metres(y)} m tall, ${metres(x)} m by ${metres(z)} m on the ground (x by z). A person in Holo is ${input.bodyHeight} m tall.`);

  const loose = input.loose;
  if (loose && loose.pieces > 0 && loose.first) {
    const c = loose.first.center.map(round1).join(", ");
    const across = metres(loose.first.across);
    notes.push(
      loose.pieces === 1
        ? `1 piece touches nothing else and hangs in the air; it is ${across} m across near [${c}] (mesh coordinates).`
        : `${loose.pieces.toLocaleString("en-US")} pieces touch nothing else and hang in the air; the first is ${across} m across near [${c}] (mesh coordinates).`,
    );
  }

  const restsOnAnother = (input.others ?? []).some((o) =>
    [0, 1, 2].every((a) => o.min[a]! <= max[a]! + TOUCH_METERS && min[a]! <= o.max[a]! + TOUCH_METERS),
  );
  if (!input.sand && !restsOnAnother) {
    const cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2;
    const samples: [number, number][] = [[cx, cz], [min[0], min[2]], [min[0], max[2]], [max[0], min[2]], [max[0], max[2]]];
    let gap = Infinity;
    for (const [sx, sz] of samples) {
      const g = input.groundAt(sx, sz);
      gap = Number.isFinite(g) ? Math.min(gap, min[1] - g) : NaN;
    }
    if (gap > BASE_METERS) {
      notes.push(`Its lowest point is ${gap.toFixed(2)} m above the ground everywhere under it: lower y so it stands on the ground.`);
    }
  }

  const largest = Math.max(x, y, z);
  const tris = input.renderedTriangles;
  if ((largest > 0.5 && tris < 300) || (largest > 3 && tris < 2000)) {
    notes.push(`Only ${tris.toLocaleString("en-US")} triangles at this size: any curves will show flat facets.`);
  }

  if (!input.sand && largest > 1 && input.slots === 1 && !((input.instances ?? 1) > 1)) {
    notes.push("It uses one material for everything: real things of this size are made of several (wood and iron, bark and leaf), each its own slot.");
  }
  return notes;
}

/** Metres beyond the object's edge where the link stands a person. */
const STAND_BEYOND_METERS = 4.5;
/** A tall thing is seen whole from about one and a half times its height away. */
const STAND_BACK_PER_HEIGHT = 1.5;
const STAND_BEYOND_MAX_METERS = 30;
/** The side the object faces wins when its ground is within this of the best (metres). */
const FACING_SLACK_METERS = 0.5;

/** Where +z of the object points after its rotation (X, then Y, then Z, as object.place turns it), on the ground plane. */
function facing(rotation: Vec3): [number, number] {
  let [x, y, z] = [0, 0, 1];
  const [rx, ry, rz] = rotation;
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  void y;
  const l = Math.hypot(x, z);
  return l > 1e-6 ? [x / l, z / l] : [0, 1];
}

/**
 * Where a person should stand to see an object, for the visit link: 4.5 m
 * beyond its edge (farther for a tall thing, up to 30 m) in one of eight directions, on ground above the sea, the one
 * whose ground is closest to the object's base (from higher ground the object
 * drops out of view). The side its +z faces wins when within 0.5 m of the best.
 * Returns the path and query `/?start=<sx>,<sz>,<x>,<z>`.
 */
export function standLink(bounds: { min: Vec3; max: Vec3 }, rotation: Vec3, groundAt: (x: number, z: number) => number): { stand: [number, number]; look: [number, number]; path: string } {
  const { min, max } = bounds;
  const cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2;
  const hx = (max[0] - min[0]) / 2, hz = (max[2] - min[2]) / 2;
  const base = min[1];
  const [fx, fz] = facing(rotation);
  const candidates = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    const dx = Math.cos(a), dz = Math.sin(a);
    // From the centre to the box's edge along this direction, then 4.5 m more.
    const edge = Math.min(Math.abs(dx) > 1e-9 ? hx / Math.abs(dx) : Infinity, Math.abs(dz) > 1e-9 ? hz / Math.abs(dz) : Infinity);
    // Far enough back to take in a tall thing; nearer when that would stand the person in the sea.
    let beyond = Math.max(STAND_BEYOND_METERS, Math.min(STAND_BEYOND_MAX_METERS, (max[1] - min[1]) * STAND_BACK_PER_HEIGHT));
    let x = 0, z = 0, g = NaN;
    for (;;) {
      x = cx + dx * (edge + beyond);
      z = cz + dz * (edge + beyond);
      g = groundAt(x, z);
      if ((Number.isFinite(g) && g > 0.05) || beyond <= STAND_BEYOND_METERS) break;
      beyond = Math.max(STAND_BEYOND_METERS, beyond * 0.7);
    }
    return { x, z, dry: Number.isFinite(g) && g > 0.05, score: Number.isFinite(g) ? Math.abs(g - base) : Infinity, along: dx * fx + dz * fz };
  });
  const pool = candidates.some((c) => c.dry) ? candidates.filter((c) => c.dry) : candidates;
  const best = pool.reduce((a, b) => (b.score < a.score ? b : a));
  const front = pool.reduce((a, b) => (b.along > a.along ? b : a));
  const pick = front.score <= best.score + FACING_SLACK_METERS ? front : best;
  const f = (n: number) => String(Math.round(n * 100) / 100);
  return { stand: [pick.x, pick.z], look: [cx, cz], path: `/?start=${f(pick.x)},${f(pick.z)},${f(cx)},${f(cz)}` };
}
