/**
 * TSL's built-in `time` uniform normally follows the renderer's wall clock.
 * Holo binds it to the world clock instead, so addons that animate with `time`
 * (SkyMesh's clouds, WaterMesh's ripples) draw a pure function of world time.
 */
import { time } from "three/tsl";

/** Wrap period for the value handed to shaders, which only have 32-bit floats. */
const WRAP_SECONDS = 86400;

let current = 0;

time.onRenderUpdate(() => current);

/** Set the time every shader sees, from world time `t` in seconds. */
export function setShaderTime(t: number): void {
  current = ((t % WRAP_SECONDS) + WRAP_SECONDS) % WRAP_SECONDS;
}
