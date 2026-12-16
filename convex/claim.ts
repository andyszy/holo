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
 * same Convex Auth core. `join` founds a citizen with a proven phone number
 * and no invite.
 *
 * A citizen signs in again with their phone number (convex/phone.ts) through a
 * separate method, `signInWithPhone`. One who has lost their number asks the
 * sovereign, who mints a recovery code with `claim:mintFor`: a claim code bound
 * to that citizen, typed into the same box, that signs in as them once.
 */
import { v } from "convex/values";

import { type FunctionReference, makeFunctionReference } from "convex/server";

import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, mutation, type QueryCtx } from "./_generated/server";
// The API for custom sign-in methods is marked @internal in Convex Auth 2.1 and
// left out of its public types, so take the types from the package's own
// internal build. The built-in methods use the same `bindMethod` at run time.
import type { AuthCore as AuthCoreWithMethods } from "../node_modules/@convex-dev/auth/dist/internal-types/server/setup";
import { auth } from "./auth";
import { refuse } from "./errors";
import { appendEvent } from "./log";
import { inviteState, inviteUses, nameProblem, openJoinMode } from "./kinds";
import { LAW } from "./law";
import { record, usedSince } from "./limits";
import { phoneHolder, proofRow, recordPhone } from "./phone";
import { joinFromBeach, visitorForJoin } from "./sand";
import { keyedHash } from "./secrets";
import { textsOn } from "./texts";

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

async function mintCode(ctx: MutationCtx, citizen: Doc<"citizens"> | null): Promise<string> {
  const code = newCode();
  const hash = await hashCode(code);
  if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
  await ctx.runMutation(components.authClaim.codes.record, citizen ? { hash, forUser: citizen._id } : { hash });
  await appendEvent(ctx, {
    reality: "main",
    author: { kind: "system", name: "sovereign" },
    kind: "claim.minted",
    payload: citizen ? { citizen: citizen._id, name: citizen.name } : {},
    visibility: "private",
  });
  return code;
}

/** Mint a new one-time claim code. Internal: only someone with deploy access can run it. */
export const mint = internalMutation({
  args: {},
  returns: v.object({ code: v.string() }),
  handler: async (ctx) => ({ code: await mintCode(ctx, null) }),
});

/**
 * Mint a one-time recovery code for a citizen who lost their number
 * (`npx convex run claim:mintFor '{"name":"bea"}'`). Typed at /claim, it signs
 * in as that citizen, once. Minting another for the same citizen revokes the
 * last one still open. Deploy access only; the code is printed once and kept
 * nowhere but its hash.
 */
export const mintFor = internalMutation({
  args: { name: v.string() },
  returns: v.object({ code: v.string() }),
  handler: async (ctx, { name }) => {
    const citizen = await ctx.db
      .query("citizens")
      .withIndex("by_name", (q) => q.eq("name", name.trim()))
      .unique();
    if (!citizen) refuse("NO_SUCH_CITIZEN", `No citizen is named "${name}".`);
    return { code: await mintCode(ctx, citizen) };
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
    const { state, forUser } = hash === null ? { state: "unknown", forUser: null } : await ctx.runQuery(components.authClaim.codes.lookup, { hash });
    if (state === "used") return { status: "error" as const, userError: { error: "CODE_USED" as const } };
    if (state !== "open" || hash === null) return { status: "error" as const, userError: { error: "INVALID_CODE" as const } };
    // `authMutation` hands over an untyped ctx; read through the app's typed one.
    const db = (ctx as unknown as MutationCtx).db;

    if (forUser !== null) {
      // A recovery code: it signs in as the citizen it was minted for, and makes no one.
      const id = db.normalizeId("citizens", forUser);
      const citizen = id ? await db.get("citizens", id) : null;
      if (!citizen) return { status: "error" as const, userError: { error: "INVALID_CODE" as const } };
      const tokens = await ctx.convexAuth.completeSignIn({ userId: citizen._id, profile: { name: citizen.name }, authenticatedBy: components.authClaim });
      await ctx.runMutation(components.authClaim.codes.redeem, { hash, userId: tokens.userId });
      return { status: "complete" as const, tokens };
    }

    const name = LAW.civil.citizenship.foundingCitizenName;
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
 * real code can reach: this many an hour for each person the code was made
 * good for, so friends sharing one code do not run into each other.
 */
const NAME_TRIES_PER_USE_PER_HOUR = 30;

type CodeError = "INVALID_CODE" | "CODE_USED" | "CODE_EXPIRED" | "CODE_CANCELLED" | "SLOW_DOWN";
type NameError = "BAD_NAME" | "NAME_RESERVED" | "NAME_TAKEN";

/** Count refused names against the invite or the proven number, never against other people joining. */
async function tryName(ctx: MutationCtx, holder: string, name: string, uses = 1): Promise<NameError | "SLOW_DOWN" | null> {
  const hour = 3_600_000;
  const tries = NAME_TRIES_PER_USE_PER_HOUR * uses;
  if ((await usedSince(ctx, holder, "code", Date.now() - hour, tries)).length >= tries) return "SLOW_DOWN";
  let error: NameError | null = name.length > 64 ? "BAD_NAME" : nameProblem(name)?.code ?? null;
  if (!error && name === LAW.civil.citizenship.foundingCitizenName) error = "NAME_RESERVED";
  if (!error && (await ctx.db.query("citizens").withIndex("by_name", (q) => q.eq("name", name)).first())) error = "NAME_TAKEN";
  if (error) await record(ctx, holder, "code", 1, hour);
  return error;
}

const vCodeError = v.union(
  v.literal("INVALID_CODE"),
  v.literal("CODE_USED"),
  v.literal("CODE_EXPIRED"),
  v.literal("CODE_CANCELLED"),
  v.literal("SLOW_DOWN"),
);

/** The invite a code opens, or why it opens none. */
export async function findInvite(ctx: QueryCtx, code: string): Promise<{ invite: Doc<"invites"> } | { error: CodeError }> {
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

const vJoinError = v.union(v.literal("BAD_NAME"), v.literal("NAME_RESERVED"), v.literal("NAME_TAKEN"), v.literal("PHONE_UNPROVEN"), v.literal("NUMBER_TAKEN"));

const vInviteResult = v.union(
  v.object({ status: v.literal("complete"), tokens: vTokens }),
  v.object({
    status: v.literal("error"),
    userError: v.object({
      error: v.union(vCodeError, vJoinError),
    }),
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
 * in as them, all in one transaction. When this copy of Holo can text, joining
 * also needs a proof from `phone:finish`, and the new citizen's number is
 * recorded in the same transaction as their founding. The code and proof
 * travel in the body, never a URL.
 */
export const redeemInvite = inviteMutation({
  args: { code: v.string(), name: v.string(), proof: v.optional(v.string()) },
  returns: vInviteResult,
  handler: async (ctx, { code, name: typed, proof }) => {
    const fail = (error: CodeError | NameError | "PHONE_UNPROVEN" | "NUMBER_TAKEN") => ({ status: "error" as const, userError: { error } });
    const db = ctx as unknown as MutationCtx;
    const found = await findInvite(db, code);
    if ("error" in found) return fail(found.error);
    const invite = found.invite;
    const name = typed.trim();
    const problem = await tryName(db, invite._id, name, inviteUses(invite));
    if (problem) return fail(problem);
    const proven = proof === undefined ? null : await proofRow(db, proof);
    if (proven === null && (proof !== undefined || textsOn())) return fail("PHONE_UNPROVEN");
    if (proven && (await phoneHolder(db, proven.phone))) return fail("NUMBER_TAKEN");
    const tokens = await ctx.convexAuth.completeSignUp({ profile: { name, invite: invite._id }, authenticatedBy: components.authClaim });
    // The number is recorded right after the founding, in the same transaction.
    if (proven) await recordPhone(db, tokens.userId as Id<"citizens">, proven);
    return { status: "complete" as const, tokens };
  },
});

const { authMutation: joinMutation } = (auth as unknown as AuthCoreWithMethods<"citizens">).bindMethod({
  name: "openJoin",
  createUser: makeFunctionReference("citizens:createFromPhone") as unknown as FunctionReference<
    "mutation",
    "internal",
    { method: { name: "openJoin"; profile: { name: string } } },
    Id<"citizens">
  >,
});

/** Check a link before asking for a number. The join itself checks it again before spending it. */
export const joinLink = mutation({
  args: { joinCode: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { joinCode }) => (await visitorForJoin(ctx, joinCode)) !== null,
});

/** Join without an invite. A refused name leaves the proof good for another try. */
export const join = joinMutation({
  args: { name: v.string(), proof: v.string(), joinCode: v.optional(v.string()) },
  returns: v.union(
    v.object({ status: v.literal("complete"), tokens: vTokens, linked: v.boolean() }),
    v.object({
      status: v.literal("error"),
      userError: v.object({ error: v.union(vJoinError, v.literal("SLOW_DOWN"), v.literal("CLOSED"), v.literal("NO_TEXTS")) }),
    }),
  ),
  handler: async (ctx, { name: typed, proof, joinCode }) => {
    const fail = (error: NameError | "SLOW_DOWN" | "CLOSED" | "NO_TEXTS" | "PHONE_UNPROVEN" | "NUMBER_TAKEN") => ({ status: "error" as const, userError: { error } });
    if (openJoinMode() === null) return fail("CLOSED");
    if (!textsOn()) return fail("NO_TEXTS");
    const db = ctx as unknown as MutationCtx;
    const proven = await proofRow(db, proof);
    if (!proven) return fail("PHONE_UNPROVEN");
    if (await phoneHolder(db, proven.phone)) return fail("NUMBER_TAKEN");
    const name = typed.trim();
    const problem = await tryName(db, proven.phone, name);
    if (problem) return fail(problem);
    const tokens = await ctx.convexAuth.completeSignUp({ profile: { name }, authenticatedBy: components.authClaim });
    const citizen = tokens.userId as Id<"citizens">;
    await recordPhone(db, citizen, proven);
    const linked = joinCode !== undefined && (await joinFromBeach(db, citizen, joinCode));
    return { status: "complete" as const, tokens, linked };
  },
});

const vPhoneResult = v.union(
  v.object({ status: v.literal("complete"), tokens: vTokens }),
  v.object({
    status: v.literal("error"),
    userError: v.object({ error: v.union(v.literal("NO_TEXTS"), v.literal("PHONE_UNPROVEN"), v.literal("UNKNOWN_NUMBER")) }),
  }),
);

const { authMutation: phoneMutation } = (auth as unknown as AuthCoreWithMethods<"citizens">).bindMethod({
  name: "phone",
  // Signing in by phone never makes a citizen; this callback throws if it is ever reached.
  createUser: makeFunctionReference("phone:neverCreate") as unknown as FunctionReference<
    "mutation",
    "internal",
    { method: { name: "phone"; profile: { name: string } } },
    Id<"citizens">
  >,
});

/**
 * Sign this browser in as the citizen whose number a proof from
 * `phone:finish` holds. The proof works once. It never makes a citizen.
 */
export const signInWithPhone = phoneMutation({
  args: { proof: v.string() },
  returns: vPhoneResult,
  handler: async (ctx, { proof }) => {
    const fail = (error: "NO_TEXTS" | "PHONE_UNPROVEN" | "UNKNOWN_NUMBER") => ({ status: "error" as const, userError: { error } });
    if (!textsOn()) return fail("NO_TEXTS");
    const db = ctx as unknown as MutationCtx;
    const proven = await proofRow(db, proof);
    if (proven === null) return fail("PHONE_UNPROVEN");
    const holder = await phoneHolder(db, proven.phone);
    const citizen = holder ? await db.db.get("citizens", holder.citizen) : null;
    if (!citizen) return fail("UNKNOWN_NUMBER");
    await db.db.delete("phoneProofs", proven._id);
    const tokens = await ctx.convexAuth.completeSignIn({ userId: citizen._id, profile: { name: citizen.name }, authenticatedBy: components.authClaim });
    return { status: "complete" as const, tokens };
  },
});
