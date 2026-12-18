/**
 * Sand (LAWS/civil/sand.md): what anyone, visitor or citizen, may build on the
 * beach. Pure checks shared by the server and anything that wants to explain
 * the rules. Sand builds are never log events.
 */
import type { SandLaw } from "../law/types";
import { type ResolvedObject, lowestGround } from "./placement";
import type { HookCall, Refusal } from "./plan";

export const SAND_LAW_FILE = "LAWS/civil/sand.md";

export interface SandSite {
  x: number;
  z: number;
  radius: number;
  title: string;
}

/** Before any recipe runs: only sand hooks, sand materials, one plain object. */
export function checkSandCalls(calls: HookCall[], law: SandLaw, visitor: boolean): Refusal[] {
  const refusals: Refusal[] = [];
  // What citizenship is for travels beside a visitor's refusals in its own field (`beyondSand`), never inside a message.
  void visitor;
  const say = (message: string) => message;
  const r = (call: number | null, hook: string | null, code: string, message: string, key?: string, details?: Record<string, unknown>) =>
    refusals.push({ call, hook, code, message: say(message), law: key ? `${SAND_LAW_FILE}#${key}` : SAND_LAW_FILE, ...(details !== undefined ? { details } : {}) });
  let objects = 0;
  let recipes = 0;
  calls.forEach((call, i) => {
    switch (call.hook) {
      case "mesh.fromRecipe":
        recipes++;
        return;
      case "material.use":
        if (!law.materials.includes(call.starter)) r(i, call.hook, "NOT_SAND", `Sand builds use only ${law.materials.join(" and ")}; "${call.starter}" is not sand.`, "materials");
        return;
      case "material.define":
        r(i, call.hook, "NOT_SAND", `Sand builds use only the starters ${law.materials.join(" and ")}; a new material needs citizenship.`, "materials");
        return;
      case "object.place":
        if (call.route) r(i, call.hook, "NOT_SAND", "Sand cannot sail.");
        if (call.walkable) r(i, call.hook, "NOT_SAND", "Sand cannot carry walkable marks.");
        objects++;
        if (call.plaque) r(i, call.hook, "NOT_SAND", "Sand carries no plaque text.");
        if (call.handle) r(i, call.hook, "NOT_SAND", "Sand is never a protected thing.");
        if (call.instances?.length) r(i, call.hook, "NOT_SAND", "A sand build is one thing, without instances.", "max_objects_per_build");
        return;
      default:
        r(i, (call as { hook?: string }).hook ?? null, visitor ? "NEEDS_CITIZENSHIP" : "NOT_SAND", "Changing or removing things is not part of a sand build.");
    }
  });
  if (objects > law.maxObjectsPerBuild) r(null, null, "TOO_MANY_OBJECTS", `A sand build is at most ${law.maxObjectsPerBuild} thing; this plan places ${objects}.`, "max_objects_per_build", { objects, limit: law.maxObjectsPerBuild });
  if (objects === 0) r(null, null, "NOTHING_PLACED", "A sand build places one thing with object.place.");
  if (recipes > law.maxRecipesPerBuild) r(null, null, "TOO_MANY_RECIPES", `A sand build has at most ${law.maxRecipesPerBuild} recipe; this plan has ${recipes}.`, "max_recipes_per_build", { recipes, limit: law.maxRecipesPerBuild });
  return refusals;
}

/** True when a footprint box (world x, z) comes within a circle. NaN counts as meeting it. */
export function boxMeetsCircle(min: readonly number[], max: readonly number[], c: { x: number; z: number; radius: number }): boolean {
  const nx = Math.min(Math.max(c.x, min[0]!), max[0]!);
  const nz = Math.min(Math.max(c.z, min[2]!), max[2]!);
  return !(Math.hypot(nx - c.x, nz - c.z) >= c.radius);
}

/** After the recipe ran and the object is placed: small, on the beach, clear of protected ground and others' sites. */
export function checkSandObjects(
  objects: ResolvedObject[],
  groundAt: (x: number, z: number) => number,
  otherSites: SandSite[],
  law: SandLaw,
  visitor: boolean,
): Refusal[] {
  const refusals: Refusal[] = [];
  void visitor;
  const say = (message: string) => message;
  for (const o of objects) {
    const r = (code: string, message: string, key: string, details?: Record<string, unknown>) =>
      refusals.push({ call: o.call, hook: "object.place", code, message: say(message), law: key ? `${SAND_LAW_FILE}#${key}` : SAND_LAW_FILE, ...(details !== undefined ? { details } : {}) });
    const { min, max } = o.bounds;
    if (![...min, ...max].every(Number.isFinite)) {
      r("BAD_GEOMETRY", "Its size or place is not a finite number of metres.", "max_across_meters");
      continue;
    }
    const across = Math.max(max[0] - min[0], max[2] - min[2]);
    const tall = max[1] - min[1];
    if (!(across <= law.maxAcrossMeters)) r("TOO_BIG", `It is ${across.toFixed(2)} m across; sand is at most ${law.maxAcrossMeters} m.`, "max_across_meters", { across, limit: law.maxAcrossMeters });
    if (!(tall <= law.maxHeightMeters)) r("TOO_TALL", `This is ${tall.toFixed(2)} m tall and sand may be ${law.maxHeightMeters} m. Lower it to ${(law.maxHeightMeters - 0.1).toFixed(1)} m and check again.`, "max_height_meters", { tall, limit: law.maxHeightMeters });
    if (!(o.renderedTriangles <= law.maxTriangles)) r("TOO_MANY_TRIANGLES", `It has ${o.renderedTriangles} triangles; sand is at most ${law.maxTriangles}.`, "max_triangles", { triangles: o.renderedTriangles, limit: law.maxTriangles });
    // The whole footprint is on the beach, and the build rests on it.
    const low = lowestGround(groundAt, min, max);
    const high = -lowestGround((x, z) => -groundAt(x, z), min, max);
    if (!(low >= law.waterlineMeters && high <= law.beachHighestMeters)) {
      r(
        "NOT_BEACH",
        `The ground under it runs from ${low.toFixed(2)} to ${high.toFixed(2)} m above the sea; sand stands on the beach, where the ground under every part is between ${law.waterlineMeters} and ${law.beachHighestMeters} m.`,
        "beach_highest_meters",
        { lowest: low, highest: high, waterline: law.waterlineMeters, beachHighest: law.beachHighestMeters },
      );
    } else {
      const tol = law.restToleranceMeters;
      if (!(min[1] <= high + tol && min[1] >= low - tol)) {
        r("NOT_RESTING", `Its base is at ${min[1].toFixed(2)} m but the ground under it is between ${low.toFixed(2)} and ${high.toFixed(2)} m; set y to the ground height so it rests on the sand (within ${tol} m).`, "rest_tolerance_meters", { base: min[1], ground: [low, high], tolerance: tol });
      }
      if (!(max[1] <= low + law.maxHeightMeters)) {
        r("TOO_TALL", `The top is ${(max[1] - low).toFixed(2)} m above the lowest ground under it and sand may be ${law.maxHeightMeters} m. Set the base on the lowest ground and check again.`, "max_height_meters", { top: max[1], ground: low, limit: law.maxHeightMeters });
      }
    }
    for (const s of otherSites) {
      if (boxMeetsCircle(min, max, s)) r("IN_SITE", `It reaches into "${s.title}", someone else's construction site.`, "", { site: s.title });
    }
  }
  return refusals;
}
