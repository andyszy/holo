/** The sound choices this browser remembers: mute, and the four sliders. */
import type { SoundLevels } from "../../engine";

/** "off" or "on". */
export const MUTE_KEY = "holo.sound";
/** JSON of the four sliders, each 0 to 100. */
export const LEVELS_KEY = "holo.sound.levels";

/** Slider positions, 0 to 100, as the `?` panel shows them. */
export type Levels = Record<keyof SoundLevels, number>;

export const FULL: Levels = { all: 100, ambience: 100, footsteps: 100, interface: 100 };

export const SLIDERS: [keyof SoundLevels, string][] = [
  ["all", "Everything"],
  ["ambience", "Sea and wind"],
  ["footsteps", "Footsteps"],
  ["interface", "Interface"],
];

export function loadLevels(): Levels {
  try {
    const saved = JSON.parse(window.localStorage.getItem(LEVELS_KEY) ?? "null") as Partial<Record<string, unknown>> | null;
    const levels = { ...FULL };
    for (const [key] of SLIDERS) {
      const v = saved?.[key];
      if (typeof v === "number" && Number.isFinite(v)) levels[key] = Math.min(100, Math.max(0, Math.round(v)));
    }
    return levels;
  } catch {
    return { ...FULL };
  }
}

export function saveLevels(levels: Levels): void {
  try {
    window.localStorage.setItem(LEVELS_KEY, JSON.stringify(levels));
  } catch {
    // A browser that keeps nothing still plays at the chosen levels until the page closes.
  }
}

export function asFractions(levels: Levels): SoundLevels {
  return { all: levels.all / 100, ambience: levels.ambience / 100, footsteps: levels.footsteps / 100, interface: levels.interface / 100 };
}
