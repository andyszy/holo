/**
 * Taking content down and putting it back (charter, article 1.3). The
 * sovereign does both, signed in or from the command line; each is a public
 * event that stays in the record for good (`takedown`, `takedown.lifted`).
 * Nothing in `events` is edited or deleted: a takedown hides what its target
 * made, and a lift shows it again.
 *
 * Nothing here suspends a citizen, touches anyone's keys or deletes anything.
 *
 * From the command line (deploy access):
 *   npx convex run takedowns:takeDownFor '{"target":"<event, object, handle, post or petition id>","reason":"..."}'
 *   npx convex run takedowns:putBackFor '{"target":"<takedown event, or what it took down>","reason":"..."}'
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { appendEvent } from "./log";
import type { BuildPayload } from "./kinds";

const vResult = v.object({ event: v.id("events"), seq: v.number(), target: v.id("events") });

/**
 * The event that made a thing, from whatever names it: an event id, an object
 * id, a protected thing's handle, a post (its event id or its row id), or a
 * petition (its filing event's id or its docket row's id).
 * Sand is never an event and cannot be named here.
 */
export async function resolveTarget(ctx: QueryCtx, raw: string): Promise<Id<"events">> {
  const s = raw.trim();
  const event = ctx.db.normalizeId("events", s);
  if (event && (await ctx.db.get("events", event))) return event;
  const objectId = ctx.db.normalizeId("objects", s);
  const object = objectId ? await ctx.db.get("objects", objectId) : null;
  if (object) return object.createdBy;
  const postId = ctx.db.normalizeId("chatPosts", s);
  const post = postId ? await ctx.db.get("chatPosts", postId) : null;
  if (post) return post.event;
  const petitionId = ctx.db.normalizeId("petitions", s);
  const petition = petitionId ? await ctx.db.get("petitions", petitionId) : null;
  if (petition) return petition.event;
  if (s.length > 0 && s.length <= 64) {
    const byHandle = await ctx.db
      .query("objects")
      .withIndex("by_handle", (q) => q.eq("handle", s))
      .first();
    if (byHandle) return byHandle.createdBy;
  }
  refuse("NO_SUCH_THING", "Nothing in the record goes by that id or handle.");
}

/** The takedown to lift: named itself, or found from what it took down. */
async function resolveTakedown(ctx: QueryCtx, raw: string): Promise<Id<"events">> {
  const target = await resolveTarget(ctx, raw);
  const event = (await ctx.db.get("events", target)) as Doc<"events">;
  if (event.kind === "takedown") return target;
  const row = await ctx.db
    .query("takedowns")
    .withIndex("by_target", (q) => q.eq("target", target))
    .first();
  if (!row) refuse("NOT_DOWN", "That is not taken down.");
  return row.takedown;
}

async function appendTakedown(ctx: MutationCtx, raw: string, reason: string) {
  const target = await resolveTarget(ctx, raw);
  const appended = await appendEvent(ctx, {
    reality: "main",
    author: { kind: "system", name: "sovereign" },
    kind: "takedown",
    payload: { target, reason: reason.trim() },
    visibility: "public",
  });
  return { event: appended.id, seq: appended.seq, target };
}

async function appendLift(ctx: MutationCtx, raw: string, reason: string) {
  const takedown = await resolveTakedown(ctx, raw);
  const appended = await appendEvent(ctx, {
    reality: "main",
    author: { kind: "system", name: "sovereign" },
    kind: "takedown.lifted",
    payload: { takedown, reason: reason.trim() },
    visibility: "public",
  });
  const target = ctx.db.normalizeId("events", ((await ctx.db.get("events", takedown))!.payload as { target: string }).target) as Id<"events">;
  return { event: appended.id, seq: appended.seq, target };
}

function sovereignOnly(citizen: Doc<"citizens">): void {
  if (citizen.role !== "sovereign") refuse("NOT_PERMITTED", "Only the sovereign takes things down or puts them back.");
}

/** Take something down, as the signed-in sovereign. The reason is public. */
export const takeDown = citizenMutation({
  args: { target: v.string(), reason: v.string() },
  returns: vResult,
  handler: async (ctx, { target, reason }) => {
    sovereignOnly(ctx.citizen);
    return await appendTakedown(ctx, target, reason);
  },
});

/** Put something back, as the signed-in sovereign. The reason is public. */
export const putBack = citizenMutation({
  args: { target: v.string(), reason: v.string() },
  returns: vResult,
  handler: async (ctx, { target, reason }) => {
    sovereignOnly(ctx.citizen);
    return await appendLift(ctx, target, reason);
  },
});

/** The sovereign, from the command line (deploy access). */
export const takeDownFor = internalMutation({
  args: { target: v.string(), reason: v.string() },
  returns: vResult,
  handler: async (ctx, { target, reason }) => await appendTakedown(ctx, target, reason),
});

/** The sovereign, from the command line (deploy access). */
export const putBackFor = internalMutation({
  args: { target: v.string(), reason: v.string() },
  returns: vResult,
  handler: async (ctx, { target, reason }) => await appendLift(ctx, target, reason),
});

const vNotice = v.object({ reason: v.string(), at: v.number(), by: v.string(), takedown: v.id("events") });

/** The public notice for something that is down, or null. */
/**
 * The names of the things in a citizen's own builds that stand taken down. A
 * check or a waiting plan is named after the first thing it places
 * (convex/buildNode.ts), so Billing and the waiting list leave these names out:
 * a takedown hides a build's names from everyone, its builder included.
 */
export async function takenDownBuildNames(ctx: QueryCtx, citizen: Id<"citizens">): Promise<Set<string>> {
  const names = new Set<string>();
  for (const row of await ctx.db.query("takedowns").take(1000)) {
    const event = await ctx.db.get("events", row.target);
    if (event?.kind !== "build.committed" || event.author.kind !== "citizen" || event.author.id !== citizen) continue;
    for (const o of (event.payload as BuildPayload).objects) if (o.name) names.add(o.name);
  }
  return names;
}

export async function noticeFor(ctx: QueryCtx, target: Id<"events">) {
  const row = await ctx.db
    .query("takedowns")
    .withIndex("by_target", (q) => q.eq("target", target))
    .first();
  if (!row) return null;
  const event = await ctx.db.get("events", row.takedown);
  const by = event?.author.kind === "system" ? event.author.name : "steward";
  return { reason: row.reason, at: event?.at ?? 0, by, takedown: row.takedown };
}

/**
 * The newest builds in the record, newest first. Anyone may read it. A build
 * that is down shows only who made it, when, and the notice; its names stay hidden.
 */
export const builds = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("events"),
      seq: v.number(),
      at: v.number(),
      by: v.string(),
      names: v.array(v.string()),
      takenDown: v.union(v.null(), vNotice),
    }),
  ),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("events")
      .withIndex("by_kind", (q) => q.eq("reality", "main").eq("kind", "build.committed"))
      .order("desc")
      .take(50);
    const names = new Map<string, string>();
    return await Promise.all(
      rows.map(async (e) => {
        let by = "";
        if (e.author.kind === "citizen") {
          const id = e.author.id;
          if (!names.has(id)) names.set(id, (await ctx.db.get("citizens", id))?.name ?? "");
          by = names.get(id) ?? "";
        }
        const takenDown = await noticeFor(ctx, e._id);
        const p = e.payload as BuildPayload;
        return {
          id: e._id,
          seq: e.seq,
          at: e.at,
          by,
          names: takenDown ? [] : p.objects.map((o) => o.name).slice(0, 8),
          takenDown,
        };
      }),
    );
  },
});
