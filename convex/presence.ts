/**
 * Where citizens stand now. Ordinary API, not hooks. Presence is ephemeral:
 * each citizen has at most one row, overwritten in place, and nothing about it
 * enters the permanent log (LAWS/natural/presence.md). Visitors have no row.
 */
import { v } from "convex/values";

import { query } from "./_generated/server";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { checkInBounds } from "./kinds";
import { LAW } from "./law";
import { vPoint, vReality } from "./model";
import { acceptsContact, type MeshFeature } from "../src/hooks/gameplay";

/** Shortest interval the speed check credits, so two messages a moment apart still allow a small step. */
const MIN_CREDITED_SECONDS = 0.1;

/** Move the signed-in citizen. The server checks running speed and the world's edge (LAWS/natural/movement.md). */
export const move = citizenMutation({
  args: { reality: vReality, position: vPoint, heading: v.number(), support: v.optional(v.string()) },
  handler: async (ctx, { reality, position, heading, support }) => {
    // HARDEN LATER: outside reported object contact nothing checks height against the ground, so a modified
    // client can hover or fly anywhere from -20 m to 150 m (movement.md: "No one
    // flies", "jump 0.6 meters"). The owner chose to trust clients for now
    // (2026-12-14). Fix: refuse feet above a ceiling made from the island's ground
    // (src/hooks/terrain.ts groundHeight, with the sea's surface counted as 0). A
    // ceiling of the ground at the point alone needs about 4.4 m of slack, because a
    // running jump downhill carries an honest walker's feet that far above the
    // ground under them, and such a jump can carry up to 8 m. A tighter ceiling is
    // the highest take-off point within 8 m plus the jump's arc at running speed.
    // Gravity and eye height are client physics too: that ceiling covers gravity,
    // and eye height changes only the citizen's own view.
    checkInBounds(position);
    if (support !== undefined) {
      const id = ctx.db.normalizeId("objects", support);
      const o = id && await ctx.db.get("objects", id);
      if (!o || o.reality !== reality || o.hiddenBy || o.removedBy || !o.feature ||
          (o.visibility === "private" && (o.owner.kind !== "citizen" || o.owner.id !== ctx.citizen._id)) ||
          !acceptsContact(o.feature as MeshFeature, { ...position }, { ...LAW.natural.movement })) {
        refuse("BAD_POSITION", "That object does not support this position.");
      }
    }
    if (!Number.isFinite(heading)) refuse("BAD_POSITION", "Heading must be a number.");
    const now = Date.now();
    const law = LAW.natural.presence;
    const run = LAW.natural.movement.runSpeedMetersPerSecond;
    const row = await ctx.db
      .query("presence")
      .withIndex("by_citizen", (q) => q.eq("citizen", ctx.citizen._id))
      .unique();
    const fresh = row !== null && row.reality === reality && now - row.at < law.presenceTimeoutSeconds * 1000;
    // HARDEN LATER: with no fresh row (after presence.leave, or 30 s idle) the next
    // move is not checked against the last one, so a modified client can reappear
    // anywhere. The owner chose to trust clients for now (2026-12-14). Arriving at a
    // new place on the ground is legal (being set down beside a new build), so the
    // fix is to check a fresh arrival against the height ceiling above.
    if (row !== null && fresh) {
      const seconds = Math.max((now - row.at) / 1000, MIN_CREDITED_SECONDS);
      // Horizontal ground covered. Height follows the terrain, a jump or a swim.
      // HARDEN LATER: every step is allowed running speed, so a modified client can
      // cross deep water at 5 m/s where the law says people swim at 1.2 m/s. The
      // owner chose to trust clients for now (2026-12-14). Fix: allow swimming speed
      // when both ends of the step are in water deeper than swim_depth_meters.
      const allowed = run * law.speedTolerance * seconds;
      const step = Math.hypot(position.x - row.position.x, position.z - row.position.z);
      if (step > allowed) refuse("TOO_FAST", `That step is ${step.toFixed(1)} m; the law allows ${allowed.toFixed(1)} m.`);
    }
    if (row) await ctx.db.patch("presence", row._id, { reality, position, heading, at: now });
    else await ctx.db.insert("presence", { reality, citizen: ctx.citizen._id, position, heading, at: now });
    return { at: now };
  },
});

/** Leave: the citizen stops being shown as present. */
export const leave = citizenMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("presence")
      .withIndex("by_citizen", (q) => q.eq("citizen", ctx.citizen._id))
      .unique();
    if (row) await ctx.db.delete("presence", row._id);
    return null;
  },
});

/**
 * Citizens recently present in a reality, newest first, with their names.
 * Each row carries `at`; clients drop rows older than the law's timeout by
 * their synced clock (a query cannot read the time without going stale).
 */
export const here = query({
  args: { reality: vReality },
  handler: async (ctx, { reality }) => {
    const rows = await ctx.db
      .query("presence")
      .withIndex("by_reality_at", (q) => q.eq("reality", reality))
      .order("desc")
      .take(200);
    return await Promise.all(
      rows.map(async (r) => {
        const citizen = await ctx.db.get("citizens", r.citizen);
        return { citizen: r.citizen, name: citizen?.name ?? "", position: r.position, heading: r.heading, at: r.at };
      }),
    );
  },
});
