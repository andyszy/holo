import { LAW } from "../../convex/law";
import { CELL } from "./caves";
import type { Refusal } from "./plan";

const building = (reason: string) => ({ file: "natural/building.md", reason: `Building: ${reason}` });
const sand = (reason: string) => ({ file: "civil/sand.md", reason: `Sand: ${reason}` });
const protectedThing = (reason: string) => ({ file: "civil/protected.md", reason: `Protected things: ${reason}` });
const b = LAW.natural.building;
const s = LAW.civil.sand;

// A refusal's message and details can quote private input. Only publish our own words.
type Decision = Pick<Refusal, "code" | "call" | "law" | "hook" | "details">;

function rule({ code, law, hook, details }: Decision, visitor: boolean) {
  const sandRule = law?.startsWith("LAWS/civil/sand.md");
  switch (code) {
    case "PROTECTED_AREA":
      return protectedThing("Nothing new may be built within a protected thing's keep-clear circle.");
    case "PROTECTED":
      if (details?.reservedSite === true) return protectedThing("The keeper's site is for the protected thing alone.");
      if (hook === "object.remove" || hook === "object.revise") {
        return protectedThing("No citizen and no agent may change or remove a protected thing.");
      }
      return protectedThing("Only its keeper may place it, once, from its own site.");
    case "PROTECTED_PLAQUE":
      return protectedThing("A protected thing must carry the plaque the law gives it.");
    case "SITE_OVERLAP":
      return building("Sites may not overlap each other or a protected area.");
    case "IN_SITE":
      return sand("Sand may not stand inside anyone else's live construction site.");
    case "NO_SITE":
    case "OUTSIDE_SITE":
      return building("Everything a plan places must stand inside its site.");
    case "SITE_TOO_BIG":
      if (law === "LAWS/civil/protected.md") return protectedThing("The keeper's site must fit the keep-clear radius.");
      return visitor ? sand(`A visitor's site has a radius of at most ${s.maxAcrossMeters} meters.`)
        : building(`A site has a radius of at most ${b.maxSiteRadiusMeters} meters.`);
    case "SITES_FULL":
      return sandRule ? sand(`At most ${s.maxVisitorSites} visitor sites stand at once.`)
        : building(`At most ${b.maxLiveSites.toLocaleString("en-US")} construction sites stand at once across the world.`);
    case "DAILY_LIMIT":
      return building(`A citizen places at most ${b.maxObjectsPerCitizenPerDay} new things a day, across all their keys.`);
    case "OUT_OF_BOUNDS":
      return { file: "natural/movement.md", reason: `Movement: The world ends ${LAW.natural.movement.worldRadiusMeters} meters from the middle.` };
    case "NOT_BEACH":
      return sand(`The ground must be between the waterline and ${s.beachHighestMeters} meters above the sea.`);
    case "NOT_RESTING":
      return sand(`Its base must be within ${s.restToleranceMeters} meters of the ground under it.`);
    case "NOT_SAND":
      return sand("One plain sand thing per build, made only of wet-sand or dry-sand.");
    case "NEEDS_CITIZENSHIP":
      return sand("Anything beyond sand on the beach needs citizenship.");
    case "TOO_TALL":
      return sand(`Sand may be at most ${s.maxHeightMeters} meters tall and that far above the ground.`);
    case "TOO_BIG":
      if (law?.endsWith("#max_material_graph_bytes")) return building(`A material graph has at most ${b.maxMaterialGraphBytes.toLocaleString("en-US")} bytes.`);
      return sandRule ? sand(`Sand may be at most ${s.maxAcrossMeters} meters across.`)
        : building(`One thing, with all its repeats, is at most ${b.maxObjectSizeMeters} meters across in any direction.`);
    case "TOO_HIGH":
      return building(`A thing's top may be no higher than ${b.highestTopMeters} meters above the sea.`);
    case "TOO_LOW":
      return building(`A thing's base may be no lower than ${-b.lowestBaseMeters} meters below the sea.`);
    case "BURIED":
      return building("A thing's top may not be below the lowest ground under it, except inside a checked cave.");
    case "NOT_YOURS":
      return building("You may change only what you made, except for a repair or its reversal.");
    case "LANDING_RESERVED":
      return building("Keep the portal landing and headroom clear.");
    case "CAVE_RESERVED":
      return building("Keep the cave and its approach clear.");
    case "TOO_MANY_OBJECTS":
      return sandRule ? sand("One sand thing per build.") : building(`A plan has at most ${b.maxObjectsPerPlan} things.`);
    case "TOO_MANY_RECIPES":
      return sandRule ? sand("One recipe per build.") : building(`A plan has at most ${b.maxRecipesPerPlan} recipes.`);
    case "TOO_MANY_CALLS":
      return building(`A plan has at most ${b.maxCallsPerPlan} calls.`);
    case "TOO_MANY_MATERIALS":
      return building(`One thing has at most ${b.maxMaterialsPerObject} materials.`);
    case "TOO_MANY_INSTANCES":
      return building(`One thing may have at most ${b.maxInstancesPerObject} repeats.`);
    case "TOO_MANY_NODES":
      return building(`A material graph has at most ${b.maxMaterialNodes} nodes.`);
    case "RECIPE_TOO_LONG":
      return building(`A recipe is at most ${b.maxRecipeSourceBytes.toLocaleString("en-US")} bytes of text.`);
    case "PLAQUE_TOO_LONG":
      return building(`A plaque holds at most ${b.maxPlaqueCharacters} characters.`);
    case "PLAQUE_OUTSIDE":
      return building(`A plaque's face must lie within the thing's shape grown by ${b.plaqueMarginMeters} meters on every side.`);
    case "UNCLAMPED_DISPLACEMENT":
      if (!law?.endsWith("#max_displacement_fraction") || !Number.isFinite(details?.cap)) return null;
      return building(`A material may move a surface by at most ${b.maxDisplacementFraction * 100}% of the thing's size.`);
    case "PLAN_TOO_BIG":
      return building(`What a plan leaves in the record is at most ${b.maxPlanPayloadBytes.toLocaleString("en-US")} bytes.`);
    case "TOO_MANY_CAVE_CELLS":
      return building("A cave may cover at most 160 squares.");
    case "TOO_MANY_TRIANGLES":
      return sandRule ? sand(`At most ${s.maxTriangles.toLocaleString("en-US")} triangles.`)
        : building(`At most ${b.maxTrianglesPerObject.toLocaleString("en-US")} triangles per shape and ${b.maxRenderedTrianglesPerBuild.toLocaleString("en-US")} per build.`);
    case "MESH_TOO_BIG":
      return building(`One shape is stored in at most ${b.maxMeshBytes.toLocaleString("en-US")} bytes.`);
    default:
      return null;
  }
}

function area(x: unknown, z: unknown) {
  if (typeof x !== "number" || typeof z !== "number" || !Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (Math.hypot(x, z) < 25) return "near the middle";
  return Math.abs(x) > Math.abs(z) ? (x > 0 ? "in the east" : "in the west") : (z > 0 ? "in the south" : "in the north");
}

export function publicRefusal(kind: "site" | "check" | "commit", body: Record<string, unknown>, visitor: boolean, refusals: Decision[]) {
  const first = refusals.find(r => r.code === "PROTECTED_AREA") ?? refusals[0];
  if (!first) return null;
  // An otherwise valid non-sand operation (e.g. carving a cave) places no sand object.
  const nonSand = refusals.some(r => r.code === "NEEDS_CITIZENSHIP" || (r.code === "NOT_SAND" &&
    (r.hook === "cave.carve" || r.hook === "cave.refill" || r.hook === "object.revise" || r.hook === "object.remove")));
  if (refusals.some(r => r !== first && !(nonSand && r.code === "NOTHING_PLACED") && !rule(r, visitor))) return null;
  if (kind === "site") {
    if (typeof body.title !== "string" || typeof body.etaMinutes !== "number") return null;
    if (body.auto !== true && (typeof body.x !== "number" || typeof body.z !== "number")) return null;
    if (body.radius !== undefined && (typeof body.radius !== "number" || body.radius <= 0)) return null;
  }
  const words = rule(first, visitor);
  if (!words) return null;
  const calls: unknown[] = Array.isArray(body.calls) ? body.calls : [];
  const position = (call: unknown) => {
    if (!call || typeof call !== "object" || !("hook" in call)) return null;
    if (call.hook === "cave.carve" && "mouth" in call && Array.isArray(call.mouth)) return area(call.mouth[0] * CELL, call.mouth[1] * CELL);
    if ((call.hook !== "object.place" && call.hook !== "object.revise") || !("position" in call) || !Array.isArray(call.position)) return null;
    return area(call.position[0], call.position[2]);
  };
  const where = kind === "site" ? area(body.x, body.z) : position(calls[first.call ?? -1]) ?? calls.map(position).find(Boolean);
  const subject = kind === "site" ? "Site claim" : kind === "check" ? "Plan check" : "Build";
  const tree = LAW.civil.protected.length === 1 && LAW.civil.protected[0];
  if (first.code.startsWith("PROTECTED") && tree && tree.id === "monkeypod") {
    const reason = first.code === "PROTECTED_AREA" ? protectedThing(`The ground within ${tree.keepClearMeters} meters of its trunk is kept clear.`) : words;
    return { lead: `${subject} refused by the monkeypod`, ...reason };
  }
  return { lead: `${subject} refused ${where ?? (visitor || body.auto === true || body.sand === true ? "on the beach" : "on the island")}`, ...words };
}
