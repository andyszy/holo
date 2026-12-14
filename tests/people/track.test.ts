/** Drawing others a little in the past (src/world/people/track.ts). */
import { expect, test } from "vitest";

import { MAX_DRAW_DELAY_MS, MIN_DRAW_DELAY_MS, MOVING_INTERVAL_MS } from "../../src/world/people/rates";
import { Track, lerpAngle, type Pose } from "../../src/world/people/track";

const pose = (): Pose => ({ x: 0, y: 0, z: 0, heading: 0, blink: 1 });

test("glides between samples", () => {
  const t = new Track();
  t.push(0, 0, 0, 0, 0);
  t.push(400, 0.64, 0, 0, 0);
  const p = t.sample(200, pose());
  expect(p.x).toBeCloseTo(0.32);
  expect(p.blink).toBe(1);
});

test("holds at the newest sample past it, and at the oldest before it", () => {
  const t = new Track();
  t.push(1000, 1, 0, 0, 0);
  t.push(1400, 2, 0, 0, 0);
  expect(t.sample(5000, pose()).x).toBe(2);
  expect(t.sample(0, pose()).x).toBe(1);
});

test("after standing still, they stand until about one gap before walking off", () => {
  const t = new Track();
  t.push(0, 0, 0, 0, 0);
  t.push(400, 0, 0, 0, 0);
  t.push(10_000, 0.5, 0, 0, 0);
  expect(t.sample(5000, pose()).x).toBe(0);
  expect(t.sample(9000, pose()).x).toBe(0);
  const late = t.sample(9900, pose()).x;
  expect(late).toBeGreaterThan(0);
  expect(late).toBeLessThan(0.5);
});

test("a jump to a new place fades out at the old spot and back in at the new one", () => {
  const t = new Track();
  t.push(0, 0, 0, 0, 0);
  t.push(400, 50, 0, 0, 0);
  const before = t.sample(300, pose());
  expect(before.x).toBe(0);
  expect(before.blink).toBeLessThan(1);
  const atJump = t.sample(400, pose());
  expect(atJump.x).toBe(50);
  expect(atJump.blink).toBeCloseTo(0);
  expect(t.sample(1000, pose()).blink).toBe(1);
  // Never a slide through the middle.
  for (let ms = 0; ms <= 1000; ms += 10) expect([0, 50]).toContain(t.sample(ms, pose()).x);
});

test("old and repeated samples are ignored", () => {
  const t = new Track();
  expect(t.push(100, 1, 0, 0, 0)).toBe(true);
  expect(t.push(100, 2, 0, 0, 0)).toBe(false);
  expect(t.push(50, 3, 0, 0, 0)).toBe(false);
  expect(t.size).toBe(1);
});

test("the draw delay follows the gap between sends, within bounds", () => {
  const t = new Track();
  expect(t.delayMs()).toBeGreaterThanOrEqual(MOVING_INTERVAL_MS);
  for (let i = 0; i < 30; i++) t.push(i * 1500, i, 0, 0, 0);
  expect(t.delayMs()).toBeGreaterThan(1500);
  expect(t.delayMs()).toBeLessThanOrEqual(MAX_DRAW_DELAY_MS);
  const quick = new Track();
  for (let i = 0; i < 30; i++) quick.push(i * 50, i * 0.05, 0, 0, 0);
  expect(quick.delayMs()).toBeCloseTo(MIN_DRAW_DELAY_MS, 0);
});

test("turns the short way round", () => {
  expect(Math.abs(lerpAngle(3, -3, 0.5))).toBeCloseTo(Math.PI, 1);
  expect(lerpAngle(0.1, 0.3, 0.5)).toBeCloseTo(0.2);
});
