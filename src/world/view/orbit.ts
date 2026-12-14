/**
 * The maths of the view from behind, kept apart from three and the page so it
 * can be tested on its own. Angles are radians. Yaw follows the walker: a
 * heading h faces (-sin h, 0, -cos h), and "behind" a person facing h is
 * (sin h, 0, cos h). Pitch is the camera's: negative looks down.
 */

/** The camera orbits this far above the feet: about head height. */
export const PIVOT_HEIGHT = 1.5;
/** A swimmer's head rides this much higher than their feet would put it (islet.ts swimLift). */
export const SWIM_PIVOT_LIFT = 0.4;
/** The camera looks at a point this far above the pivot, so the person stands a little below the middle of the screen. */
export const AIM_ABOVE = 0.25;
/** The camera's pitch when the view from behind first opens: a little from above. */
export const DEFAULT_PITCH = -0.12;
/** How far down a drag may tilt the camera: steep, but never straight overhead. */
export const PITCH_MIN = -1.15;
/** How far up: low behind the person, never under their feet. */
export const PITCH_MAX = 0.42;
/** Never closer to the head than this, in metres (closer than the camera's near plane would cut the head). */
export const MIN_DISTANCE = 0.75;
/** The camera keeps this far above the ground along its line to the head, in metres. */
export const GROUND_CLEARANCE = 0.3;
/** The camera keeps this far above the sea's surface, in metres. */
export const SEA_CLEARANCE = 0.45;
/** The tallest figure, hat and bird on top (islet.ts: 1.6 to 1.8 m, hats to about 1.96 m)... */
export const PERSON_HEIGHT = 1.96;
/** ...fills about this share of the screen's height, so a 1.7 m person fills about a third. */
export const SCREEN_SHARE = 0.39;

/** Wrap an angle into (-pi, pi]. */
export function wrapAngle(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t < 0 ? t + 2 * Math.PI : t) - Math.PI;
}

/** Keep a drag's pitch inside the orbit's limits. */
export function clampPitch(pitch: number): number {
  return Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch));
}

/**
 * How far back the camera sits so a person PERSON_HEIGHT tall fills
 * SCREEN_SHARE of the screen's height, for a vertical field of view in degrees.
 */
export function frameDistance(fovDegrees: number): number {
  const half = (Math.max(10, Math.min(120, fovDegrees)) * Math.PI) / 360;
  return PERSON_HEIGHT / SCREEN_SHARE / (2 * Math.tan(half));
}

/**
 * The steepest the camera may look up from `pivotY` at distance `d` and keep
 * `floorY` (the sea's surface plus clearance) under it. The camera rises to
 * stay over the water instead of dropping into it.
 */
export function pitchOverFloor(pitch: number, pivotY: number, d: number, floorY: number): number {
  if (!(d > 0)) return pitch;
  const s = Math.max(-1, Math.min(1, (pivotY - floorY) / d));
  return Math.min(pitch, Math.asin(s));
}

/** The unit vector from the pivot back toward the camera, for camera yaw and pitch. */
export function backDirection(yaw: number, pitch: number, out: { x: number; y: number; z: number }) {
  const c = Math.cos(pitch);
  out.x = Math.sin(yaw) * c;
  out.y = -Math.sin(pitch);
  out.z = Math.cos(yaw) * c;
  return out;
}

/**
 * How far the camera may stand from the pivot (px, py, pz) along the unit
 * direction (bx, by, bz), up to `want`, with every point of the line between
 * them `clearance` above the ground. The line is walked in steps and the first
 * blocked step is narrowed down by halving, so a steep slope or a ridge behind
 * the person pulls the camera in front of it. Never less than MIN_DISTANCE.
 * Allocates nothing.
 */
export function clearDistance(
  px: number,
  py: number,
  pz: number,
  bx: number,
  by: number,
  bz: number,
  want: number,
  ground: (x: number, z: number) => number,
  clearance = GROUND_CLEARANCE,
): number {
  const steps = 12;
  let ok = 0;
  for (let k = 1; k <= steps; k++) {
    const t = (want * k) / steps;
    if (py + by * t >= ground(px + bx * t, pz + bz * t) + clearance) {
      ok = t;
      continue;
    }
    let lo = ok;
    let hi = t;
    for (let i = 0; i < 5; i++) {
      const mid = (lo + hi) / 2;
      if (py + by * mid >= ground(px + bx * mid, pz + bz * mid) + clearance) lo = mid;
      else hi = mid;
    }
    return Math.max(MIN_DISTANCE, Math.min(want, lo));
  }
  return want;
}

/** Move `from` toward `to` (angles) by the share an exponential ease of `rate` per second gives over `dt`. */
export function easeAngle(from: number, to: number, dt: number, rate: number): number {
  return from + wrapAngle(to - from) * (1 - Math.exp(-Math.max(0, dt) * rate));
}

/** The same for plain numbers. */
export function ease(from: number, to: number, dt: number, rate: number): number {
  return from + (to - from) * (1 - Math.exp(-Math.max(0, dt) * rate));
}

/** The heading that faces along a horizontal movement (dx, dz). */
export function headingOf(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

/**
 * How strongly the camera swings back behind a walking person, 0 to 1: full
 * when they walk away from the camera, nothing when they walk sideways or
 * toward it (turning the camera then would send them round in circles, or
 * spin the view to face the way they came).
 */
export function followWeight(cameraYaw: number, walkHeading: number): number {
  const c = Math.max(0, Math.cos(wrapAngle(walkHeading - cameraYaw)));
  return c * c * c * c;
}
