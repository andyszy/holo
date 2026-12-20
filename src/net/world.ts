/**
 * Live views of the world for the scene: the citizen signed in on this
 * browser, the objects, and who else is present. Each `watch*` calls back on
 * every change and returns an unsubscribe function. With no server configured
 * they call back once with an empty value.
 */
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";
import { forgetMyKeys } from "./myKey";

export type Me = FunctionReturnType<typeof api.citizens.whoAmI>;
export type WorldObject = FunctionReturnType<typeof api.world.objects>[number];
export type Presence = FunctionReturnType<typeof api.presence.here>[number];
export type Site = FunctionReturnType<typeof api.sites.live>[number];
export type PublicRefusal = FunctionReturnType<typeof api.sites.recentRefusals>[number];
export type Draft = NonNullable<FunctionReturnType<typeof api.builds.draft>>;
export type ThingRecord = NonNullable<FunctionReturnType<typeof api.world.record>>;

const REALITY = "main" as const;

export function watchShare(ref: string, callback: (answer: FunctionReturnType<typeof api.share.find> | "unreachable") => void): () => void {
  const conn = connect();
  if (!conn) {
    callback("unreachable");
    return () => {};
  }
  return conn.client.onUpdate(api.share.find, { ref }, callback, () => callback("unreachable"));
}

export function watchRefusals(callback: (rows: PublicRefusal[]) => void): () => void {
  const conn = connect();
  if (conn) return conn.client.onUpdate(api.sites.recentRefusals, {}, callback);
  callback([]);
  return () => {};
}

export function watchMe(callback: (me: Me) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.citizens.whoAmI, {}, callback);
}

export function watchObjects(callback: (objects: WorldObject[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.world.objects, { reality: REALITY }, callback);
}

/** Citizens present now. Rows older than the law's timeout are dropped by `isPresent`. */
export function watchPresence(callback: (here: Presence[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.presence.here, { reality: REALITY }, callback);
}

type Move = FunctionArgs<typeof api.presence.move>;
type Movement =
  | { position: NonNullable<Move["position"]>; heading: number; support?: string; sample?: number; crossing?: Move["crossing"] }
  | { flight: NonNullable<Move["flight"]> };

/** Only movement crosses this boundary; the connection and reality stay here. */
export function movePresence(input: Movement) {
  const conn = connect();
  if (!conn) return null;
  return conn.client.mutation(api.presence.move, { ...input, reality: REALITY });
}

/** Redeem a claim code and keep the session in this browser. */
export async function claim(code: string): Promise<"ok" | "INVALID_CODE" | "CODE_USED" | "NO_SERVER"> {
  const conn = connect();
  if (!conn) return "NO_SERVER";
  await conn.ready;
  const result = await conn.client.mutation(api.claim.claim, { code });
  if (result.status === "error") return result.userError.error;
  await conn.auth.setSession(result.tokens);
  // Hand the new session to the live connection, so "who am I" updates without a reload.
  conn.client.setAuth(conn.auth.fetchAccessToken);
  return "ok";
}

export async function signOut(): Promise<void> {
  const conn = connect();
  if (!conn) return;
  // The panel's stored agent key goes with the session.
  forgetMyKeys();
  await conn.auth.signOut();
  conn.client.setAuth(conn.auth.fetchAccessToken);
}

/**
 * Live construction sites: scaffolding and a sign ("what, by whom, done about
 * when"). Rows carry `expiresAt`; drop expired ones by the synced clock.
 */
export function watchSites(callback: (sites: Site[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.sites.live, { reality: REALITY }, callback);
}

/**
 * The record behind one thing in the world (an object, a sand build or a
 * build's event), for the inspector. Null when the viewer may not see it or it
 * is gone. Undefined while it loads, and if the server cannot answer.
 */
export function watchThingRecord(id: string, callback: (record: ThingRecord | null | undefined) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(undefined);
    return () => {};
  }
  return conn.client.onUpdate(api.world.record, { id }, callback, () => callback(undefined));
}

/** A checked, uncommitted plan of the signed-in citizen's, for preview pictures. Null if missing, expired or not theirs. */
export function watchDraft(draftId: string, callback: (draft: Draft | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.builds.draft, { id: draftId }, callback);
}
