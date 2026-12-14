/** The walking pad's push for a thumb at a given offset from its centre (src/world/touch.ts). */
import { expect, test } from "vitest";

import { padPush, pressSlop } from "@/world/touch";

const R = 60;

test("the centre gives no push", () => {
  expect(padPush(0, 0, R)).toEqual({ forward: 0, right: 0 });
});

test("inside the dead zone gives no push", () => {
  expect(padPush(3, -4, R)).toEqual({ forward: 0, right: 0 });
  expect(padPush(0, -0.1 * R, R)).toEqual({ forward: 0, right: 0 });
});

test("straight up at the rim is full forward", () => {
  const p = padPush(0, -R, R);
  expect(p.forward).toBeCloseTo(1, 9);
  expect(p.right).toBeCloseTo(0, 9);
});

test("beyond the rim clamps to a push of length 1", () => {
  const p = padPush(3 * R, 4 * R, R);
  expect(Math.hypot(p.forward, p.right)).toBeCloseTo(1, 9);
  expect(p.right).toBeCloseTo(0.6, 9);
  expect(p.forward).toBeCloseTo(-0.8, 9);
});

test("right is positive to the right, and down is backward", () => {
  expect(padPush(R, 0, R).right).toBeCloseTo(1, 9);
  expect(padPush(-R, 0, R).right).toBeCloseTo(-1, 9);
  expect(padPush(0, R, R).forward).toBeCloseTo(-1, 9);
});

test("the push rises continuously from zero at the dead zone's edge", () => {
  const edge = 0.12 * R;
  const justInside = padPush(0, -(edge - 1e-6), R).forward;
  const justOutside = padPush(0, -(edge + 1e-6), R).forward;
  expect(justInside).toBe(0);
  expect(justOutside).toBeGreaterThan(0);
  expect(justOutside).toBeLessThan(1e-6);
});

test("the push grows with distance, and the outer rim runs", () => {
  let last = 0;
  for (let d = 0.15; d <= 1; d += 0.05) {
    const f = padPush(0, -d * R, R).forward;
    expect(f).toBeGreaterThan(last);
    last = f;
  }
  // The walker runs past 0.92: the last few pixels before the rim.
  expect(padPush(0, -0.97 * R, R).forward).toBeGreaterThan(0.92);
  expect(padPush(0, -0.8 * R, R).forward).toBeLessThan(0.92);
});

test("a finger may stray further than a mouse and still tap", () => {
  expect(pressSlop("mouse")).toBe(4);
  expect(pressSlop("touch")).toBeGreaterThan(pressSlop("mouse"));
  expect(pressSlop("touch")).toBeLessThanOrEqual(12);
});
