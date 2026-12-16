import type { PlacementInput } from "./placement";
import type { Vec3 } from "./plan";
import { groundHeight } from "./terrain";

export type Cell = [number, number];
export interface Cave {
  mouth: Cell;
  floor: number;
  height: number;
  cells: Cell[];
}
export type CaveCall = ({ hook: "cave.carve"; object?: string } & Cave) | { hook: "cave.refill"; object: string };
export type Box = { min: Vec3; max: Vec3 };
export interface CaveContext {
  caves: { id: string; mine: boolean; cave: Cave }[];
  standing: Box[];
  present: { x: number; z: number }[];
  body: number;
  beach: number;
  incomplete: boolean;
}

export const CELL = 1.75;
export const RUN = 6;
const cell = (v: unknown): v is Cell =>
  Array.isArray(v) && v.length === 2 && v.every(n => Number.isInteger(n) && Math.abs(n) <= 70);

export function caveShape(c: CaveCall) {
  if (c.object !== undefined && (typeof c.object !== "string" || !c.object || c.object.length > 128)) return false;
  if (c.hook === "cave.refill") return !!c.object;
  return cell(c.mouth) && Number.isFinite(c.floor) && Number.isFinite(c.height) &&
    Array.isArray(c.cells) && c.cells.length > 0 && c.cells.length <= 160 && c.cells.every(cell);
}

export function footprint(c: Cave): Box {
  const [x, z] = c.mouth;
  const xs = [x, ...c.cells.map(p => p[0])];
  return {
    min: [Math.min(...xs) * CELL, c.floor, Math.min(...c.cells.map(p => p[1])) * CELL],
    max: [(Math.max(...xs) + 1) * CELL, c.floor + c.height, (z + 1) * CELL],
  };
}

export function caveBounds(c: Cave): Box {
  const box = footprint(c);
  box.max[1] = Math.max(box.max[1], ...tiles(c).flatMap(t => t.surface));
  return box;
}

export function overlaps(a: { min: number[]; max: number[] }, b: Box) {
  return [0, 2].every(k => !(a.max[k]! < b.min[k]! || a.min[k]! > b.max[k]!));
}

export function inside(b: Box, x: number, z: number) {
  return x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2];
}

export const directions: Cell[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const key = (x: number, z: number) => `${x},${z}`;
export const atCell = (x: number, z: number) => key(Math.floor(x / CELL), Math.floor(z / CELL));
const terrain = (i: number, j: number) => Math.fround(groundHeight(i * CELL, j * CELL));
export type Tile = ReturnType<typeof tiles>[number];
export const surfaceAt = (i: number, j: number) => [terrain(i, j), terrain(i + 1, j), terrain(i, j + 1), terrain(i + 1, j + 1)];

// Corners NW, NE, SW, SE; like the island, split across NE-SW.
export function tiles(c: Cave) {
  const [x, z] = c.mouth;
  const ramp = Array.from({ length: RUN }, (_, i): Cell => [x, z - i - 1]);
  return [...ramp, ...c.cells].map(([i, j], index) => {
    const open = index < RUN;
    const points: Cell[] = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];
    const surface = surfaceAt(i, j);
    const floor = points.map(([a, b]) => open
      ? Math.fround(c.floor + (terrain(a, z) - c.floor) * (b - z + RUN) / RUN)
      : c.floor);
    return { i, j, open, floor, surface, roof: c.floor + c.height, cave: c };
  });
}

export function tileHeight(t: Pick<Tile, "i" | "j" | "floor">, x: number, z: number) {
  const u = x / CELL - t.i, v = z / CELL - t.j;
  const f = t.floor;
  return u + v <= 1
    ? f[0]! * (1 - u - v) + f[1]! * u + f[2]! * v
    : f[3]! * (u + v - 1) + f[1]! * (1 - v) + f[2]! * (1 - u);
}

export function caveTriangles(c: Cave) {
  const list = tiles(c);
  const lookup = new Map(list.map(t => [key(t.i, t.j), t]));
  const out: number[] = [];
  const quad = (a: Vec3, b: Vec3, d: Vec3, e: Vec3) => out.push(...a, ...d, ...b, ...b, ...d, ...e);
  for (const t of list) {
    const point = (k: number, y: number): Vec3 => [(t.i + k % 2) * CELL, y, (t.j + Math.floor(k / 2)) * CELL];
    const lo = (k: number) => point(k, t.floor[k]!);
    const hi = (k: number) => point(k, t.open ? t.surface[k]! : t.roof);
    quad(lo(0), lo(1), lo(2), lo(3));
    if (!t.open) quad(hi(0), hi(2), hi(1), hi(3));
    directions.forEach(([dx, dz], k) => {
      const other = lookup.get(key(t.i + dx, t.j + dz));
      if (other && (!t.open || other.open)) return;
      const a = [0, 1, 3, 2][k]!, b = [1, 3, 2, 0][k]!;
      const base = (n: number) => other ? point(n, other.roof) : lo(n);
      quad(base(a), base(b), hi(a), hi(b));
    });
  }
  return out;
}

function passage(c: Cave, ctx: CaveContext, input: PlacementInput) {
  const [x, z] = c.mouth;
  if (c.floor < input.law.lowestBaseMeters || c.floor <= 0 || c.height < ctx.body + 0.25 ||
      c.floor + c.height > input.law.highestTopMeters) return "Keep a dry floor above sea level and a quarter metre of spare headroom.";
  const remaining = new Set(c.cells.map(([i, j]) => key(i, j)));
  if (remaining.size !== c.cells.length || c.cells.some(([, j]) => j >= z - RUN)) return "Use distinct covered cells north of the ramp.";
  const queue: Cell[] = [[x, z - RUN - 1]];
  while (queue.length) {
    const [i, j] = queue.pop()!;
    if (!remaining.delete(key(i, j))) continue;
    for (const [a, b] of directions) queue.push([i + a, j + b]);
  }
  if (remaining.size) return "Every cell needs an edge-connected walk back to the ramp and daylight.";
  const lip = [terrain(x, z), terrain(x + 1, z)];
  if (lip.some((h, k) => terrain(x + k, z + 1) <= ctx.beach || Math.abs(h - terrain(x + k, z + 1)) > CELL / 2))
    return "Leave a dry, gently sloping square of daylight outside the entrance.";
  if (Math.abs(lip[0]! - lip[1]!) > CELL / 2 || lip.some(h => h <= c.floor || h - c.floor > CELL * RUN / 2))
    return "The ramp must descend, with at most one metre of fall in two along either axis.";
  for (const t of tiles(c)) {
    if (t.surface.some(h => h <= ctx.beach)) return "No cuts on or under the beach.";
    if (t.open ? t.surface.some((h, k) => h < t.floor[k]!) : t.surface.some(h => h < t.roof + 0.5))
      return "Keep the ramp in the hillside and half a metre of intact rock over every covered cell.";
  }
}

export function checkCave(call: CaveCall, input: PlacementInput): string | Cave | null {
  const ctx = input.caveContext;
  const s = input.site;
  if (!ctx || ctx.incomplete || !caveShape(call)) return "A complete survey and a valid cave plan are required.";
  if (!s || s.protectedId) return "Claim an ordinary construction site for the whole cave.";
  const prior = ctx.caves.find(o => o.id === call.object);
  if (call.object !== undefined && !prior?.mine) return "Only the maker may change a standing cave.";
  const next = call.hook === "cave.carve"
    ? { mouth: call.mouth, cells: call.cells, floor: call.floor, height: call.height } : null;
  if (next) {
    const problem = passage(next, ctx, input);
    if (problem) return problem;
  }
  for (const c of [prior?.cave, next]) {
    if (!c) continue;
    const box = caveBounds(c);
    const { min, max } = box;
    if (max.some((a, i) => a - min[i]! > input.law.maxObjectSizeMeters)) return "The cave exceeds the size limit.";
    for (const x of [min[0], max[0]]) for (const z of [min[2], max[2]]) {
      if (Math.hypot(x - s.x, z - s.z) > s.radius || Math.hypot(x, z) > input.worldRadius) return "Keep the cave and its approach inside the site and world.";
    }
    for (const p of input.protectedThings) {
      const dx = Math.max(min[0] - p.center[0], 0, p.center[0] - max[0]);
      const dz = Math.max(min[2] - p.center[1], 0, p.center[1] - max[2]);
      if (Math.hypot(dx, dz) < p.keepClearMeters) return "Protected ground stays clear at every depth.";
    }
    if (ctx.present.some(p => inside(box, p.x, p.z))) return "Someone is still in or above the cave or approach.";
    if (ctx.standing.some(b => overlaps(b, box)) || ctx.caves.some(o => o !== prior && overlaps(footprint(o.cave), box)))
      return "Keep clear of existing builds and caves. Remove decorations before changing a cave.";
  }
  return next;
}

export function decoration(c: Cave, b: Box, body: number) {
  if (b.min[1] < c.floor + body + 0.15 || b.max[1] > c.floor + c.height || !inside(footprint(c), b.min[0], b.min[2])) return false;
  const cells = new Set(c.cells.map(([i, j]) => key(i, j)));
  for (let i = Math.floor(b.min[0] / CELL); i <= Math.floor(b.max[0] / CELL); i++)
    for (let j = Math.floor(b.min[2] / CELL); j <= Math.floor(b.max[2] / CELL); j++)
      if (!cells.has(key(i, j))) return false;
  return true;
}
