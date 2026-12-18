import type { Point } from "./flight";
import type { HookCall, Vec3 } from "./plan";
import type { MeshCheck } from "./gameplay";
import type { PlacementInput } from "./placement";
import { groundHeight } from "./terrain";
import type { Box } from "./caves";
import { overlaps } from "./caves";
import { boxMeetsCircle } from "./sand";

export const portalsEnabled = true;

export type Pad = { id: string; position: Point; kind: string; mine: boolean };
export type Crossing = { outside: Point; destination: string };

export function needsSurvey(call: HookCall) {
  return call.hook.startsWith("cave.") || (call.hook === "object.place" && !!call.portal);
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

export function checkLanding(input: PlacementInput, label: string, [x, y, z]: Vec3, { min, max }: Box) {
  const survey = input.caveContext;
  if (!survey?.pads || survey.incomplete || !input.site || input.site.protectedId)
    return "Claim an ordinary site first. The landing needs a complete survey.";
  if (input.calls.filter(c => c.hook.startsWith("object.")).length !== 1)
    return "Place each portal in a plan of its own.";
  if (survey.pads.filter(p => p.mine && p.kind === `portal_${label}`).length >= 2)
    return "You already have two ends with this label. Remove one before replacing it.";
  const center = { x, y, z };
  if (min[0] !== x - 2 || min[2] !== z - 2 || max[0] !== x + 2 || max[2] !== z + 2 || max[1] !== y || y < 0.25)
    return "Use a four metre square deck centred on its position with the top there, at least 25 cm above sea level.";
  if (Math.abs(x - 39) <= 18 && Math.abs(z - 9) <= 25)
    return "Keep the landing clear of Noeul Village's buildings and paths.";
  if (survey.pads.some(p => overlaps(landing(p.position), { min, max })) ||
      survey.standing.some(box => obstructs(box, center)))
    return "Leave a clear landing with headroom, away from other portals.";
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
    if (groundHeight(x + i / 4, z + j / 4) > y - 0.1)
      return "Keep the deck at least ten centimetres above the terrain across its full width.";
  }
}

/** Two upward triangles cover the square iff their shared edge is a diagonal. */
export function checkDeck({ bounds: { min, max }, feature }: MeshCheck) {
  const corners = feature.faces.map(f => [f.a, f.b, f.c].map(([x, y, z]) =>
    y === max[1] && (x === min[0] || x === max[0]) && (z === min[2] || z === max[2])
      ? Number(x === max[0]) + 2 * Number(z === max[2]) : -1));
  const [a, b] = corners;
  const common = a?.filter(n => b?.includes(n)) ?? [];
  if (corners.length !== 2 || corners.flat().includes(-1) || common.length !== 2 || common[0]! + common[1]! !== 3)
    return "Mark the two upward triangles covering the entire top, joined along a diagonal.";
}
