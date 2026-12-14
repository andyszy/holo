/**
 * The claim-code sign-in method. The sovereign mints a one-time code with
 * deploy access (`npx convex run claim:mint`), and typing it at /claim founds
 * the citizen `andy` (or, once he exists, signs a new browser in as him).
 * A code works once. Minting a new code revokes any code still open.
 *
 * Codes are hashed with HMAC-SHA-256 under the deployment's
 * HOLO_CLAIM_SECRET environment variable, so neither the database nor the
 * secret alone can redeem one.
 *
 * Invite codes (convex/invites.ts) are typed into the same box. `identify`
 * tells the page which kind a code is; `redeemInvite` founds a new citizen
 * with the name they choose, through a second sign-in method bound to the
 * same Convex Auth core.
 */
import { v } from "convex/values";

import { type FunctionReference, makeFunctionReference } from "convex/server";

import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, mutation } from "./_generated/server";
// The API for custom sign-in methods is marked @internal in Convex Auth 2.1 and
// left out of its public types, so take the types from the package's own
// internal build. The built-in methods use the same `bindMethod` at run time.
import type { AuthCore as AuthCoreWithMethods } from "../node_modules/@convex-dev/auth/dist/internal-types/server/setup";
import { auth } from "./auth";
import { appendEvent } from "./log";
import { inviteState, nameProblem } from "./kinds";
import { LAW } from "./law";
import { record, usedSince } from "./limits";
import { keyedHash } from "./secrets";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I

/** Uppercase, without spaces or hyphens, so a code can be typed loosely. */
export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, "");
}

async function hashCode(code: string): Promise<string | null> {
  const secret = process.env.HOLO_CLAIM_SECRET;
  if (!secret || secret.length < 16) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(normalizeCode(code)));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A fresh one-time code: twenty characters in groups of four, about 100 bits. Claim and invite codes share the shape. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const raw = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return raw.match(/.{4}/g)!.join("-");
}

/**
 * An invite code's keyed hash. Hashed under its own purpose, so the same text
 * can never match a claim code's hash or the reverse.
 */
export async function inviteHash(code: string): Promise<string | null> {
  return code.length <= 100 ? await keyedHash("invite-code", normalizeCode(code)) : null;
}

/** Mint a new one-time claim code. Internal: only someone with deploy access can run it. */
export const mint = internalMutation({
  args: {},
  returns: v.object({ code: v.string() }),
  handler: async (ctx) => {
    const code = newCode();
    const hash = await hashCode(code);
    if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
    await ctx.runMutation(components.authClaim.codes.record, { hash });
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "sovereign" },
      kind: "claim.minted",
      payload: {},
      visibility: "private",
    });
    return { code };
  },
});

const vTokens = v.object({
  accessToken: v.string(),
  refreshToken: v.string(),
  refreshTokenExpiresAt: v.number(),
  userId: v.string(),
});

const vClaimResult = v.union(
  v.object({ status: v.literal("complete"), tokens: vTokens }),
  v.object({
    status: v.literal("error"),
    userError: v.object({ error: v.union(v.literal("INVALID_CODE"), v.literal("CODE_USED")) }),
  }),
);

const { authMutation } = (auth as unknown as AuthCoreWithMethods<"citizens">).bindMethod({
  name: "claimCode",
  // Named by string rather than `internal.citizens.createFromClaim`, which would
  // make this module's type depend on itself through the generated api.
  createUser: makeFunctionReference("citizens:createFromClaim") as unknown as FunctionReference<
    "mutation",
    "internal",
    { method: { name: "claimCode"; profile: { name: string } } },
    Id<"citizens">
  >,
});

/** Redeem a claim code and sign this browser in. The code travels in the body, never a URL. */
export const claim = authMutation({
  args: { code: v.string() },
  returns: vClaimResult,
  handler: async (ctx, { code }) => {
    const hash = code.length <= 100 ? await hashCode(code) : null;
    const state = hash === null ? "unknown" : await ctx.runQuery(components.authClaim.codes.status, { hash });
    if (state === "used") return { status: "error" as const, userError: { error: "CODE_USED" as const } };
    if (state !== "open" || hash === null) return { status: "error" as const, userError: { error: "INVALID_CODE" as const } };

    const name = LAW.civil.citizenship.foundingCitizenName;
    // `authMutation` hands over an untyped ctx; read through the app's typed one.
    const db = (ctx as unknown as MutationCtx).db;
    const founder = await db
      .query("citizens")
      .withIndex("by_name", (q) => q.eq("name", name))
      .unique();
    const tokens = founder
      ? await ctx.convexAuth.completeSignIn({ userId: founder._id, profile: { name }, authenticatedBy: components.authClaim })
      : await ctx.convexAuth.completeSignUp({ profile: { name }, authenticatedBy: components.authClaim });
    await ctx.runMutation(components.authClaim.codes.redeem, { hash, userId: tokens.userId });
    return { status: "complete" as const, tokens };
  },
});

/**
 * A Convex function cannot see who is calling, and the law keeps no record of
 * visitors, so wrong codes are not counted: a shared count would let anyone
 * shut everyone out by typing nonsense. A code carries about 100 bits, far past
 * guessing. Name refusals are counted per invite, which only someone holding a
 * real code can reach.
 */
const NAME_TRIES_PER_INVITE_PER_HOUR = 30;

type CodeError = "INVALID_CODE" | "CODE_USED" | "CODE_EXPIRED" | "CODE_CANCELLED" | "SLOW_DOWN";
type NameError = "BAD_NAME" | "NAME_RESERVED" | "NAME_TAKEN";

const vCodeError = v.union(
  v.literal("INVALID_CODE"),
  v.literal("CODE_USED"),
  v.literal("CODE_EXPIRED"),
  v.literal("CODE_CANCELLED"),
  v.literal("SLOW_DOWN"),
);

/** The invite a code opens, or why it opens none. */
async function findInvite(ctx: MutationCtx, code: string): Promise<{ invite: Doc<"invites"> } | { error: CodeError }> {
  const hash = await inviteHash(code);
  const row = hash === null ? null : await ctx.db.query("invites").withIndex("by_hash", (q) => q.eq("hash", hash)).unique();
  if (row === null) return { error: "INVALID_CODE" };
  const state = inviteState(row, Date.now());
  if (state === "used") return { error: "CODE_USED" };
  if (state === "cancelled") return { error: "CODE_CANCELLED" };
  if (state === "expired") return { error: "CODE_EXPIRED" };
  return { invite: row };
}

/**
 * What a typed code is, so the page knows whether to ask for a name: the
 * sovereign's claim code, an open invite, or why it opens nothing.
 */
export const identify = mutation({
  args: { code: v.string() },
  returns: v.union(v.literal("claim"), v.literal("invite"), vCodeError),
  handler: async (ctx, { code }) => {
    const claimHash = code.length <= 100 ? await hashCode(code) : null;
    const claimState = claimHash === null ? "unknown" : await ctx.runQuery(components.authClaim.codes.status, { hash: claimHash });
    if (claimState === "open") return "claim" as const;
    if (claimState === "used") return "CODE_USED" as const;
    const found = await findInvite(ctx, code);
    if ("invite" in found) return "invite" as const;
    return found.error;
  },
});

const vInviteResult = v.union(
  v.object({ status: v.literal("complete"), tokens: vTokens }),
  v.object({
    status: v.literal("error"),
    userError: v.object({ error: v.union(vCodeError, v.literal("BAD_NAME"), v.literal("NAME_RESERVED"), v.literal("NAME_TAKEN")) }),
  }),
);

const { authMutation: inviteMutation } = (auth as unknown as AuthCoreWithMethods<"citizens">).bindMethod({
  name: "inviteCode",
  createUser: makeFunctionReference("citizens:createFromInvite") as unknown as FunctionReference<
    "mutation",
    "internal",
    { method: { name: "inviteCode"; profile: { name: string; invite: Id<"invites"> } } },
    Id<"citizens">
  >,
});

/**
 * Redeem an invite code with a name, found a new citizen and sign this browser
 * in as them, all in one transaction. The code travels in the body, never a URL.
 */
export const redeemInvite = inviteMutation({
  args: { code: v.string(), name: v.string() },
  returns: vInviteResult,
  handler: async (ctx, { code, name: typed }) => {
    const fail = (error: CodeError | NameError) => ({ status: "error" as const, userError: { error } });
    const db = ctx as unknown as MutationCtx;
    const found = await findInvite(db, code);
    if ("error" in found) return fail(found.error);
    const invite = found.invite;
    const hour = 3_600_000;
    if ((await usedSince(db, invite._id, "code", Date.now() - hour, NAME_TRIES_PER_INVITE_PER_HOUR)).length >= NAME_TRIES_PER_INVITE_PER_HOUR) {
      return fail("SLOW_DOWN");
    }
    const name = typed.trim();
    const problem = name.length > 64 ? ({ code: "BAD_NAME" } as const) : nameProblem(name);
    const taken =
      problem === null &&
      (name === LAW.civil.citizenship.foundingCitizenName ||
        (await db.db.query("citizens").withIndex("by_name", (q) => q.eq("name", name)).first()) !== null);
    if (problem !== null || taken) {
      await record(db, invite._id, "code", 1, hour);
      return fail(problem ? problem.code : name === LAW.civil.citizenship.foundingCitizenName ? "NAME_RESERVED" : "NAME_TAKEN");
    }
    const tokens = await ctx.convexAuth.completeSignUp({ profile: { name, invite: invite._id }, authenticatedBy: components.authClaim });
    return { status: "complete" as const, tokens };
  },
});
