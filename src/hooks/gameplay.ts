import type { BuildingLaw, MovementLaw } from "../law/types";
import type { HookCall, Vec3 } from "./plan";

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

// Inert until enacted gameplay supplies a selector, a mesh review and a contact rule.
export const meshRequest: (call: HookCall) => MeshRequest | undefined = () => undefined;
export const acceptsContact: (feature: MeshFeature, point: Readonly<{ x: number; y: number; z: number }>, law: MovementLaw) => boolean = () => false;
