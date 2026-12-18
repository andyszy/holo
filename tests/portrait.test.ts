import { describe, expect, it, vi } from "vitest";
import { Scene, Vector3 } from "three";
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
  it("uses the full distance from the base, including directly above and below", () => {
    for (const y of [-8.01, -1.99, 1.99, 8.01]) {
      expect(portraitRange(position, { ...position, y })).toBe(false);
    }
    expect(portraitRange(position, { x: 1, y: 8, z: 0 })).toBe(false);
    for (const y of [-8, -2, 2, 8]) {
      expect(portraitRange(position, { ...position, y })).toBe(true);
    }
  });
  it("frames steep portraits without clipping the subject or losing isolation", () => {
    const base = { x: 12, y: 4, z: -7 };
    for (const [dx, dy, dz] of [[0, 2, 0], [0, 8, 0], [1, 3, 0], [0, 2, 0.00001], [0.72, 1.6, -0.96]] as const) {
      for (const sign of [-1, 1]) for (const aspect of [0.48, 1.5]) {
        const feet = { x: base.x + dx, y: base.y + sign * dy, z: base.z + dz };
        const { camera, heading, portraitPose } = framePortrait(base, feet, 1.75, aspect);
        expect(camera.userData.privatePortrait).toBe(true);
        expect(Number.isFinite(heading)).toBe(true);
        expect(camera.fov).toBeGreaterThan(0);
        expect(camera.fov).toBeLessThan(180);
        const sole = new Vector3().applyMatrix4(portraitPose).project(camera);
        const crown = new Vector3(0, 1.75, 0).applyMatrix4(portraitPose).project(camera);
        expect(crown.y - sole.y).toBeGreaterThan(0.5);
        for (const x of [-0.65, 0.65]) for (const y of [0, 2.1]) for (const z of [-0.4, 0.4]) {
          const point = new Vector3(x, y, z).applyMatrix4(portraitPose).project(camera);
          expect(Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z))).toBeLessThan(1);
        }
      }
    }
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
  const feet = { x: 1, y: 0, z: 0 };
  const { camera, heading, portraitPose } = framePortrait({ ...feet, y: 8 }, feet, people.figure.stature, 1.5);
  people.setOwn({ name: "subject", ...feet, visible: 1, heading, portraitPose });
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
  expect(draw.mock.calls[0]?.[1].portraitPose).toBe(portraitPose);
  draw.mockClear();
  people.update(0.1, camera, 640, 1);
  expect(draw.mock.calls.every(([, frame]) => !frame.portraitPose)).toBe(true);
  draw.mockRestore();
  expect(people.drawn).toBe(2);
  people.dispose();
});
