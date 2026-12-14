/**
 * The swash: the sheet of water that runs up the beach and drains back.
 *
 * One cycle every SWASH_PERIOD seconds, phased by position so a crest sweeps
 * along the coast and neighbouring stretches lap out of step. The rush up the
 * sand takes RUSH of the cycle; the slower drain takes the rest. Waves come in
 * sets: every SET_PERIOD seconds a few larger ones reach higher up the beach.
 *
 * These are the CPU forms, used by the swim query (Water.surfaceHeight) and
 * the surf sound (sound.ts). swashNode.ts is the same wave in TSL for the
 * water, the wet film and the sand. Keep the two in step.
 *
 * The phase returned is warped so that the water's edge is cos(phase): highest
 * at 0, lowest at pi, falling (draining) on (0, pi), rising (rushing) on (pi, 2pi).
 */

export const SWASH_PERIOD = 8;
/** Fraction of the cycle the water spends running up the sand. */
export const RUSH = 0.3;
/** Period of the wave sets. Both periods divide the shader clock's daily wrap. */
export const SET_PERIOD = 48;
/** Mean height of the water's edge above sea level, metres. */
export const SWASH_MEAN = 0.025;

const TAU = Math.PI * 2;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const wrap = (p: number) => ((p % TAU) + TAU) % TAU;

/** Phase linear in time, radians in [0, 2pi). */
export function swashClock(x: number, z: number, t: number): number {
  const s = ((t % SWASH_PERIOD) + SWASH_PERIOD) % SWASH_PERIOD;
  return wrap(s * (TAU / SWASH_PERIOD) + x * 0.093 - z * 0.061 + Math.sin(z * 0.23) * 0.48
    + Math.sin(x * 0.15 - z * 0.1 + 1.3) * 0.4);
}

/** Bend the linear clock into a quick rush (pi..2pi) and a slow drain (0..pi). */
export function warpSwash(theta: number): number {
  const drain = TAU * (1 - RUSH);
  return theta < drain ? theta * (Math.PI / drain) : Math.PI + (theta - drain) * (Math.PI / (TAU * RUSH));
}

/** Phase of the swash at (x, z), radians in [0, 2pi): edge highest at 0, lowest at pi. */
export function swashPhase(x: number, z: number, t: number): number {
  return warpSwash(swashClock(x, z, t));
}

/** How far the edge rises and falls about SWASH_MEAN, metres. */
export function swashAmplitude(x: number, z: number, t: number): number {
  const set = Math.cos(((t % SET_PERIOD) + SET_PERIOD) % SET_PERIOD * (TAU / SET_PERIOD) + x * 0.031 - z * 0.017);
  return (0.068 + 0.045 * smooth(-40, 50, x)) * (1 + 0.16 * set);
}

/** Height of the water's edge above sea level at (x, z), metres. */
export function swashLevel(x: number, z: number, t: number): number {
  return SWASH_MEAN + swashAmplitude(x, z, t) * Math.cos(swashPhase(x, z, t));
}

/**
 * Seconds since the water last left sand at height y, at (x, z): 0 while it
 * is covered, up to SWASH_PERIOD for sand the swash only just reaches, and
 * Infinity above the highest reach of this wave.
 */
export function sinceUncovered(y: number, x: number, z: number, t: number): number {
  const amp = swashAmplitude(x, z, t);
  const u = (y - SWASH_MEAN) / amp;
  if (u >= 1) return Infinity;
  const theta = swashClock(x, z, t);
  if (u <= -1 || SWASH_MEAN + amp * Math.cos(warpSwash(theta)) >= y) return 0;
  // The drain crossed this height at the matching point of the slow half.
  const crossed = Math.acos(u) * (TAU * (1 - RUSH) / Math.PI);
  return wrap(theta - crossed) * (SWASH_PERIOD / TAU);
}
