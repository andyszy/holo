/**
 * Hook calls and plans: the shapes an agent sends, and the checks that need no
 * database. The server runs these first, evaluates recipes, then runs the
 * object checks below with the measured meshes. Pure TypeScript, shared by
 * server and browser.
 */
import type { BuildingLaw } from "../law/types";
import type { Mark } from "./walkable";
import { type CaveCall, caveShape, caveStructure } from "./caves";
import { type MaterialGraph, starterGraph, validateGraph } from "./materials";

export type Vec3 = [number, number, number];

export interface Instance {
  /** Offset from the object's position, metres. */
  position: Vec3;
  /** Euler angles in radians, applied X then Y then Z. */
  rotation?: Vec3;
  /** Uniform scale. */
  scale?: number;
}

export interface Plaque {
  text: string;
  /** Object-space centre of the plaque face, metres. */
  position: Vec3;
  /** Euler angles in radians; the face points along +Z before rotation. */
  rotation?: Vec3;
  /** Width and height of the face, metres. The text is fitted inside it. */
  width: number;
  height: number;
  /** Linear rgb of the letters. Default: dark bronze. */
  color?: Vec3;
  /** How the letters sit: raised from the face, or cut into it. Default "raised". */
  relief?: "raised" | "engraved";
}

export type HookCall =
  | CaveCall
  | { hook: "mesh.fromRecipe"; id: string; language: "sculta" | "js"; source: string }
  | { hook: "material.define"; id: string; graph: MaterialGraph }
  | { hook: "material.use"; id: string; starter: string; params?: Record<string, unknown> }
  | {
      hook: "object.place";
      name: string;
      mesh: string;
      materials: Record<string, string>;
      /** World position of the object's origin (the base centre of its mesh), metres. */
      position: Vec3;
      rotation?: Vec3;
      scale?: number;
      /** Copies of the mesh. Omit for one copy at the origin. */
      instances?: Instance[];
      plaque?: Plaque;
      walkable?: Mark[];
      route?: import("./motion").OceanRoute;
      portal?: string;
      /** Only for a protected thing, placed by its keeper. */
      handle?: string;
    }
  | {
      hook: "object.revise";
      /** The id of an object you made. */
      object: string;
      name?: string;
      mesh?: string;
      materials?: Record<string, string>;
      position?: Vec3;
      rotation?: Vec3;
      scale?: number;
      instances?: Instance[];
      plaque?: Plaque | null;
      walkable?: Mark[];
      route?: import("./motion").OceanRoute | null;
    }
  | { hook: "object.remove"; object: string };

export interface Plan {
  calls: HookCall[];
  repair?: boolean;
  appendToVersion?: string;
}

/** Why a plan was refused: which call, which law, and the numbers, so an agent can fix it. */
export interface Refusal {
  /** Index of the hook call in the plan, or null for the plan as a whole. */
  call: number | null;
  hook: string | null;
  code: string;
  message: string;
  /** The law the refusal rests on, e.g. "LAWS/natural/building.md#max_triangles_per_object". */
  law?: string;
  details?: Record<string, unknown>;
}

export const BUILDING_LAW = "LAWS/natural/building.md";
export const lawKey = (key: string) => `${BUILDING_LAW}#${key}`;

const ID = /^[a-z][a-z0-9-]{0,47}$/;
const SLOT = /^[a-z][a-z0-9-]{0,31}$/;
const byteLength = (s: string) => new TextEncoder().encode(s).length;

const LOOKS_LIKE_LINK = /(:\/\/|www\.|\/\/|@[A-Za-z0-9_]|\b[a-z0-9-]+\.(com|net|org|io|ai|co|app|dev|xyz|me|ly|gg|so|to|sh|link|site|online|info|biz|us|uk|tv|build)\b)/i;

/**
 * A title or name everyone will see (site titles, object names, handles, key
 * names): the plaque character set from law, and, when `shown` is true, no web
 * address or @-mention. Returns a plain sentence, or null when it is fine.
 */
export function publicTextProblem(text: string, law: BuildingLaw, what: string, shown = true): string | null {
  if (!new RegExp(law.plaqueCharacters).test(text)) {
    return `${what} may hold letters, digits, spaces and ordinary punctuation only (no control, direction or other special characters) (${lawKey("plaque_characters")}).`;
  }
  if (shown && LOOKS_LIKE_LINK.test(text)) return `${what} is shown to everyone, so it may not hold a web address or an @-mention.`;
  return null;
}

/** JSON size of a value in bytes, as the record would store it. */
export function jsonBytes(v: unknown): number {
  return v === undefined ? 0 : byteLength(JSON.stringify(v));
}

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));
}

function isScale(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0.01 && v <= 100;
}

/** A checked, expanded material: its graph after `material.use` is expanded. */
export interface PlanMaterial {
  id: string;
  graph: MaterialGraph;
  starter?: string;
}

export interface ShapeCheck {
  refusals: Refusal[];
  recipes: Map<string, { call: number; language: "sculta" | "js"; source: string }>;
  materials: Map<string, PlanMaterial & { call: number }>;
}

/**
 * Everything that can be checked before any recipe runs: shapes, ids,
 * references, counts, text sizes, material graphs (without the per-object
 * displacement cap) and plaques.
 */
export function checkPlanShape(plan: unknown, law: BuildingLaw): ShapeCheck {
  const refusals: Refusal[] = [];
  const recipes: ShapeCheck["recipes"] = new Map();
  const materials: ShapeCheck["materials"] = new Map();
  const rejectedMeshes = new Set<string>();
  const rejectedMaterials = new Set<string>();
  const out = { refusals, recipes, materials };
  const refuse = (call: number | null, hook: string | null, code: string, message: string, law?: string, details?: Record<string, unknown>) =>
    refusals.push({ call, hook, code, message, ...(law ? { law } : {}), ...(details ? { details } : {}) });

  const calls = (plan as Plan | null)?.calls;
  if (!Array.isArray(calls) || calls.length === 0) {
    refuse(null, null, "BAD_PLAN", "A plan is {\"calls\": [hook call, ...]} with at least one call.");
    return out;
  }
  if (calls.length > law.maxCallsPerPlan) {
    refuse(null, null, "TOO_MANY_CALLS", `The plan has ${calls.length} calls; the law allows ${law.maxCallsPerPlan}.`, lawKey("max_calls_per_plan"), {
      calls: calls.length,
      limit: law.maxCallsPerPlan,
    });
  }
  let objects = 0;
  calls.forEach((raw, i) => {
    const call = raw as HookCall;
    const hook = typeof call?.hook === "string" ? call.hook : null;
    const r = (code: string, message: string, lawRef?: string, details?: Record<string, unknown>) => refuse(i, hook, code, message, lawRef, details);
    if (call && typeof call === "object" && "route" in call) {
      const m = call.route;
      if (!(m === null && call.hook === "object.revise") && (
        (call.hook !== "object.place" && call.hook !== "object.revise") || !m || typeof m !== "object" ||
        Object.keys(m).some(k => !["radius", "period", "phase", "bow"].includes(k)) ||
        ![m.radius, m.period, m.phase, m.bow].every(Number.isFinite) ||
        m.radius <= 0 || m.period <= 0 || m.phase < 0 || m.phase >= 1 || Math.abs(m.bow) > 2 * Math.PI))
        r("BAD_ROUTE", "Give a radius, positive period in seconds, phase in [0,1) and moored bow angle within one turn in radians.");
    }
    if (call && typeof call === "object" && "portal" in call &&
        (call.hook !== "object.place" || typeof call.portal !== "string" || !/^[a-z][a-z0-9-]{0,23}$/.test(call.portal) ||
         !Array.isArray(call.walkable) || call.walkable.length !== 2 || call.handle || call.plaque || "motion" in call || "route" in call)) {
      r("BAD_PORTAL", "Place a new stationary, unprotected deck with two marked triangles, no plaque and a portal label of 1-24 lowercase letters, digits or hyphens starting with a letter.", BUILDING_LAW);
    }
    if (call && typeof call === "object" && "walkable" in call) {
      const marks = call.walkable;
      if ((call.hook !== "object.place" && call.hook !== "object.revise") ||
          !Array.isArray(marks) || marks.length > law.maxWalkableFaces ||
          marks.some(m => !m || !Number.isSafeInteger(m.face) || m.face < 0 ||
            Object.keys(m).some(k => k !== "face" && k !== "board") ||
            (m.board !== undefined && ![0, 1, 2].includes(m.board))) ||
          new Set(marks.map(m => m.face)).size !== marks.length || marks.filter(m => m.board !== undefined).length > 1) {
        r("BAD_WALKABLE", `Mark up to ${law.maxWalkableFaces} distinct {face} triangles on a placement or revision, with one optional board edge (0, 1 or 2).`, lawKey("max_walkable_faces"));
      }
    }
    switch (call?.hook) {
      case "cave.carve":
      case "cave.refill":
        if (call.hook === "cave.carve" && Array.isArray(call.cells) && call.cells.length > 160) {
          r("TOO_MANY_CAVE_CELLS", `The cave has ${call.cells.length} covered squares; the building law allows 160. A smaller cave is possible, but a larger one needs a change to the law.`, BUILDING_LAW, {
            cells: call.cells.length,
            limit: 160,
          });
          if (calls.length !== 1 || !caveStructure(call)) r("BAD_CAVE", "Use one cave call alone: integer mouth and cells, floor and height.");
          return;
        }
        if (calls.length !== 1 || !caveShape(call)) r("BAD_CAVE", "Use one cave call alone: integer mouth and cells, floor and height, or refill by object id.");
        if (jsonBytes(call) + 1024 > law.maxPlanPayloadBytes) r("PLAN_TOO_BIG", "The cave exceeds the record limit.");
        return;
      case "mesh.fromRecipe": {
        if (typeof call.id !== "string" || !ID.test(call.id)) return r("BAD_ID", "A mesh id is lower-case letters, digits and hyphens, starting with a letter.");
        if (recipes.has(call.id) || rejectedMeshes.has(call.id)) return r("DUPLICATE_ID", `Mesh "${call.id}" is defined twice.`);
        if (call.language !== "sculta" && call.language !== "js") return r("BAD_LANGUAGE", 'The recipe language is "sculta" or "js".');
        if (typeof call.source !== "string" || call.source.trim() === "") return r("BAD_RECIPE", "The recipe source is empty.");
        const bytes = byteLength(call.source);
        if (bytes > law.maxRecipeSourceBytes) {
          rejectedMeshes.add(call.id);
          return r("RECIPE_TOO_LONG", `The recipe is ${bytes} bytes; the law allows ${law.maxRecipeSourceBytes}.`, lawKey("max_recipe_source_bytes"), {
            bytes,
            limit: law.maxRecipeSourceBytes,
          });
        }
        recipes.set(call.id, { call: i, language: call.language, source: call.source });
        return;
      }
      case "material.define":
      case "material.use": {
        if (typeof call.id !== "string" || !ID.test(call.id)) return r("BAD_ID", "A material id is lower-case letters, digits and hyphens, starting with a letter.");
        if (materials.has(call.id) || rejectedMaterials.has(call.id)) return r("DUPLICATE_ID", `Material "${call.id}" is defined twice.`);
        let graph: MaterialGraph;
        if (call.hook === "material.use") {
          try {
            graph = starterGraph(call.starter, (call.params ?? {}) as Record<string, unknown>);
          } catch (e) {
            return r("BAD_STARTER", (e as Error).message);
          }
        } else graph = call.graph;
        const problems = validateGraph(graph, { maxNodes: law.maxMaterialNodes, maxGraphBytes: law.maxMaterialGraphBytes });
        for (const p of problems) {
          r(
            p.code,
            `Material "${call.id}": ${p.message}`,
            p.code === "TOO_MANY_NODES" ? lawKey("max_material_nodes") : p.code === "TOO_BIG" ? lawKey("max_material_graph_bytes") : undefined,
          );
        }
        if (problems.length === 0) materials.set(call.id, { id: call.id, graph, call: i, ...(call.hook === "material.use" ? { starter: call.starter } : {}) });
        else rejectedMaterials.add(call.id);
        return;
      }
      case "object.place":
      case "object.revise": {
        if (call.hook === "object.place") {
          objects++;
          if (typeof call.name !== "string" || call.name.trim() === "" || call.name.length > 80) r("BAD_NAME", "An object's name is 1 to 80 characters.");
          else {
            const problem = publicTextProblem(call.name, law, "An object's name");
            if (problem) r("BAD_NAME", problem, lawKey("plaque_characters"));
          }
          if (typeof call.mesh !== "string") r("BAD_REFERENCE", "object.place needs a mesh id.");
          if (!isVec3(call.position)) r("BAD_POSITION", "position is [x, y, z] in world metres.");
          if (call.materials === undefined || call.materials === null || typeof call.materials !== "object") r("BAD_MATERIALS", "materials maps each slot of the mesh to a material id.");
          if (call.handle !== undefined && (typeof call.handle !== "string" || !ID.test(call.handle))) r("BAD_HANDLE", "handle is the id of a protected thing: lower-case letters, digits and hyphens.");
        } else {
          if (typeof call.object !== "string") r("BAD_REFERENCE", "object.revise needs the id of an object you made.");
          if (call.name !== undefined && (typeof call.name !== "string" || call.name.trim() === "" || call.name.length > 80)) r("BAD_NAME", "An object's name is 1 to 80 characters.");
          else if (typeof call.name === "string") {
            const problem = publicTextProblem(call.name, law, "An object's name");
            if (problem) r("BAD_NAME", problem, lawKey("plaque_characters"));
          }
          if (call.position !== undefined && !isVec3(call.position)) r("BAD_POSITION", "position is [x, y, z] in world metres.");
          if (call.materials !== undefined && ((call.mesh === undefined && (plan as Plan).repair !== true) ||
              !call.materials || typeof call.materials !== "object" || Array.isArray(call.materials))) {
            r("BAD_MATERIALS", "To change materials in a revision, give the mesh too, with a material for each of its slots.");
          }
          if (call.mesh !== undefined && call.materials === undefined) r("BAD_MATERIALS", "A revision with a new mesh needs its materials too.");
        }
        // A rejected definition already has a diagnostic; it isn't an unknown reference.
        if (call.mesh !== undefined && (typeof call.mesh !== "string" || (!recipes.has(call.mesh) && !rejectedMeshes.has(call.mesh)))) {
          r("BAD_REFERENCE", `There is no mesh "${call.mesh}" earlier in the plan.`);
        }
        if (call.materials && typeof call.materials === "object") {
          for (const [slot, id] of Object.entries(call.materials)) {
            if (!SLOT.test(slot)) r("BAD_SLOT", `"${slot}" is not a slot name.`);
            if (typeof id !== "string" || (!materials.has(id) && !rejectedMaterials.has(id))) r("BAD_REFERENCE", `Slot "${slot}" names material "${String(id)}", which is not defined earlier in the plan.`);
          }
          const count = Object.keys(call.materials).length;
          if (count > law.maxMaterialsPerObject) {
            r("TOO_MANY_MATERIALS", `This object has ${count} materials; the law allows ${law.maxMaterialsPerObject}.`, lawKey("max_materials_per_object"), {
              materials: count,
              limit: law.maxMaterialsPerObject,
            });
          }
        }
        if (call.rotation !== undefined && !isVec3(call.rotation)) r("BAD_ROTATION", "rotation is [rx, ry, rz] in radians.");
        if (call.scale !== undefined && !isScale(call.scale)) r("BAD_SCALE", "scale is a number above 0.01 and at most 100.");
        if (call.instances !== undefined) {
          if (!Array.isArray(call.instances) || call.instances.length === 0) r("BAD_INSTANCES", "instances is a non-empty list of {position, rotation?, scale?}.");
          else {
            if (call.instances.length > law.maxInstancesPerObject) {
              r("TOO_MANY_INSTANCES", `This object has ${call.instances.length} instances; the law allows ${law.maxInstancesPerObject}.`, lawKey("max_instances_per_object"), {
                instances: call.instances.length,
                limit: law.maxInstancesPerObject,
              });
            }
            const badAt = call.instances.findIndex(
              (inst) => !inst || !isVec3(inst.position) || (inst.rotation !== undefined && !isVec3(inst.rotation)) || (inst.scale !== undefined && !isScale(inst.scale)),
            );
            if (badAt >= 0) r("BAD_INSTANCES", `Instance ${badAt} needs position [x,y,z], and rotation [rx,ry,rz] and scale (0.01..100) if given.`);
          }
        }
        if (call.plaque !== undefined && call.plaque !== null) checkPlaque(call.plaque, law, r);
        return;
      }
      case "object.remove":
        if (typeof call.object !== "string") r("BAD_REFERENCE", "object.remove needs the id of an object you made.");
        return;
      default:
        r("UNKNOWN_HOOK", `There is no hook "${String(hook)}". Hooks: mesh.fromRecipe, material.define, material.use, object.place, object.revise, object.remove, cave.carve, cave.refill.`);
    }
  });
  if (recipes.size > law.maxRecipesPerPlan) {
    refuse(null, null, "TOO_MANY_RECIPES", `The plan has ${recipes.size} recipes; the law allows ${law.maxRecipesPerPlan}.`, lawKey("max_recipes_per_plan"), {
      recipes: recipes.size,
      limit: law.maxRecipesPerPlan,
    });
  }
  // Every recipe is run on the world's machines, so a recipe nothing uses is refused before it runs.
  const usedMeshes = new Set(calls.flatMap((c) => ((c as HookCall)?.hook === "object.place" || (c as HookCall)?.hook === "object.revise" ? [(c as { mesh?: unknown }).mesh] : [])));
  for (const [id, recipe] of recipes) {
    if (!usedMeshes.has(id)) {
      refuse(recipe.call, "mesh.fromRecipe", "UNUSED_RECIPE", `Mesh "${id}" is not used by any object.place or object.revise in the plan; remove it, since every recipe runs on the world's machines.`, lawKey("max_recipes_per_plan"));
    }
  }
  // What the record will hold: each object's materials (one graph per slot), instances, plaque and name.
  let payload = 0;
  for (const c of calls as HookCall[]) {
    if (c?.hook !== "object.place" && c?.hook !== "object.revise") continue;
    payload += 1024 + jsonBytes(c.instances) + jsonBytes(c.plaque) + jsonBytes(c.name) + (Array.isArray(c.walkable) ? c.walkable.length * 320 : 0);
    if (c.materials && typeof c.materials === "object") for (const id of Object.values(c.materials)) payload += jsonBytes(materials.get(id as string)?.graph) + 64;
  }
  if (payload > law.maxPlanPayloadBytes) {
    refuse(null, null, "PLAN_TOO_BIG", `What this plan would leave in the record is about ${payload} bytes; the law allows ${law.maxPlanPayloadBytes}. Share materials, use fewer instances, or split it into two plans.`, lawKey("max_plan_payload_bytes"), {
      bytes: payload,
      limit: law.maxPlanPayloadBytes,
    });
  }
  if (objects > law.maxObjectsPerPlan) {
    refuse(null, null, "TOO_MANY_OBJECTS", `The plan places ${objects} objects; the law allows ${law.maxObjectsPerPlan}.`, lawKey("max_objects_per_plan"), {
      objects,
      limit: law.maxObjectsPerPlan,
    });
  }
  return out;
}

function checkPlaque(p: Plaque, law: BuildingLaw, r: (code: string, message: string, lawRef?: string, details?: Record<string, unknown>) => void) {
  if (!p || typeof p.text !== "string" || p.text.trim() === "") return r("BAD_PLAQUE", "A plaque has text, position, width and height.");
  if (p.text.length > law.maxPlaqueCharacters) {
    r("PLAQUE_TOO_LONG", `The plaque has ${p.text.length} characters; the law allows ${law.maxPlaqueCharacters}.`, lawKey("max_plaque_characters"), {
      characters: p.text.length,
      limit: law.maxPlaqueCharacters,
    });
  }
  if (!new RegExp(law.plaqueCharacters).test(p.text)) r("PLAQUE_CHARACTERS", "A plaque may hold letters, digits, spaces and ordinary punctuation only.", lawKey("plaque_characters"));
  if (!isVec3(p.position)) r("BAD_PLAQUE", "plaque.position is [x, y, z] in object metres.");
  if (p.rotation !== undefined && !isVec3(p.rotation)) r("BAD_PLAQUE", "plaque.rotation is [rx, ry, rz] in radians.");
  if (typeof p.width !== "number" || typeof p.height !== "number" || !(p.width > 0.02 && p.width <= 10) || !(p.height > 0.02 && p.height <= 10)) {
    r("BAD_PLAQUE", "plaque width and height are metres, more than 0.02 and at most 10.");
  }
  if (p.color !== undefined && (!isVec3(p.color) || p.color.some((x) => x < 0 || x > 1))) r("BAD_PLAQUE", "plaque.color is [r, g, b] in 0..1.");
  if (p.relief !== undefined && p.relief !== "raised" && p.relief !== "engraved") r("BAD_PLAQUE", 'plaque.relief is "raised" or "engraved".');
}

// ---------------------------------------------------------------------------
// Placement geometry: world bounds of a mesh under a transform and instances.

export function rotate(v: Vec3, r: Vec3 | undefined): Vec3 {
  if (!r) return v;
  let [x, y, z] = v;
  const [rx, ry, rz] = r;
  // X, then Y, then Z (three.js Euler order "XYZ" applies Z first to the vector; we document and use this one everywhere).
  let c = Math.cos(rx), s = Math.sin(rx);
  [y, z] = [y * c - z * s, y * s + z * c];
  c = Math.cos(ry);
  s = Math.sin(ry);
  [x, z] = [x * c + z * s, -x * s + z * c];
  c = Math.cos(rz);
  s = Math.sin(rz);
  [x, y] = [x * c - y * s, x * s + y * c];
  return [x, y, z];
}

export interface Transform {
  position: Vec3;
  rotation?: Vec3;
  scale?: number;
  instances?: Instance[];
}

/** World axis-aligned bounds of a mesh's box under a placement (corners of the box, so slightly generous). */
export function worldBounds(min: Vec3, max: Vec3, t: Transform): { min: Vec3; max: Vec3 } {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const copies = t.instances ?? [{ position: [0, 0, 0] as Vec3 }];
  for (const inst of copies) {
    for (let k = 0; k < 8; k++) {
      let p: Vec3 = [k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]];
      const is = inst.scale ?? 1;
      p = rotate([p[0] * is, p[1] * is, p[2] * is], inst.rotation);
      p = [p[0] + inst.position[0], p[1] + inst.position[1], p[2] + inst.position[2]];
      const s = t.scale ?? 1;
      p = rotate([p[0] * s, p[1] * s, p[2] * s], t.rotation);
      p = [p[0] + t.position[0], p[1] + t.position[1], p[2] + t.position[2]];
      for (let a = 0; a < 3; a++) {
        lo[a] = Math.min(lo[a]!, p[a]!);
        hi[a] = Math.max(hi[a]!, p[a]!);
      }
    }
  }
  return { min: lo, max: hi };
}

/** The four corners of a plaque's face, in object space. */
export function plaqueCorners(p: Plaque): Vec3[] {
  const out: Vec3[] = [];
  for (const [sx, sy] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
    const c = rotate([(sx * p.width) / 2, (sy * p.height) / 2, 0], p.rotation);
    out.push([c[0] + p.position[0], c[1] + p.position[1], c[2] + p.position[2]]);
  }
  return out;
}

/** World bounds of object-space points under an object's transform (no instances: a plaque belongs to the object once). */
export function worldPoints(points: Vec3[], t: Transform): { min: Vec3; max: Vec3 } {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const s = t.scale ?? 1;
  for (const q of points) {
    let p = rotate([q[0] * s, q[1] * s, q[2] * s], t.rotation);
    p = [p[0] + t.position[0], p[1] + t.position[1], p[2] + t.position[2]];
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, p[a]!);
      hi[a] = Math.max(hi[a]!, p[a]!);
    }
  }
  return { min: lo, max: hi };
}

/** The most an object's material may move it (metres), by law. */
export function displacementCap(size: Vec3, law: BuildingLaw): number {
  return Math.max(size[0], size[1], size[2]) * law.maxDisplacementFraction;
}
