/**
 * Where citizens stand now. Ordinary API, not hooks. Presence is ephemeral:
 * each citizen has at most one row, overwritten in place, and nothing about it
 * enters the permanent log (LAWS/natural/presence.md). Visitor poses, if enacted,
 * use a separate short-lived table.
 */
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { type Infer, v } from "convex/values";

import { groundHeight } from "../src/hooks/terrain";
import { advance, aircraft, distance, exitPoint, seats } from "../src/hooks/flight";
import { query } from "./_generated/server";
import { refuse } from "./errors";
import { requireVacantAircraft } from "./flightSafety";
import { citizenMutation } from "./functions";
import { checkInBounds } from "./kinds";
import { LAW } from "./law";
import { vPoint, vReality } from "./model";
import { acceptsContact, type MeshFeature } from "../src/hooks/gameplay";
import { contactPoint, motionEnabled } from "../src/hooks/motion";
import { inSite, insideRing, portalKind, portalsEnabled } from "../src/hooks/portals";

/** Shortest interval the speed check credits, so two messages a moment apart still allow a small step. */
const MIN_CREDITED_SECONDS = 0.1;

const flightInput = v.object({
    id: v.id("objects"),
    command: v.union(v.literal("board"),v.literal("fly"),v.literal("land"),v.literal("exit")),
    stick: v.object({forward:v.number(),right:v.number(),lift:v.number(),turn:v.number()}),
});

/** Move the signed-in citizen. The server checks running speed and the world's edge (LAWS/natural/movement.md). */
export const move = citizenMutation({
  args: { reality: vReality, position: v.optional(vPoint), heading: v.optional(v.number()), flight: v.optional(flightInput), support: v.optional(v.string()), sample: v.optional(v.number()),
    crossing: v.optional(v.object({ outside: vPoint, destination: v.string() })) },
  handler: async (ctx, { reality, position, heading, support, flight, sample, crossing }) => {
    if (crossing && !portalsEnabled) refuse("BAD_POSITION", "Portal travel is not available.");
    if (sample !== undefined && (!motionEnabled || support === undefined || flight)) {
      refuse("BAD_POSITION", "Only a moving support takes a clock sample.");
    }
    if (flight) {
      if (!LAW.natural.movement.flying) refuse("FLIGHT_NOT_ENACTED", "Personal flight is not law.");
      if (position || heading !== undefined || support || crossing) refuse("BAD_POSITION","Use either flight or walking input.");
      return pilot(ctx,flight);
    }
    if (!position || heading === undefined) refuse("BAD_POSITION","Missing walking position or heading.");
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
    let rider: Doc<"presence">["rider"];
    let source: Doc<"objects"> | undefined;
    if (support !== undefined) {
      const id = ctx.db.normalizeId("objects", support);
      const o = id && await ctx.db.get("objects", id);
      const feet = o && contactPoint({ ...position }, { ...o.position }, o.motion, sample, Date.now() / 1000);
      if (!o || o.reality !== reality || o.hiddenBy || o.removedBy || !o.feature ||
          (sample !== undefined && (!o.motion || o.motion.blocked)) ||
          (o.visibility === "private" && (o.owner.kind !== "citizen" || o.owner.id !== ctx.citizen._id)) ||
          !feet || !acceptsContact(o.feature as MeshFeature, feet, { ...LAW.natural.movement })) {
        refuse("BAD_POSITION", "That object does not support this position.");
      }
      if (motionEnabled && o.motion && !o.motion.blocked && o.visibility === "public") {
        rider = { id: o._id, revision: o.updatedBy, feet };
      }
      source = o;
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
    if (fresh && row.aircraft) refuse("BAD_POSITION", "Land and exit before walking.");
    if (crossing && !fresh) refuse("BAD_POSITION", "Approach the portal on foot first.");
    if (row !== null && fresh) {
      const seconds = Math.max((now - row.at) / 1000, MIN_CREDITED_SECONDS);
      // Horizontal ground covered. Height follows the terrain, a jump or a swim.
      // HARDEN LATER: every step is allowed running speed, so a modified client can
      // cross deep water at 5 m/s where the law says people swim at 1.2 m/s. The
      // owner chose to trust clients for now (2026-12-14). Fix: allow swimming speed
      // when both ends of the step are in water deeper than swim_depth_meters.
      const allowed = run * law.speedTolerance * seconds;
      const via = crossing?.outside ?? position;
      const step = Math.hypot(via.x - row.position.x, via.z - row.position.z) + Math.hypot(position.x - via.x, position.z - via.z);
      if (step > allowed) refuse("TOO_FAST", `That step is ${step.toFixed(1)} m; the law allows ${allowed.toFixed(1)} m.`);
      if (crossing) {
        checkInBounds(via);
        const id = ctx.db.normalizeId("objects", crossing.destination);
        const end = id && await ctx.db.get("objects", id);
        if (!source?.feature || source.motion || !portalKind(source.feature.kind) || source.visibility !== "public" ||
            source.owner.kind !== "citizen" || !end || end._id === source._id || end.reality !== reality ||
            end.owner.kind !== "citizen" || end.owner.id !== source.owner.id || end.hiddenBy || end.removedBy ||
            end.motion || end.visibility !== "public" || end.feature?.kind !== source.feature.kind ||
            insideRing(via, source.position) || !insideRing(position, source.position) ||
            !acceptsContact(source.feature as MeshFeature, via, LAW.natural.movement) ||
            !acceptsContact(end.feature as MeshFeature, end.position, LAW.natural.movement)) {
          refuse("BAD_POSITION", "Walk into a linked portal from outside its ring.");
        }
        const sites = await ctx.db.query("sites").withIndex("by_reality_expires", q =>
          q.eq("reality", reality).gt("expiresAt", now)).collect();
        if (sites.some(s => inSite(source.position, s) || inSite(end.position, s))) {
          refuse("BAD_POSITION", "Construction has closed this portal.");
        }
        checkInBounds(end.position);
        await ctx.db.patch("presence", row._id, { position: end.position, heading, at: now, rider: undefined });
        return { at: now, position: end.position, heading };
      }
    }
    if (row) await ctx.db.patch("presence", row._id, { reality, position, heading, at: now, rider, aircraft: undefined, revision: undefined });
    else await ctx.db.insert("presence", { reality, citizen: ctx.citizen._id, position, heading, at: now, rider });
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
        return { ...(motionEnabled && r.rider ? { rider: r.rider } : {}), ...(r.aircraft ? { aircraft: r.aircraft, revision: r.revision } : {}), citizen: r.citizen, name: citizen?.name ?? "", position: r.position, heading: r.heading, at: r.at };
      }),
    );
  },
});

// The permanent object stays at its checked berth. Only a fresh presence row
// overrides its pose. No event or persistent movement trail is written.
async function pilot(ctx: MutationCtx & {citizen:Doc<"citizens">}, {id,command,stick}: Infer<typeof flightInput>) {

  const now = Date.now(), cutoff = now - LAW.natural.presence.presenceTimeoutSeconds*1000;
  const o = await ctx.db.get("objects",id);
  const row = await ctx.db.query("presence").withIndex("by_citizen",q=>q.eq("citizen",ctx.citizen._id)).unique();
  if (!o || o.removedBy || o.hiddenBy || o.owner.kind !== "citizen" || o.owner.id !== ctx.citizen._id ||
      !aircraft(o)) refuse("BAD_POSITION","Choose your own eligible quadcopter.");
  if (!row || row.reality !== o.reality || row.at <= cutoff) refuse("BAD_POSITION","Stand by the aircraft first.");
  const home = o.position;
  if (command === "board") {
    if (row.aircraft || distance(row.position,home)>3 || Math.abs(row.position.y-groundHeight(row.position.x,row.position.z))>0.4) refuse("BAD_POSITION","Approach within three metres on foot.");
    await requireVacantAircraft(ctx.db, id, cutoff);
    const busy = await ctx.db.query("presence").withIndex("by_aircraft",q=>q.gt("aircraft",undefined))
      .filter(q=>q.gt(q.field("at"),cutoff)).take(seats);
    if (busy.length >= seats) refuse("BAD_POSITION","All four flight slots are occupied.");
    await ctx.db.patch("presence",row._id,{aircraft:id,revision:o.updatedBy,position:home,heading:0,at:now,rider:undefined});
    return {at:now,position:home,heading:0};
  }
  if (row.aircraft !== id || row.revision !== o.updatedBy) refuse("BAD_POSITION","Board the current aircraft first.");
  if (command === "exit") {
    if (distance(row.position,home)>0.001) refuse("BAD_POSITION","Land at home before exiting.");
    const position = exitPoint(home);
    await ctx.db.patch("presence",row._id,{aircraft:undefined,revision:undefined,position,heading:0,at:now});
    return {at:now,position,heading:0};
  }
  const next = advance(row,home,stick,(now-row.at)/1000,command==="land");
  checkInBounds(next.position);
  await ctx.db.patch("presence",row._id,{...next,at:now});
  return {...next,at:now};
}
