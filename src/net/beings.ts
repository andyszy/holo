/**
 * Agents seen at work and the steward's moon (convex/beings.ts). Both are
 * public and the same for every page; `watchMyKeys` is the signed-in
 * citizen's own keys, for their own rows. Each `watch*` calls back on every
 * change and returns an unsubscribe function; with no server configured they
 * call back once with nothing.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

export type AgentAtWork = FunctionReturnType<typeof api.beings.atWork>[number];
export type StewardSkyState = FunctionReturnType<typeof api.beings.sky>;
export type MyKey = FunctionReturnType<typeof api.beings.mine>[number];

export const NO_SKY: StewardSkyState = { inOffice: false, budgetSpent: false, ruling: false, lastRuling: null, desk: null, reviewing: null, spentCents: 0, budgetCents: 0 };

export function watchAgentsAtWork(callback: (rows: AgentAtWork[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.beings.atWork, {}, callback);
}

export function watchStewardSky(callback: (state: StewardSkyState) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(NO_SKY);
    return () => {};
  }
  return conn.client.onUpdate(api.beings.sky, {}, callback);
}

export function watchMyKeys(callback: (keys: MyKey[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.beings.mine, {}, callback);
}
