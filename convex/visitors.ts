/**
 * Anyone can see how many visitors are looking around. Each page keeps the
 * id of its own row so it can update the time or leave. Only the count goes
 * to other pages (LAWS/natural/presence.md).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { checkInBounds } from "./kinds";
import { LAW, LAW_TEXTS } from "./law";
import { vPoint } from "./model";
import { isTidebell, phraseAt, tidebellLaw } from "./tidebells";
import { poseAt } from "../src/hooks/motion";

/** A presence check and one atomic exchange. No player information goes into the bell. */
export const playTidebell = mutation({
  args: {
    object: v.id("objects"), revision: v.id("events"), row: v.optional(v.id("visitorsHere")),
    notes: v.array(v.union(v.literal(0), v.literal(1), v.literal(2), v.literal(3))),
  },
  returns: v.union(v.null(), v.array(v.number()), v.object({ wait: v.number() })),
  handler: async (ctx, { object, revision, row, notes }) => {
    const law = await tidebellLaw(ctx);
    if (!law) refuse("NOT_ENACTED", "Tidebells are not yet in force.");
    if (notes.length !== 4) refuse("BAD_PHRASE", "Play exactly four notes.");
    const bell = await ctx.db.get("objects", object);
    if (!bell || !isTidebell(bell) || bell.updatedBy !== revision) refuse("NO_BELL", "Reopen the bell.");
    const citizen = await currentCitizen(ctx);
    const now = Date.now();
    const pose = citizen
      ? await ctx.db.query("presence").withIndex("by_citizen", q => q.eq("citizen", citizen._id)).unique()
      : row && await ctx.db.query("visitorPresence").withIndex("by_row", q => q.eq("row", row)).unique();
    if (!pose || now - pose.at >= LAW.natural.presence.presenceTimeoutSeconds * 1000)
      refuse("NOT_PRESENT", "Enter the world first.");
    if ("row" in pose) {
      const visit = await ctx.db.get("visitorsHere", pose.row);
      if (!visit?.publicId || visit.publicId !== pose.publicId || now - visit.at >= LAW.natural.presence.visitorSeenSeconds * 1000 ||
          !await visitorAvatarsInForce(ctx)) refuse("BAD_VISITOR", "This visit has ended.");
    } else if (pose.reality !== bell.reality) refuse("NOT_PRESENT", "Enter the world first.");
    const base = bell.motion && !bell.motion.blocked ? poseAt(bell.motion, now / 1000) : bell.position;
    const { x, y, z } = pose.position;
    if (!(Math.hypot(x - base.x, y - bell.position.y, z - base.z) <= law.range))
      refuse("TOO_FAR", "Move closer to the bell.");
    const previous = await phraseAt(ctx, object);
    if (previous) {
      const wait = Math.floor(previous._creationTime) + law.interval * 1000 - now;
      if (wait > 0) return { wait };
      await ctx.db.delete("tidebells", previous._id);
    }
    await ctx.db.insert("tidebells", { object, notes });
    return previous?.notes ?? null;
  },
});

/** Limit how many rows the shared count reads even on a busy day. */
const MAX_COUNTED = 1000;

/**
 * The count answers only in whole steps of this many milliseconds, so no one can
 * read a single visitor's report time closer than that. Pages round to the same
 * step (VISITOR_COUNT_STEP_MS in src/app/ui/counts.ts).
 */
export const COUNT_STEP_MS = 5000;

/** Rows the sweep deletes in one run; a full batch runs the sweep again at once. */
const SWEEP_BATCH = 500;
const MAX_VISIBLE = 200;
export const VISITOR_AVATAR_PETITION = 10;

/** Both the published law and the proclamation must be in force; a deploy alone cannot disclose a visitor. */
export async function visitorAvatarsInForce(ctx: Pick<QueryCtx, "db">): Promise<boolean> {
  const law = LAW_TEXTS["natural/presence.md"] ?? "";
  if (!law.includes("A visitor who has entered the world appears to others under a fresh random anonymous visitor name and avatar, distinct from citizens.") ||
      law.includes("A visitor is seen by no one.") || law.includes("No one can see who they are or where they stand.")) return false;
  return (await ctx.db.query("acts")
    .withIndex("by_reality_petition", (q) => q.eq("reality", "main").eq("petition", VISITOR_AVATAR_PETITION))
    .first()) !== null;
}

async function remove(ctx: MutationCtx, row: Id<"visitorsHere">) {
  const pose = await ctx.db.query("visitorPresence").withIndex("by_row", (q) => q.eq("row", row)).unique();
  if (pose) await ctx.db.delete("visitorPresence", pose._id);
  await ctx.db.delete("visitorsHere", row);
}

/**
 * A page's report. With no row it makes one; with its row it moves the time on.
 * A row that is gone stays gone: the report may have crossed the page's own
 * leave, so it answers null and the page starts a new row next time.
 */
export const report = mutation({
  args: { row: v.optional(v.id("visitorsHere")), publicId: v.optional(v.string()) },
  returns: v.union(v.id("visitorsHere"), v.null()),
  handler: async (ctx, { row, publicId }) => {
    const existing = row ? await ctx.db.get("visitorsHere", row) : null;
    if (await currentCitizen(ctx)) {
      if (existing) await remove(ctx, existing._id);
      return null;
    }
    const visible = await visitorAvatarsInForce(ctx);
    if (existing) {
      if (!visible && existing.publicId) {
        const pose = await ctx.db.query("visitorPresence").withIndex("by_row", (q) => q.eq("row", existing._id)).unique();
        if (pose) await ctx.db.delete("visitorPresence", pose._id);
      }
      await ctx.db.patch("visitorsHere", existing._id, { at: Date.now(), ...(!visible && existing.publicId ? { publicId: undefined } : {}) });
      return existing._id;
    }
    if (row) return null;
    if (visible && publicId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(publicId)) {
      refuse("BAD_VISITOR", "Invalid visit id.");
    }
    return await ctx.db.insert("visitorsHere", { at: Date.now(), ...(visible && publicId ? { publicId } : {}) });
  },
});

export const leave = mutation({
  args: { row: v.id("visitorsHere") },
  returns: v.null(),
  handler: async (ctx, { row }) => {
    if (await ctx.db.get("visitorsHere", row)) await remove(ctx, row);
    return null;
  },
});

/** Only this visit's row holder can move its ephemeral, anonymous pose. */
export const move = mutation({
  args: { row: v.id("visitorsHere"), position: vPoint, heading: v.number() },
  handler: async (ctx, { row, position, heading }) => {
    if (!await visitorAvatarsInForce(ctx)) refuse("NOT_ENACTED", "Visitor presence is not yet law.");
    if (await currentCitizen(ctx)) refuse("BAD_VISITOR", "Citizens use citizen presence.");
    const visit = await ctx.db.get("visitorsHere", row);
    if (!visit?.publicId || Date.now() - visit.at >= LAW.natural.presence.visitorSeenSeconds * 1000) {
      refuse("BAD_VISITOR", "This visit has ended.");
    }
    checkInBounds(position);
    if (!Number.isFinite(heading)) refuse("BAD_POSITION", "Heading must be a number.");
    const now = Date.now();
    const old = await ctx.db.query("visitorPresence").withIndex("by_row", (q) => q.eq("row", row)).unique();
    if (old && now - old.at < LAW.natural.presence.presenceTimeoutSeconds * 1000) {
      const seconds = Math.max((now - old.at) / 1000, 0.1);
      const allowed = LAW.natural.movement.runSpeedMetersPerSecond * LAW.natural.presence.speedTolerance * seconds;
      if (Math.hypot(position.x - old.position.x, position.z - old.position.z) > allowed) {
        refuse("TOO_FAST", "That step is too fast.");
      }
    }
    if (old) await ctx.db.patch("visitorPresence", old._id, { position, heading, at: now });
    else await ctx.db.insert("visitorPresence", { row, publicId: visit.publicId, position, heading, at: now });
    return { at: now };
  },
});

export const clearPosition = mutation({
  args: { row: v.id("visitorsHere") },
  handler: async (ctx, { row }) => {
    const old = await ctx.db.query("visitorPresence").withIndex("by_row", (q) => q.eq("row", row)).unique();
    if (old) await ctx.db.delete("visitorPresence", old._id);
    return null;
  },
});

/** Never publish a pose under the old law or before the visitor bill is proclaimed. */
export const here = query({
  args: { since: v.number() },
  handler: async (ctx, { since }) => {
    if (!await visitorAvatarsInForce(ctx)) return [];
    const cutoff = Math.max(since, Date.now() - LAW.natural.presence.presenceTimeoutSeconds * 1000);
    const rows = await ctx.db.query("visitorPresence").withIndex("by_at", (q) => q.gt("at", cutoff)).order("desc").take(MAX_VISIBLE);
    return rows.map(({ publicId, position, heading, at }) => ({ publicId, position, heading, at }));
  },
});

/** Time passing alone never wakes a query, so pages move the same rounded cutoff forward together. */
export const count = query({
  args: { since: v.number() },
  returns: v.number(),
  handler: async (ctx, { since }) => {
    const from = Math.ceil(since / COUNT_STEP_MS) * COUNT_STEP_MS;
    const rows = await ctx.db
      .query("visitorsHere")
      .withIndex("by_at", (q) => q.gte("at", from))
      .take(MAX_COUNTED);
    return rows.length;
  },
});

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const since = Date.now() - LAW.natural.presence.visitorSeenSeconds * 1000;
    const old = await ctx.db
      .query("visitorsHere")
      .withIndex("by_at", (q) => q.lt("at", since))
      .take(SWEEP_BATCH);
    for (const row of old) await remove(ctx, row._id);
    if (old.length === SWEEP_BATCH) await ctx.scheduler.runAfter(0, internal.visitors.sweep, {});
    return null;
  },
});
