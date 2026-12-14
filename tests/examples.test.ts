// @vitest-environment node
/**
 * The worked examples served at /build/<name>.json: each recipe runs, each
 * plan passes the checker's own validation placed at a real spot, and each
 * names the model placeholder an agent fills in.
 */
import { describe, expect, test } from "vitest";

import { LAW } from "../convex/law";
import { EXAMPLES } from "../src/app/build/examples";
import { MODEL_PLACEHOLDER, planAgent } from "../src/hooks/agent";
import type { MaterialGraph } from "../src/hooks/materials";
import { type MeshData, meshStats } from "../src/hooks/mesh";
import { checkPlacements, lowestGround } from "../src/hooks/placement";
import { type HookCall, type Vec3, checkPlanShape, worldBounds } from "../src/hooks/plan";
import { groundHeight } from "../src/hooks/terrain";
import { readGlb, writeGlb } from "../src/server/glb";
import { runJsRecipe } from "../src/server/jsRecipe";
import { runScultaRecipe } from "../src/server/sculta";

const law = LAW.natural.building;
/** Where each example is tried: on the beach for sand and the boat, on grass for the rest. */
const SPOTS: Record<string, [number, number]> = { "castle.json": [-1, -60], "bench.json": [8, 65], "rowboat.json": [51.5, 14], "palm.json": [38, 14] };

async function evaluate(language: "js" | "sculta", source: string): Promise<MeshData> {
  if (language === "js") {
    const r = await runJsRecipe(source, { timeMs: 8000, memoryBytes: law.sandboxMemoryMb * 1024 * 1024, maxTriangles: law.maxTrianglesPerObject, maxVertices: law.maxTrianglesPerObject * 3 });
    if (!r.ok) throw new Error(r.error);
    return r.mesh;
  }
  const r = await runScultaRecipe(source, { timeMs: 30_000, memoryMb: law.sandboxMemoryMb });
  if (!r.ok) throw new Error(r.error);
  return readGlb(r.glb);
}

describe("worked examples", () => {
  for (const example of EXAMPLES) {
    test(`${example.file} runs and passes the checker`, async () => {
      const plan = JSON.parse(JSON.stringify(example.plan())) as { agent?: { model: string }; calls: HookCall[] };
      expect(plan.agent?.model).toBe(MODEL_PLACEHOLDER);
      expect(planAgent(plan, LAW.civil.agents).model).toBeNull();
      const shape = checkPlanShape(plan, law);
      expect(shape.refusals).toEqual([]);

      const meshes = new Map<string, { triangles: number; bytes: number; min: Vec3; max: Vec3; slots: string[] }>();
      for (const [id, recipe] of shape.recipes) {
        const mesh = await evaluate(recipe.language, recipe.source);
        const stats = meshStats(mesh);
        const bytes = writeGlb(mesh, id).byteLength;
        expect(stats.triangles).toBeLessThanOrEqual(law.maxTrianglesPerObject);
        expect(bytes).toBeLessThanOrEqual(law.maxMeshBytes);
        expect(example.line, "the quick start's triangle count").toContain(`${stats.triangles.toLocaleString("en-US")} triangles`);
        meshes.set(id, { triangles: stats.triangles, bytes, min: stats.min, max: stats.max, slots: mesh.groups.map((g) => g.slot) });
      }

      // Stand it at its spot, its base on the lowest ground under it, as the guide says.
      const [x, z] = SPOTS[example.file]!;
      for (const c of plan.calls) {
        if (c.hook !== "object.place") continue;
        const m = meshes.get(c.mesh)!;
        const b = worldBounds(m.min, m.max, { position: [x, 0, z], rotation: c.rotation as Vec3 | undefined, scale: c.scale, instances: c.instances });
        c.position = [x, lowestGround(groundHeight, b.min, b.max), z];
      }
      const placed = checkPlacements({
        calls: plan.calls,
        meshes,
        materials: new Map<string, MaterialGraph>([...shape.materials].map(([id, m]) => [id, m.graph])),
        authorName: "",
        site: null,
        requireSite: false,
        protectedThings: LAW.civil.protected,
        existing: new Map(),
        handlesTaken: new Set(),
        worldRadius: LAW.natural.movement.worldRadiusMeters,
        law,
        groundAt: groundHeight,
      });
      expect(placed.refusals).toEqual([]);
      expect(placed.objects.length).toBeGreaterThan(0);
    }, 60_000);
  }
});
