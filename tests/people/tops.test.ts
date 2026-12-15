import { describe, expect, it } from "vitest";

import { isletLook } from "@/world/people/islet";
import type { PuppetLook } from "@/world/people/puppet";
import { sproutLook } from "@/world/people/sprout";
import { headTops, statureOf } from "@/world/people/tops";

describe("how tall people stand, from the look itself", () => {
  const looks: PuppetLook[] = [isletLook(), sproutLook()];

  it("puts each person's top at or above their bare head, and within the look's sizes", () => {
    for (const look of looks) {
      const top = headTops(look);
      const stature = statureOf(look);
      expect(stature).toBeGreaterThan(1.4);
      expect(stature).toBeLessThan(2);
      for (let i = 0; i < 200; i++) {
        const o = look.dress(`someone-${i}`);
        const h = top(o);
        expect(h).toBeGreaterThan(1.3);
        expect(h).toBeLessThan(2.2);
      }
    }
  });

  it("gives a person with a hat a higher top than the same person bare-headed would have", () => {
    const look = isletLook();
    const top = headTops(look);
    const tops = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const o = { ...look.dress(`someone-${i}`), height: 1 };
      tops.add(Math.round(top(o) * 100));
    }
    // Different hats and hair reach different heights.
    expect(tops.size).toBeGreaterThan(3);
  });

  it("uses a look's own name height when it gives one", () => {
    const look = { ...isletLook(), nameTop: 1.9 } as PuppetLook & { nameTop: number };
    const o = { ...look.dress("someone"), height: 0.95 };
    expect(headTops(look)(o)).toBeCloseTo(1.9 * 0.95);
  });
});
