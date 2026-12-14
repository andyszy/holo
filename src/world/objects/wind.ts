/**
 * The world's wind, for anything that sways: foliage, rope, bunting, flags.
 *
 * The island lies in the trade winds. They blow from the east-north-east
 * toward the west-south-west (the same heading the water's foam streaks
 * follow, see water.ts) at about 7 m/s, the wind the ocean spectrum is built
 * for. Gusts roll through as fronts that travel downwind, so neighbouring
 * trees lean one after the other rather than all at once.
 *
 * Everything here is a pure function of world time (TSL `time`, bound to the
 * world clock in shaderTime.ts) and world position. No wall clock, no
 * unseeded randomness.
 */
import { dot, float, sin, time, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

/** Unit heading the wind blows toward, world space (x, z). */
export const WIND_HEADING: readonly [number, number] = [-0.924, 0.383];
/** Mean wind speed, metres per second. */
export const WIND_SPEED = 7;

const GUST_SPEED = 5.5; // how fast a gust front travels downwind, m/s

/**
 * Gust strength in [0.35, 1.25] at world position `p` and world time `t`:
 * a sum of slow waves travelling downwind, with a little crosswind variation.
 */
export function gustAt(p: Node<"vec3">, t: Node<"float"> = time): Node<"float"> {
  const along = dot(p.xz, vec2(WIND_HEADING[0], WIND_HEADING[1]));
  const across = dot(p.xz, vec2(-WIND_HEADING[1], WIND_HEADING[0]));
  const s = t.sub(along.div(GUST_SPEED));
  const g = sin(s.mul(0.31).add(across.mul(0.021)))
    .mul(0.5)
    .add(sin(s.mul(0.83).add(across.mul(0.057)).add(1.7)).mul(0.3))
    .add(sin(s.mul(2.1).add(across.mul(0.13)).add(4.1)).mul(0.2));
  return g.mul(0.45).add(0.8);
}

/** The wind vector (m/s, horizontal) at world position `p`, world time `t`. */
export function windAt(p: Node<"vec3">, t: Node<"float"> = time): Node<"vec3"> {
  return vec3(WIND_HEADING[0], 0, WIND_HEADING[1]).mul(gustAt(p, t).mul(WIND_SPEED));
}

/**
 * A fast, small flutter in [-1, 1] for thin things (leaflet tips, flag
 * corners): several incommensurate waves phased by position.
 */
export function flutterAt(p: Node<"vec3">, rate = 1, t: Node<"float"> = time): Node<"float"> {
  const ph = dot(p, vec3(1.7, 0.9, 1.3));
  const s = t.mul(rate);
  return sin(s.mul(7.3).add(ph))
    .mul(0.55)
    .add(sin(s.mul(11.9).add(ph.mul(1.37)).add(2.1)).mul(0.3))
    .add(sin(s.mul(17.3).add(ph.mul(0.71)).add(0.6)).mul(0.15));
}

/** Same gust as gustAt, on the CPU, for things animated from JavaScript. */
export function gustAtCpu(x: number, z: number, t: number): number {
  const along = x * WIND_HEADING[0] + z * WIND_HEADING[1];
  const across = -x * WIND_HEADING[1] + z * WIND_HEADING[0];
  const s = t - along / GUST_SPEED;
  const g =
    Math.sin(s * 0.31 + across * 0.021) * 0.5 +
    Math.sin(s * 0.83 + across * 0.057 + 1.7) * 0.3 +
    Math.sin(s * 2.1 + across * 0.13 + 4.1) * 0.2;
  return g * 0.45 + 0.8;
}

export const windTime: Node<"float"> = float(time);
