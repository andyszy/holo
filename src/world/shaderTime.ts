/**
 * TSL's built-in `time` uniform normally follows the renderer's wall clock.
 * Holo binds it to the world clock instead, so addons that animate with `time`
 * (SkyMesh's clouds, WaterMesh's ripples) draw a pure function of world time.
 */
import { time, uniform } from "three/tsl";

import { daylightFromSun } from "./clock";

/** Wrap period for the value handed to shaders, which only have 32-bit floats. */
const WRAP_SECONDS = 86400;

let current = 0;

time.onRenderUpdate(() => current);

/** Set the time every shader sees, from world time `t` in seconds. */
export function setShaderTime(t: number): void {
  current = ((t % WRAP_SECONDS) + WRAP_SECONDS) % WRAP_SECONDS;
}

/**
 * The sun's height (y of the unit vector toward it) and the daylight it
 * gives, for object materials (the `sunHeight` and `daylight` nodes). One
 * pair of uniforms for every material, set once a frame from the world clock.
 */
export const shaderSunHeight = uniform(1);
export const shaderDaylight = uniform(1);

/** Set the sun every shader sees, from the y of the unit vector toward it. */
export function setShaderSun(sunY: number): void {
  shaderSunHeight.value = sunY;
  shaderDaylight.value = daylightFromSun(sunY);
}
