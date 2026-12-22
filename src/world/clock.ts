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

/** Development-only sky position, never a substitute for the shared clock. */
export function previewTime(value: string | null, dayLengthSeconds: number) {
  if (process.env.NODE_ENV !== "development") return null;
  const label = value === "night" ? "00:00" : value;
  if (!label || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(label)) return null;
  const minutes = Number(label.slice(0, 2)) * 60 + Number(label.slice(3));
  return { label, seconds: (minutes / 1440) * dayLengthSeconds };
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

/**
 * How much daylight there is for a sun at height `sunY` (the y of the unit
 * vector toward it): 1 once the sun is about 7 degrees up, 0 once it is about
 * 8 degrees below the horizon, eased between. The sky, the sea and object
 * materials (the `daylight` node) all read this one curve.
 */
export function daylightFromSun(sunY: number): number {
  const t = Math.min(Math.max((sunY + 0.14) / 0.26, 0), 1);
  return t * t * (3 - 2 * t);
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

/** What the drawer's pill shows of the world's clock: the day's number and the time, to the ten minutes below. */
export interface WorldDay {
  /** Day 1 is the day of the world's first event. Null while that is unknown, or for a time before it. */
  day: number | null;
  /** 0 to 23, by the world's clock: noon when the sun is highest. */
  hour: number;
  /** 0, 10, 20, 30, 40 or 50: rounded down to the ten. */
  minute: number;
}

/**
 * The day's number and the time of day at world time `t` (seconds), for a
 * world whose first event was at `genesisSeconds` (null while unknown).
 * Each midnight starts the next day (LAWS/natural/time.md).
 */
export function worldDay(t: number, genesisSeconds: number | null, dayLengthSeconds: number): WorldDay {
  const minutes = Math.floor(dayPhase(t, dayLengthSeconds) * 24 * 60 + 1e-9) % (24 * 60);
  let day: number | null = null;
  if (genesisSeconds !== null && Number.isFinite(genesisSeconds)) {
    const n = Math.floor(t / dayLengthSeconds) - Math.floor(genesisSeconds / dayLengthSeconds) + 1;
    day = n >= 1 ? n : null;
  }
  return { day, hour: Math.floor(minutes / 60), minute: Math.floor((minutes % 60) / 10) * 10 };
}

/** "3:40 pm", "12:00 am" for midnight, "12:00 pm" for noon. */
export function clockLabel({ hour, minute }: Pick<WorldDay, "hour" | "minute">): string {
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`;
}

/** World seconds until the label next changes: the next ten-minute mark of the world's clock. */
export function secondsToNextTen(t: number, dayLengthSeconds: number): number {
  const ten = dayLengthSeconds / 144;
  const next = (Math.floor(t / ten) + 1) * ten;
  return next - t;
}
