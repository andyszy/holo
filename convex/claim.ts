/**
 * The claim-code sign-in method. The sovereign mints a one-time code with
 * deploy access (`npx convex run claim:mint`), and typing it at /claim founds
 * the citizen `andy` (or, once he exists, signs a new browser in as him).
 * A code works once. Minting a new code revokes any code still open.
 *
 * Codes are hashed with HMAC-SHA-256 under the deployment's
 * HOLO_CLAIM_SECRET environment variable, so neither the database nor the
 * secret alone can redeem one.
 */
import { v } from "convex/values";

import { type FunctionReference, makeFunctionReference } from "convex/server";

import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
// The API for custom sign-in methods is marked @internal in Convex Auth 2.1 and
// left out of its public types, so take the types from the package's own
// internal build. The built-in methods use the same `bindMethod` at run time.
import type { AuthCore as AuthCoreWithMethods } from "../node_modules/@convex-dev/auth/dist/internal-types/server/setup";
import { auth } from "./auth";
import { appendEvent } from "./log";
import { LAW } from "./law";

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

/** Mint a new one-time claim code. Internal: only someone with deploy access can run it. */
export const mint = internalMutation({
  args: {},
  returns: v.object({ code: v.string() }),
  handler: async (ctx) => {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    const raw = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
    const code = raw.match(/.{4}/g)!.join("-");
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
