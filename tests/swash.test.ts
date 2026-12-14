/** The swash at the sea's edge (src/world/ocean/swash.ts) and the mesh depth the surf is drawn on. */
import { expect, test } from "vitest";

import { meshHeight } from "@/world/ocean/shoreField";
import {
  RUSH,
  SET_PERIOD,
  sinceUncovered,
  swashAmplitude,
  swashClock,
  swashLevel,
  SWASH_MEAN,
  SWASH_PERIOD,
  swashPhase,
  warpSwash,
} from "@/world/ocean/swash";

const SPOTS = [[55, 0], [0, 69], [-50, 29], [31, -54]] as const;

test("the swash repeats every eight seconds and sets every 48, both dividing the day's shader wrap", () => {
  expect(86400 % SWASH_PERIOD).toBe(0);
  expect(86400 % SET_PERIOD).toBe(0);
  for (const [x, z] of SPOTS) {
    for (const t of [0, 2.7, 7.99, 1000.4]) {
      expect(swashPhase(x, z, t + SWASH_PERIOD)).toBeCloseTo(swashPhase(x, z, t), 6);
      expect(swashLevel(x, z, t + SET_PERIOD)).toBeCloseTo(swashLevel(x, z, t), 6);
    }
  }
});

test("the warp keeps the edge's motion continuous and puts the rush in under a third of the cycle", () => {
  const drain = 2 * Math.PI * (1 - RUSH);
  expect(warpSwash(0)).toBe(0);
  expect(warpSwash(drain)).toBeCloseTo(Math.PI, 9);
  expect(warpSwash(2 * Math.PI - 1e-9)).toBeCloseTo(2 * Math.PI, 6);
  // Level = cos(phase): continuous, smooth at the top and bottom, rising only on (pi, 2pi).
  let previous = Math.cos(warpSwash(0));
  for (let th = 0.001; th < 2 * Math.PI; th += 0.001) {
    const level = Math.cos(warpSwash(th));
    expect(Math.abs(level - previous)).toBeLessThan(0.004);
    if (th < drain - 0.002) expect(level).toBeLessThanOrEqual(previous + 1e-12);
    if (th > drain + 0.002) expect(level).toBeGreaterThanOrEqual(previous - 1e-12);
    previous = level;
  }
});

test("neighbouring stretches of the coast lap out of step", () => {
  // Around a ring the size of the island, points ten metres apart along it
  // differ in phase by a good fraction of a cycle on average.
  const gap = (a: number, b: number) => {
    const d = Math.abs(a - b) % (2 * Math.PI);
    return Math.min(d, 2 * Math.PI - d);
  };
  let total = 0;
  const n = 72;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const b = a + 10 / 60;
    total += gap(swashClock(60 * Math.cos(a), 60 * Math.sin(a), 0), swashClock(60 * Math.cos(b), 60 * Math.sin(b), 0));
  }
  expect(total / n).toBeGreaterThan(0.5);
});

test("the edge stays gentle: a few centimetres either side of its mean, more on the windward east", () => {
  for (const [x, z] of SPOTS) {
    for (let t = 0; t < SET_PERIOD; t += 0.5) {
      const a = swashAmplitude(x, z, t);
      expect(a).toBeGreaterThan(0.05);
      expect(a).toBeLessThan(0.14);
      expect(Math.abs(swashLevel(x, z, t) - SWASH_MEAN)).toBeLessThanOrEqual(a + 1e-12);
    }
  }
  expect(swashAmplitude(55, 0, 0) / (1 + 0.16 * Math.cos(55 * 0.031))).toBeGreaterThan(
    swashAmplitude(-50, 0, 0) / (1 + 0.16 * Math.cos(-50 * 0.031)),
  );
});

test("sand is wet while covered, then counts the seconds since the drain left it", () => {
  const [x, z] = SPOTS[0];
  const y = SWASH_MEAN + 0.02;
  let wasCovered = false;
  let leftAt = NaN;
  for (let t = 0; t < 16; t += 0.01) {
    const covered = swashLevel(x, z, t) >= y;
    const since = sinceUncovered(y, x, z, t);
    if (covered) expect(since).toBe(0);
    if (wasCovered && !covered) leftAt = t;
    if (!covered && Number.isFinite(leftAt)) expect(since).toBeCloseTo(t - leftAt, 1);
    wasCovered = covered;
  }
  expect(Number.isFinite(leftAt)).toBe(true);
  // Above the wave's highest reach the sand never gets wet; below its trough it never dries.
  expect(sinceUncovered(SWASH_MEAN + 0.2, x, z, 3)).toBe(Infinity);
  expect(sinceUncovered(SWASH_MEAN - 0.2, x, z, 3)).toBe(0);
});

test("the surf's depth follows the island mesh's own triangles", () => {
  const f = (x: number, z: number) => Math.sin(x * 0.3) * Math.cos(z * 0.2) + x * 0.01;
  const ground = meshHeight(f, 10, 8);
  const step = 20 / 8;
  // Exact at the vertices.
  for (const [i, j] of [[0, 0], [3, 5], [8, 8], [7, 1]] as const) {
    expect(ground(i * step - 10, j * step - 10)).toBeCloseTo(f(i * step - 10, j * step - 10), 5);
  }
  // Linear along the shared diagonal from (i+1, j) to (i, j+1), and on each triangle.
  const a = ground(1 * step - 10, 2 * step - 10);
  const b = ground(0 * step - 10, 3 * step - 10);
  expect(ground(0.5 * step - 10, 2.5 * step - 10)).toBeCloseTo((a + b) / 2, 5);
  const p = ground(0.2 * step - 10, 2.3 * step - 10);
  const q = ground(0.4 * step - 10, 2.3 * step - 10);
  const r = ground(0.6 * step - 10, 2.3 * step - 10);
  expect(q - p).toBeCloseTo(r - q, 5);
});
