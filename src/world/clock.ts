/**
 * Where the sun and moon stand at a given world time. Pure functions of the
 * clock: the same time always gives the same sky.
 *
 * World axes: +X east, +Y up, -Z north. One unit is one meter.
 */
import { Vector3 } from "three";

/** Latitude of the island, in degrees. A tropical island keeps days and nights even. */
export const LATITUDE_DEG = 18;
/** Declination of the sun. Zero gives an equinox day: sunrise at 0.25, sunset at 0.75. */
const SUN_DECLINATION_DEG = 0;
/** The moon runs half a day behind the sun, a little north of its path. */
const MOON_DECLINATION_DEG = 12;
const MOON_LAG = 0.47;

/** Fraction of the day in [0, 1): 0 is midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. */
export function dayPhase(t: number, dayLengthSeconds: number): number {
  const p = (t / dayLengthSeconds) % 1;
  return p < 0 ? p + 1 : p;
}

function bodyDirection(phase: number, declinationDeg: number, out: Vector3): Vector3 {
  const lat = (LATITUDE_DEG * Math.PI) / 180;
  const dec = (declinationDeg * Math.PI) / 180;
  const hourAngle = 2 * Math.PI * (phase - 0.5);
  const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle);
  const east = -Math.cos(dec) * Math.sin(hourAngle);
  const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(hourAngle);
  return out.set(east, up, -north).normalize();
}

/** Unit vector toward the sun, in world space. */
export function sunDirection(t: number, dayLengthSeconds: number, out = new Vector3()): Vector3 {
  return bodyDirection(dayPhase(t, dayLengthSeconds), SUN_DECLINATION_DEG, out);
}

/** Unit vector toward the moon, in world space. */
export function moonDirection(t: number, dayLengthSeconds: number, out = new Vector3()): Vector3 {
  const phase = (dayPhase(t, dayLengthSeconds) + 1 - MOON_LAG) % 1;
  return bodyDirection(phase, MOON_DECLINATION_DEG, out);
}

/** Named hours, as day phases. Used by the bench and for tests. */
export const HOURS = {
  midnight: 0.0,
  dawn: 0.258,
  midMorning: 0.375,
  noon: 0.5,
  dusk: 0.742,
} as const;
