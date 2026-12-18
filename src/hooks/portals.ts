import type { Point } from "./flight";
import type { HookCall } from "./plan";
import type { Box } from "./caves";
import { overlaps } from "./caves";
import { boxMeetsCircle } from "./sand";

export const portalsEnabled = false;

export type Pad = { id: string; position: Point; kind: string; mine: boolean };
export type Crossing = { outside: Point; destination: string };

export function needsSurvey(call: HookCall) {
  return call.hook.startsWith("cave.");
}

export function landing({ x, y, z }: Point): Box {
  return { min: [x - 1.5, y - 0.05, z - 1.5], max: [x + 1.5, y + 2, z + 1.5] };
}

export function obstructs(box: { min: number[]; max: number[] }, position: Point) {
  const pad = landing(position);
  return overlaps(box, pad) && box.max[1]! >= pad.min[1] && box.min[1]! <= pad.max[1];
}

export function inSite(position: Point, site: { x: number; z: number; radius: number }) {
  const box = landing(position);
  return boxMeetsCircle(box.min, box.max, site);
}

export function insideRing(p: Point, center: Point) {
  return Math.hypot(p.x - center.x, p.z - center.z) <= 0.8;
}

export function portalKind(kind: string) {
  return /^portal_[a-z][a-z0-9-]{0,23}$/.test(kind);
}
