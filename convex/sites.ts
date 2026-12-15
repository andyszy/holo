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
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { LAW } from "./law";
import { vReality } from "./model";
import { publicTextProblem } from "../src/hooks/plan";
import { siteRadiusLimit } from "../src/hooks/sites";
import { groundHeight } from "../src/hooks/terrain";

const BUILDING = "LAWS/natural/building.md";

/** Claim a site for a key (replacing that key's own live site). Refuses overlap with others' sites and protected areas. */
export async function claimSite(
  ctx: MutationCtx,
  args: { citizen?: Id<"citizens">; key?: Id<"agentKeys">; visitorKey?: Id<"visitorKeys">; x: number; z: number; radius: number; title: string; etaMinutes: number; called?: string },
): Promise<{ id: Id<"sites">; expiresAt: number }> {
  const law = LAW.natural.building;
  const sand = LAW.civil.sand;
  const { x, z, etaMinutes } = args;
  const visitor = !args.citizen;
  const radius = args.radius;
  const title = args.title.trim();
  if (![x, z, radius, etaMinutes].every(Number.isFinite)) refuse("BAD_SITE", "x, z, radius and etaMinutes are numbers.");
  if (title.length < 1 || title.length > law.maxSiteTitleCharacters) refuse("BAD_TITLE", `A site's title is 1 to ${law.maxSiteTitleCharacters} characters.`);
  const titleProblem = publicTextProblem(title, law, "A site's title");
  if (titleProblem) refuse("BAD_TITLE", titleProblem);
  if (!(etaMinutes > 0 && etaMinutes <= law.maxSiteMinutes)) refuse("BAD_ETA", `etaMinutes is more than 0 and at most ${law.maxSiteMinutes} (${BUILDING}#max_site_minutes).`);
  if (!(Math.hypot(x, z) + radius <= LAW.natural.movement.worldRadiusMeters)) refuse("OUT_OF_BOUNDS", "The site reaches past the edge of the world.");

  // A keeper's site for a protected thing: centred within its circle, at most its keep-clear radius,
  // and only while the thing does not stand yet (LAWS/civil/protected.md).
  let keeperFor: (typeof LAW.civil.protected)[number] | undefined;
  if (args.citizen) {
    const me = await ctx.db.get("citizens", args.citizen);
    keeperFor = LAW.civil.protected.find((p) => p.keeper === me?.name && Math.hypot(x - p.center[0], z - p.center[1]) <= p.keepClearMeters);
    if (keeperFor) {
      const thing = keeperFor;
      if (await ctx.db.query("objects").withIndex("by_handle", (q) => q.eq("handle", thing.id)).first()) {
        refuse("PROTECTED_AREA", `${thing.title} already stands; nothing more is built within ${thing.keepClearMeters} m of it (LAWS/civil/protected.md).`);
      }
      if (!(radius > 0 && radius <= thing.keepClearMeters)) refuse("SITE_TOO_BIG", `The keeper's site for ${thing.title} has a radius of at most ${thing.keepClearMeters} m (LAWS/civil/protected.md).`);
    }
  }
  // A citizen's limit is the law's, as the site hook reads it (src/hooks/sites.ts), so a bill can change the rule.
  const limit = siteRadiusLimit(law, { x, z });
  const maxRadius = visitor ? sand.maxAcrossMeters : limit.maxRadiusMeters;
  if (!keeperFor && !(radius > 0 && radius <= maxRadius)) {
    refuse(
      "SITE_TOO_BIG",
      visitor
        ? `A visitor's site has a radius of more than 0 and at most ${maxRadius} m (LAWS/civil/sand.md#max_across_meters). Send a smaller radius.`
        : `${limit.words} (${limit.law}).`,
    );
  }
  for (const p of LAW.civil.protected) {
    if (p === keeperFor) continue;
    if (Math.hypot(x - p.center[0], z - p.center[1]) < radius + p.keepClearMeters) {
      refuse("PROTECTED_AREA", `The site overlaps the ${p.keepClearMeters} m kept clear around ${p.title} (LAWS/civil/protected.md).`);
    }
  }
  // A visitor's site is on the beach, by the sand law's own height band, at its middle and all around.
  if (visitor) {
    const samples: [number, number][] = [[x, z]];
    for (const ring of [0.5, 1]) for (let k = 0; k < 16; k++) samples.push([x + Math.cos((k * Math.PI) / 8) * radius * ring, z + Math.sin((k * Math.PI) / 8) * radius * ring]);
    const grounds = samples.map(([a, b]) => groundHeight(a, b));
    const low = Math.min(...grounds), high = Math.max(...grounds);
    if (!(low >= sand.waterlineMeters && high <= sand.beachHighestMeters)) {
      refuse("NOT_BEACH", `A visitor's site is on the beach: the ground across it runs from ${low.toFixed(2)} to ${high.toFixed(2)} m, and must stay between ${sand.waterlineMeters} and ${sand.beachHighestMeters} m (LAWS/civil/sand.md#beach_highest_meters). Find a spot with GET /api/v1/terrain.`);
    }
  }

  // Every live site, exactly: the law caps how many stand, so this read is bounded.
  const now = Date.now();
  const live = await ctx.db
    .query("sites")
    .withIndex("by_reality_expires", (q) => q.eq("reality", "main").gt("expiresAt", now))
    .take(law.maxLiveSites + 1);
  const isMine = (s: (typeof live)[number]) => (args.key && s.key === args.key) || (args.visitorKey && s.visitorKey === args.visitorKey);
  const others = live.filter((s) => !isMine(s));
  if (others.length >= law.maxLiveSites) refuse("SITES_FULL", `${law.maxLiveSites} construction sites stand at once already, the most the law allows (${BUILDING}#max_live_sites). Try again shortly, when one ends.`);
  if (visitor && others.filter((s) => s.visitorKey).length >= sand.maxVisitorSites) {
    refuse("SITES_FULL", `${sand.maxVisitorSites} visitor sites stand on the beach already, the most the law allows (LAWS/civil/sand.md#max_visitor_sites). Try again shortly, when one ends.`);
  }
  for (const s of others) {
    if (Math.hypot(x - s.x, z - s.z) < radius + s.radius) refuse("SITE_OVERLAP", `The site overlaps "${s.title}", another live construction site (${s.radius} m around ${s.x.toFixed(1)}, ${s.z.toFixed(1)}).`);
  }
  const mine = args.key
    ? await ctx.db.query("sites").withIndex("by_key", (q) => q.eq("key", args.key)).collect()
    : args.visitorKey
      ? await ctx.db.query("sites").withIndex("by_visitor_key", (q) => q.eq("visitorKey", args.visitorKey)).collect()
      : [];
  for (const s of mine) await ctx.db.delete("sites", s._id);
  const lasts = Math.min(etaMinutes * 1.5, law.maxSiteMinutes, visitor ? sand.visitorSiteMinutes : Infinity);
  const expiresAt = now + lasts * 60_000;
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
    ...(keeperFor ? { protected: keeperFor.id } : {}),
    ...(args.called ? { called: args.called } : {}),
  });
  await ctx.scheduler.runAt(expiresAt, internal.sites.expire, { id });
  return { id, expiresAt };
}

export const claim = internalMutation({
  args: {
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    visitorKey: v.optional(v.id("visitorKeys")),
    x: v.number(), z: v.number(), radius: v.number(), title: v.string(), etaMinutes: v.number(),
    /** What the agent asked to be called; convex/http.ts has checked it. */
    called: v.optional(v.string()) },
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

/**
 * Stop one of your own builds and give its site back, from the interface. A
 * site that is missing and one that is someone else's get the same answer, so
 * this tells nobody about other people's sites.
 */
export const releaseMine = citizenMutation({
  args: { id: v.id("sites") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const site = await ctx.db.get("sites", id);
    if (!site || site.citizen !== ctx.citizen._id) refuse("NO_SUCH_SITE", "You hold no such site.");
    // The scheduled expiry finds nothing and does nothing, as after `release`.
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
    const me = await currentCitizen(ctx);
    const rows = await ctx.db.query("sites").withIndex("by_reality", (q) => q.eq("reality", reality)).take(LAW.natural.building.maxLiveSites);
    return await Promise.all(
      rows.map(async (s) => ({
        id: s._id,
        x: s.x,
        z: s.z,
        radius: s.radius,
        title: s.title,
        /** The citizen's name, or "a visitor" for a sand build. */
        by: s.citizen ? ((await ctx.db.get("citizens", s.citizen))?.name ?? "") : "a visitor",
        /** What the claiming agent asked to be called ("Claude"), or null for "agent". */
        called: s.called ?? null,
        etaMinutes: s.etaMinutes,
        startedAt: s.startedAt,
        doneAbout: s.startedAt + s.etaMinutes * 60_000,
        expiresAt: s.expiresAt,
        /** True when the signed-in caller is the site's citizen, so the interface can offer to stop it. */
        mine: me !== null && s.citizen === me._id,
      })),
    );
  },
});
