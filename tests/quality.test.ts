/**
 * How a screen finds the level of detail it can hold: where it starts, how
 * fast it gives ground when it falls behind, and what it does below "low".
 */
import { describe, expect, it } from "vitest";

import { QualityController, TIERS, pixelRatioFor, startingTier } from "@/world/quality";

const law = { targetFramesPerSecond: 30, referenceMachine: "test", tiers: [] } as never;

/** Feed `seconds` of frames that each take `frameMs`. Returns the tiers stepped to. */
function run(c: QualityController, frameMs: number, seconds: number) {
  const steps: string[] = [];
  for (let t = 0; t < seconds; t += frameMs / 1000) {
    const next = c.sample(frameMs, frameMs / 1000);
    if (next) steps.push(next);
  }
  return steps;
}

describe("starting level", () => {
  it("is high on a computer and low on a phone or tablet", () => {
    expect(startingTier(false)).toBe("high");
    expect(startingTier(true)).toBe("low");
  });
});

describe("pixel ratio", () => {
  it("is the tier's cap on a computer, whatever the window's size", () => {
    expect(pixelRatioFor(TIERS.high, 2, 1512, 982, false)).toBe(1.75);
    expect(pixelRatioFor(TIERS.high, 2, 800, 600, false)).toBe(1.75);
    expect(pixelRatioFor(TIERS.low, 2, 1512, 982, false)).toBe(1);
    expect(pixelRatioFor(TIERS.high, 1, 1512, 982, false)).toBe(1);
  });

  it("gives a phone on low a sharper picture than one CSS pixel, within its budget", () => {
    const r = pixelRatioFor(TIERS.low, 3, 390, 844, true);
    expect(r).toBeGreaterThan(1.4);
    expect(r).toBeLessThanOrEqual(3);
    // Never more pixels than the same tier's share of the reference laptop.
    expect(390 * 844 * r * r).toBeLessThanOrEqual(1512 * 982 * 0.6 + 1);
  });

  it("never exceeds what the screen can show", () => {
    expect(pixelRatioFor(TIERS.high, 3, 390, 844, true)).toBeLessThanOrEqual(3);
    expect(pixelRatioFor(TIERS.high, 2, 390, 844, true)).toBe(2);
    expect(pixelRatioFor(TIERS.low, 1, 390, 844, true)).toBe(1);
  });
});

describe("the controller", () => {
  it("holds its level while frames keep up", () => {
    const c = new QualityController(law, "high");
    expect(run(c, 16, 30)).toEqual([]);
    expect(c.tier).toBe("high");
    expect(c.scale).toBe(1);
  });

  it("does not judge the first seconds, while pipelines compile", () => {
    const c = new QualityController(law, "high");
    expect(run(c, 200, 2)).toEqual([]);
    expect(c.tier).toBe("high");
  });

  it("drops quickly when frames take far too long", () => {
    const c = new QualityController(law, "high");
    run(c, 16, 3);
    const steps = run(c, 120, 2.5);
    expect(steps[0]).toBe("medium");
  });

  it("drops after two seconds when only a little behind", () => {
    const c = new QualityController(law, "high");
    run(c, 16, 3);
    expect(run(c, 40, 1.5)).toEqual([]);
    expect(run(c, 40, 2)).toEqual(["medium"]);
  });

  it("does not drop a level over one long pause", () => {
    const c = new QualityController(law, "high");
    run(c, 16, 3);
    expect(c.sample(8000, 8)).toBeNull();
    expect(run(c, 16, 5)).toEqual([]);
    expect(c.tier).toBe("high");
  });

  it("at low, draws fewer pixels when it still falls behind, down to half", () => {
    const c = new QualityController(law, "low");
    run(c, 16, 3);
    run(c, 60, 4);
    expect(c.tier).toBe("low");
    expect(c.scale).toBeLessThan(1);
    run(c, 60, 60);
    expect(c.scale).toBe(QualityController.MIN_SCALE);
  });

  it("takes the pixels back before climbing a level", () => {
    const c = new QualityController(law, "low");
    run(c, 16, 3);
    run(c, 60, 6);
    const reduced = c.scale;
    expect(reduced).toBeLessThan(1);
    const steps = run(c, 10, 7);
    expect(c.scale).toBeGreaterThan(reduced);
    expect(steps).toEqual([]);
    run(c, 10, 60);
    expect(c.scale).toBe(1);
    expect(c.tier).not.toBe("low");
  });

  it("stops climbing after two climbs that had to be undone", () => {
    const c = new QualityController(law, "low");
    run(c, 16, 3);
    let climbs = 0;
    // Low runs fast; medium is too slow for this screen.
    for (let i = 0; i < 4000; i++) {
      const ms = c.tier === "low" ? 10 : 80;
      const next = c.sample(ms, ms / 1000);
      if (next === "medium") climbs++;
      if (i > 100 && climbs === 2 && c.tier === "low") break;
    }
    expect(climbs).toBe(2);
    expect(run(c, 10, 400)).toEqual([]);
    expect(c.tier).toBe("low");
    expect(c.scale).toBe(1);
  });
});
