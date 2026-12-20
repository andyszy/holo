/**
 * The checks that need measured meshes and the state of the world: slots and
 * materials, sizes and heights, the construction site, protected things,
 * ownership, and the triangle budget. Pure: the server's dry run and its
 * commit mutation both call `checkPlacements` with what they know, so the
 * answer an agent gets from `check` is the answer `commit` gives.
 */
import type { BuildingLaw, ProtectedThing } from "../law/types";
import { type Cave, type CaveContext, CELL, caveBounds, caveTriangleCount, checkCave, decoration, footprint, overlaps } from "./caves";
import type { MaterialGraph } from "./materials";
import { validateGraph } from "./materials";
import { checkRoute } from "./motion";
import { meshRequest } from "./gameplay";
import { checkLanding, obstructs } from "./portals";
import { type HookCall, type Instance, type Plaque, type Refusal, type Transform, type Vec3, lawKey, plaqueCorners, worldBounds, worldPoints } from "./plan";

/** What the server measured of one evaluated mesh. */
export interface MeasuredMesh {
  triangles: number;
  bytes: number;
  min: Vec3;
  max: Vec3;
  slots: string[];
}

/** An existing object, as the checks need it. */
export interface ExistingObject {
  motion?: import("./motion").Motion;
  id: string;
  mine: boolean;
  /** A server-screened repair may be surveyed, never removed or treated as owned. */
  repairSurvey?: boolean;
  handle?: string;
  name: string;
  position: Vec3;
  rotation?: Vec3;
  scale?: number;
  instances?: Instance[];
  mesh: MeasuredMesh;
  materials: Record<string, MaterialGraph>;
  plaque?: Plaque;
}

export interface Site {
  x: number;
  z: number;
  radius: number;
  /** Set when this is a keeper's site for a protected thing (LAWS/civil/protected.md): only that thing may be placed in it. */
  protectedId?: string;
}

export interface PlacementInput {
  caveContext?: CaveContext;
  calls: HookCall[];
  meshes: Map<string, MeasuredMesh>;
  materials: Map<string, MaterialGraph>;
  /** The author's citizen name (for a protected thing's keeper). */
  authorName: string;
  /** The claimed site, or null when none is held. */
  site: Site | null;
  /** True when a site is required (commit); a dry run without one skips the site test. */
  requireSite: boolean;
  protectedThings: ProtectedThing[];
  /** Objects the plan revises or removes, by id. Missing ids do not exist (or are hidden). */
  existing: Map<string, ExistingObject>;
  /** Handles already standing in the world. */
  handlesTaken: Set<string>;
  worldRadius: number;
  law: BuildingLaw;
  /** Ground height at a world point. When given, a placement buried below the ground is refused. */
  groundAt?: (x: number, z: number) => number;
}

/** The lowest ground under a footprint, sampled on a grid (corners and edges included). */
export function lowestGround(groundAt: (x: number, z: number) => number, min: Vec3, max: Vec3): number {
  const steps = 8;
  let low = Infinity;
  for (let i = 0; i <= steps; i++) {
    for (let k = 0; k <= steps; k++) {
      const g = groundAt(min[0] + ((max[0] - min[0]) * i) / steps, min[2] + ((max[2] - min[2]) * k) / steps);
      low = Number.isFinite(g) ? Math.min(low, g) : NaN;
    }
  }
  return low;
}

const allFinite = (...vs: Vec3[]) => vs.every((v) => v.every(Number.isFinite));

/** The same conservative envelope for a proposed placement and an existing foundation. */
export function buildEnvelope(mesh: MeasuredMesh, transform: Transform, plaque: Plaque | null, materials: Record<string, MaterialGraph>) {
  const bounds = worldBounds(mesh.min, mesh.max, transform);
  const plaqueBox = plaque ? worldPoints(plaqueCorners(plaque), transform) : null;
  let moves = 0;
  for (const g of Object.values(materials)) {
    const limit = g?.out;
    if (limit?.displacement !== undefined && typeof limit.displacementLimit === "number" && limit.displacementLimit > 0) moves = Math.max(moves, limit.displacementLimit);
  }
  const moveGrow = moves * (transform.scale ?? 1) * Math.max(1, ...(transform.instances ?? []).map(k => k.scale ?? 1));
  for (let a = 0; a < 3; a++) {
    bounds.min[a] = Math.min(bounds.min[a]!, plaqueBox?.min[a] ?? Infinity) - moveGrow;
    bounds.max[a] = Math.max(bounds.max[a]!, plaqueBox?.max[a] ?? -Infinity) + moveGrow;
  }
  return { bounds, plaqueBox, moveGrow };
}

/** An object as the plan leaves it: what the log event records and the view stores. */
export interface ResolvedObject {
  motion?: import("./motion").Motion;
  cave?: Cave;
  call: number;
  kind: "place" | "revise";
  /** For a revision, the object's id. */
  object?: string;
  name: string;
  /** Mesh id in the plan, or null when a revision keeps the old mesh. */
  mesh: string | null;
  measured: MeasuredMesh;
  /** Slot -> material id in the plan, or null when a revision keeps the old materials. */
  materialIds: Record<string, string> | null;
  materials: Record<string, MaterialGraph>;
  position: Vec3;
  rotation: Vec3;
  scale: number;
  instances: Instance[] | null;
  plaque: Plaque | null;
  handle: string | null;
  bounds: { min: Vec3; max: Vec3 };
  renderedTriangles: number;
}

export interface PlacementResult {
  refusals: Refusal[];
  objects: ResolvedObject[];
  removals: string[];
  renderedTriangles: number;
}

const fmt = (v: Vec3) => `[${v.map((x) => x.toFixed(2)).join(", ")}]`;

export function checkPlacements(input: PlacementInput): PlacementResult {
  const { law } = input;
  const refusals: Refusal[] = [];
  const objects: ResolvedObject[] = [];
  const removals: string[] = [];
  const touched = new Set<string>();
  let rendered = 0;

  input.calls.forEach((call, i) => {
    const r = (code: string, message: string, lawRef?: string, details?: Record<string, unknown>) =>
      refusals.push({ call: i, hook: call.hook, code, message, ...(lawRef ? { law: lawRef } : {}), ...(details ? { details } : {}) });

    if (call.hook === "cave.carve" || call.hook === "cave.refill") {
      if (input.calls.length !== 1) return r("BAD_CAVE", "Change one cave alone.");
      const cave = checkCave(call, input);
      if (typeof cave === "string") return r("BAD_CAVE", cave, "LAWS/natural/building.md");
      if (!cave) return removals.push(call.object!);
      const bounds = caveBounds(cave);
      const triangles = caveTriangleCount(cave);
      rendered += triangles;
      objects.push({
        call: i, kind: call.object ? "revise" : "place", ...(call.object ? { object: call.object } : {}),
        name: "Cave", cave, mesh: null, measured: { ...bounds, triangles, slots: [], bytes: 0 },
        materials: {}, materialIds: null, position: [(cave.mouth[0] + 0.5) * CELL, cave.floor, cave.mouth[1] * CELL],
        rotation: [0, 0, 0], scale: 1, instances: null, plaque: null, handle: null, bounds, renderedTriangles: triangles,
      });
      return;
    }
    if ((call.hook === "object.remove" || call.hook === "object.revise") && input.site?.protectedId) {
      return r("PROTECTED", `This site is for placing "${input.site.protectedId}" only; change other things from another site.`, "LAWS/civil/protected.md", { reservedSite: true });
    }
    if (call.hook === "object.remove" || call.hook === "object.revise") {
      const existing = input.existing.get(call.object);
      if (!existing) return r("NO_SUCH_OBJECT", `There is no object "${call.object}".`);
      if (touched.has(call.object)) return r("TWICE", `The plan changes object "${call.object}" twice; do it in one call.`);
      touched.add(call.object);
      const guarded = existing.handle && input.protectedThings.find((p) => p.id === existing.handle);
      if (guarded) return r("PROTECTED", `"${guarded.title}" is protected by law and cannot be changed or removed.`, "LAWS/civil/protected.md");
      if (!existing.mine && !(existing.repairSurvey && call.hook === "object.revise"))
        return r("NOT_YOURS", "You may change only what you made.", "LAWS/natural/building.md");
      if (call.hook === "object.remove") {
        removals.push(call.object);
        return;
      }
      if (input.caveContext?.pads?.some(p => p.id === call.object))
        return r("BAD_PORTAL", "Remove the portal and check a new one rather than revising a landing.");
    }
    if (call.hook !== "object.place" && call.hook !== "object.revise") return;

    const prior = call.hook === "object.revise" ? input.existing.get(call.object)! : null;
    if (prior?.motion && call.route === undefined) return r("BAD_ROUTE", "Supply the route again or clear it with route: null.");
    const meshId = call.mesh ?? null;
    const measured = meshId !== null ? input.meshes.get(meshId) : prior?.mesh;
    if (!measured) return; // the recipe failed; its own refusal says why
    const materialIds = call.materials ?? null;
    const materials: Record<string, MaterialGraph> = {};
    if (materialIds) {
      for (const [slot, id] of Object.entries(materialIds)) {
        const g = input.materials.get(id);
        if (g) materials[slot] = g;
      }
      const missing = measured.slots.filter((s) => !(s in materialIds));
      const extra = Object.keys(materialIds).filter((s) => !measured.slots.includes(s));
      if (missing.length) r("UNMATCHED_SLOTS", `The mesh has slots with no material: ${missing.join(", ")}. Its slots are: ${measured.slots.join(", ")}.`, undefined, { slots: measured.slots });
      if (extra.length) r("UNMATCHED_SLOTS", `The mesh has no slot ${extra.join(", ")}. Its slots are: ${measured.slots.join(", ")}.`, undefined, { slots: measured.slots });
    } else if (prior) Object.assign(materials, prior.materials);
    if (measured.slots.length > law.maxMaterialsPerObject) {
      r("TOO_MANY_MATERIALS", `The mesh has ${measured.slots.length} slots; the law allows ${law.maxMaterialsPerObject} materials per object.`, lawKey("max_materials_per_object"), {
        slots: measured.slots.length,
        limit: law.maxMaterialsPerObject,
      });
    }

    const position = (call.position ?? prior?.position) as Vec3;
    const rotation = (call.rotation ?? prior?.rotation ?? [0, 0, 0]) as Vec3;
    const scale = call.scale ?? prior?.scale ?? 1;
    const instances = call.instances ?? (prior ? (prior.instances ?? null) : null);
    const plaque = call.plaque === undefined ? (prior?.plaque ?? null) : call.plaque;
    const handle = call.hook === "object.place" ? (call.handle ?? null) : (prior?.handle ?? null);
    const transform = { position, rotation, scale, ...(instances ? { instances } : {}) };
    const { bounds, plaqueBox, moveGrow } = buildEnvelope(measured, transform, plaque, materials);
    if (call.walkable?.length && (instances || Object.values(materials).some(g => g.out.displacement !== undefined) ||
        (plaque && call.walkable.some(m => m.board !== undefined))))
      r("BAD_WALKABLE", "Use a rigid mesh without instances or displacement, and no plaque at boarding.");
    // Fail closed: a mesh, transform or plaque that is not finite is refused before any other test (NaN compares false).
    if (!allFinite(measured.min, measured.max, position, rotation) || !Number.isFinite(scale) || !allFinite(bounds.min, bounds.max)) {
      return r("BAD_GEOMETRY", "The object's size or place is not a finite number of metres; check the recipe, position, rotation, scale and instances.", lawKey("max_object_size_meters"));
    }
    // A plaque sits on its object: its face within the mesh's own box grown by the law's margin, and part of the object's bounds.
    if (plaque) {
      const m = law.plaqueMarginMeters;
      const corners = plaqueCorners(plaque);
      const inside = corners.every((c) => c.every((v, a) => v >= measured.min[a]! - m && v <= measured.max[a]! + m));
      if (!inside) {
        r("PLAQUE_OUTSIDE", `The plaque's face must lie on the object: within its mesh's box (${fmt(measured.min)} to ${fmt(measured.max)}, object metres) grown by ${m} m.`, lawKey("plaque_margin_meters"), {
          meshMin: measured.min,
          meshMax: measured.max,
          margin: m,
        });
      }
    }
    // Displacement is capped by the single mesh's own size, and the object's bounds grow by the most it may move.
    const meshSize = Math.max(measured.max[0] - measured.min[0], measured.max[1] - measured.min[1], measured.max[2] - measured.min[2]);
    const cap = meshSize * law.maxDisplacementFraction;
    const size: Vec3 = [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]];
    const copies = instances?.length ?? 1;
    const renderedTriangles = measured.triangles * copies;
    rendered += renderedTriangles;

    const biggest = Math.max(...size);
    if (!(biggest <= law.maxObjectSizeMeters + 1e-6)) {
      r("TOO_BIG", `This object is ${biggest.toFixed(2)} m across; the law allows ${law.maxObjectSizeMeters} m.`, lawKey("max_object_size_meters"), {
        size,
        limit: law.maxObjectSizeMeters,
      });
    }
    if (!(bounds.min[1] >= law.lowestBaseMeters)) {
      r("TOO_LOW", `Its base is at ${bounds.min[1].toFixed(2)} m; the law allows ${law.lowestBaseMeters} m at lowest.`, lawKey("lowest_base_meters"), {
        base: bounds.min[1],
        limit: law.lowestBaseMeters,
      });
    }
    if (!(bounds.max[1] <= law.highestTopMeters)) {
      r("TOO_HIGH", `Its top is at ${bounds.max[1].toFixed(2)} m; the law allows ${law.highestTopMeters} m.`, lawKey("highest_top_meters"), {
        top: bounds.max[1],
        limit: law.highestTopMeters,
      });
    }
    const corners: [number, number][] = [
      [bounds.min[0], bounds.min[2]],
      [bounds.min[0], bounds.max[2]],
      [bounds.max[0], bounds.min[2]],
      [bounds.max[0], bounds.max[2]],
    ];
    const far = Math.max(...corners.map(([x, z]) => Math.hypot(x, z)));
    if (!(far <= input.worldRadius)) {
      r("OUT_OF_BOUNDS", `It reaches ${far.toFixed(1)} m from the middle of the island; the world ends at ${input.worldRadius} m.`, "LAWS/natural/movement.md#world_radius_meters");
    }
    if (input.site) {
      // Each copy's own box (and the plaque's), so a round canopy of many copies is not judged by its square hull.
      const site = input.site;
      const reach = (b: { min: Vec3; max: Vec3 }, grow: number) =>
        Math.max(...[[b.min[0], b.min[2]], [b.min[0], b.max[2]], [b.max[0], b.min[2]], [b.max[0], b.max[2]]].map(([x, z]) => Math.hypot(x! - site.x, z! - site.z))) + grow;
      let out = 0;
      for (const inst of instances ?? [null]) {
        out = Math.max(out, reach(worldBounds(measured.min, measured.max, { position, rotation, scale, ...(inst ? { instances: [inst] } : {}) }), moveGrow));
      }
      if (plaqueBox) out = Math.max(out, reach(plaqueBox, 0));
      if (!Number.isFinite(out)) out = Infinity;
      if (!(out <= input.site.radius + 1e-6)) {
        r("OUTSIDE_SITE", `It reaches ${out.toFixed(2)} m from the middle of your construction site, whose radius is ${input.site.radius} m.`, "LAWS/natural/building.md", {
          bounds,
          site: input.site,
        });
      }
    } else if (input.requireSite) {
      r("NO_SITE", "Claim a construction site where you will build before committing (POST /api/v1/sites).", "LAWS/natural/building.md");
    }

    let decorated = false;
    if (input.caveContext?.pads?.some(p => obstructs(bounds, p.position)))
      r("LANDING_RESERVED", "Keep the portal landing and headroom clear.");
    if (call.hook === "object.place" && call.portal) {
      const problem = checkLanding(input, call.portal, position, bounds);
      if (problem) r("BAD_PORTAL", problem, "LAWS/natural/building.md");
    }
    if (input.caveContext) {
      for (const { cave, mine } of input.caveContext.caves) {
        if (!overlaps(bounds, footprint(cave))) continue;
        if (call.walkable?.length || !mine || biggest > law.maxObjectSizeMeters || !decoration(cave, bounds, input.caveContext.body))
          r("CAVE_RESERVED", "Keep the entire cave and approach clear except for its maker's overhead decorations.");
        else decorated = true;
      }
    }
    if (input.groundAt && !decorated) {
      const ground = lowestGround(input.groundAt, bounds.min, bounds.max);
      if (!(bounds.max[1] >= ground)) {
        r(
          "BURIED",
          `Its top is at ${bounds.max[1].toFixed(2)} m but the lowest ground under it is at ${Number.isFinite(ground) ? ground.toFixed(2) : "?"} m, so it would be buried out of sight. Set y to the ground height where it stands (GET /api/v1/terrain) so its base sits on the ground.`,
          lawKey("lowest_base_meters"),
          { top: bounds.max[1], ground },
        );
      }
    }

    // Protected things: no one crowds them; only the keeper places one, once, from the keeper's site for it.
    const protectedThing = handle ? input.protectedThings.find((p) => p.id === handle) : undefined;
    if (call.hook === "object.place" && handle !== null) {
      if (!protectedThing) r("BAD_HANDLE", `Only protected things named in LAWS/civil/protected.md carry a handle; "${handle}" is not one.`, "LAWS/civil/protected.md");
      else if (protectedThing.keeper !== input.authorName) r("PROTECTED", `Only ${protectedThing.keeper} may place "${protectedThing.title}".`, "LAWS/civil/protected.md");
      else if (input.handlesTaken.has(handle)) r("PROTECTED", `"${protectedThing.title}" already stands; it is placed once.`, "LAWS/civil/protected.md");
      else if (input.site && input.site.protectedId !== handle) r("PROTECTED", `"${protectedThing.title}" is placed from its keeper's site for it: claim a site centred within its circle (LAWS/civil/protected.md).`, "LAWS/civil/protected.md");
      else if (plaque && plaque.text !== protectedThing.plaque) {
        r("PROTECTED_PLAQUE", `The plaque of "${protectedThing.title}" must read exactly as the law says: "${protectedThing.plaque}".`, "LAWS/civil/protected.md", { plaque: protectedThing.plaque });
      }
    }
    if (call.hook === "object.place" && input.site?.protectedId && handle !== input.site.protectedId) {
      r("PROTECTED", `This site is for "${input.site.protectedId}" only: everything placed in it carries that handle.`, "LAWS/civil/protected.md", { reservedSite: true });
    }
    for (const p of input.protectedThings) {
      if (p === protectedThing) continue;
      const nx = Math.min(Math.max(p.center[0], bounds.min[0]), bounds.max[0]);
      const nz = Math.min(Math.max(p.center[1], bounds.min[2]), bounds.max[2]);
      const gap = Math.hypot(nx - p.center[0], nz - p.center[1]);
      if (gap < p.keepClearMeters) {
        r("PROTECTED_AREA", `It comes within ${gap.toFixed(1)} m of ${p.title}; the law keeps ${p.keepClearMeters} m around it clear.`, "LAWS/civil/protected.md", {
          protected: p.id,
          keepClearMeters: p.keepClearMeters,
        });
      }
    }

    for (const [slot, graph] of Object.entries(materials)) {
      for (const p of validateGraph(graph, { maxNodes: law.maxMaterialNodes, maxGraphBytes: law.maxMaterialGraphBytes }, cap)) {
        if (p.code === "UNCLAMPED_DISPLACEMENT") r(p.code, `Slot "${slot}": ${p.message}`, lawKey("max_displacement_fraction"), { cap });
      }
    }

    const object: ResolvedObject = {
      call: i,
      kind: call.hook === "object.place" ? "place" : "revise",
      ...(call.hook === "object.revise" ? { object: call.object } : {}),
      name: call.name ?? prior?.name ?? "",
      mesh: meshId,
      measured,
      materialIds,
      materials,
      position,
      rotation,
      scale,
      instances,
      plaque: plaque ?? null,
      handle,
      bounds,
      renderedTriangles,
    };
    if (call.route) {
      const request = meshRequest(call);
      if (decorated || (request && request.kind !== "walkable"))
        return r("BAD_ROUTE", "Only ordinary deck marks may sail, not other features or cave decorations.");
      const motion = checkRoute(call.route, object, input);
      if (typeof motion === "string") return r("BAD_ROUTE", motion, "LAWS/natural/building.md");
      object.motion = motion;
    }
    objects.push(object);
  });

  // The keeper's protected plaque: one of the protected thing's parts carries it, word for word.
  if (input.site?.protectedId) {
    const thing = input.protectedThings.find((p) => p.id === input.site!.protectedId);
    const parts = objects.filter((o) => o.handle === input.site!.protectedId);
    if (thing && parts.length && !parts.some((o) => o.plaque?.text === thing.plaque)) {
      refusals.push({ call: null, hook: null, code: "PROTECTED_PLAQUE", message: `One part of "${thing.title}" must carry its plaque, reading exactly "${thing.plaque}".`, law: "LAWS/civil/protected.md", details: { plaque: thing.plaque } });
    }
  }
  if (!(rendered <= law.maxRenderedTrianglesPerBuild)) {
    refusals.push({
      call: null,
      hook: null,
      code: "TOO_MANY_TRIANGLES",
      message: `The build draws ${rendered} triangles counting every instance; the law allows ${law.maxRenderedTrianglesPerBuild}.`,
      law: lawKey("max_rendered_triangles_per_build"),
      details: { triangles: rendered, limit: law.maxRenderedTrianglesPerBuild },
    });
  }
  return { refusals, objects, removals, renderedTriangles: rendered };
}
