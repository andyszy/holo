import type { Box } from "./caves";
import type { HookCall, Vec3 } from "./plan";
import type { PlacementInput, ResolvedObject } from "./placement";
import { TERRAIN_HALF_SIZE } from "./terrain";

export interface OceanRoute {
  radius: number;
  period: number;
  phase: number;
  bow: number;
}

export interface Motion {
  radius: number;
  period: number;
  phase: number;
  yaw: number;
  inner: number;
  outer: number;
  blocked: boolean;
}

export type Obstacle = Box & { id?: string; motion?: Motion };
export type Location = { x: number; y: number; z: number };
export const motionEnabled = true;
const TAU = 2 * Math.PI;

export function needsSurvey(calls: HookCall[]) {
  return calls.some(c => (c.hook === "object.place" || c.hook === "object.revise") && !!c.route);
}

export function intersects(motion: Motion, box: Box) {
  const { min, max } = box;
  const near = Math.hypot(Math.max(0, min[0], -max[0]), Math.max(0, min[2], -max[2]));
  const far = Math.hypot(Math.max(-min[0], max[0]), Math.max(-min[2], max[2]));
  return near <= motion.outer && far >= motion.inner;
}

export function checkRoute(route: OceanRoute, o: ResolvedObject, input: PlacementInput): Motion | string {
  const survey = input.caveContext;
  if (!survey || survey.incomplete) return "The full ocean survey is unavailable.";
  const { radius, period, phase, bow } = route;
  if (o.instances || o.handle || o.name.startsWith("Quadcopter: ") || o.name.startsWith("Photo booth: ") ||
      o.position[1] !== 0 || o.rotation[0] || o.rotation[2])
    return "Use one upright, unprotected mesh with its origin at sea level, not a booth or aircraft.";
  if (input.calls.filter(c => c.hook.startsWith("object.")).length !== 1)
    return "Place or revise a sailing object on its own.";
  const yaw = -bow;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // At phase zero the ship points east from the south. All later poses
  // rotate this same envelope about the island, preserving every radius.
  let inner = radius, outer = radius;
  for (const x of [o.bounds.min[0], o.bounds.max[0]]) {
    for (const z of [o.bounds.min[2], o.bounds.max[2]]) {
      const dx = x - o.position[0], dz = z - o.position[2];
      const south = radius + c * dz - s * dx;
      inner = Math.min(inner, south);
      outer = Math.max(outer, Math.hypot(c * dx + s * dz, south));
    }
  }
  if (!(inner > Math.SQRT2 * TERRAIN_HALF_SIZE && outer <= input.worldRadius))
    return "Keep the whole sweep beyond the island terrain and inside the world.";
  if (TAU * outer > period) return "The outer edge may travel at most one metre per second.";
  const motion = { radius, period, phase, yaw, inner, outer, blocked: false };
  for (const p of input.protectedThings) {
    const d = Math.hypot(...p.center);
    if (d + p.keepClearMeters >= inner && d - p.keepClearMeters <= outer) return "The lap crosses protected ground.";
  }
  let active = 0;
  for (const box of survey.standing) {
    if (o.object && box.id === o.object) continue;
    if (intersects(motion, box)) return "The lap crosses another build. Choose a different radius.";
    if (box.motion && !box.motion.blocked) {
      active++;
      if (box.motion.outer >= inner && box.motion.inner <= outer) return "Two sailing paths overlap.";
    }
  }
  if (active >= 3) return "Three routes are already active.";
  return motion;
}

export function poseAt(m: Motion, seconds: number) {
  const angle = TAU * (m.phase + (seconds % m.period) / m.period);
  const yaw = angle + m.yaw;
  return { x: m.radius * Math.sin(angle), z: m.radius * Math.cos(angle), yaw, c: Math.cos(yaw), s: Math.sin(yaw) };
}

export function moveVertex(out: Vec3, point: Vec3, home: Vec3, pose: ReturnType<typeof poseAt>) {
  const dx = point[0] - home[0], dz = point[2] - home[2];
  out[0] = pose.x + pose.c * dx + pose.s * dz;
  out[2] = pose.z + pose.c * dz - pose.s * dx;
}

export function contactPoint(position: Location, home: Location, motion: Motion | undefined,
  sample: number | undefined, now: number): Location | null {
  if (!motion || motion.blocked) return position;
  if (sample === undefined || !Number.isFinite(sample) || Math.abs(now - sample) > 0.5) return null;
  const p = poseAt(motion, sample);
  const dx = position.x - p.x, dz = position.z - p.z;
  return { x: home.x + p.c * dx - p.s * dz, y: position.y, z: home.z + p.c * dz + p.s * dx };
}
