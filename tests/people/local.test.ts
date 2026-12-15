import { describe, expect, it } from "vitest";

import { shownTriangles } from "@/world/people/kit";
import { LOCAL_APART, LOCAL_SKIN, dressAndCount, localLook, seen } from "@/world/people/local";
import { EYE_INK, EYE_SHAPE, EYE_WARM, eyeTarget, packEyes, packFade } from "@/world/people/puppet";

/** WCAG relative luminance of an sRGB hex colour, and of a linear one. */
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lumHex = (c: number) => 0.2126 * lin(((c >> 16) & 255) / 255) + 0.7152 * lin(((c >> 8) & 255) / 255) + 0.0722 * lin((c & 255) / 255);
const lumLin = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const WARM = lumLin(EYE_WARM);
const INK = lumLin(EYE_INK);

/** The eye's strongest edge against the skin: warm white inside an ink rim, so one of the two always stands off it (flatEye in puppet.ts). */
function eyeEdge(skin: number): number {
  const y = lumHex(skin);
  return Math.max(ratio(WARM, y), ratio(INK, y));
}

describe("local: colours", () => {
  it("keeps clothes, hats and hair clear of the skin, and a hat clear of the hair, over 20,000 names", () => {
    let redrawn = 0;
    for (let i = 0; i < 20000; i++) {
      const { outfit: o, redraws } = dressAndCount(i.toString(36));
      if (redraws) redrawn++;
      for (const c of [o.main, o.second, o.hair, o.shoe]) expect(seen(c, o.skin)).toBeGreaterThanOrEqual(LOCAL_APART);
      if (o.top >= 5) {
        expect(seen(o.accent, o.skin)).toBeGreaterThanOrEqual(LOCAL_APART);
        expect(seen(o.accent, o.hair)).toBeGreaterThanOrEqual(LOCAL_APART);
      }
    }
    console.log(`local: ${redrawn} of 20000 people needed a colour re-drawn`);
  });

  it("puts every eye at 4.5:1 or more against its skin, over 20,000 names", () => {
    const look = localLook();
    let least = Infinity;
    for (let i = 0; i < 20000; i++) least = Math.min(least, eyeEdge(look.dress(i.toString(36)).skin));
    expect(least).toBeGreaterThanOrEqual(4.5);
    for (const skin of [LOCAL_SKIN[0]!, LOCAL_SKIN[7]!]) {
      const y = lumHex(skin);
      console.log(`local eyes on #${skin.toString(16)}: warm ${ratio(WARM, y).toFixed(1)}:1, ink ${ratio(INK, y).toFixed(1)}:1`);
    }
  });
});

describe("local: eyes", () => {
  it("maps moods to shapes: a blink shuts, the air is glad, running and swimming are effort", () => {
    expect(eyeTarget(0, 0, 0, 0)).toEqual({ blink: 1, glad: 0, effort: 0 });
    expect(eyeTarget(1, 0, 0, 0)).toEqual({ blink: 0, glad: 0, effort: 0 });
    expect(eyeTarget(1, 0.5, 0, 0).glad).toBe(1);
    expect(eyeTarget(1, 0, 1, 0).effort).toBe(1);
    expect(eyeTarget(1, 0, 0, 1).effort).toBe(1);
  });

  it("packs the moods into one float exactly", () => {
    const code = packEyes(1, 0.5, 0.25, -1);
    expect(code % 64).toBe(63);
    expect(Math.floor(code / 64) % 64).toBe(32);
    expect(Math.floor(code / 4096) % 64).toBe(16);
    expect(Math.floor(code / 262144)).toBe(0);
    expect(Math.fround(packEyes(1, 1, 1, 1))).toBe(packEyes(1, 1, 1, 1));
  });

  it("keeps the pupil inside the eye, clear of the rim, at its furthest drift (only the flat top may cut it)", () => {
    const { rx, ry, top, rim, pupilR, pupilY, drift } = EYE_SHAPE;
    expect(drift / (2 * rx)).toBeLessThanOrEqual(0.12);
    for (const dx of [-drift, 0, drift]) {
      for (let i = 0; i < 720; i++) {
        const t = (i / 720) * 2 * Math.PI;
        const u = dx + pupilR * Math.cos(t);
        const v = pupilY + pupilR * Math.sin(t);
        if (v >= top) continue;
        expect((u / (rx - rim)) ** 2 + ((v - top) / (ry - rim)) ** 2).toBeLessThanOrEqual(1);
      }
    }
  });

  it("stays within 4,000 triangles close up", () => {
    const L = localLook();
    const near = shownTriangles(L.torso) + shownTriangles(L.head) + 2 * (shownTriangles(L.leg) + shownTriangles(L.shin!) + shownTriangles(L.arm) + shownTriangles(L.forearm!));
    expect(near).toBeLessThanOrEqual(4000);
  });
});

describe("local: swimming", () => {
  it("packs the fade and the sea level under a figure into one float exactly", () => {
    for (const [fade, sea] of [[0, 0], [1, -0.67], [0.5, 0.47], [1, 4], [0, -4]] as const) {
      const x = packFade(fade, sea);
      expect(Math.fround(x)).toBe(x);
      expect(Math.abs((x % 256) / 255 - fade)).toBeLessThanOrEqual(0.5 / 255);
      expect(Math.abs(Math.floor(x / 256) / 100 - 4 - sea)).toBeLessThanOrEqual(0.005);
    }
  });
});
