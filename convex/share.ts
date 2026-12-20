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
import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { parseShareRef, type ShareAnswer, type SharePlace, type ShareRef } from "../src/hooks/share";

/** The placement a share page stands its visitor by. */
function placeOf(o: { position: { x: number; y: number; z: number }; rotation?: number[]; scale?: number; mesh?: { min: number[]; max: number[] } }): SharePlace {
  return {
    position: o.position,
    rotation: o.rotation ?? [0, 0, 0],
    scale: o.scale ?? 1,
    mesh: o.mesh ? { min: o.mesh.min, max: o.mesh.max } : { min: [0, 0, 0], max: [0, 0, 0] },
  };
}

async function pictureUrl(ctx: QueryCtx, file: Id<"_storage"> | undefined): Promise<string | null> {
  return file ? await ctx.storage.getUrl(file) : null;
}

/** The things a build placed that anyone may see named, first placed first; and the first that was public at all. */
async function buildThings(ctx: QueryCtx, seq: number): Promise<{ standing: Doc<"objects"> | null; first: Doc<"objects"> | null }> {
  const event = await ctx.db
    .query("events")
    .withIndex("by_reality_seq", (q) => q.eq("reality", "main").eq("seq", seq))
    .unique();
  if (!event || event.kind !== "build.committed" || event.visibility !== "public") return { standing: null, first: null };
  const made = (
    await ctx.db
      .query("objects")
      .withIndex("by_created_by", (q) => q.eq("createdBy", event._id))
      .collect()
  ).filter((o) => o.visibility === "public");
  made.sort((a, b) => a._creationTime - b._creationTime);
  return { standing: made.find((o) => !o.hiddenBy && !o.removedBy) ?? null, first: made[0] ?? null };
}

/** What a share link shows. Open to anyone: it shows only what the world shows everyone. */
export const find = query({
  args: { ref: v.string() },
  handler: async (ctx, { ref: raw }): Promise<ShareAnswer> => {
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
        called: row.called ?? null,
        model: row.model ?? null,
        place: placeOf(row),
        picture: await pictureUrl(ctx, row.card),
      };
    }
    return await buildAnswer(ctx, ref.seq);
  },
});

/** What a citizen's build's link shows: its first thing as it stands now, or the spot it stood on. */
async function buildAnswer(ctx: QueryCtx, seq: number): Promise<ShareAnswer> {
  const { standing, first } = await buildThings(ctx, seq);
  if (!standing) return first ? { status: "gone", sand: false, place: placeOf(first) } : { status: "none" };
  const card = await ctx.db
    .query("shareCards")
    .withIndex("by_object", (q) => q.eq("object", standing._id))
    .order("desc")
    .first();
  const by = standing.owner.kind === "citizen" ? ((await ctx.db.get("citizens", standing.owner.id))?.name ?? null) : null;
  return {
    status: "standing",
    sand: false,
    name: standing.name ?? null,
    by,
    called: card?.called ?? null,
    model: standing.model ?? null,
    place: placeOf(standing),
    picture: await pictureUrl(ctx, card?.picture),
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
    sand: v.optional(v.id("sandBuilds")),
    picture: v.optional(v.id("_storage")),
    called: v.optional(v.string()),
  },
  handler: async (ctx, { object, sand, picture, called }): Promise<{ ref: ShareRef; name: string | null } | null> => {
    if (sand) {
      const row = await ctx.db.get("sandBuilds", sand);
      if (!row) return null;
      await ctx.db.patch("sandBuilds", sand, { ...(picture ? { card: picture } : {}), ...(called ? { called } : {}) });
      return { ref: { sand }, name: null };
    }
    if (!object) return null;
    const row = await ctx.db.get("objects", object);
    if (!row) return null;
    await ctx.db.insert("shareCards", { object, ...(picture ? { picture } : {}), ...(called ? { called } : {}), at: Date.now() });
    const event = await ctx.db.get("events", row.createdBy);
    return event ? { ref: { seq: event.seq }, name: row.name ?? null } : null;
  },
});
