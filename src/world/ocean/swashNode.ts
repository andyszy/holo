/**
 * The swash of ocean/swash.ts in TSL, for the water, the wet film and the
 * sand. Keep it in step with the CPU forms there.
 */
import { acos, cos, exp, mix, sin, smoothstep, time } from "three/tsl";
import type { Node } from "three/webgpu";

import { RUSH, SET_PERIOD, SWASH_MEAN, SWASH_PERIOD } from "./swash";

const TAU = Math.PI * 2;
const DRAIN = TAU * (1 - RUSH);

export function swashNode(p: Node<"vec2">) {
  const set = cos(time.mod(SET_PERIOD).mul(TAU / SET_PERIOD).add(p.x.mul(0.031)).sub(p.y.mul(0.017)));
  const base = smoothstep(-40, 50, p.x).mul(0.045).add(0.068);
  const amplitude = base.mul(set.mul(0.16).add(1));
  const raw = time.mod(SWASH_PERIOD).mul(TAU / SWASH_PERIOD).add(p.x.mul(0.093)).sub(p.y.mul(0.061))
    .add(sin(p.y.mul(0.23)).mul(0.48)).add(sin(p.x.mul(0.15).sub(p.y.mul(0.1)).add(1.3)).mul(0.4));
  // Linear clock in [0, 2pi), then a quick rush and a slow drain.
  const clock = raw.div(TAU).fract().mul(TAU);
  const phase = clock.lessThan(DRAIN).select(
    clock.mul(Math.PI / DRAIN),
    clock.sub(DRAIN).mul(Math.PI / (TAU * RUSH)).add(Math.PI),
  );
  const level = cos(phase).mul(amplitude).add(SWASH_MEAN);
  // The highest the biggest wave of a set reaches.
  const top = base.mul(1.16).add(SWASH_MEAN);
  return { amplitude, clock, phase, level, top };
}

/**
 * How recently the swash left the sand (sinceUncovered in swash.ts), at
 * ground height `ground`, optionally roughened upward to `rough`.
 * `fresh(s)` is 1 while the sand is covered and eases toward 0 over about s
 * seconds once the water drains off it. `reach` is 1 on sand this wave
 * covers and 0 above its highest reach; `sets` is the same for the biggest
 * wave of a set, whose water keeps the sand below it damp between sets.
 */
export function wetting(rough: Node<"float">, wave: ReturnType<typeof swashNode>, ground: Node<"float"> = rough) {
  // A roughened height may only raise the ground: sand in a hollow must not
  // darken before the drawn water reaches it, but crests may dry sooner.
  const y = rough.max(ground);
  const u = y.sub(SWASH_MEAN).div(wave.amplitude);
  const crossed = acos(u.clamp(-1, 1)).mul(DRAIN / Math.PI);
  // Zero, not a full period, while the water still stands above y.
  const since = wave.level.greaterThanEqual(y).select(0, wave.clock.sub(crossed).div(TAU).fract().mul(SWASH_PERIOD));
  const covered = smoothstep(-0.004, 0.012, wave.level.sub(ground));
  const reach = smoothstep(1.25, 0.8, u);
  const sets = smoothstep(0.04, -0.07, y.sub(wave.top));
  const fresh = (seconds: number) => mix(exp(since.mul(-1 / seconds)), 1, covered);
  return { fresh, reach, sets };
}
