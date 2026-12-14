/**
 * Construction sites ("under construction"). An agent claims a circle where it
 * will build, with a title and when it should be done, so everyone can see what
 * is going up, by whom. Ephemeral like presence: not part of the permanent
 * record. One live site per key; sites expire by law and end when a plan is
 * committed. LAWS/natural/building.md, "Construction sites".
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx, query } from "./_generated/server";
import { refuse } from "./errors";
import { LAW } from "./law";
import { vReality } from "./model";

const BUILDING = "LAWS/natural/building.md";

/** Claim a site for a key (replacing that key's own live site). Refuses overlap with others' sites and protected areas. */
export async function claimSite(
  ctx: MutationCtx,
  args: { citizen?: Id<"citizens">; key?: Id<"agentKeys">; visitorKey?: Id<"visitorKeys">; x: number; z: number; radius: number; title: string; etaMinutes: number },
): Promise<{ id: Id<"sites">; expiresAt: number }> {
  const law = LAW.natural.building;
  const { x, z, etaMinutes } = args;
  // A visitor's site is for one sand build, so it is small (LAWS/civil/sand.md).
  const maxRadius = args.citizen ? law.maxSiteRadiusMeters : LAW.civil.sand.maxAcrossMeters;
  const radius = args.radius;
  const title = args.title.trim();
  if (![x, z, radius, etaMinutes].every(Number.isFinite)) refuse("BAD_SITE", "x, z, radius and etaMinutes are numbers.");
  if (radius <= 0 || radius > maxRadius) {
    refuse(
      "SITE_TOO_BIG",
      args.citizen
        ? `A site's radius is more than 0 and at most ${law.maxSiteRadiusMeters} m (${BUILDING}#max_site_radius_meters).`
        : `A visitor's site is at most ${maxRadius} m across in radius (LAWS/civil/sand.md). ${LAW.civil.sand.needsCitizenship}.`,
    );
  }
  if (title.length < 1 || title.length > law.maxSiteTitleCharacters) refuse("BAD_TITLE", `A site's title is 1 to ${law.maxSiteTitleCharacters} characters.`);
  if (etaMinutes <= 0 || etaMinutes > law.maxSiteMinutes) refuse("BAD_ETA", `etaMinutes is more than 0 and at most ${law.maxSiteMinutes} (${BUILDING}#max_site_minutes).`);
  if (Math.hypot(x, z) + radius > LAW.natural.movement.worldRadiusMeters) refuse("OUT_OF_BOUNDS", "The site reaches past the edge of the world.");
  for (const p of LAW.civil.protected) {
    if (Math.hypot(x - p.center[0], z - p.center[1]) < radius + p.keepClearMeters) {
      refuse("PROTECTED_AREA", `The site overlaps the ${p.keepClearMeters} m kept clear around ${p.title} (LAWS/civil/protected.md).`);
    }
  }
  const now = Date.now();
  const all = await ctx.db.query("sites").withIndex("by_reality", (q) => q.eq("reality", "main")).take(500);
  for (const s of all) {
    if (s.expiresAt <= now) continue;
    if (args.key && s.key === args.key) continue;
    if (args.visitorKey && s.visitorKey === args.visitorKey) continue;
    if (Math.hypot(x - s.x, z - s.z) < radius + s.radius) refuse("SITE_OVERLAP", `The site overlaps "${s.title}", another live construction site (${s.radius} m around ${s.x.toFixed(1)}, ${s.z.toFixed(1)}).`);
  }
  const mine = args.key
    ? await ctx.db.query("sites").withIndex("by_key", (q) => q.eq("key", args.key)).collect()
    : args.visitorKey
      ? await ctx.db.query("sites").withIndex("by_visitor_key", (q) => q.eq("visitorKey", args.visitorKey)).collect()
      : [];
  for (const s of mine) await ctx.db.delete("sites", s._id);
  const expiresAt = now + Math.min(etaMinutes * 1.5, law.maxSiteMinutes) * 60_000;
  const id = await ctx.db.insert("sites", {
    reality: "main",
    ...(args.citizen ? { citizen: args.citizen } : {}),
    ...(args.key ? { key: args.key } : {}),
    ...(args.visitorKey ? { visitorKey: args.visitorKey } : {}),
    x,
    z,
    radius,
    title,
    etaMinutes,
    startedAt: now,
    expiresAt,
  });
  await ctx.scheduler.runAt(expiresAt, internal.sites.expire, { id });
  return { id, expiresAt };
}

export const claim = internalMutation({
  args: {
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    visitorKey: v.optional(v.id("visitorKeys")),
    x: v.number(), z: v.number(), radius: v.number(), title: v.string(), etaMinutes: v.number() },
  handler: async (ctx, args) => await claimSite(ctx, args),
});

/** End a site early. Only the key (or citizen) that holds it. */
export const release = internalMutation({
  args: { id: v.string(), citizen: v.optional(v.id("citizens")), visitorKey: v.optional(v.id("visitorKeys")) },
  handler: async (ctx, { id, citizen, visitorKey }) => {
    const siteId = ctx.db.normalizeId("sites", id);
    const site = siteId ? await ctx.db.get("sites", siteId) : null;
    const holds = site && ((citizen && site.citizen === citizen) || (visitorKey && site.visitorKey === visitorKey));
    if (!site || !holds) refuse("NO_SUCH_SITE", "You hold no such site.");
    await ctx.db.delete("sites", site._id);
    return null;
  },
});

export const expire = internalMutation({
  args: { id: v.id("sites") },
  handler: async (ctx, { id }) => {
    const site = await ctx.db.get("sites", id);
    if (site && site.expiresAt <= Date.now()) await ctx.db.delete("sites", id);
    return null;
  },
});

/**
 * Live construction sites, for scaffolding and the little sign: what, by whom,
 * done about when. Anyone may read it. Rows carry `expiresAt`; clients drop
 * expired rows by their synced clock (a query cannot read the time without going stale).
 */
export const live = query({
  args: { reality: vReality },
  handler: async (ctx, { reality }) => {
    const rows = await ctx.db.query("sites").withIndex("by_reality", (q) => q.eq("reality", reality)).take(500);
    return await Promise.all(
      rows.map(async (s) => ({
        id: s._id,
        x: s.x,
        z: s.z,
        radius: s.radius,
        title: s.title,
        /** The citizen's name, or "a visitor" for a sand build. */
        by: s.citizen ? ((await ctx.db.get("citizens", s.citizen))?.name ?? "") : "a visitor",
        etaMinutes: s.etaMinutes,
        startedAt: s.startedAt,
        doneAbout: s.startedAt + s.etaMinutes * 60_000,
        expiresAt: s.expiresAt,
      })),
    );
  },
});
