import type { PlacementInput } from "./placement";
import type { Vec3 } from "./plan";
import { groundHeight } from "./terrain";
import { Noise2D } from "../world/prng";

export type Cell = [number, number];
export interface Cave {
  mouth: Cell;
  floor: number;
  height: number;
  cells: Cell[];
  /** [floor, clear height] at successive grid lines north of the ramp. */
  profile?: Cell[];
}
export type CaveCall = ({ hook: "cave.carve"; object?: string } & Cave) | { hook: "cave.refill"; object: string };
export type Box = { min: Vec3; max: Vec3 };
export interface CaveContext {
  pads?: import("./portals").Pad[];
  caves: { id: string; mine: boolean; cave: Cave }[];
  standing: import("./motion").Obstacle[];
  present: { x: number; z: number }[];
  body: number;
  beach: number;
  incomplete: boolean;
}

export const CELL = 1.75;
export const RUN = 6;
// The relief stays inside this margin, leaving room for the camera at a wall.
export const WALL = 0.28;
export const CLEAR = WALL + 0.19;
const cell = (v: unknown): v is Cell =>
  Array.isArray(v) && v.length === 2 && v.every(n => Number.isInteger(n) && Math.abs(n) <= 70);

export function caveShape(c: CaveCall) {
  return caveStructure(c) && (c.hook === "cave.refill" || c.cells.length <= 160);
}

export function caveStructure(c: CaveCall) {
  if (c.object !== undefined && (typeof c.object !== "string" || !c.object || c.object.length > 128)) return false;
  if (c.hook === "cave.refill") return !!c.object;
  return cell(c.mouth) && Number.isFinite(c.floor) && Number.isFinite(c.height) &&
    Array.isArray(c.cells) && c.cells.length > 0 && c.cells.every(cell) &&
    (c.profile === undefined || (Array.isArray(c.profile) && c.profile.length <= 160 &&
      c.profile.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))));
}

export function footprint(c: Cave): Box {
  const [x, z] = c.mouth;
  const xs = [x - 2, x + 2, ...c.cells.map(p => p[0])];
  return {
    min: [Math.min(...xs) * CELL, Math.min(c.floor, ...c.profile?.map(p => p[0]) ?? []), Math.min(...c.cells.map(p => p[1])) * CELL],
    max: [(Math.max(...xs) + 1) * CELL, c.floor + c.height, (z + 2) * CELL],
  };
}

export function caveBounds(c: Cave): Box {
  const box = footprint(c);
  box.max[1] = Math.max(box.max[1], ...tiles(c).flatMap(t => t.surface), ...capTiles(c).flatMap(t => t.ridge));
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

// A basalt brow ties into the original hillside at its sides and back.
// Its south edge has two elevations: the threshold and the walkable top.
export function capTiles(c: Cave) {
  const [x, z] = c.mouth;
  const caps = [];
  for (let i = x - 2; i <= x + 2; i++) for (let j = z - 3; j < z; j++) {
    const original = surfaceAt(i, j);
    const floor = original.map((h, k) => {
      const a = i + k % 2, depth = z - j - Math.floor(k / 2);
      if (a < x - 1 || a > x + 2 || depth >= 3) return h;
      const rise = a === x - 1 ? 1.48 : a === x + 2 ? 2.91 : [3.39, 3.96, 3.14][depth]!;
      return Math.fround(Math.max(h, terrain(a, z) + rise + basalt.sample(a * 1.3, depth + 0.31) * 0.8));
    });
    const ridge = [];
    for (let b = 0; b <= steps; b++) for (let a = 0; a <= steps; a++) {
      const u = i + a / steps, v = j + b / steps;
      const edge = Math.min(u - x + 2, x + 3 - u, v - z + 3);
      const ledge = basalt.sample(u * 1.7, v * 1.9) + 0.48 * basalt.sample(u * 4.5, v * 4.5);
      const y = interpolate(floor, a / steps, b / steps, 0, 2);
      ridge.push(y + clamp(edge * 2) * clamp(0.42 + ledge) * 0.72);
    }
    caps.push({ i, j, floor, original, ridge });
  }
  return caps;
}

export function capHeight(cap: ReturnType<typeof capTiles>[number], x: number, z: number) {
  const u = (x / CELL - cap.i) * steps, v = (z / CELL - cap.j) * steps;
  const i = Math.min(steps - 1, Math.floor(u)), j = Math.min(steps - 1, Math.floor(v));
  const k = j * (steps + 1) + i;
  return interpolate(cap.ridge, u - i, v - j, k, steps + 1);
}

// Corners NW, NE, SW, SE; like the island, split across NE-SW.
export function tiles(c: Cave) {
  const [x, z] = c.mouth;
  const caps = capTiles(c);
  const ramp = Array.from({ length: RUN }, (_, i): Cell => [x, z - i - 1]);
  return [...ramp, ...c.cells].map(([i, j], index) => {
    const slope = index < RUN;
    const points: Cell[] = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];
    const surface = caps.find(t => t.i === i && t.j === j)?.floor ?? surfaceAt(i, j);
    const line = (b: number) => c.profile?.[z - RUN - b - 1];
    const floor = points.map(([a, b]) => slope
      ? Math.fround(c.floor + (terrain(a, z) - c.floor) * Math.min(1, (b - z + RUN) / (RUN - 1)))
      : line(b)?.[0] ?? c.floor);
    const roof = points.map(([, b], k) => floor[k]! + (line(b)?.[1] ?? c.height));
    return { i, j, slope, mouth: index === 0, floor, roof, surface, cave: c };
  });
}

export function tileHeight(t: Pick<Tile, "i" | "j" | "floor">, x: number, z: number) {
  const u = x / CELL - t.i, v = z / CELL - t.j;
  return interpolate(t.floor, u, v, 0, 2);
}

function interpolate(f: number[], u: number, v: number, k: number, stride: number) {
  return u + v <= 1
    ? f[k]! * (1 - u - v) + f[k + 1]! * u + f[k + stride]! * v
    : f[k + stride + 1]! * (u + v - 1) + f[k + 1]! * (1 - v) + f[k + stride]! * (1 - u);
}

const basalt = new Noise2D(314159);
const steps = 4;
const wallRows = 11;
const wallCols = 6;
const bend = 0.82;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

// Round off the outside of a bend while keeping each cell's centreline clear.
export function clearsBend(t: Tile, x: number, z: number, map: ReadonlyMap<string, Tile>) {
  const dx = x / CELL - t.i - 0.5, dz = z / CELL - t.j - 0.5;
  const a = bend - CELL * (0.5 - Math.abs(dx)), b = bend - CELL * (0.5 - Math.abs(dz));
  if (a <= 0 || b <= 0 || (t.mouth && dz > 0) ||
      map.has(key(t.i + Math.sign(dx), t.j)) || map.has(key(t.i, t.j + Math.sign(dz)))) return true;
  return Math.hypot(a, b) <= bend - CLEAR;
}

export function caveTriangleCount(c: Cave) {
  const cells = new Set(c.cells.map(([i, j]) => key(i, j)));
  const perimeter = c.cells.reduce((n, [i, j]) => n + directions.filter(([x, z]) => !cells.has(key(i + x, j + z))).length, 0);
  return 2 * steps * (steps * (2 * (RUN + cells.size) + 15) + 8 * 5) +
    2 * wallCols * wallRows * (2 * RUN + perimeter - 1);
}

export function caveTriangles(c: Cave, shading?: number[]) {
  const list = tiles(c);
  const lookup = new Map(list.map(t => [key(t.i, t.j), t]));
  const out: number[] = [];
  const entrance = c.mouth[1];
  const edges = list.flatMap(t => directions.flatMap(([dx, dz]) => {
    if (lookup.has(key(t.i + dx, t.j + dz)) || (t.mouth && dz === 1)) return [];
    return [{ x: t.i + (1 + dx) / 2, z: t.j + (1 + dz) / 2, dx, dz }];
  }));
  // Only walls within one cell can affect the vault or contact shadow.
  let nearby = edges;
  const rim = (u: number, v: number) => {
    let d = 2;
    for (const { x, z, dx, dz } of nearby) {
      const a = Math.max(0, Math.abs(u - x) - Math.abs(dz) / 2);
      const b = Math.max(0, Math.abs(v - z) - Math.abs(dx) / 2);
      d = Math.min(d, a * a + b * b);
    }
    return Math.sqrt(d) * CELL;
  };
  // Vertex heights are bounded by the same piecewise-linear ground triangles.
  // At shared edges both cells evaluate the same point, including the portal.
  const vault = (t: Tile, u: number, v: number) => {
    const top = tileHeight({ ...t, floor: t.surface }, u * CELL, v * CELL);
    const rise = Math.sqrt(clamp(rim(u, v) / 1.65));
    const rough = basalt.sample(u * 1.7, v * 1.7) * 0.39 + basalt.sample(u * 5, v * 5) * 0.17;
    const roof = tileHeight({ ...t, floor: t.roof }, u * CELL, v * CELL);
    const ledge = clamp(0.32 + rough + 0.25 * basalt.sample(u * 0.62, v * 0.72));
    return roof + Math.max(0, Math.min(top - roof - 0.5, ledge + rise * (1.1 + rough)));
  };
  type Vertex = [number, number, number, number, number, number];
  function patch(rows: number, make: (s: number, r: number) => Vertex, cols = steps) {
    const grid: Vertex[] = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const p = make(i / cols, j / rows);
      grid.push(p);
      if (!i || !j) continue;
      const k = grid.length - 1;
      for (const index of [k - cols - 2, k - 1, k - cols - 1, k - cols - 1, k - 1, k]) {
        const [x, y, z, ao, path, light] = grid[index]!;
        out.push(x, y, z);
        shading?.push(ao, path, light);
      }
    }
  }
  for (const cap of capTiles(c)) {
    patch(steps, (s, r) => {
      const x = (cap.i + s) * CELL, z = (cap.j + r) * CELL;
      const edge = Math.min(cap.i + s - c.mouth[0] + 2, c.mouth[0] + 3 - cap.i - s, cap.j + r - entrance + 3);
      return [x, capHeight(cap, x, z), z, 0.97, -clamp(1 - edge), 1];
    });
    if (cap.j !== entrance - 1) continue;
    patch(8, (s, r) => {
      const u = cap.i + s, x = u * CELL, z = entrance * CELL;
      const center = cap.i === c.mouth[0];
      const base = center ? vault(list[0]!, u, entrance) : tileHeight({ ...cap, floor: cap.original }, x, z);
      const top = capHeight(cap, x, z);
      const rib = basalt.sample(x * 1.4, r * 3.4);
      const y = base + (top - base) * (r + Math.sin(Math.PI * r) * rib * 0.088);
      const edge = Math.abs(u - c.mouth[0] - 0.5);
      const swell = Math.sin(Math.PI * r) * clamp(Math.abs(edge - 0.5) * 4) * clamp((2.5 - edge) * 2);
      const moss = center ? 0 : clamp((edge - 1.4) * 0.9 + 0.38 - r);
      return [x, y, z + swell * (0.22 + rib * 0.16), 0.56 + rib * 0.38 + r * 0.38, -moss, 1];
    });
  }
  for (const t of list) {
    nearby = edges.filter(e => Math.abs(e.x - t.i - 0.5) <= 2 && Math.abs(e.z - t.j - 0.5) <= 2);
    const bounce = (u: number, v: number) => Math.exp(-0.38 * Math.hypot(u - c.mouth[0] - 0.5, v - entrance));
    patch(steps, (s, r) => {
      const u = t.i + s, v = t.j + r;
      const d = rim(u, v);
      return [u * CELL, tileHeight(t, u * CELL, v * CELL), v * CELL,
        0.19 + 0.81 * clamp(d / 0.86), 1, bounce(u, v)];
    });
    patch(steps, (s, r) => {
      const u = t.i + s, v = t.j + r;
      const daylight = clamp(1 - (entrance - v) * 2);
      return [u * CELL, vault(t, u, v), v * CELL, 0.23 + 0.5 * clamp(rim(u, v)) + 0.22 * daylight, 0, bounce(u, v)];
    });
    directions.forEach(([dx, dz]) => {
      const other = lookup.get(key(t.i + dx, t.j + dz));
      if (other || (t.mouth && dz === 1)) return;
      const heights = Array.from({ length: steps + 1 }, (_, k) => vault(t,
        t.i + (1 + dx) / 2 + dz * (k / steps - 0.5), t.j + (1 + dz) / 2 - dx * (k / steps - 0.5)));
      patch(wallRows, (fraction, row) => {
        // Extra samples around each nose, with the same roof knots as the vault.
        const s = fraction === 0.5 ? 0.5 : fraction < 0.5 ? fraction * 0.75 : 1 - (1 - fraction) * 0.75;
        const u = t.i + (1 + dx) / 2 + dz * (s - 0.5);
        const v = t.j + (1 + dz) / 2 - dx * (s - 0.5);
        const x = u * CELL, z = v * CELL;
        const bottom = tileHeight(t, x, z);
        const top = (heights[Math.floor(s * steps)]! + heights[Math.ceil(s * steps)]!) / 2;
        // Close under the flared foot, including where the slope crosses a diagonal.
        const r = Math.max(0, (row * wallRows - 1) / (wallRows - 1));
        const end = row === 0 || r === 1 || v === entrance;
        const h = 0.5 - 0.5 * Math.cos(Math.PI * r);
        const y = bottom + (top - bottom) * (h + (end ? 0 : 0.038 * Math.sin(Math.PI * r) * basalt.sample(x + z, r * 12)));
        const spur = basalt.sample(x * 0.87 + y, z * 0.83) + 0.38 * basalt.sample(x + z, y * 3);
        const roll = Math.pow(Math.abs(2 * r - 1), 3);
        const inset = WALL * clamp(0.34 + 0.59 * spur + roll) + (r < 0.3 ? roll * 0.16 : 0);
        const sign = s < 0.5 ? -1 : 1;
        const tx = dz * sign, tz = -dx * sign;
        const distance = Math.min(s, 1 - s) * CELL;
        const adjacent = lookup.has(key(t.i + tx, t.j + tz));
        let normal = inset, tangent = 0;
        if (!adjacent && !(t.mouth && tz === 1) && distance < bend) {
          // Both faces trace the same arc, meeting on its diagonal.
          const angle = Math.PI / 4 * (1 - distance / bend);
          normal = bend - (bend - inset) * Math.cos(angle);
          tangent = bend - distance - (bend - inset) * Math.sin(angle);
        } else if (adjacent && lookup.has(key(t.i + tx + dx, t.j + tz + dz))) {
          // Round a projecting nose out into the passage, never into uncut rock.
          const radius = WALL * clamp(0.72 + 0.46 * spur + roll) + (r < 0.3 ? roll * 0.16 : 0);
          const angle = Math.PI / 4 * clamp(1 - distance / 0.35);
          const weight = clamp(1 - distance / bend);
          normal = (inset + (radius - inset) * weight) * Math.cos(angle);
          tangent = -radius * Math.sin(angle);
        }
        const px = end ? x : x - dx * normal - tx * tangent;
        const pz = end ? z : z - dz * normal - tz * tangent;
        const base = tileHeight(t, px, pz);
        const toe = clamp(1 - h * 4);
        const contact = 0.22 + 0.78 * clamp(Math.min(y - bottom, top - y) * 2);
        const dust = toe ? 0.19 + 0.81 * clamp(rim(px / CELL, pz / CELL) / 0.86) : 0;
        const jamb = clamp(1 - (entrance - v) * 2.5);
        const shade = contact * (0.94 + 0.2 * spur);
        return [px, y + (base - bottom) * toe + (r === 0 && !end ? 0.008 : 0), pz,
          toe * dust + (1 - toe) * (shade + jamb * (0.52 + spur * 0.24 - shade)), toe, bounce(u, v)];
      }, wallCols);
    });
  }
  return out;
}

function passage(c: Cave, ctx: CaveContext, input: PlacementInput) {
  const [x, z] = c.mouth;
  if (c.profile && c.profile.length !== z - RUN - Math.min(...c.cells.map(p => p[1])))
    return "Give one floor and clear height per row beyond the ramp.";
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
  if ([...surfaceAt(x, z), ...surfaceAt(x, z + 1)].some(h => h <= ctx.beach) ||
      capTiles(c).some(t => t.original.some(h => h <= ctx.beach)) ||
      lip.some((h, k) => terrain(x + k, z + 1) <= ctx.beach || Math.abs(h - terrain(x + k, z + 1)) > CELL ||
        terrain(x + k, z - 2) < h + 1.25) || terrain(x, z + 1) + terrain(x + 1, z + 1) >= lip[0]! + lip[1]!)
    return "Face uphill from a lower dry approach. The hill must rise 1.25 m within two squares.";
  if (Math.abs(lip[0]! - lip[1]!) > CELL / 2 || lip.some(h => h <= c.floor || h - c.floor > CELL * (RUN - 1) / 2))
    return "The ramp must descend, with at most one metre of fall in two along either axis.";
  for (const t of tiles(c)) {
    if (t.surface.some(h => h <= ctx.beach)) return "No cuts on or under the beach.";
    if (t.floor.some((h, k) => h < input.law.lowestBaseMeters || t.roof[k]! > input.law.highestTopMeters ||
        t.roof[k]! + 1e-9 < Math.max(0, h) + ctx.body + 0.25))
      return "Leave a full body and a quarter metre of air above both floor and sea level.";
    if (!t.slope && Math.abs(t.floor[0]! - t.floor[2]!) > CELL / 2)
      return "Passages may rise or fall at most one in two.";
    if (t.surface.some((h, k) => h < t.roof[k]! + 0.5))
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
    ? { mouth: call.mouth, cells: call.cells, floor: call.floor, height: call.height,
        ...(call.profile ? { profile: call.profile } : {}) } : null;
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
  if (!inside(footprint(c), b.min[0], b.min[2])) return false;
  const cells = new Set(tiles(c).filter(t => !t.slope && t.floor.every(h => h === t.floor[0]) &&
    b.min[1] >= Math.max(0, ...t.floor) + body + 0.15 && b.max[1] <= Math.min(...t.roof)).map(t => key(t.i, t.j)));
  const margin = bend - (bend - WALL) * Math.SQRT1_2;
  for (let i = Math.floor((b.min[0] - margin) / CELL); i <= Math.floor((b.max[0] + margin) / CELL); i++)
    for (let j = Math.floor((b.min[2] - margin) / CELL); j <= Math.floor((b.max[2] + margin) / CELL); j++)
      if (!cells.has(key(i, j))) return false;
  return true;
}
