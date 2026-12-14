/** Colours, names and the here-now store (src/world/people). */
import { expect, test } from "vitest";

import { hereNow } from "../../src/world/people/hereNow";
import { LABEL_FADE_END, declutter, distanceFade, labelHeight } from "../../src/world/people/labels";
import { PALETTE, colorFor, nameHash } from "../../src/world/people/palette";

test("a name always gets the same colour from the palette", () => {
  expect(colorFor("kai")).toBe(colorFor("kai"));
  expect(PALETTE).toContain(colorFor("andy"));
  expect(nameHash("andy")).toBe(nameHash("andy"));
  const used = new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"].map(colorFor));
  expect(used.size).toBeGreaterThan(4);
});

test("names are legible near and gone far away", () => {
  expect(distanceFade(5)).toBe(1);
  expect(distanceFade(25)).toBeGreaterThan(0.5);
  expect(distanceFade(LABEL_FADE_END)).toBe(0);
  expect(labelHeight(1)).toBeGreaterThan(0.1);
  expect(labelHeight(25)).toBeGreaterThan(labelHeight(5));
});

test("a name that would cover a nearer one is hidden", () => {
  const n = 3;
  const order = Int32Array.from([1, 0, 2]); // 1 is nearest
  const candidate = Float32Array.from([1, 1, 1]);
  const x = Float32Array.from([10, 12, 200]);
  const y = Float32Array.from([0, 0, 0]);
  const hw = Float32Array.from([20, 20, 20]);
  const hh = Float32Array.from([8, 8, 8]);
  const visible = new Float32Array(n);
  declutter(n, order, candidate, x, y, hw, hh, visible, new Int32Array(n));
  expect(Array.from(visible)).toEqual([0, 1, 1]);
});

test("here-now tells listeners only when it changes", () => {
  let calls = 0;
  const stop = hereNow.subscribe(() => calls++);
  hereNow.set(3, 2);
  hereNow.set(3, 2);
  expect(hereNow.get()).toEqual({ count: 3, others: 2 });
  expect(calls).toBe(1);
  hereNow.reset();
  stop();
});
