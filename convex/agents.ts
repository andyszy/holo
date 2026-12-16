/**
 * Agent keys. A citizen makes a key for an agent they trust (Claude Code,
 * Codex, any program). The key is shown once and only its keyed hash is kept.
 * A key carries its citizen's rights and no more: everything it builds is
 * authored by the citizen, and the build event names the key. A revoked key
 * does nothing. Keys are bookkeeping, not part of the permanent record.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { dropWaitingFor } from "./checks";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { endForKey } from "./builtinStop";
import { citizenMutation } from "./functions";
import type { MoneyMode } from "./ledgerKinds";
import { currentMode } from "./stripe";
import { LAW } from "./law";
import { keyedHash, randomSecret } from "./secrets";
import { publicTextProblem } from "../src/hooks/plan";

const PURPOSE = "agent-key";

/**
 * A key works while it is the citizen's own, not revoked, not past its
 * expiry, and, for a key bound to books, while the deployment keeps them.
 * Checked where a key is presented and again where its work is kept.
 */
export function keyWorks(key: Doc<"agentKeys"> | null, citizen: Id<"citizens">, now = Date.now()): key is Doc<"agentKeys"> {
  return !!key && !key.revokedAt && key.citizen === citizen && (key.expiresAt === undefined || key.expiresAt > now)
    && (key.books === undefined || key.books === currentMode());
}

/**
 * Where an agent's work is admitted or kept: refuses if the key it came with
 * stopped working since the request presented it. A request with no agent key
 * (a visitor's, or the citizen's own page) passes.
 */
export async function requireLiveKey(ctx: QueryCtx, key: Id<"agentKeys"> | undefined, citizen: Id<"citizens"> | undefined): Promise<void> {
  if (key && citizen && !keyWorks(await ctx.db.get("agentKeys", key), citizen)) refuse("BAD_KEY", "That key is unknown or has been revoked.");
}

export async function mintKey(ctx: MutationCtx, citizen: Doc<"citizens">, name: string, expiresAt?: number, books?: MoneyMode): Promise<{ id: Id<"agentKeys">; key: string }> {
  const clean = name.trim();
  if (clean.length < 1 || clean.length > 60) refuse("BAD_NAME", "Name the key in 1 to 60 characters, e.g. \"Claude Code on my laptop\".");
  // A key's name is shown in the record of what it built, so it follows the plaque rules.
  const problem = publicTextProblem(clean, LAW.natural.building, "A key's name");
  if (problem) refuse("BAD_NAME", problem);
  const max = LAW.natural.building.maxAgentKeysPerCitizen;
  const live = await ctx.db.query("agentKeys").withIndex("by_citizen_revoked", (q) => q.eq("citizen", citizen._id).eq("revokedAt", undefined)).take(max);
  if (live.length >= max) refuse("TOO_MANY_KEYS", `You hold ${live.length} keys; the law allows ${max}. Revoke one first.`);
  const key = randomSecret("holo_ak_");
  const hash = await keyedHash(PURPOSE, key);
  if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
  const id = await ctx.db.insert("agentKeys", {
    citizen: citizen._id, name: clean, hash, createdAt: Date.now(), ...(expiresAt !== undefined ? { expiresAt } : {}), ...(books ? { books } : {}),
  });
  return { id, key };
}

/** Make a key for your agent. The key is returned once; keep it somewhere safe. */
export const mint = citizenMutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => await mintKey(ctx, ctx.citizen, name),
});

/**
 * Revoke a key the caller has checked is the citizen's. A built-in agent
 * session the key belongs to stops in the same transaction (convex/builtinStop.ts).
 * Returns how many waiting plans were dropped.
 */
export async function revokeKeyRow(ctx: MutationCtx, row: Doc<"agentKeys">): Promise<number> {
  return (await endForKey(ctx, row)) ?? (await retireKey(ctx, row));
}

/**
 * The key alone: release its site and drop the plans it left waiting
 * (LAWS/civil/agents.md), even on a repeat revocation. Returns how many plans
 * were dropped. Stopping a built-in agent session calls this, not revokeKeyRow.
 */
export async function retireKey(ctx: MutationCtx, row: Doc<"agentKeys">): Promise<number> {
  if (!row.revokedAt) await ctx.db.patch("agentKeys", row._id, { revokedAt: Date.now() });
  const site = await ctx.db.query("sites").withIndex("by_key", (q) => q.eq("key", row._id)).first();
  if (site) await ctx.db.delete("sites", site._id);
  return await dropWaitingFor(ctx, row._id);
}

/** Revoke one of your keys. It stops working at once. */
export const revoke = citizenMutation({
  args: { id: v.id("agentKeys") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("agentKeys", id);
    if (!row || row.citizen !== ctx.citizen._id) refuse("NO_SUCH_KEY", "You have no such key.");
    await revokeKeyRow(ctx, row);
    return null;
  },
});

/** How many revoked keys the list shows, newest first: each built-in agent session leaves one. */
const REVOKED_SHOWN = 50;

/**
 * Your keys without their secrets, oldest first. With the built-in agent on,
 * each of its sessions leaves a revoked key, so only the most recently revoked
 * ones are shown; with it off, every key, as before it existed.
 */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (!me) return [];
    const shown = (k: Doc<"agentKeys">) => ({ id: k._id, name: k.name, createdAt: k.createdAt, revokedAt: k.revokedAt ?? null, lastUsedAt: k.lastUsedAt ?? null });
    if (process.env.HOLO_BUILTIN_AGENT !== "1") {
      return (await ctx.db.query("agentKeys").withIndex("by_citizen", (q) => q.eq("citizen", me._id)).collect()).map(shown);
    }
    const live = await ctx.db.query("agentKeys").withIndex("by_citizen_revoked", (q) => q.eq("citizen", me._id).eq("revokedAt", undefined)).take(LAW.natural.building.maxAgentKeysPerCitizen);
    const revoked = await ctx.db.query("agentKeys").withIndex("by_citizen_revoked", (q) => q.eq("citizen", me._id).gt("revokedAt", 0)).order("desc").take(REVOKED_SHOWN);
    return [...live, ...revoked].sort((a, b) => a._creationTime - b._creationTime).map(shown);
  },
});

/** Mint a key for a named citizen. Deploy access only (`npx convex run agents:mintFor`), for the sovereign's tests. */
export const mintFor = internalMutation({
  args: { citizenName: v.string(), name: v.string() },
  handler: async (ctx, { citizenName, name }) => {
    const citizen = await ctx.db.query("citizens").withIndex("by_name", (q) => q.eq("name", citizenName)).unique();
    if (!citizen) refuse("NO_SUCH_CITIZEN", "There is no such citizen.");
    return await mintKey(ctx, citizen, name);
  },
});

/** Revoke a key by id. Deploy access only (`npx convex run agents:revokeFor`), the pair of mintFor. */
export const revokeFor = internalMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const keyId = ctx.db.normalizeId("agentKeys", id);
    const row = keyId ? await ctx.db.get("agentKeys", keyId) : null;
    if (!row) refuse("NO_SUCH_KEY", "There is no such key.");
    await revokeKeyRow(ctx, row);
    return null;
  },
});

/** Who a presented key belongs to, or null if it is unknown or revoked. */
export const resolve = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    if (key.length > 200) return null;
    const hash = await keyedHash(PURPOSE, key);
    if (hash === null) return null;
    const row = await ctx.db.query("agentKeys").withIndex("by_hash", (q) => q.eq("hash", hash)).unique();
    if (!row || !keyWorks(row, row.citizen)) return null;
    const citizen = await ctx.db.get("citizens", row.citizen);
    if (!citizen) return null;
    return { keyId: row._id, keyName: row.name, citizen: citizen._id, citizenName: citizen.name };
  },
});
