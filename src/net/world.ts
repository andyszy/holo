/**
 * Live views of the world for the scene: the citizen signed in on this
 * browser, the objects, and who else is present. Each `watch*` calls back on
 * every change and returns an unsubscribe function. With no server configured
 * they call back once with an empty value.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";
import { forgetMyKeys } from "./myKey";

export type Me = FunctionReturnType<typeof api.citizens.whoAmI>;
export type WorldObject = FunctionReturnType<typeof api.world.objects>[number];
export type Presence = FunctionReturnType<typeof api.presence.here>[number];
export type Site = FunctionReturnType<typeof api.sites.live>[number];
export type Draft = NonNullable<FunctionReturnType<typeof api.builds.draft>>;
export type ThingRecord = NonNullable<FunctionReturnType<typeof api.world.record>>;

const REALITY = "main" as const;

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

/** Send the signed-in citizen's position. The server checks it against the law; a refusal rejects. */
export async function sendPosition(position: { x: number; y: number; z: number }, heading: number, support?: string): Promise<void> {
  const conn = connect();
  if (!conn) return;
  await conn.client.mutation(api.presence.move, { reality: REALITY, position, heading, ...(support ? { support } : {}) });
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

export async function pilot(id: WorldObject["id"], command: "board" | "fly" | "land" | "exit", stick: import("@/hooks/flight").Stick) {
  const conn = connect();
  if (!conn) throw new Error("Offline");
  const result = await conn.client.mutation(api.presence.move, {reality: REALITY, flight: {id: id as import("../../convex/_generated/dataModel").Id<"objects">, command, stick}});
  if (!("position" in result)) throw new Error("Flight unavailable");
  return result;
}
