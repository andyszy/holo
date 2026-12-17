import { describe, expect, it } from "vitest";
import { createPortraitCapture } from "../src/world/portrait";

describe("inactive portrait integration", () => {
  it("provides no capture capability before the photo-booth act", () => {
    expect(createPortraitCapture({
      world: null!, renderer: null!, walker: null!, rig: null!, people: null!,
      inspect: null!, worldTime: () => 0, dayLengthSeconds: 1800, available: () => true,
    })).toBeUndefined();
  });
});
