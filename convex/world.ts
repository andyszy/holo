import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { currentCitizen } from "./citizens";
import type { BuildPayload } from "./kinds";
import { LAW } from "./law";
import { type Author, type Visibility, vAuthor, vMeshFeature, vMotion, vPoint, vReality, vVisibility } from "./model";
import { noticeFor } from "./takedowns";
import { isTidebell, tidebellLaw } from "./tidebells";
import { motionEnabled } from "../src/hooks/motion";

const vVec3 = v.array(v.number());

/**
 * One thing in the world, with everything a browser needs to draw it: the
 * checked mesh's GLB URL, each slot's validated material graph, the transform,
 * instances, plaque text, name, author and the event it came from. Data only:
 * no recipe source and no code reaches a client.
 */
const vObject = v.object({
  tidebell: v.optional(v.boolean()),
  id: v.union(v.id("objects"), v.id("sandBuilds")),
  kind: v.string(),
  data: v.any(),
  carved: v.optional(v.boolean()),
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
  feature: v.optional(vMeshFeature),
  motion: v.optional(vMotion),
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
    const bells = visible.some(isTidebell) && await tidebellLaw(ctx);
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
          ...(bells && isTidebell(o) ? { tidebell: true } : {}),
          kind: o.kind,
          data: o.data,
          ...(o.carved ? { carved: true } : {}),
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
          ...(o.feature ? { feature: o.feature as import("../src/hooks/gameplay").MeshFeature } : {}),
          ...(motionEnabled && o.motion ? { motion: o.motion } : {}),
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

/** What the world view lets this viewer see: public to all, `citizens` to citizens, private to its maker. */
function mayView(visibility: Visibility, maker: Author, me: Doc<"citizens"> | null): boolean {
  if (visibility === "public") return true;
  if (visibility === "citizens") return me !== null;
  return me !== null && maker.kind === "citizen" && maker.id === me._id;
}

const vTakenDown = v.object({ reason: v.string(), at: v.number(), by: v.string(), takedown: v.id("events") });

/**
 * The record behind one thing in the world, for the inspector: who made it,
 * when, with which agent key, and the model its agent named. `id` is what the
 * world's objects carry (an object or a sand build), or a build's event.
 *
 * Only what the caller may already see. An object the world view would not
 * show them (taken down, removed, or above their visibility) gets null, as
 * does anything missing. A build named by its event keeps its place in the
 * record when taken down, as in `takedowns.builds`: who, when and the notice,
 * and nothing it said. Sand keeps no record of who built it.
 */
export const record = query({
  args: { id: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      kind: v.literal("built"),
      event: v.id("events"),
      seq: v.number(),
      at: v.number(),
      /** The maker's citizen name, or the system actor's name. */
      by: v.string(),
      /** The name of the agent key the build came through, or null (built by the server, or not a build). */
      key: v.union(v.string(), v.null()),
      /** The model the agent named (LAWS/civil/agents.md), or null. */
      model: v.union(v.string(), v.null()),
      /** The names of what the build placed. */
      names: v.array(v.string()),
      visibility: vVisibility,
      takenDown: v.union(v.null(), vTakenDown),
    }),
    v.object({
      kind: v.literal("sand"),
      name: v.string(),
      at: v.number(),
      expiresAt: v.number(),
      model: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { id }) => {
    const sandId = ctx.db.normalizeId("sandBuilds", id);
    if (sandId) {
      const s = await ctx.db.get("sandBuilds", sandId);
      return s ? { kind: "sand" as const, name: s.name, at: s.createdAt, expiresAt: s.expiresAt, model: s.model ?? null } : null;
    }
    const me = await currentCitizen(ctx);
    const objectId = ctx.db.normalizeId("objects", id);
    let eventId: Id<"events"> | null;
    if (objectId) {
      const o = await ctx.db.get("objects", objectId);
      if (!o || o.hiddenBy || o.removedBy || !mayView(o.visibility, o.owner, me)) return null;
      eventId = o.createdBy;
    } else {
      eventId = ctx.db.normalizeId("events", id);
    }
    const e = eventId ? await ctx.db.get("events", eventId) : null;
    if (!e || !mayView(e.visibility, e.author, me)) return null;
    // Named by its event, only a build's record is shown here.
    if (!objectId && e.kind !== "build.committed") return null;
    const takenDown = await noticeFor(ctx, e._id);
    if (objectId && takenDown) return null;
    const by = e.author.kind === "citizen" ? ((await ctx.db.get("citizens", e.author.id))?.name ?? "") : e.author.name;
    const build = e.kind === "build.committed" && !takenDown ? (e.payload as BuildPayload) : null;
    return {
      kind: "built" as const,
      event: e._id,
      seq: e.seq,
      at: e.at,
      by,
      key: build?.via?.kind === "agent" ? build.via.key : null,
      model: build?.agent?.model ?? null,
      names: build ? build.objects.map((o) => o.name) : [],
      visibility: e.visibility,
      takenDown,
    };
  },
});
