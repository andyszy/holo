/**
 * What the browser draws for building: placed objects, construction sites and
 * draft previews. All of it is data from the server; the browser never runs
 * code a citizen or agent wrote.
 */
import type { MeshData } from "../../hooks/mesh";
import type { MaterialGraph } from "../../hooks/materials";

export type Vec3 = [number, number, number];

/** A text plaque or sign carried by an object. Drawn by the browser as text in a canvas. */
export interface PlaqueSpec {
  /** Plain text. Line breaks ("\n") start new lines. Never HTML. */
  text: string;
  /** Width in metres. */
  width: number;
  /** Height in metres; when absent it follows from the text. */
  height?: number;
  /** "bronze" (embossed cast plaque) or "painted" (painted board). */
  style?: "bronze" | "painted";
  /** Where the plaque sits, in the object's own space (metres, Y up). */
  position?: Vec3;
  /** Rotation about Y in the object's own space, radians (the plaque faces +Z before it). */
  rotationY?: number;
}

export interface Drawable {
  motion?: import("../../hooks/motion").Motion;
  revision?: string | null;
  portal?: string;
  walkable?: import("../../hooks/walkable").Surface[];
  cave?: import("../../hooks/caves").Cave;
  id: string;
  /** URL of a GLB with named material slots (material names are slot names). */
  meshUrl?: string;
  /** Or the checked mesh itself. */
  mesh?: MeshData;
  /** Slot name -> validated material graph. */
  slots: Record<string, MaterialGraph>;
  position: Vec3;
  rotationY?: number;
  /** Full rotation as a quaternion (x, y, z, w); wins over rotationY. */
  quaternion?: [number, number, number, number];
  scale?: number | Vec3;
  /**
   * Per-instance transforms: 16 floats (a column-major 4x4 matrix, the object's
   * own space) per instance. When present the mesh is drawn once per instance.
   */
  instances?: Float32Array;
  plaque?: PlaqueSpec;
  /** World time (seconds) the object landed; it fades in from then. Absent: already there. */
  landedAt?: number;
}

export interface Site {
  id: string;
  /** Centre of the site on the ground (y is ignored; the marker follows the terrain). */
  position: Vec3;
  /** Radius of the plot, metres. */
  radius: number;
  /** What is being built, in a few words. */
  title: string;
  builderName: string;
  etaMinutes: number;
  /** World time (seconds) construction started. */
  startedAt: number;
}
