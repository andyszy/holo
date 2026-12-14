/**
 * The weather: a slow drift of the sky through fair, building, overcast-edged
 * and clearing spells over hours. A pure function of world time and the seed,
 * so every screen sees the same sky.
 */
import { Noise2D } from "./prng";

export interface Weather {
  /** Fraction of the sky the low cumulus deck covers, 0.1 (fair) .. 0.75 (overcast edges). */
  cover: number;
  /** How much high cirrus is about, 0..1. */
  cirrus: number;
  /** How tall the cumulus grow, 0..1 (building afternoons). */
  build: number;
  /** Where the low deck has drifted to, in metres (east-to-west trade wind). */
  driftX: number;
  driftZ: number;
}

/** Hours over which one weather spell gives way to the next. */
const SPELL_SECONDS = 3 * 3600;
/** Trade wind at cloud height, metres per second, toward the west-south-west. */
const WIND = 9;
const WIND_DIR = [-0.924, 0.383] as const;
/** Drift wraps every this many metres (precision); the noise tiles over it. */
const DRIFT_WRAP = 2_000_000;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

export class WeatherClock {
  private readonly noise: Noise2D;

  constructor(seed: number) {
    this.noise = new Noise2D(seed ^ 0x77ea7e);
  }

  at(t: number, out: Weather): Weather {
    const s = t / SPELL_SECONDS;
    // Two slow octaves: spells, and the wobble inside one.
    const spell = this.noise.fbm(s, 0.37, 2) * 1.6;
    const cover = 0.36 + 0.34 * spell + 0.05 * this.noise.sample(s * 5.3, 4.1);
    out.cover = Math.min(0.72, Math.max(0.12, cover));
    out.cirrus = smooth(-0.35, 0.45, this.noise.fbm(s * 0.7 + 11.3, 2.9, 2) * 1.6);
    out.build = smooth(0.25, 0.6, out.cover);
    const d = ((t * WIND) % DRIFT_WRAP + DRIFT_WRAP) % DRIFT_WRAP;
    out.driftX = d * WIND_DIR[0];
    out.driftZ = d * WIND_DIR[1];
    return out;
  }
}

export function newWeather(): Weather {
  return { cover: 0.3, cirrus: 0.3, build: 0, driftX: 0, driftZ: 0 };
}
