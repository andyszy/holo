// @vitest-environment node
import { expect, test } from "vitest";
import { LAW } from "../convex/law";
import { acceptsContact, meshRequest } from "../src/hooks/gameplay";
import type { MeshData } from "../src/hooks/mesh";
import { inspectFeature } from "../src/server/meshFeature";

test("client-supplied metadata cannot select geometry or grant contact", () => {
  const feature = { kind: "unknown", faces: [] };
  const call = { hook: "object.revise" as const, object: "example", feature };
  expect(meshRequest(call)).toBeUndefined();
  expect(acceptsContact(feature, { x: 0, y: 0, z: 0 }, LAW.natural.movement)).toBe(false);
});

test("only real mesh indices reach review and unregistered features fail closed", () => {
  const mesh: MeshData = {
    positions: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0]), indices: new Uint32Array([0, 1, 2]),
    normals: new Float32Array(), colors: null, uvs: null, groups: [],
  };
  const inspect = (face: number) => inspectFeature({ kind: "unknown", faces: [{ face }] }, mesh,
    { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, instances: null, bounds: { min: [0, 0, 0], max: [1, 0, 1] } },
    LAW.natural.building, LAW.natural.movement);
  expect(inspect(1)).toMatchObject({ problem: expect.stringMatching(/triangle/) });
  expect(inspect(0)).toHaveProperty("problem");
});
