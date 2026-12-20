/**
 * Sand on the beach (LAWS/civil/sand.md): visitor keys, and the sand builds
 * anyone may make. Sand washes away unless the visitor joins through the
 * agent's link. Only then do the builds enter the log (convex/builds.ts).
 *
 * Visitor keys are rate-limited without storing who asked: the world counts
 * how many keys it handed out in each wall-clock minute (visitorKeyMinutes)
 * and refuses once the law's number is reached. No address, cookie or name is
 * read or kept; old minute counts are deleted.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { mintKey, requireLiveKey } from "./agents";
import { caveSurvey, draftHolds, keepSand, spendDraft, vReuse } from "./builds";
import { obstructs } from "../src/hooks/portals";
import { footprint, overlaps } from "../src/hooks/caves";
import { refuse } from "./errors";
import { openJoinMode } from "./kinds";
import { LAW } from "./law";
import { vObjectMesh } from "./model";
import { keyedHash, randomSecret } from "./secrets";
import { textsOn } from "./texts";
import { available } from "./tokens";
import { newWatchCode, siteOrigin, watchHash } from "./watch";
import { boxMeetsCircle } from "../src/hooks/sand";

const PURPOSE = "visitor-key";

/** Hand out a visitor key. Shown once; only its keyed hash is kept. */
export const issueVisitorKey = internalMutation({
  args: {},
  handler: async (ctx) => {
    const law = LAW.civil.sand;
    const now = Date.now();
    const minute = Math.floor(now / 60_000);
    const row = await ctx.db.query("visitorKeyMinutes").withIndex("by_minute", (q) => q.eq("minute", minute)).unique();
    if (row && row.count >= law.visitorKeysPerMinute) {
      refuse(
        "SLOW_DOWN",
        `The world hands out at most ${law.visitorKeysPerMinute} visitor keys a minute, counted for everyone together because it stores nothing about who asked (LAWS/civil/sand.md#visitor_keys_per_minute). Try again in a minute.`,
      );
    }
    if (row) await ctx.db.patch("visitorKeyMinutes", row._id, { count: row.count + 1 });
    else {
      await ctx.db.insert("visitorKeyMinutes", { minute, count: 1 });
      for (const old of await ctx.db.query("visitorKeyMinutes").withIndex("by_minute", (q) => q.lt("minute", minute - 1)).take(50)) await ctx.db.delete("visitorKeyMinutes", old._id);
    }
    const key = randomSecret("holo_vk_");
    const hash = await keyedHash(PURPOSE, key);
    // The watch link's code: a separate random value, kept as its own keyed hash (convex/watch.ts).
    const code = newWatchCode();
    const watch = await watchHash(code);
    if (hash === null || watch === null) refuse("NOT_READY", "The world cannot issue visitor keys yet.");
    const expiresAt = now + law.visitorKeyMinutes * 60_000;
    const id = await ctx.db.insert("visitorKeys", { hash, watch, createdAt: now, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.sand.forgetVisitorKey, { id });
    return { key, expiresAt, code };
  },
});

async function forget(ctx: MutationCtx, id: Id<"visitorKeys">) {
  if (await ctx.db.get("visitorKeys", id)) await ctx.db.delete("visitorKeys", id);
  for (const s of await ctx.db.query("sites").withIndex("by_visitor_key", (q) => q.eq("visitorKey", id)).collect()) await ctx.db.delete("sites", s._id);
}

export const forgetVisitorKey = internalMutation({
  args: { id: v.id("visitorKeys") },
  handler: async (ctx, { id }) => {
    await forget(ctx, id);
    return null;
  },
});

/** Once its person joins, only the agent's last check for a key can use this visitor key. */
export const resolveVisitor = internalQuery({
  args: { key: v.string(), pickup: v.optional(v.boolean()) },
  handler: async (ctx, { key, pickup }) => {
    if (!key.startsWith("holo_vk_") || key.length > 200) return null;
    const hash = await keyedHash(PURPOSE, key);
    if (hash === null) return null;
    const row = await ctx.db.query("visitorKeys").withIndex("by_hash", (q) => q.eq("hash", hash)).unique();
    if (!row || row.expiresAt <= Date.now() || (row.joinedBy && !pickup)) return null;
    return { visitorKey: row._id };
  },
});

/** Recheck inside the mutation: the key may have expired or been spent since the HTTP action read it. */
async function liveVisitor(ctx: QueryCtx, id: Id<"visitorKeys">) {
  const row = await ctx.db.get("visitorKeys", id);
  if (!row || row.expiresAt <= Date.now()) refuse("BAD_KEY", "That visitor key is gone or has run out.");
  return row;
}

const JOIN_PURPOSE = "visitor-join";

/** A fresh link replaces the last one and runs out with the visitor key. */
export const makeJoinLink = internalMutation({
  args: { visitorKey: v.id("visitorKeys"), called: v.union(v.string(), v.null()) },
  handler: async (ctx, { visitorKey, called }) => {
    const row = await liveVisitor(ctx, visitorKey);
    if (row.joinedBy) refuse("BAD_KEY", "That visitor key has already brought someone in.");
    if (openJoinMode() === null) refuse("CLOSED", "Joining without an invite is paused.");
    if (!textsOn()) refuse("NO_TEXTS", "This copy of Holo can't send texts yet.");
    const code = randomSecret("holo_join_");
    const joinHash = await keyedHash(JOIN_PURPOSE, code);
    if (!joinHash) refuse("NOT_READY", "The world cannot make join links yet.");
    await ctx.db.patch("visitorKeys", visitorKey, { joinHash, ...(called ? { called } : {}) });
    return { join: `${siteOrigin()}/claim#join=${code}`, expiresAt: row.expiresAt };
  },
});

export async function visitorForJoin(ctx: QueryCtx, code: string): Promise<Doc<"visitorKeys"> | null> {
  if (!code.startsWith("holo_join_") || code.length > 100) return null;
  const hash = await keyedHash(JOIN_PURPOSE, code);
  if (!hash) return null;
  const row = await ctx.db.query("visitorKeys").withIndex("by_join_hash", (q) => q.eq("joinHash", hash)).unique();
  return row && !row.joinedBy && row.expiresAt > Date.now() ? row : null;
}

/** Spend the link in the transaction that founds the citizen. A late link leaves an ordinary join. */
export async function joinFromBeach(ctx: MutationCtx, citizen: Id<"citizens">, code: string): Promise<boolean> {
  const row = await visitorForJoin(ctx, code);
  if (!row) return false;
  await ctx.db.patch("visitorKeys", row._id, { joinedBy: citizen, joinHash: undefined, reading: undefined });
  await keepSand(ctx, citizen, row);
  return true;
}

/** Polling is separate from checks. Once the citizen joins, minting and forgetting must land together. */
export const pickUpKey = internalMutation({
  args: { visitorKey: v.id("visitorKeys") },
  handler: async (ctx, { visitorKey }) => {
    const row = await liveVisitor(ctx, visitorKey);
    if (!row.joinedBy) {
      const now = Date.now();
      if (row.joinPollAt !== undefined && now - row.joinPollAt < 4_000) refuse("SLOW_DOWN", "Check again in five seconds.");
      await ctx.db.patch("visitorKeys", visitorKey, { joinPollAt: now });
      return { status: "waiting" as const };
    }
    const citizen = await ctx.db.get("citizens", row.joinedBy);
    if (!citizen) refuse("NO_SUCH_CITIZEN", "That citizen could not be found.");
    const { key } = await mintKey(ctx, citizen, row.called ?? "Agent from the beach");
    const balance = (await available(ctx, citizen._id)) / 1_000_000;
    await forget(ctx, visitorKey);
    return { status: "joined" as const, name: citizen.name, key, balance };
  },
});

type Builder = { citizen?: Id<"citizens">; key?: Id<"agentKeys">; visitorKey?: Id<"visitorKeys"> };

async function sitesOf(ctx: QueryCtx, who: Builder) {
  const now = Date.now();
  // Every live site, exactly; the building law caps how many stand, so the read is bounded.
  const live = await ctx.db
    .query("sites")
    .withIndex("by_reality_expires", (q) => q.eq("reality", "main").gt("expiresAt", now))
    .take(LAW.natural.building.maxLiveSites + 1);
  const mine = (s: (typeof live)[number]) =>
    (who.visitorKey && s.visitorKey === who.visitorKey) || (who.key && s.key === who.key) || (!who.key && !who.visitorKey && who.citizen && s.citizen === who.citizen);
  return { others: live.filter((s) => !mine(s)).map((s) => ({ x: s.x, z: s.z, radius: s.radius, title: s.title })), own: live.filter(mine) };
}

/** Others' live sites, which a sand build must keep out of. */
export const context = internalQuery({
  args: { citizen: v.optional(v.id("citizens")), key: v.optional(v.id("agentKeys")), visitorKey: v.optional(v.id("visitorKeys")) },
  handler: async (ctx, who) => {
    const { caves, pads } = await caveSurvey(ctx);
    return { otherSites: (await sitesOf(ctx, who)).others, caves, pads };
  },
});

/** Put a checked sand build on the beach. Never a log event. The oldest washes away past the law's number. */
export const land = internalMutation({
  args: {
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    visitorKey: v.optional(v.id("visitorKeys")),
    name: v.string(),
    position: v.array(v.number()),
    rotation: v.array(v.number()),
    scale: v.number(),
    mesh: vObjectMesh,
    materials: v.any(),
    /** World bounds of the build, as checked (the site test uses them, not the origin). */
    bounds: v.optional(v.object({ min: v.array(v.number()), max: v.array(v.number()) })),
    model: v.optional(v.string()),
    /** The mesh came from this draft's check (its files), not from running the recipe again. */
    reuse: v.optional(vReuse),
  },
  handler: async (ctx, args) => {
    const law = LAW.civil.sand;
    const { bounds, model, reuse, ...who } = args;
    await requireLiveKey(ctx, who.key, who.citizen);
    const visitor = who.visitorKey ? await ctx.db.get("visitorKeys", who.visitorKey) : null;
    if (who.visitorKey && (!visitor || visitor.joinedBy || visitor.expiresAt <= Date.now())) {
      return { ok: false as const, code: "BAD_KEY" as const, message: "That visitor key is gone or has run out." };
    }
    // The draft may have expired, been committed by another request, or lost its files since the action read it.
    if (reuse && !(await draftHolds(ctx, reuse))) return { ok: false as const, stale: true as const, message: "The check's draft is gone." };
    const { others, own } = await sitesOf(ctx, who);
    const [x, y, z] = args.position as [number, number, number];
    const box = bounds ?? { min: [x, y, z], max: [x, y, z] };
    const survey = await caveSurvey(ctx);
    if (survey.pads?.some(p => obstructs(box, p.position))) {
      return { ok: false as const, code: "LANDING_RESERVED" as const, message: "Keep the portal landing clear." };
    }
    if (survey.caves.some(o => overlaps(box, footprint(o.cave)))) {
      return { ok: false as const, code: "CAVE_RESERVED" as const, message: "Keep the cave and its approach clear." };
    }
    for (const s of others) {
      if (boxMeetsCircle(box.min, box.max, s)) return { ok: false as const, code: "IN_SITE" as const, message: `It reaches into "${s.title}", someone else's construction site.` };
    }
    const now = Date.now();
    const standing = await ctx.db.query("sandBuilds").withIndex("by_reality", (q) => q.eq("reality", "main")).order("asc").collect();
    for (const old of standing.slice(0, Math.max(0, standing.length - law.maxSandBuilds + 1))) await washAway(ctx, old._id);
    const expiresAt = now + law.lifetimeHours * 3_600_000;
    const id = await ctx.db.insert("sandBuilds", {
      reality: "main",
      name: args.name,
      position: { x, y, z },
      rotation: args.rotation,
      scale: args.scale,
      mesh: args.mesh,
      materials: args.materials,
      ...(model ? { model } : {}),
      createdAt: now,
      expiresAt,
    });
    await ctx.scheduler.runAt(expiresAt, internal.sand.expire, { id });
    for (const s of own) await ctx.db.delete("sites", s._id);
    // While the key lasts, its watch link stands beside what it built (convex/watch.ts).
    if (visitor) {
      await ctx.db.patch("visitorKeys", visitor._id, {
        built: id,
        ...(visitor.built ? { earlier: [...(visitor.earlier ?? []), visitor.built] } : {}),
      });
    }
    if (reuse) await spendDraft(ctx, reuse);
    return { ok: true as const, id, expiresAt };
  },
});

async function washAway(ctx: MutationCtx, id: Id<"sandBuilds">) {
  const row = await ctx.db.get("sandBuilds", id);
  if (!row) return;
  await ctx.storage.delete(row.mesh.glb);
  await ctx.storage.delete(row.mesh.source);
  // Its share card's picture goes with it (LAWS/civil/sand.md).
  if (row.card) await ctx.storage.delete(row.card);
  await ctx.db.delete("sandBuilds", id);
}

export const expire = internalMutation({
  args: { id: v.id("sandBuilds") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("sandBuilds", id);
    if (row && row.expiresAt <= Date.now()) await washAway(ctx, id);
    return null;
  },
});
