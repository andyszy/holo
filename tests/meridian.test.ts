import { Matrix3, Vector3 } from "three";
import { expect, test } from "vitest";
import { catalog, decodeDrawing, figures, skyRotation } from "../src/world/constellations";
import { stewardDirection } from "../src/world/beings/stewardSky";

test("the steward stays on the celestial pole and the equator passes from east to west", () => {
  const north = new Vector3(0, 0, 1);
  for (const phase of [0, 0.21, 0.5, 0.81, 1]) {
    const rotation = skyRotation(phase, new Matrix3());
    expect(stewardDirection().applyMatrix3(rotation).distanceTo(north)).toBeLessThan(1e-10);
  }
  const transit = new Vector3(0, 1, 0);
  const altitude = (phase: number) => transit.clone().applyMatrix3(skyRotation(phase, new Matrix3()).transpose());
  expect(altitude(0.75).x).toBeCloseTo(1);
  expect(altitude(0).y).toBeCloseTo(Math.sin(72 * Math.PI / 180));
  expect(altitude(0.25).x).toBeCloseTo(-1);
});

test("Sirius culminates due south; all guide vertices are catalog stars", () => {
  const sirius = catalog.get(32349)!.direction;
  const transit = skyRotation((6.752481 - 6) / 24, new Matrix3()).transpose();
  const local = sirius.clone().applyMatrix3(transit);
  expect(local.x).toBeCloseTo(0, 5);
  expect(local.z).toBeGreaterThan(0);
  expect(Math.asin(local.y) * 180 / Math.PI).toBeCloseTo(55.284, 3);
  for (const hip of Object.values(figures).flat(2)) expect(catalog.has(hip)).toBe(true);
});

test("private edits round-trip; invalid stars and cloud radii cannot reach the canvas", () => {
  const drawing = { links: [[32349, 30324]], clouds: [{ x: 0, y: 0.4, radius: 0.08 }] };
  expect(decodeDrawing(JSON.stringify(drawing))).toEqual(drawing);
  expect(() => decodeDrawing('{"links":[[32349,0]],"clouds":[]}')).toThrow();
  expect(() => decodeDrawing('{"links":[],"clouds":[{"x":0,"y":0,"radius":-1}]}')).toThrow();
});
