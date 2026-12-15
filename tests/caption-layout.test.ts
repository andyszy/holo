// @vitest-environment node
/**
 * The one layout pass that keeps the world's captions apart
 * (src/world/captionLayout.ts): the nearer caption stays, the other is lifted
 * straight up to GAP_PX clear, a twinkle goes above its own site's label, and
 * captions that do not touch do not move.
 */
import { expect, test } from "vitest";

import { CaptionLayout, GAP_PX, separate, siteCaptionId, stackTop, type CaptionBox } from "@/world/captionLayout";

const box = (id: string, x: number, bottom: number, depth: number, extra: Partial<CaptionBox> = {}): CaptionBox => ({ id, x, bottom, w: 120, h: 40, depth, ...extra });

test("two overlapping boxes: the nearer stays, the farther lifts to sit GAP_PX above it", () => {
  const lifts = separate([box("far", 210, 300, 20), box("near", 200, 310, 5)]);
  expect(lifts.get("near")).toBe(0);
  // The near box's top is at 270; the far one's foot goes to 270 - GAP_PX.
  expect(lifts.get("far")).toBe(300 - (270 - GAP_PX));
});

test("three in a column stack upward, each GAP_PX clear of the one below", () => {
  const lifts = separate([box("a", 100, 300, 1), box("b", 105, 300, 2), box("c", 95, 300, 3)]);
  const top = (id: string) => 300 - lifts.get(id)! - 40;
  const foot = (id: string) => 300 - lifts.get(id)!;
  expect(lifts.get("a")).toBe(0);
  expect(top("a") - foot("b")).toBe(GAP_PX);
  expect(top("b") - foot("c")).toBe(GAP_PX);
});

test("boxes that do not overlap do not move", () => {
  const lifts = separate([box("a", 100, 300, 1), box("b", 400, 300, 2), box("c", 100, 200, 3)]);
  expect([...lifts.values()]).toEqual([0, 0, 0]);
});

test("a twinkle goes above its own site's label even when the twinkle is nearer", () => {
  const site = siteCaptionId(28, 18);
  const lifts = separate([box("being:k", 200, 300, 4, { over: site }), box(site, 200, 305, 9)]);
  expect(lifts.get(site)).toBe(0);
  expect(lifts.get("being:k")).toBeGreaterThan(0);
});

test("the stack over a caption is the top of whatever sits on it", () => {
  const drawn = [
    { id: "label", x: 200, w: 120, top: 260, bottom: 300 },
    { id: "twinkle", x: 205, w: 100, top: 214, bottom: 254 },
    { id: "elsewhere", x: 600, w: 100, top: 100, bottom: 140 },
  ];
  expect(stackTop("label", drawn)).toBe(214);
  expect(stackTop("twinkle", drawn)).toBe(214);
  expect(stackTop("missing", drawn)).toBeNull();
  // A card 300 wide and 120 tall over the twinkle would cover a label beside it: it stands above that too.
  const beside = [...drawn, { id: "beside", x: 340, w: 120, top: 150, bottom: 190 }];
  expect(stackTop("twinkle", beside)).toBe(214);
  expect(stackTop("twinkle", beside, { w: 300, h: 120 })).toBe(150);
});

test("the lift eases toward its place, and snaps under reduced motion", () => {
  const eased = new CaptionLayout();
  eased.put(box("near", 200, 310, 5));
  eased.put(box("far", 200, 300, 20));
  eased.step(1 / 60, false);
  const want = eased.lift("far");
  expect(want).toBeGreaterThan(0);
  // Already shown and then pushed: it moves part way in one frame, nearly all the way in 120 ms.
  const moved = new CaptionLayout();
  moved.put(box("far", 200, 300, 20));
  moved.step(1 / 60, false);
  moved.put(box("near", 200, 310, 5));
  moved.put(box("far", 200, 300, 20));
  moved.step(1 / 60, false);
  expect(moved.lift("far")).toBeGreaterThan(0);
  expect(moved.lift("far")).toBeLessThan(want);
  for (let i = 0; i < 7; i++) {
    moved.put(box("near", 200, 310, 5));
    moved.put(box("far", 200, 300, 20));
    moved.step(1 / 60, false);
  }
  expect(moved.lift("far")).toBeGreaterThan(want * 0.9);
  const still = new CaptionLayout();
  still.put(box("far", 200, 300, 20));
  still.step(1 / 60, true);
  still.put(box("near", 200, 310, 5));
  still.put(box("far", 200, 300, 20));
  still.step(1 / 60, true);
  expect(still.lift("far")).toBe(want);
});
