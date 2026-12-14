/**
 * The checks that need measured meshes and the state of the world: slots and
 * materials, sizes and heights, the construction site, protected things,
 * ownership, and the triangle budget. Pure: the server's dry run and its
 * commit mutation both call `checkPlacements` with what they know, so the
 * answer an agent gets from `check` is the answer `commit` gives.
 */
import type { BuildingLaw, ProtectedThing } from "../law/types";
import type { MaterialGraph } from "./materials";
import { validateGraph } from "./materials";
import { type HookCall, type Instance, type Plaque, type Refusal, type Vec3, displacementCap, lawKey, worldBounds } from "./plan";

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
  id: string;
  mine: boolean;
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
}

export interface PlacementInput {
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
}

/** An object as the plan leaves it: what the log event records and the view stores. */
export interface ResolvedObject {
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

    if (call.hook === "object.remove" || call.hook === "object.revise") {
      const existing = input.existing.get(call.object);
      if (!existing) return r("NO_SUCH_OBJECT", `There is no object "${call.object}".`);
      if (touched.has(call.object)) return r("TWICE", `The plan changes object "${call.object}" twice; do it in one call.`);
      touched.add(call.object);
      const guarded = existing.handle && input.protectedThings.find((p) => p.id === existing.handle);
      if (guarded) return r("PROTECTED", `"${guarded.title}" is protected by law and cannot be changed or removed.`, "LAWS/civil/protected.md");
      if (!existing.mine) return r("NOT_YOURS", "You may change only what you made.", "LAWS/natural/building.md");
      if (call.hook === "object.remove") {
        removals.push(call.object);
        return;
      }
    }
    if (call.hook !== "object.place" && call.hook !== "object.revise") return;

    const prior = call.hook === "object.revise" ? input.existing.get(call.object)! : null;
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
    const bounds = worldBounds(measured.min, measured.max, { position, rotation, scale, ...(instances ? { instances } : {}) });
    const size: Vec3 = [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]];
    const copies = instances?.length ?? 1;
    const renderedTriangles = measured.triangles * copies;
    rendered += renderedTriangles;

    const biggest = Math.max(...size);
    if (biggest > law.maxObjectSizeMeters + 1e-6) {
      r("TOO_BIG", `This object is ${biggest.toFixed(2)} m across; the law allows ${law.maxObjectSizeMeters} m.`, lawKey("max_object_size_meters"), {
        size,
        limit: law.maxObjectSizeMeters,
      });
    }
    if (bounds.min[1] < law.lowestBaseMeters) {
      r("TOO_LOW", `Its base is at ${bounds.min[1].toFixed(2)} m; the law allows ${law.lowestBaseMeters} m at lowest.`, lawKey("lowest_base_meters"), {
        base: bounds.min[1],
        limit: law.lowestBaseMeters,
      });
    }
    if (bounds.max[1] > law.highestTopMeters) {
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
    if (far > input.worldRadius) {
      r("OUT_OF_BOUNDS", `It reaches ${far.toFixed(1)} m from the middle of the island; the world ends at ${input.worldRadius} m.`, "LAWS/natural/movement.md#world_radius_meters");
    }
    if (input.site) {
      const out = Math.max(...corners.map(([x, z]) => Math.hypot(x - input.site!.x, z - input.site!.z)));
      if (out > input.site.radius + 1e-6) {
        r("OUTSIDE_SITE", `It reaches ${out.toFixed(2)} m from the middle of your construction site, whose radius is ${input.site.radius} m.`, "LAWS/natural/building.md", {
          bounds,
          site: input.site,
        });
      }
    } else if (input.requireSite) {
      r("NO_SITE", "Claim a construction site where you will build before committing (POST /api/v1/sites).", "LAWS/natural/building.md");
    }

    // Protected things: no one crowds them; only the keeper places one, once.
    const protectedThing = handle ? input.protectedThings.find((p) => p.id === handle) : undefined;
    if (call.hook === "object.place" && handle !== null) {
      if (!protectedThing) r("BAD_HANDLE", `Only protected things named in LAWS/civil/protected.md carry a handle; "${handle}" is not one.`, "LAWS/civil/protected.md");
      else if (protectedThing.keeper !== input.authorName) r("PROTECTED", `Only ${protectedThing.keeper} may place "${protectedThing.title}".`, "LAWS/civil/protected.md");
      else if (input.handlesTaken.has(handle)) r("PROTECTED", `"${protectedThing.title}" already stands; it is placed once.`, "LAWS/civil/protected.md");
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

    // Displacement is capped by the size of this object.
    const cap = Math.max(...size.map((s) => s / Math.max(scale, 1e-6))) * law.maxDisplacementFraction;
    void displacementCap;
    for (const [slot, graph] of Object.entries(materials)) {
      for (const p of validateGraph(graph, { maxNodes: law.maxMaterialNodes, maxGraphBytes: law.maxMaterialGraphBytes }, cap)) {
        if (p.code === "UNCLAMPED_DISPLACEMENT") r(p.code, `Slot "${slot}": ${p.message}`, lawKey("max_displacement_fraction"), { cap });
      }
    }

    objects.push({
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
    });
  });

  if (rendered > law.maxRenderedTrianglesPerBuild) {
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
