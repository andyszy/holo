import { PerspectiveCamera } from "three";
import type { MovementLaw } from "../law/types";
import type { Vec3 } from "../hooks/plan";
import { heightAt, type Surface } from "../hooks/walkable";
import { Surfaces } from "../world/surfaces";
import { Walker } from "../world/walker";

interface Floor {
  id: string;
  name: string;
  call?: number;
  walkable: Surface[];
}

function boundary(floor: Floor) {
  const edges = new Map<string, { floor: Floor; face: Surface; p: Vec3; q: Vec3; left: number }>();
  for (const face of floor.walkable) {
    const { a, b, c } = face;
    for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
      if (!edges.delete(`${q}:${p}`)) edges.set(`${p}:${q}`, { floor, face, p, q, left: Math.min(p[0], q[0]) });
    }
  }
  return [...edges.values()];
}

type Edge = ReturnType<typeof boundary>[number];
const NEAR = 0.25;
const TICK = 1 / 120;

/** Probe the shared span, not just the midpoint: one side of a sloping join can fail. */
function* lanes(a: Edge, b: Edge) {
  const dx = a.q[0] - a.p[0], dz = a.q[2] - a.p[2];
  const length = Math.hypot(dx, dz);
  const ux = dx / length, uz = dz / length;
  const along = (v: Vec3) => (v[0] - a.p[0]) * ux + (v[2] - a.p[2]) * uz;
  const start = along(b.p), end = along(b.q);
  // Upward triangles have opposite winding along a join.
  if (start - end < 0.95 * Math.hypot(b.q[0] - b.p[0], b.q[2] - b.p[2])) return;
  const low = Math.max(0, end), high = Math.min(length, start);
  if (high - low < 0.1) return;
  for (const fraction of [0.5, 0.2, 0.8]) {
    const d = low + (high - low) * fraction;
    const x = a.p[0] + ux * d, z = a.p[2] + uz * d;
    const t = (start - d) / (start - end);
    const gap = (b.p[0] + (b.q[0] - b.p[0]) * t - x) * -uz + (b.p[2] + (b.q[2] - b.p[2]) * t - z) * ux;
    const rise = b.p[1] + (b.q[1] - b.p[1]) * t - a.p[1] - (a.q[1] - a.p[1]) * d / length;
    if (Math.abs(gap) > NEAR || Math.abs(rise) > 0.5) continue;
    const point = (edge: Edge, distance: number) => {
      const px = x - uz * distance, pz = z + ux * distance;
      return { edge, x: px, z: pz, y: heightAt(edge.face, px, pz) };
    };
    const from = point(a, Math.min(0, gap) - 0.1), to = point(b, Math.max(0, gap) + 0.1);
    if (Number.isFinite(from.y) && Number.isFinite(to.y)) yield { from, to, x, z, rise, gap };
  }
}

/** Short, continuous, no-jump walks using the same support index and physics as the client. */
export function reviewJoins(floors: Floor[], law: MovementLaw, ground: (x: number, z: number) => number) {
  const warnings = new Map<number, string>();
  const edges = floors.flatMap(boundary).sort((a, b) => a.left - b.left);
  const index = new Surfaces();
  index.set(floors);
  const walker = new Walker(new PerspectiveCamera(), law, ground, undefined, index);
  let comparisons = 100_000, walks = 96;
  for (const [i, a] of edges.entries()) {
    const right = Math.max(a.p[0], a.q[0]) + NEAR;
    for (let j = i + 1; j < edges.length && edges[j]!.left <= right; j++) {
      if (--comparisons < 0) return { warnings, limited: true };
      const b = edges[j]!;
      const calls = [a.floor.call, b.floor.call].filter((n): n is number => n !== undefined && !warnings.has(n));
      if (a.floor === b.floor || !calls.length) continue;
      probe: for (const { from, to, x, z, rise, gap } of lanes(a, b)) {
        if (from.y <= ground(from.x, from.z) || to.y <= ground(to.x, to.z)) continue;
        for (const [p, q] of [[from, to], [to, from]] as const) {
          for (const push of [0.8, 1]) {
            if (--walks < 0) return { warnings, limited: true };
            walker.standAt(p.x, p.z, q.x, q.z);
            walker.feet.y = p.y;
            walker.setPad(0, 0);
            walker.update(TICK);
            if (walker.support !== p.edge.floor.id) continue;
            walker.setPad(push, 0);
            const step = push * (push === 1 ? law.runSpeedMetersPerSecond : law.walkSpeedMetersPerSecond) * TICK;
            const ticks = Math.round(Math.hypot(q.x - p.x, q.z - p.z) / step);
            for (let k = 0; k < ticks && walker.grounded; k++) walker.update(TICK);
            if (walker.grounded && walker.support === q.edge.floor.id) continue;
            const label = (e: Edge) => `${e.floor.name} (${e.floor.call === undefined ? e.floor.id : `call ${e.floor.call}`}, face ${e.face.face})`;
            const note = `Walkable join near x=${x.toFixed(3)}, z=${z.toFixed(3)}: ${push === 1 ? "running" : "walking"} from ${label(p.edge)} to ${label(q.edge)} lost continuous support (${Math.abs(gap).toFixed(3)} m ${gap < 0 ? "overlap" : "gap"}, ${Math.abs(rise).toFixed(3)} m height difference). Align the marked edges at the same height or add a marked ramp or landing; test both directions.`;
            for (const call of calls) warnings.set(call, note);
            break probe;
          }
        }
      }
    }
  }
  return { warnings, limited: false };
}
