import type { BuildingLaw, MovementLaw } from "../law/types";
import type { HookCall, Vec3 } from "./plan";
import { underfoot } from "./walkable";
import { portalKind } from "./portals";

/** Gameplay can select faces, not supply vertices or write an object. */
export interface FaceSelection {
  face: number;
  edge?: number;
}

export interface MeshRequest {
  kind: string;
  faces: FaceSelection[];
}

export interface CheckedFace extends FaceSelection {
  a: Vec3;
  b: Vec3;
  c: Vec3;
}

export interface MeshFeature {
  kind: string;
  faces: CheckedFace[];
}

export interface MeshCheck {
  feature: MeshFeature;
  bounds: { min: Vec3; max: Vec3 };
  triangles: number;
  /** Read an indexed vertex in world coordinates, never the underlying file. */
  vertex(index: number): Vec3;
  building: BuildingLaw;
  movement: MovementLaw;
}

export type MeshReview = (input: MeshCheck) => { problem: string } | { rgb: Uint8Array };

export function meshRequest(call: HookCall): MeshRequest | undefined {
  if ((call.hook !== "object.place" && call.hook !== "object.revise") || !call.walkable) return;
  const kind = call.hook === "object.place" && call.portal ? `portal_${call.portal}` : "walkable";
  return { kind, faces: call.walkable.map(({ face, board }) => ({ face, edge: board })) };
}

export function acceptsContact(feature: MeshFeature, { x, y, z }: Readonly<{ x: number; y: number; z: number }>, law: MovementLaw) {
  return (feature.kind === "walkable" || portalKind(feature.kind)) && y >= -law.swimDepthMeters && underfoot(feature.faces, x, y, z);
}
