import type { Box } from "./caves";
import type { HookCall } from "./plan";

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
export const motionEnabled = false;

export function needsSurvey(calls: HookCall[]) {
  void calls;
  return false;
}

export function intersects(motion: Motion, box: Box) {
  void motion; void box;
  return false;
}

export function contactPoint(position: Location, home: Location, motion: Motion | undefined,
  sample: number | undefined, now: number): Location | null {
  void home; void sample; void now;
  return motion ? null : position;
}
