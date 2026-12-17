import { describe, expect, it, vi } from "vitest";
import { PerspectiveCamera, Scene, Vector3 } from "three";
import { boothTitle, framePortrait, portraitRange, postcard, type Booth } from "@/world/portrait";

import { createPeople } from "@/world/people/People";
import { guestRows } from "@/world/people/guest";
import { PuppetDrawer } from "@/world/people/puppet";

const position = { x: 0, y: 0, z: 0 };
const booth: Booth = { id: "test" as Booth["id"], handle: null, owner: {kind:"citizen", id:"owner"} as Booth["owner"], position, visibility: "public", sand: false, name: "Photo booth: Tideframe" };

describe("private portraits", () => {
  it("requires an explicit title on a permanent public object", () => {
    expect(boothTitle(booth)).toBe("Tideframe");
    for (const change of [{ handle: "tree" }, { owner: null }, { sand: true }, { visibility: "private" as const }, { visibility: "citizens" as const }, { name: "Tideframe" }, { name: null }, { name: "Photo booth:  " }]) {
      expect(boothTitle({ ...booth, ...change })).toBe("");
    }
  });
  it("checks the standing position at the shutter", () => {
    for (const z of [0, 1.99, 8.01, NaN]) {
      expect(() => framePortrait(position, { ...position, z }, 1.75, 1)).toThrow();
      expect(portraitRange(position, { ...position, z })).toBe(false);
    }
    expect(portraitRange(position, { ...position, z: 2 })).toBe(true);
    expect(portraitRange(position, { ...position, z: 8 })).toBe(true);
    expect(() => framePortrait(position, { ...position, z: 4 }, 1.75, Infinity)).toThrow();
  });
  it("refuses an incomplete GPU readback instead of producing a success-shaped picture", () => {
    expect(() => postcard(new Uint8Array(3), 960, 640, "Tideframe", 0.5, new Date())).toThrow("Picture unavailable.");
  });
  it("faces the lens and keeps the figure in the frame on phones and desktops", () => {
    for (const aspect of [0.48, 1.8]) for (const x of [-8, -2, 2, 8]) {
      const { camera, heading } = framePortrait(position, { ...position, x }, 1.75, aspect);
      expect(camera.userData.privatePortrait).toBe(true);
      expect(Math.sin(heading)).toBeCloseTo(Math.sign(x));
      for (const y of [0, 1.75]) {
        const point = new Vector3(x, y, 0).project(camera);
        expect(Math.abs(point.y)).toBeLessThan(1);
        expect(Math.abs(point.z)).toBeLessThan(1);
      }
    }
  });
});



// Only the canvas atlas needs a browser. Exercise the real avatar batching path.
vi.mock("@/world/people/labels", () => ({
  NameLabels: class {
    begin() {}
    end() {}
    add() {}
    setDaylight() {}
    dispose() {}
  },
}));

it("excludes bystanders from the portrait and restores them on the next frame", () => {
  const draw = vi.spyOn(PuppetDrawer.prototype, "draw");
  const people = createPeople(new Scene(), { groundHeight: () => 0, serverNowMs: () => 10000 });
  const camera = new PerspectiveCamera();
  people.setOwn({ name: "subject", x: 1, y: 0, z: 0, visible: 1, heading: 0 });
  people.set([
    { citizen: "other", name: "bystander", at: 10000, heading: 0, position },
    ...guestRows([{ publicId: "another-visit", position: { x: 2, y: 0, z: 0 }, heading: 0, at: 10000 }]),
  ]);
  people.update(0.1, camera, 640, 1);
  expect(people.drawn).toBe(2);
  draw.mockClear();
  people.update(0, camera, 640, 1, true);
  expect(people.drawn).toBe(0);
  expect(people.heads()).toHaveLength(0);
  expect(draw.mock.calls.map(([, frame]) => frame.x)).toEqual([1]);
  draw.mockRestore();
  people.update(0.1, camera, 640, 1);
  expect(people.drawn).toBe(2);
  people.dispose();
});
