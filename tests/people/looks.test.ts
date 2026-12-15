import { describe, expect, it } from "vitest";

import { isLookName } from "@/world/people/figure";
import { isletLook } from "@/world/people/islet";
import { shownTriangles, triangles } from "@/world/people/kit";
import { localLook } from "@/world/people/local";
import { ramblerLook } from "@/world/people/rambler";
import { sproutLook } from "@/world/people/sprout";

describe("painted looks", () => {
  for (const make of [sproutLook, ramblerLook, isletLook, localLook]) {
    const look = make();
    const limbs = [look.leg, look.shin, look.arm, look.forearm].filter((g) => g !== undefined);
    const parts = [look.torso, look.head, ...limbs, ...limbs];
    // Islet and local people are adults, sized from about 1.6 to 1.8 m; the others stand no taller than their model.
    const tallest = look.name === "islet" ? 1.05 : look.name === "local" ? 1.06 : 1;
    const near = parts.reduce((n, g) => n + shownTriangles(g), 0);
    const all = parts.reduce((n, g) => n + triangles(g), 0);

    it(`${look.name}: one person up close stays near 4,000 triangles, far away far fewer`, () => {
      console.log(`${look.name}: near shown ${near}, near submitted ${all}, far ${triangles(look.far)}`);
      expect(near).toBeLessThanOrEqual(4000);
      expect(triangles(look.far)).toBeLessThan(800);
    });

    it(`${look.name}: is a look name`, () => {
      expect(isLookName(look.name)).toBe(true);
    });

    it(`${look.name}: dresses the same name the same way, and different names differently`, () => {
      expect(look.dress("kai")).toEqual(look.dress("kai"));
      const names = ["kai", "leilani", "mo", "noe", "ikaika", "pua", "keoni", "malia", "ana", "koa", "lani", "nalu"];
      const outfits = names.map((n) => look.dress(n));
      const keys = new Set(outfits.map((o) => `${o.top}/${o.main}/${o.hairStyle}/${o.second}`));
      expect(keys.size).toBe(names.length);
      for (const o of outfits) {
        expect(o.height).toBeGreaterThan(0.85);
        expect(o.height).toBeLessThanOrEqual(tallest);
      }
    });

    it(`${look.name}: nobody stands taller than about 1.8 m`, () => {
      look.head.computeBoundingBox();
      const top = look.head.boundingBox!.max.y + look.neck[1];
      expect(top).toBeLessThan(1.95);
      if (look.nameTop !== undefined) {
        expect(look.nameTop).toBeCloseTo(top, 5);
        expect(look.nameHeight).toBeGreaterThan(look.nameTop);
      }
    });
  }
});
