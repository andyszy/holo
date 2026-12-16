/**
 * Signing in with a phone number (LAWS/civil/citizenship.md, "Signing in").
 *
 * Three steps, because a sign-in method runs as a mutation and a mutation
 * cannot call Twilio:
 * 1. `start` (an action) texts a code to someone joining or to a citizen
 *    signing in or changing their number. For sign-in with a number no
 *    citizen has, it texts nothing and answers
 *    exactly as if it had, so nobody can learn whose number is whose.
 * 2. `finish` (an action) checks the typed code with Twilio and hands back a
 *    one-time proof that this browser holds the number.
 * 3. The proof is spent once, by `claim:signInWithPhone`, `claim:join`, `claim:redeemInvite`
 *    or `setPhone` below.
 *
 * The world keeps only keyedHash("phone", number): never the number, never
 * part of it, and the hash itself only in private events and the `phones`
 * table, which no public query returns.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalMutation, type MutationCtx, type QueryCtx, query } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { findInvite } from "./claim";
import { inviteUses, openJoinMode } from "./kinds";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { LAW } from "./law";
import { appendEvent } from "./log";
import { record, usedSince } from "./limits";
import { keyedHash, randomSecret } from "./secrets";
import { checkCode, normalizeNumber, sendCode, textsOn } from "./texts";

const HOUR = 3_600_000;
/** How long a texted code, a decoy and a proof last. Twilio's codes last 10 minutes. */
const CODE_LIFETIME_MS = 10 * 60_000;
/**
 * Codes one citizen changing their number, or one invite for each person it was
 * made good for, may have texted in an hour, so neither can be used to text
 * many strangers. Only joining has a world-wide limit.
 */
const TEXTS_PER_HOLDER_PER_HOUR = 10;
/**
 * Codes typed against one number in ten minutes. Twilio allows five checks of
 * a code; stopping at five here means a number no citizen has (which gets a
 * decoy instead of a code) answers exactly like a real one.
 */
const CHECKS_PER_NUMBER = 5;

const MESSAGES = {
  NO_TEXTS: "This copy of Holo can't send texts yet.",
  BAD_NUMBER: "That doesn't look like a phone number we can text. Include the country code if it's outside the US.",
  SLOW_DOWN: "Too many codes for that number just now. Wait a while, then try again.",
  TEXT_FAILED: "The text didn't go through. Try again in a minute.",
  WRONG_CODE: "That code isn't right. Check the text and try again.",
  CODE_EXPIRED: "That code has run out. Text yourself a new one.",
  PHONE_UNPROVEN: "That code has run out. Text yourself a new one.",
  NUMBER_TAKEN: "That number already signs in another citizen.",
} as const;

const INVITE_MESSAGES = {
  INVALID_CODE: "That invite code doesn't open anything. Check it and try again.",
  CODE_USED: "That invite has already been used.",
  CODE_EXPIRED: "That invite has run out. Ask the citizen who sent it for a new one.",
  CODE_CANCELLED: "That invite was cancelled. Ask the citizen who sent it for a new one.",
  SLOW_DOWN: "Too many tries just now. Wait a minute, then try again.",
} as const;

function fail(code: keyof typeof MESSAGES): never {
  refuse(code, MESSAGES[code]);
}

export async function phoneHash(e164: string): Promise<string> {
  const hash = await keyedHash("phone", e164);
  if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
  return hash;
}

async function proofHash(proof: string): Promise<string | null> {
  return proof.length <= 100 ? await keyedHash("phone-proof", proof) : null;
}

/** The live proof row for a proof as typed, or null. Does not spend it. */
export async function proofRow(ctx: QueryCtx, proof: string): Promise<Doc<"phoneProofs"> | null> {
  const hash = await proofHash(proof);
  if (hash === null) return null;
  const row = await ctx.db
    .query("phoneProofs")
    .withIndex("by_hash", (q) => q.eq("hash", hash))
    .unique();
  return row && row.expiresAt > Date.now() ? row : null;
}

/** The citizen whose number has this keyed hash, if any. */
export async function phoneHolder(ctx: QueryCtx, hash: string): Promise<Doc<"phones"> | null> {
  return await ctx.db
    .query("phones")
    .withIndex("by_hash", (q) => q.eq("hash", hash))
    .first();
}

/** Spend a proof and record the number as the citizen's, in the caller's transaction. */
export async function recordPhone(ctx: MutationCtx, citizen: Id<"citizens">, proof: Doc<"phoneProofs">): Promise<void> {
  await ctx.db.delete("phoneProofs", proof._id);
  await appendEvent(ctx, {
    reality: "main",
    author: { kind: "citizen", id: citizen },
    kind: "citizen.phone.set",
    payload: { hash: proof.phone },
    visibility: "private",
  });
}

/** When this copy of Holo cannot text, only an invite lets someone join. */
export const available = query({
  args: {},
  returns: v.boolean(),
  handler: async () => textsOn(),
});

/** Whether your own number is set, and since when. Never any part of the number. Null for a visitor. */
export const mine = query({
  args: {},
  returns: v.union(v.null(), v.object({ set: v.boolean(), since: v.union(v.number(), v.null()) })),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (me === null) return null;
    const row = await ctx.db
      .query("phones")
      .withIndex("by_citizen", (q) => q.eq("citizen", me._id))
      .unique();
    return { set: row !== null, since: row?.setAt ?? null };
  },
});

const vPurpose = v.union(v.literal("signIn"), v.literal("join"), v.literal("change"));

const vRefused = v.object({
  status: v.literal("error"),
  error: v.string(),
  message: v.string(),
});

/**
 * A refusal as a result, the way the sign-in methods answer, so a wrong code
 * or a busy number is an answer for the page to show rather than a server error.
 */
async function answer<T>(work: () => Promise<T>): Promise<T | { status: "error"; error: string; message: string }> {
  try {
    return await work();
  } catch (e) {
    const data = e instanceof ConvexError ? (e.data as { code?: unknown; message?: unknown }) : null;
    if (data && typeof data.code === "string") {
      return {
        status: "error" as const,
        error: data.code,
        message: typeof data.message === "string" ? data.message : "",
      };
    }
    throw e;
  }
}

/**
 * Text a code to a number. `signIn` texts only a citizen's number; `join`
 * needs open sign-up or an open invite; `change` needs a signed-in citizen. Answers
 * `sent` whether or not a text went out. The number travels in the body,
 * never a URL.
 */
export const start = action({
  args: {
    number: v.string(),
    purpose: vPurpose,
    invite: v.optional(v.string()),
  },
  returns: v.union(v.object({ status: v.literal("sent") }), vRefused),
  handler: async (ctx, { number, purpose, invite }) =>
    await answer(async () => {
      if (!textsOn()) fail("NO_TEXTS");
      const e164 = normalizeNumber(number);
      if (e164 === null) fail("BAD_NUMBER");
      const phone = await phoneHash(e164);
      const send: boolean = await ctx.runMutation(internal.phone.allowSend, {
        phone,
        purpose,
        invite,
      });
      if (send) {
        const sent = await sendCode(e164);
        if (sent !== "sent") fail(sent);
      }
      return { status: "sent" as const };
    }),
});

/**
 * Count a send against the limits and say whether to text. Refuses before
 * anything is recorded when a limit or the invite says no. The limits are
 * recorded before Twilio is called, so a failed text still counts.
 */
export const allowSend = internalMutation({
  args: {
    phone: v.string(),
    purpose: vPurpose,
    invite: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, { phone, purpose, invite }) => {
    const now = Date.now();
    let holder: string | null = null;
    let perHolder = TEXTS_PER_HOLDER_PER_HOUR;
    if (purpose === "join" && invite !== undefined) {
      const found = await findInvite(ctx, invite);
      if ("error" in found) refuse(found.error, INVITE_MESSAGES[found.error]);
      holder = found.invite._id;
      perHolder = TEXTS_PER_HOLDER_PER_HOUR * inviteUses(found.invite);
    } else if (purpose === "join" && openJoinMode() === null) {
      refuse("CLOSED", "Joining without an invite is paused.");
    } else if (purpose === "change") {
      const me = await currentCitizen(ctx);
      if (me === null) refuse("NOT_A_CITIZEN", "Visitors can look but not change anything. Sign in first.");
      holder = me._id;
    }
    if (holder !== null && (await usedSince(ctx, holder, "text", now - HOUR, perHolder)).length >= perHolder) {
      refuse("SLOW_DOWN", "Too many codes sent just now. Wait a while, then try again.");
    }
    const perNumber = LAW.civil.citizenship.signInCodesPerNumberPerHour;
    if ((await usedSince(ctx, phone, "text", now - HOUR, perNumber)).length >= perNumber) fail("SLOW_DOWN");
    if (purpose === "join") {
      const cap = LAW.civil.citizenship.joinTextsPerHour;
      if ((await usedSince(ctx, "joins", "text", now - HOUR, cap)).length >= cap) {
        refuse("SLOW_DOWN", "Too many people are joining just now. Wait a while, then try again.");
      }
      await record(ctx, "joins", "text", 1, HOUR);
    }
    await record(ctx, phone, "text", 1, HOUR);
    if (holder !== null) await record(ctx, holder, "text", 1, HOUR);

    const send = purpose !== "signIn" || (await phoneHolder(ctx, phone)) !== null;
    const decoys = await ctx.db
      .query("keyUse")
      .withIndex("by_holder_kind_at", (q) => q.eq("holder", phone).eq("kind", "decoy"))
      .take(20);
    for (const d of decoys) await ctx.db.delete("keyUse", d._id);
    // For sign-in with a number no citizen has, a decoy answers checks as a real code would.
    if (!send) await record(ctx, phone, "decoy", 1, CODE_LIFETIME_MS);
    return send;
  },
});

/**
 * Check a texted code. A right one returns a one-time proof that this browser
 * holds the number, good for ten minutes. The code and the number travel in
 * the body, never a URL.
 */
export const finish = action({
  args: { number: v.string(), code: v.string() },
  returns: v.union(v.object({ status: v.literal("proven"), proof: v.string() }), vRefused),
  handler: async (ctx, { number, code }) =>
    await answer(async () => {
      if (!textsOn()) fail("NO_TEXTS");
      const e164 = normalizeNumber(number);
      if (e164 === null) fail("BAD_NUMBER");
      const digits = code.replace(/\s/g, "");
      if (!/^\d{4,10}$/.test(digits)) fail("WRONG_CODE");
      const phone = await phoneHash(e164);
      const next: "check" | "decoy" | "expired" = await ctx.runMutation(internal.phone.allowCheck, { phone });
      if (next === "decoy") fail("WRONG_CODE");
      if (next === "expired") fail("CODE_EXPIRED");
      const outcome = await checkCode(e164, digits);
      if (outcome !== "approved") fail(outcome);
      const proof = randomSecret("holo_pp_");
      const hash = await proofHash(proof);
      if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
      await ctx.runMutation(internal.phone.storeProof, { hash, phone });
      return { status: "proven" as const, proof };
    }),
});

/** Count a typed code against its number's limit, and say whether Twilio has a code to check. */
export const allowCheck = internalMutation({
  args: { phone: v.string() },
  returns: v.union(v.literal("check"), v.literal("decoy"), v.literal("expired")),
  handler: async (ctx, { phone }) => {
    const now = Date.now();
    if ((await usedSince(ctx, phone, "textCheck", now - CODE_LIFETIME_MS, CHECKS_PER_NUMBER)).length >= CHECKS_PER_NUMBER) {
      refuse("SLOW_DOWN", "Too many tries just now. Wait ten minutes, then try again.");
    }
    await record(ctx, phone, "textCheck", 1, CODE_LIFETIME_MS);
    const decoy = await ctx.db
      .query("keyUse")
      .withIndex("by_holder_kind_at", (q) =>
        q
          .eq("holder", phone)
          .eq("kind", "decoy")
          .gt("at", now - CODE_LIFETIME_MS),
      )
      .first();
    if (decoy && decoy.expiresAt > now) return "decoy" as const;
    const sent = await usedSince(ctx, phone, "text", now - CODE_LIFETIME_MS, 1);
    return sent.length === 0 ? ("expired" as const) : ("check" as const);
  },
});

export const storeProof = internalMutation({
  args: { hash: v.string(), phone: v.string() },
  returns: v.null(),
  handler: async (ctx, { hash, phone }) => {
    const expiresAt = Date.now() + CODE_LIFETIME_MS;
    const id = await ctx.db.insert("phoneProofs", { hash, phone, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.phone.dropProof, { id });
    return null;
  },
});

/** A proof runs out unspent. */
export const dropProof = internalMutation({
  args: { id: v.id("phoneProofs") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get("phoneProofs", id)) await ctx.db.delete("phoneProofs", id);
    return null;
  },
});

/** Set or replace your phone number with a proof from `finish`. */
export const setPhone = citizenMutation({
  args: { proof: v.string() },
  returns: v.union(v.object({ status: v.literal("saved") }), vRefused),
  handler: async (ctx, { proof }) => {
    const no = (code: "NO_TEXTS" | "PHONE_UNPROVEN" | "NUMBER_TAKEN") => ({ status: "error" as const, error: code, message: MESSAGES[code] });
    if (!textsOn()) return no("NO_TEXTS");
    const row = await proofRow(ctx, proof);
    if (row === null) return no("PHONE_UNPROVEN");
    const holder = await phoneHolder(ctx, row.phone);
    if (holder && holder.citizen !== ctx.citizen._id) return no("NUMBER_TAKEN");
    if (holder) {
      // Already this citizen's number: spend the proof and record nothing new.
      await ctx.db.delete("phoneProofs", row._id);
    } else {
      await recordPhone(ctx, ctx.citizen._id, row);
    }
    return { status: "saved" as const };
  },
});

/**
 * The phone sign-in method's `createUser` (convex/claim.ts). Convex Auth needs
 * one for every method. Signing in again never makes a citizen.
 */
export const neverCreate = internalMutation({
  args: { method: v.any() },
  returns: v.id("citizens"),
  handler: async (): Promise<Id<"citizens">> => {
    throw new Error("Signing in needs an existing citizen.");
  },
});
