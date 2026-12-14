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

/** Shortest interval the speed check credits, so two messages a moment apart still allow a small step. */
const MIN_CREDITED_SECONDS = 0.1;

/** Move the signed-in citizen. The server checks running speed and the world's edge (LAWS/natural/movement.md). */
export const move = citizenMutation({
  args: { reality: vReality, position: vPoint, heading: v.number() },
  handler: async (ctx, { reality, position, heading }) => {
    checkInBounds(position);
    if (!Number.isFinite(heading)) refuse("BAD_POSITION", "Heading must be a number.");
    const now = Date.now();
    const law = LAW.natural.presence;
    const run = LAW.natural.movement.runSpeedMetersPerSecond;
    const row = await ctx.db
      .query("presence")
      .withIndex("by_citizen", (q) => q.eq("citizen", ctx.citizen._id))
      .unique();
    const fresh = row !== null && row.reality === reality && now - row.at < law.presenceTimeoutSeconds * 1000;
    if (row !== null && fresh) {
      const seconds = Math.max((now - row.at) / 1000, MIN_CREDITED_SECONDS);
      // Horizontal ground covered. Height follows the terrain, a jump or a swim; a
      // terrain-aware check that no one flies needs the island's height on the server.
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
