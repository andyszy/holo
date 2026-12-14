/**
 * The island's ground height, for the server and the browser alike. This is a
 * copy of `IslandShape` in src/world/island.ts with no three.js in it, so the
 * Convex server can answer "how high is the ground here" for an agent picking a
 * site. tests/hooks.test.ts fails if the two ever disagree; the browser
 * should import this module (the lead's switch to make) so there is one shape.
 */
import { Noise2D } from "../world/prng";

/** The seed the world is drawn from (WORLD_SEED in src/world/World.ts). */
export const TERRAIN_SEED = 0x401011;
/** Half the width of the terrain patch, in meters. */
export const TERRAIN_HALF_SIZE = 140;
/** Depth of the open sea floor, in meters below sea level. */
export const SEA_FLOOR = -16;
/**
 * The island is small, at human scale: about 140 m across at its widest and
 * 14 m high. The shape is designed on a larger plan (radius 125 "plan units")
 * and scaled: SCALE turns plan units into metres across, LIFT turns plan heights
 * into metres up.
 */
const ISLAND_RADIUS = 125;
const PEAK_HEIGHT = 46;
const SCALE = 0.47;
const LIFT = 0.41;

/**
 * The world's centre: the site of the great monkeypod tree (built later through
 * the building hooks). A near-level grassy terrace 4.6 m above the sea on the
 * south flank, about 20 m back from the swash, with the sea in view to the south.
 * Everyone arrives under its canopy.
 */
export const MONKEYPOD_SITE = { x: 8, z: 37, groundY: 4.7, canopyRadius: 17.5 } as const;
/** Height the terrace is levelled toward; the ground keeps a little roll, so the trunk stands at groundY. */
const TERRACE_LEVEL = 4.6;
/** Radius of the level part of the terrace, and of its feathered edge. */
const TERRACE_FLAT = 19;
const TERRACE_EDGE = 30;

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

export class IslandShape {
  private readonly noise: Noise2D;
  private readonly warp: Noise2D;
  private readonly coast: Noise2D;

  constructor(seed: number) {
    this.noise = new Noise2D(seed);
    this.warp = new Noise2D(seed ^ 0x9e3779b9);
    this.coast = new Noise2D(seed ^ 0x51ed270b);
  }

  /** Ground height in meters at world (x, z). Sea level is 0. */
  heightAt(xm: number, zm: number): number {
    // Work on the plan, in plan units.
    const x = xm / SCALE;
    const z = zm / SCALE;
    // Warp the plane so ridges and the coastline wander.
    const wx = x + this.warp.fbm(x * 0.007 + 3.1, z * 0.007 - 7.7, 3) * 34;
    const wz = z + this.warp.fbm(x * 0.007 - 4.2, z * 0.007 + 1.3, 3) * 34;
    const r = Math.hypot(wx, wz);
    const theta = Math.atan2(wz, wx);
    // Bays and headlands: the radius of the coast changes with direction.
    const ca = Math.cos(theta);
    const sa = Math.sin(theta);
    const lobes = this.coast.fbm(ca * 1.3 + 5, sa * 1.3 - 2, 4) * 0.34 + 0.06 * Math.sin(theta * 3 + 1.2);
    const radius = ISLAND_RADIUS * (1 + lobes);
    const d = r / radius;

    // Volcanic profile: concave flanks rising to a summit a little off centre.
    const core = Math.max(0, 1 - d);
    const cone = Math.pow(core, 1.45) - 0.3 * Math.pow(core, 5);
    // Radial ridges and gullies, as rain cuts a volcano.
    const ridgeWarp = this.noise.fbm(x * 0.02 + 9, z * 0.02 - 4, 3) * 1.6;
    const rib = Math.abs(Math.sin(theta * 7 + ridgeWarp + r * 0.012));
    const ribs = (rib - 0.62) * sstep(0.05, 0.35, core) * sstep(1.0, 0.55, core);
    // Ridged detail and scree.
    const ridged = 1 - Math.abs(this.noise.fbm(x * 0.018, z * 0.018, 4));
    const fine = this.noise.fbm(x * 0.07 + 17, z * 0.07 - 5, 3);
    let h = PEAK_HEIGHT * cone * (0.82 + 0.18 * ridged * ridged) + ribs * 7.5 * (0.6 + 0.4 * ridged);
    h += fine * 1.65 * sstep(0.05, 0.25, core);
    h = h * LIFT + 0.5; // the land meets the sea with a little height to spare

    // Reef shelf: wading-depth water out to ~15 m, then the drop-off.
    const out = Math.max(0, d - 1) * radius * SCALE; // metres beyond the coast
    const shelf = -0.25 - out * 0.07 - this.noise.fbm(x * 0.03, z * 0.03, 2) * 0.4;
    const drop = SEA_FLOOR * sstep(14, 46, out + this.coast.fbm(x * 0.01, z * 0.01, 2) * 10);
    const sea = Math.min(shelf, 0) + drop * 0.85;
    // Blend across the waterline so the beach slopes gently into the shelf.
    const blend = sstep(0.93, 1.05, d);
    h = (1 - blend) * h + blend * sea;

    // Keep the shallow shelf and zero crossing, but steepen the upper beach.
    const easing = 0.7 - 0.34 * sstep(0, 1.6, h);
    h -= easing * h * Math.exp(-(h * h) / 6);

    // Level the monkeypod terrace, keeping a little of the ground's own roll,
    // and leave the beach below it alone (a grassy bank drops to the sand).
    const site = MONKEYPOD_SITE;
    const ds = Math.hypot(xm - site.x, zm - site.z);
    if (ds < TERRACE_EDGE) {
      const w = sstep(TERRACE_EDGE, TERRACE_FLAT, ds) * Math.max(sstep(TERRACE_FLAT + 4, TERRACE_FLAT - 6, ds), sstep(0.9, 2.6, h));
      const level = TERRACE_LEVEL + (h - TERRACE_LEVEL) * 0.1 + fine * 0.12;
      h += (level - h) * w;
    }
    return Math.max(h, SEA_FLOOR);
  }
}

let shared: IslandShape | null = null;

/** Ground height in metres at world (x, z) for the world's own seed. Sea level is 0. */
export function groundHeight(x: number, z: number): number {
  shared ??= new IslandShape(TERRAIN_SEED);
  return shared.heightAt(x, z);
}
