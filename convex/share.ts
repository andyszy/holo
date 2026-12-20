/**
 * Share links (LAWS/natural/building.md, "Share links"): what `/b/<ref>`
 * shows, and the card picture kept for it.
 *
 * A citizen's build is named by its event's seq, and its page shows the first
 * thing the build placed as it stands now: its name, its citizen's name, its
 * agent's name and the model its agent gave. A thing removed or taken down
 * shows none of these, only the spot. A sand build is named by its row while
 * it stands and names no one (LAWS/civil/sand.md); when it washes away, its
 * picture goes with it (convex/sand.ts), and when its visitor keeps it on
 * joining, its link shows the citizen's build it became (convex/builds.ts).
 *
 * The picture itself is made in convex/buildNode.ts when a build lands.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import type { BuildPayload } from "./kinds";
import { bounds } from "./beach";
import { motionEnabled } from "../src/hooks/motion";
import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { parseShareRef, type ShareAnswer, type SharePlace, type ShareRef } from "../src/hooks/share";

/** The placement a share page stands its visitor by. */
function placeOf(o: Doc<"objects"> | Doc<"sandBuilds">): SharePlace {
  return {
    position: o.position,
    rotation: o.rotation ?? [0, 0, 0],
    scale: o.scale ?? 1,
    ...(motionEnabled && "motion" in o && o.motion && !o.motion.blocked ? { motion: o.motion } : {}),
    ...("instances" in o && Array.isArray(o.instances) ? { instances: o.instances } : {}),
    mesh: o.mesh ? { min: o.mesh.min, max: o.mesh.max } : { min: [0, 0, 0], max: [0, 0, 0] },
  };
}

/** Never substitute a surviving sibling for the original subject. */
async function subject(ctx: QueryCtx, seq: number) {
  const event = await ctx.db
    .query("events")
    .withIndex("by_reality_seq", (q) => q.eq("reality", "main").eq("seq", seq))
    .unique();
  if (!event || event.kind !== "build.committed" || event.visibility !== "public") return null;
  const placed = await ctx.db.query("objects").withIndex("by_created_by", (q) => q.eq("createdBy", event._id)).first();
  if (placed) return placed;
  const revised = (event.payload as BuildPayload).objects[0]?.object;
  const id = revised && ctx.db.normalizeId("objects", revised);
  return id ? await ctx.db.get("objects", id) : null;
}

type Standing = Extract<ShareAnswer, { status: "standing" }>;
type Resolved = Exclude<ShareAnswer, Standing> | (Omit<Standing, "picture"> & { picture: Id<"_storage"> | null });

export const target = internalMutation({
  args: { version: v.id("events"), called: v.optional(v.string()) },
  handler: async (ctx, { version, called }): Promise<{ object: Id<"objects"> } | null> => {
    const event = await ctx.db.get("events", version);
    if (!event || event.kind !== "build.committed" || event.visibility !== "public" || event.reality !== "main") return null;
    const row = await subject(ctx, event.seq);
    // Previously shared siblings need new pictures too, but never delay the primary handoff for them.
    for (const change of (event.payload as BuildPayload).objects) {
      if (change.kind !== "revise" || !change.object || change.object === row?._id) continue;
      const object = ctx.db.normalizeId("objects", change.object);
      if (!object || !await ctx.db.query("shareCards").withIndex("by_object", q => q.eq("object", object)).first()) continue;
      await ctx.scheduler.runAfter(0, internal.buildNode.refreshCard, { object, version: event._id, ...(called ? { called } : {}) });
    }
    if (!row || row.updatedBy !== version || row.reality !== "main" || row.visibility !== "public" || row.hiddenBy || row.removedBy) return null;
    return { object: row._id };
  },
});

/** Storage URLs outlive takedowns. Only expose a path that rechecks visibility. */
export const find = query({
  args: { ref: v.string() },
  handler: async (ctx, { ref }): Promise<ShareAnswer> => {
    const answer = await resolve(ctx, ref);
    if (answer.status !== "standing") return answer;
    return { ...answer, picture: answer.picture ? `/api/v1/share-picture?ref=${encodeURIComponent(ref)}` : null };
  },
});

export const picture = internalQuery({
  args: { ref: v.string() },
  handler: async (ctx, { ref }) => {
    const answer = await resolve(ctx, ref);
    return answer.status === "standing" ? answer.picture : null;
  },
});

async function resolve(ctx: QueryCtx, raw: string): Promise<Resolved> {
  const ref = parseShareRef(raw);
  if (!ref) return { status: "none" };
  if ("sand" in ref) {
    const id = ctx.db.normalizeId("sandBuilds", ref.sand);
    const row = id ? await ctx.db.get("sandBuilds", id) : null;
    if (!row && id) {
      // Kept by its visitor on joining: the link shows the citizen's build it became (LAWS/civil/sand.md).
      const kept = await ctx.db
        .query("shareCards")
        .withIndex("by_sand", (q) => q.eq("sand", id))
        .first();
      const object = kept ? await ctx.db.get("objects", kept.object) : null;
      const event = object ? await ctx.db.get("events", object.createdBy) : null;
      if (event) return await buildAnswer(ctx, event.seq);
    }
    if (!row || row.reality !== "main" || row.expiresAt <= Date.now()) return { status: "washed", sand: true };
    return {
      status: "standing",
      sand: true,
      name: null,
      by: null,
      called: null,
      model: null,
      place: placeOf(row),
      picture: row.card ?? null,
    };
  }
  return await buildAnswer(ctx, ref.seq);
}

/** What a citizen's build's link shows: its first thing as it stands now, or the spot it stood on. */
async function buildAnswer(ctx: QueryCtx, seq: number): Promise<Resolved> {
  const standing = await subject(ctx, seq);
  if (!standing || standing.reality !== "main" || standing.visibility !== "public") return { status: "none" };
  if (standing.hiddenBy || standing.removedBy) {
    const { min, max } = bounds(standing);
    const position = { x: (min[0] + max[0]) / 2, y: standing.position.y, z: (min[2] + max[2]) / 2 };
    return { status: "gone", sand: false, place: { position, rotation: [0, 0, 0], scale: 1, mesh: { min: [0, 0, 0], max: [0, 0, 0] } } };
  }
  const card = await ctx.db
    .query("shareCards")
    .withIndex("by_object", (q) => q.eq("object", standing._id).eq("version", standing.updatedBy))
    .first();
  const by = standing.owner.kind === "citizen" ? ((await ctx.db.get("citizens", standing.owner.id))?.name ?? null) : null;
  const version = await ctx.db.get("events", standing.updatedBy);
  const build = version?.kind === "build.committed" && version.visibility === "public" ? version.payload as BuildPayload : null;
  return {
    status: "standing",
    sand: false,
    name: standing.name ?? null,
    by,
    called: card?.called ?? null,
    model: build?.agent?.model ?? null,
    place: placeOf(standing),
    picture: card?.picture ?? null,
  };
}

/** What the card picture is drawn from: a thing's stored mesh, its materials and its repeats. */
export const source = internalQuery({
  args: { object: v.optional(v.id("objects")), sand: v.optional(v.id("sandBuilds")) },
  handler: async (ctx, { object, sand }) => {
    const row = object ? await ctx.db.get("objects", object) : sand ? await ctx.db.get("sandBuilds", sand) : null;
    if (!row?.mesh) return null;
    const instances = "instances" in row && Array.isArray(row.instances) ? (row.instances as unknown[]) : [];
    return { glb: row.mesh.glb, triangles: row.mesh.triangles, materials: (row.materials ?? {}) as Record<string, unknown>, instances };
  },
});

/**
 * Keep a build's card: the picture (if one was made) and its agent's name.
 * Answers the share path, or null when the thing is not there to share.
 */
export const keep = internalMutation({
  args: {
    object: v.optional(v.id("objects")),
    version: v.optional(v.id("events")),
    sand: v.optional(v.id("sandBuilds")),
    picture: v.optional(v.id("_storage")),
    called: v.optional(v.string()),
  },
  handler: async (ctx, { object, version, sand, picture, called }): Promise<{ ref: ShareRef; name: string | null } | null> => {
    if (sand) {
      const row = await ctx.db.get("sandBuilds", sand);
      if (!row || row.expiresAt <= Date.now()) return null;
      if (picture) await ctx.db.patch("sandBuilds", sand, { card: picture });
      return { ref: { sand }, name: null };
    }
    const row = object ? await ctx.db.get("objects", object) : null;
    const event = version ? await ctx.db.get("events", version) : null;
    if (!object || !row || !event || event.kind !== "build.committed" || event.visibility !== "public" ||
        row.updatedBy !== event._id || row.visibility !== "public" || row.hiddenBy || row.removedBy) {
      return null;
    }
    await ctx.db.insert("shareCards", { object, version: event._id, ...(picture ? { picture } : {}), ...(called ? { called } : {}) });
    return { ref: { seq: event.seq }, name: row.name ?? null };
  },
});
