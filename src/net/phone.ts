/**
 * Signing in with a phone number (LAWS/civil/citizenship.md, "Signing in"):
 * text a code, type it back for a one-time proof, then spend the proof to sign
 * in, to join, or to set your own number. Numbers, codes and
 * proofs travel in request bodies only, never in a URL, and are kept nowhere
 * in the browser beyond the form that holds them.
 */
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

/** Null for a visitor. */
export type MyPhone = FunctionReturnType<typeof api.phone.mine>;
export type PhonePurpose = "signIn" | "join" | "change";
/** Why a phone step did not go through: a refusal code from the server, or NO_SERVER. */
export type PhoneError = string;

/** The refusal code a server error carries, or null for anything else. */
function refusal(e: unknown): string | null {
  if (e instanceof ConvexError) {
    const code = (e.data as { code?: unknown } | null)?.code;
    if (typeof code === "string") return code;
  }
  return null;
}

/** Whether this copy of Holo can text codes. False when there is no server. */
export function watchTextsOn(callback: (on: boolean) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(false);
    return () => {};
  }
  return conn.client.onUpdate(api.phone.available, {}, callback);
}

/** Whether your number is set, and since when. Null for a visitor. */
export function watchMyPhone(callback: (phone: MyPhone) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.phone.mine, {}, callback);
}

/** Ask for a code to be texted. "ok" whether or not a text went out (a sign-in texts only a citizen's number). */
export async function textCode(number: string, purpose: PhonePurpose, invite?: string): Promise<"ok" | PhoneError> {
  const conn = connect();
  if (!conn) return "NO_SERVER";
  await conn.ready;
  const result = await conn.client.action(api.phone.start, { number, purpose, ...(invite === undefined ? {} : { invite }) });
  return result.status === "sent" ? "ok" : result.error;
}

/** Type back a texted code. A right one gives a one-time proof that this browser holds the number. */
export async function checkCode(number: string, code: string): Promise<{ proof: string } | { error: PhoneError }> {
  const conn = connect();
  if (!conn) return { error: "NO_SERVER" };
  await conn.ready;
  const result = await conn.client.action(api.phone.finish, { number, code });
  return result.status === "proven" ? { proof: result.proof } : { error: result.error };
}

/** Check the fragment in a request body. Only the completed join can spend it. */
export async function checkJoinLink(joinCode: string): Promise<boolean> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  return await conn.client.mutation(api.claim.joinLink, { joinCode });
}

/** Spend a proof to join under a new name or to sign in again. */
async function spendProof(proof: string, joining?: { name: string; joinCode?: string }) {
  const conn = connect();
  if (!conn) return "NO_SERVER";
  await conn.ready;
  const result = joining ? await conn.client.mutation(api.claim.join, { ...joining, proof }) : await conn.client.mutation(api.claim.signInWithPhone, { proof });
  if (result.status === "error") return result.userError.error;
  await conn.auth.setSession(result.tokens);
  // Hand the new session to the live connection, so "who am I" updates without a reload.
  conn.client.setAuth(conn.auth.fetchAccessToken);
  if (joining?.joinCode !== undefined && "linked" in result) return result.linked ? "linked" : "expired";
  return "ok";
}

export function joinWithPhone(name: string, proof: string, joinCode?: string) {
  return spendProof(proof, { name, joinCode });
}

export function signInWithPhone(proof: string) {
  return spendProof(proof);
}

/** Spend a proof to set or replace your own number. */
export async function setMyPhone(proof: string): Promise<"ok" | PhoneError> {
  const conn = connect();
  if (!conn) return "NO_SERVER";
  try {
    const result = await conn.client.mutation(api.phone.setPhone, { proof });
    return result.status === "saved" ? "ok" : result.error;
  } catch (e) {
    return refusal(e) ?? "FAILED";
  }
}
