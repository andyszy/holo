import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPortraitCapture } from "../src/world/portrait";

describe("inactive portrait integration", () => {
  it("provides no capture capability before the photo-booth act", () => {
    expect(createPortraitCapture({
      world: null!, renderer: null!, walker: null!, rig: null!, people: null!,
      inspect: null!, worldTime: () => 0, dayLengthSeconds: 1800, available: () => true,
    })).toBeUndefined();
  });

  it("exposes the capability only when supplied, with the walker's feet as position", () => {
    const engine = readFileSync(join(__dirname, "../src/app/engine.ts"), "utf8");
    expect(engine).toContain("...(portrait && { portrait })");
    expect(engine).toContain("position: () => ({ x: walker.feet.x, y: walker.feet.y, z: walker.feet.z })");
    expect(engine).toContain("available: () => !stopped");
  });
});
