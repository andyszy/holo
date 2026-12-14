import { v } from "convex/values";

import { query } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { LAW } from "./law";
import { vAuthor, vPoint, vReality, vVisibility } from "./model";

const vVec3 = v.array(v.number());

/**
 * One thing in the world, with everything a browser needs to draw it: the
 * checked mesh's GLB URL, each slot's validated material graph, the transform,
 * instances, plaque text, name, author and the event it came from. Data only:
 * no recipe source and no code reaches a client.
 */
const vObject = v.object({
  id: v.union(v.id("objects"), v.id("sandBuilds")),
  kind: v.string(),
  data: v.any(),
  position: vPoint,
  /** Who made it, or null for sand (no record is kept of who built sand). */
  owner: v.union(vAuthor, v.null()),
  /** The author's citizen name ("" for a system actor). */
  by: v.string(),
  visibility: vVisibility,
  /** The event that made it, or null for sand (sand is never an event). */
  createdBy: v.union(v.id("events"), v.null()),
  updatedBy: v.union(v.id("events"), v.null()),
  /** Sand on the beach (LAWS/civil/sand.md): no author kept, gone at expiresAt. */
  sand: v.boolean(),
  expiresAt: v.union(v.number(), v.null()),
  name: v.union(v.string(), v.null()),
  handle: v.union(v.string(), v.null()),
  /** Signed URL of the GLB (Y-up metres, one primitive per slot, each material named after its slot). */
  meshUrl: v.union(v.string(), v.null()),
  mesh: v.union(
    v.null(),
    v.object({ triangles: v.number(), bytes: v.number(), min: vVec3, max: vVec3, slots: v.array(v.string()), language: v.string() }),
  ),
  /** Slot -> material graph (src/hooks/materials.ts), already validated. */
  materials: v.any(),
  /** Euler radians, applied X then Y then Z (src/hooks/plan.ts). */
  rotation: vVec3,
  scale: v.number(),
  /** [{position, rotation?, scale?}] relative to the object, or null for one copy. */
  instances: v.any(),
  /** {text, position, rotation?, width, height, color?, relief?} in object space, or null. */
  plaque: v.any(),
});

/**
 * The things in a reality that the caller may see: public ones for everyone,
 * `citizens` ones for citizens, private ones for their owner. Taken-down and
 * removed objects are left out; their record stays in the log. Sand builds
 * on the beach follow, marked `sand: true` with `expiresAt`.
 */
// TODO(paging): this reads every object in a reality at once; out of scope for the building fixes because the browser's live view (src/world/objects/live.ts) would have to page too. Daily per-citizen caps bound the growth meanwhile.
export const objects = query({
  args: { reality: vReality },
  returns: v.array(vObject),
  handler: async (ctx, { reality }) => {
    const me = await currentCitizen(ctx);
    const rows = await ctx.db
      .query("objects")
      .withIndex("by_reality", (q) => q.eq("reality", reality))
      .collect();
    const names = new Map<string, string>();
    const visible = rows.filter(
      (o) =>
        !o.hiddenBy &&
        !o.removedBy &&
        (o.visibility === "public" ||
          (o.visibility === "citizens" && me !== null) ||
          (o.visibility === "private" && me !== null && o.owner.kind === "citizen" && o.owner.id === me._id)),
    );
    const built = await Promise.all(
      visible.map(async (o) => {
        let by = "";
        if (o.owner.kind === "citizen") {
          const id = o.owner.id;
          if (!names.has(id)) names.set(id, (await ctx.db.get("citizens", id))?.name ?? "");
          by = names.get(id) ?? "";
        }
        return {
          id: o._id,
          kind: o.kind,
          data: o.data,
          position: o.position,
          owner: o.owner,
          by,
          visibility: o.visibility,
          createdBy: o.createdBy,
          updatedBy: o.updatedBy,
          name: o.name ?? null,
          handle: o.handle ?? null,
          meshUrl: o.mesh ? await ctx.storage.getUrl(o.mesh.glb) : null,
          mesh: o.mesh
            ? { triangles: o.mesh.triangles, bytes: o.mesh.bytes, min: o.mesh.min, max: o.mesh.max, slots: o.mesh.slots, language: o.mesh.language }
            : null,
          materials: o.materials ?? null,
          rotation: o.rotation ?? [0, 0, 0],
          scale: o.scale ?? 1,
          instances: o.instances ?? null,
          plaque: o.plaque ?? null,
          sand: false,
          expiresAt: null,
        };
      }),
    );
    const sandRows = await ctx.db
      .query("sandBuilds")
      .withIndex("by_reality", (q) => q.eq("reality", reality))
      .take(LAW.civil.sand.maxSandBuilds * 2);
    const sand = await Promise.all(
      sandRows.map(async (o) => ({
        id: o._id,
        kind: "sand",
        data: null,
        position: o.position,
        owner: null,
        by: "",
        visibility: "public" as const,
        createdBy: null,
        updatedBy: null,
        name: o.name,
        handle: null,
        meshUrl: await ctx.storage.getUrl(o.mesh.glb),
        mesh: { triangles: o.mesh.triangles, bytes: o.mesh.bytes, min: o.mesh.min, max: o.mesh.max, slots: o.mesh.slots, language: o.mesh.language },
        materials: o.materials,
        rotation: o.rotation,
        scale: o.scale,
        instances: null,
        plaque: null,
        sand: true,
        expiresAt: o.expiresAt,
      })),
    );
    return [...built, ...sand];
  },
});
