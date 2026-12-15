// @vitest-environment node
/**
 * A twinkle at an offshore site works over the sea, not on the seabed
 * (src/world/beings/motion.ts standingHeight): it stands on the higher of the
 * ground and the sea's surface, and its circuit of the stakes follows.
 */
import { expect, test } from "vitest";

import { place, standingHeight, type Flight } from "@/world/beings/motion";

test("where the ground is under the sea, a twinkle stands on the surface; on land, on the ground", () => {
  expect(standingHeight(-6, 0.2)).toBe(0.2);
  expect(standingHeight(3.5, 0.1)).toBe(3.5);
});

test("an offshore site's twinkle circles its stakes above the water", () => {
  const sea = 0.15;
  const f: Flight = { seed: 7, anchor: { kind: "site", x: 140, z: 0, radius: 3, ground: standingHeight(-8, sea) }, from: { x: 140, y: 5, z: 0 }, since: 0, landedAt: -Infinity };
  const at = { x: 0, y: 0, z: 0 };
  for (let t = 10; t < 70; t += 0.7) expect(place(f, t, at).y).toBeGreaterThan(sea);
});
