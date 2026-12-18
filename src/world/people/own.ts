import type { Matrix4 } from "three";

/**
 * Your own figure, for the view from behind (src/world/view/thirdPerson.ts).
 * People.ts draws it with everyone else, in the same instanced meshes, from
 * this record, which its owner rewrites in place every frame: no track, no
 * delay, no name over the head.
 */
export interface OwnBody {
  portraitPose?: Matrix4;
  seated?: boolean;
  /** The name the figure is dressed from: yours, or a visitor's made-up one. */
  name: string;
  /** Feet. */
  x: number;
  y: number;
  z: number;
  /** The way the figure faces (the walker's convention: facing (-sin h, 0, -cos h)). */
  heading: number;
  /** 0 hidden (first person) to 1 drawn. */
  visible: number;
}
