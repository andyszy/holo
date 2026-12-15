/**
 * Invite codes (LAWS/civil/citizenship.md): a citizen's own invites, the
 * public list of citizens with who invited them, and the visitor's side of
 * the one code box at /claim, which takes a founder's claim code or an invite.
 * Codes travel in request bodies only, never in a URL.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { go } from "./account";
import { connect } from "./connection";

/** Null for a visitor. */
export type Invites = FunctionReturnType<typeof api.invites.mine>;
export type Invite = NonNullable<Invites>["invites"][number];
export type Citizen = FunctionReturnType<typeof api.citizens.list>[number];
/** The gift the signed-in citizen arrived with, or null. */
export type MyGift = FunctionReturnType<typeof api.invites.myGift>;
/** What a typed code is: the sovereign's claim code, an open invite, or why it opens nothing. */
export type CodeKind = FunctionReturnType<typeof api.claim.identify> | "NO_SERVER";
type RedeemResult = FunctionReturnType<typeof api.claim.redeemInvite>;
export type RedeemError = Extract<RedeemResult, { status: "error" }>["userError"]["error"] | "NO_SERVER";

const NO_SERVER = "This copy of Holo isn't connected to a server.";

export function watchInvites(callback: (invites: Invites) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.invites.mine, {}, callback);
}

/**
 * Make an invite code good for `uses` people. The code comes back once, here,
 * and never again. Only the sovereign may name the gift for each person (`giftUsd`).
 */
export async function makeInvite(uses = 1, giftUsd?: number): Promise<{ id: string; code: string; expiresAt: number }> {
  const conn = connect();
  if (!conn) throw new Error(NO_SERVER);
  await conn.ready;
  return await conn.client.mutation(api.invites.make, giftUsd === undefined ? { uses } : { uses, giftUsd });
}

/**
 * Sends the browser to Stripe to pay for the gifts an invitation for `uses`
 * people will carry. The code is made after Stripe confirms the payment.
 */
export async function startInviteCheckout(uses: number): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error(NO_SERVER);
  await conn.ready;
  await go((origin) => conn.client.action(api.payments.startInviteCheckout, { uses, origin }));
}

/** Makes and shows, once, the code for an invitation whose gifts were paid for. */
export async function revealInvite(payment: string): Promise<{ id: string; code: string; expiresAt: number }> {
  const conn = connect();
  if (!conn) throw new Error(NO_SERVER);
  await conn.ready;
  return await conn.client.mutation(api.invites.reveal, { payment: payment as Id<"invitePayments"> });
}

export function watchMyGift(callback: (gift: MyGift) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.invites.myGift, {}, callback);
}

export async function cancelInvite(id: string): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error(NO_SERVER);
  await conn.client.mutation(api.invites.cancel, { id: id as Id<"invites"> });
}

/** Every citizen, oldest first, with who invited them. Anyone may read it. */
export function watchCitizens(callback: (citizens: Citizen[] | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.citizens.list, {}, callback);
}

export async function identifyCode(code: string): Promise<CodeKind> {
  const conn = connect();
  if (!conn) return "NO_SERVER";
  await conn.ready;
  return await conn.client.mutation(api.claim.identify, { code });
}

/**
 * Redeem an invite with a chosen name, and keep the new citizen's session in
 * this browser. `proof` comes from checking a texted code; it is needed when
 * this copy of Holo can text.
 */
export async function redeemInvite(code: string, name: string, proof?: string): Promise<"ok" | RedeemError> {
  const conn = connect();
  if (!conn) return "NO_SERVER";
  await conn.ready;
  const result = await conn.client.mutation(api.claim.redeemInvite, { code, name, ...(proof === undefined ? {} : { proof }) });
  if (result.status === "error") return result.userError.error;
  await conn.auth.setSession(result.tokens);
  // Hand the new session to the live connection, so "who am I" updates without a reload.
  conn.client.setAuth(conn.auth.fetchAccessToken);
  return "ok";
}
