/**
 * Sand (LAWS/civil/sand.md): what anyone, visitor or citizen, may build on the
 * beach. Pure checks shared by the server and anything that wants to explain
 * the rules. Sand builds are never log events.
 */
import type { SandLaw } from "../law/types";
import type { ResolvedObject } from "./placement";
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
  const say = (message: string) => (visitor ? `${message} (${law.needsCitizenship}.)` : message);
  const r = (call: number | null, hook: string | null, code: string, message: string, key?: string, details?: Record<string, unknown>) =>
    refusals.push({ call, hook, code, message: say(message), law: key ? `${SAND_LAW_FILE}#${key}` : SAND_LAW_FILE, ...(details !== undefined ? { details } : {}) });
  let objects = 0;
  calls.forEach((call, i) => {
    switch (call.hook) {
      case "mesh.fromRecipe":
        return;
      case "material.use":
        if (!law.materials.includes(call.starter)) r(i, call.hook, "NOT_SAND", `Sand builds use only ${law.materials.join(" and ")}; "${call.starter}" is not sand.`, "materials");
        return;
      case "material.define":
        r(i, call.hook, "NOT_SAND", `Sand builds use only the starters ${law.materials.join(" and ")}; a new material needs citizenship.`, "materials");
        return;
      case "object.place":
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
  return refusals;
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
  const say = (message: string) => (visitor ? `${message} (${law.needsCitizenship}.)` : message);
  for (const o of objects) {
    const r = (code: string, message: string, key: string, details?: Record<string, unknown>) =>
      refusals.push({ call: o.call, hook: "object.place", code, message: say(message), law: key ? `${SAND_LAW_FILE}#${key}` : SAND_LAW_FILE, ...(details !== undefined ? { details } : {}) });
    const { min, max } = o.bounds;
    const across = Math.max(max[0] - min[0], max[2] - min[2]);
    const tall = max[1] - min[1];
    if (across > law.maxAcrossMeters) r("TOO_BIG", `It is ${across.toFixed(2)} m across; sand is at most ${law.maxAcrossMeters} m.`, "max_across_meters", { across, limit: law.maxAcrossMeters });
    if (tall > law.maxHeightMeters) r("TOO_TALL", `It is ${tall.toFixed(2)} m tall; sand is at most ${law.maxHeightMeters} m.`, "max_height_meters", { tall, limit: law.maxHeightMeters });
    if (o.renderedTriangles > law.maxTriangles) r("TOO_MANY_TRIANGLES", `It has ${o.renderedTriangles} triangles; sand is at most ${law.maxTriangles}.`, "max_triangles", { triangles: o.renderedTriangles, limit: law.maxTriangles });
    const [x, , z] = o.position;
    const ground = groundAt(x, z);
    if (ground < law.waterlineMeters || ground > law.beachHighestMeters) {
      r("NOT_BEACH", `The ground there is ${ground.toFixed(2)} m above the sea; sand stands on the beach, between ${law.waterlineMeters} and ${law.beachHighestMeters} m.`, "beach_highest_meters", { ground, lowest: law.waterlineMeters, highest: law.beachHighestMeters });
    }
    for (const s of otherSites) {
      if (Math.hypot(x - s.x, z - s.z) < s.radius) r("IN_SITE", `It stands inside "${s.title}", someone else's construction site.`, "", { site: s.title });
    }
  }
  return refusals;
}
