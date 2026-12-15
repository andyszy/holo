/**
 * The glass under the interface's chrome: where an element's box lands in the
 * canvas's UV space, the rounded rectangle's distance field the shader shares,
 * and which elements get a pane at all.
 */
import { describe, expect, it } from "vitest";

import {
  MAX_PANES,
  benchPanes,
  countsAsGlass,
  paneFromBox,
  paneOnCanvas,
  radiusPixels,
  roundedRectDistance,
} from "@/world/glass";

const canvas = { left: 0, top: 0, width: 1280, height: 832 };

describe("an element's box as a pane", () => {
  it("puts a 40 px round button at the bottom right in UV, centre and half size", () => {
    const p = paneFromBox({ left: 1224, top: 776, width: 40, height: 40 }, canvas, 20, 1);
    expect(p.u).toBeCloseTo(1244 / 1280, 10);
    expect(p.v).toBeCloseTo(796 / 832, 10);
    expect(p.hu).toBeCloseTo(20 / 1280, 10);
    expect(p.hv).toBeCloseTo(20 / 832, 10);
    expect(p.radius).toBe(20);
    expect(p.opacity).toBe(1);
  });

  it("measures from the canvas's own corner, not the page's", () => {
    const shifted = { left: 100, top: 50, width: 1180, height: 782 };
    const p = paneFromBox({ left: 100, top: 50, width: 1180, height: 782 }, shifted, 0, 1);
    expect(p).toMatchObject({ u: 0.5, v: 0.5, hu: 0.5, hv: 0.5 });
  });

  it("keeps the radius within half the shorter side and the opacity within 0..1", () => {
    const p = paneFromBox({ left: 0, top: 0, width: 300, height: 32 }, canvas, 999, 1.7);
    expect(p.radius).toBe(16);
    expect(p.opacity).toBe(1);
    expect(paneFromBox({ left: 0, top: 0, width: 10, height: 10 }, canvas, 4, -1).opacity).toBe(0);
  });

  it("knows when a pane is off the canvas", () => {
    expect(paneOnCanvas(paneFromBox({ left: 10, top: 10, width: 40, height: 40 }, canvas, 20, 1))).toBe(true);
    expect(paneOnCanvas(paneFromBox({ left: -60, top: 10, width: 40, height: 40 }, canvas, 20, 1))).toBe(false);
    expect(paneOnCanvas(paneFromBox({ left: 10, top: 900, width: 40, height: 40 }, canvas, 20, 1))).toBe(false);
    // Partly on is on.
    expect(paneOnCanvas(paneFromBox({ left: -20, top: 10, width: 40, height: 40 }, canvas, 20, 1))).toBe(true);
  });
});

describe("the rounded rectangle's distance", () => {
  it("is the circle's distance for a round button", () => {
    expect(roundedRectDistance(0, 0, 20, 20, 20)).toBeCloseTo(-20, 10);
    expect(roundedRectDistance(20, 0, 20, 20, 20)).toBeCloseTo(0, 10);
    expect(roundedRectDistance(30, 0, 20, 20, 20)).toBeCloseTo(10, 10);
    expect(roundedRectDistance(Math.SQRT1_2 * 25, Math.SQRT1_2 * 25, 20, 20, 20)).toBeCloseTo(5, 10);
  });

  it("is the distance to the nearest side along a pill's straight edges", () => {
    // A 192 x 48 pill: half size 96 x 24, radius 24.
    expect(roundedRectDistance(0, 0, 96, 24, 24)).toBeCloseTo(-24, 10);
    expect(roundedRectDistance(10, 20, 96, 24, 24)).toBeCloseTo(-4, 10);
    expect(roundedRectDistance(10, -30, 96, 24, 24)).toBeCloseTo(6, 10);
  });

  it("rounds only the corners", () => {
    // Square corner (r = 0): outside the corner, the distance is to the corner point.
    expect(roundedRectDistance(13, 14, 10, 10, 0)).toBeCloseTo(5, 10);
    // With r = 4 the corner sits back by (sqrt(2) - 1) * 4 along the diagonal.
    expect(roundedRectDistance(10, 10, 10, 10, 4)).toBeCloseTo((Math.SQRT2 - 1) * 4, 10);
  });
});

describe("which elements get a pane", () => {
  it("takes visible elements with a size", () => {
    expect(countsAsGlass(40, 40, "visible", 1)).toBe(true);
    expect(countsAsGlass(40, 40, "visible", 0.3)).toBe(true);
  });

  it("leaves out hidden, faded-out and empty ones", () => {
    expect(countsAsGlass(40, 40, "hidden", 1)).toBe(false);
    expect(countsAsGlass(40, 40, "collapse", 1)).toBe(false);
    expect(countsAsGlass(40, 40, "visible", 0)).toBe(false);
    expect(countsAsGlass(40, 40, "visible", 0.005)).toBe(false);
    expect(countsAsGlass(0, 40, "visible", 1)).toBe(false);
    expect(countsAsGlass(40, 0, "visible", 1)).toBe(false);
  });

  it("reads a CSS radius in pixels or percent", () => {
    expect(radiusPixels("20px", 40, 40)).toBe(20);
    expect(radiusPixels("16px 8px", 300, 32)).toBe(16);
    expect(radiusPixels("50%", 40, 30)).toBe(15);
    expect(radiusPixels("0px", 40, 40)).toBe(0);
    expect(radiusPixels("", 40, 40)).toBe(0);
  });
});

describe("the bench's panes", () => {
  it("are the page's own glass, all on the canvas, within the most the pass draws", () => {
    const panes = benchPanes(1280, 832);
    expect(panes.length).toBe(9);
    expect(panes.length).toBeLessThanOrEqual(MAX_PANES);
    for (const p of panes) expect(paneOnCanvas(p)).toBe(true);
    // Three 40 px circles, and nothing as wide as a notice or a label row except the composer bar.
    expect(panes.filter((p) => Math.abs(p.hu * 1280 - 20) < 1e-9 && p.radius === 20).length).toBe(3);
    expect(panes.filter((p) => p.hu * 1280 * 2 > 280).length).toBe(1);
  });
});
