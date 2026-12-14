/**
 * Per-key limits (LAWS/natural/building.md, LAWS/civil/sand.md): how many
 * checks a minute and commits an hour one key may ask for, and one request in
 * flight per key at a time. The HTTP layer takes a slot with `begin` before a
 * build runs and gives it back with `end`; a slot left behind (a crashed
 * request) expires by law. Rows name only the key's id, never who a visitor is.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { LAW } from "./law";

type Kind = "flight" | "check" | "commit" | "objects" | "code" | "text" | "textCheck" | "decoy" | "steward";

/** Rows of a holder's kind since `since`, at most `cap` of them (the read stays bounded). */
export async function usedSince(ctx: QueryCtx, holder: string, kind: Kind, since: number, cap: number) {
  return await ctx.db
    .query("keyUse")
    .withIndex("by_holder_kind_at", (q) => q.eq("holder", holder).eq("kind", kind).gt("at", since))
    .take(cap);
}

export async function record(ctx: MutationCtx, holder: string, kind: Kind, n: number, keepMs: number): Promise<void> {
  const now = Date.now();
  await ctx.db.insert("keyUse", { holder, kind, at: now, expiresAt: now + keepMs, n });
  // Sweep a few expired rows each time, so the table stays small without a cron.
  for (const old of await ctx.db.query("keyUse").withIndex("by_expires", (q) => q.lt("expiresAt", now)).take(20)) await ctx.db.delete("keyUse", old._id);
}

export type Slot = { ok: true; flight: string } | { ok: false; code: "BUSY" | "SLOW_DOWN"; message: string; law: string; retryAfterSeconds: number };

/** Take a key's one in-flight slot and count a check or commit against its limits. */
export const begin = internalMutation({
  args: { holder: v.string(), mode: v.union(v.literal("check"), v.literal("commit")), visitor: v.boolean() },
  handler: async (ctx, { holder, mode, visitor }): Promise<Slot> => {
    const now = Date.now();
    const lockMs = LAW.natural.building.requestLockSeconds * 1000;
    const flying = await ctx.db
      .query("keyUse")
      .withIndex("by_holder_kind_at", (q) => q.eq("holder", holder).eq("kind", "flight").gt("at", now - lockMs))
      .first();
    if (flying && flying.expiresAt > now) {
      return {
        ok: false,
        code: "BUSY",
        message: "This key already has a request running; one key sends one request at a time. Wait for it to finish, then send this again.",
        law: `LAWS/natural/building.md#request_lock_seconds`,
        retryAfterSeconds: Math.max(1, Math.min(10, Math.ceil((flying.expiresAt - now) / 1000))),
      };
    }
    const over = await countUse(ctx, holder, mode, visitor, now);
    if (over) return over;
    const flight = await ctx.db.insert("keyUse", { holder, kind: "flight", at: now, expiresAt: now + lockMs, n: 1 });
    return { ok: true, flight };
  },
});

/** Count one check or commit against a key's limits, or say how long to wait. */
async function countUse(ctx: MutationCtx, holder: string, mode: "check" | "commit", visitor: boolean, now: number): Promise<Extract<Slot, { ok: false }> | null> {
  const b = LAW.natural.building;
  const s = LAW.civil.sand;
  const lawFile = visitor ? "LAWS/civil/sand.md" : "LAWS/natural/building.md";
  const windowMs = mode === "check" ? 60_000 : 3_600_000;
  const limit = mode === "check" ? (visitor ? s.visitorChecksPerMinute : b.checksPerMinute) : visitor ? s.visitorCommitsPerHour : b.commitsPerHour;
  const key = mode === "check" ? (visitor ? "visitor_checks_per_minute" : "checks_per_minute") : visitor ? "visitor_commits_per_hour" : "commits_per_hour";
  const used = await usedSince(ctx, holder, mode, now - windowMs, limit);
  if (used.length >= limit) {
    const oldest = used[0]!.at;
    return {
      ok: false,
      code: "SLOW_DOWN",
      message: `One key may ask for at most ${limit} ${mode === "check" ? "checks a minute" : "commits an hour"}. Wait before sending more.`,
      law: `${lawFile}#${key}`,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }
  await record(ctx, holder, mode, 1, windowMs);
  // An agent key's holder is its id; note the use so its citizen sees when the key last worked.
  const keyId = visitor ? null : ctx.db.normalizeId("agentKeys", holder);
  if (keyId) await ctx.db.patch("agentKeys", keyId, { lastUsedAt: now });
  return null;
}

/**
 * Count a quick read (GET /api/v1/person) against the key's checks a minute.
 * It takes no in-flight slot: it runs no build and holds nothing while it answers.
 */
export const countRead = internalMutation({
  args: { holder: v.string(), visitor: v.boolean() },
  handler: async (ctx, { holder, visitor }): Promise<Extract<Slot, { ok: false }> | null> => {
    return await countUse(ctx, holder, "check", visitor, Date.now());
  },
});

/**
 * A citizen's petitions filed in the 24 real hours before `now`, at most `cap`
 * of them (LAWS/civil/petitions.md: "A citizen may file 3 in a day"). Read
 * from the docket, which is a view of the log, so the count never forgets a
 * petition: withdrawn and taken-down ones count too, since they were filed.
 */
export async function petitionsFiledInLastDay(ctx: QueryCtx, author: Id<"citizens">, now: number, cap: number) {
  return await ctx.db
    .query("petitions")
    .withIndex("by_author_filed", (q) => q.eq("author", author).gt("filedAt", now - 86_400_000))
    .take(cap);
}

/** Give back a key's in-flight slot. */
export const end = internalMutation({
  args: { flight: v.string() },
  handler: async (ctx, { flight }) => {
    const id = ctx.db.normalizeId("keyUse", flight);
    if (id && (await ctx.db.get("keyUse", id))) await ctx.db.delete("keyUse", id);
    return null;
  },
});
