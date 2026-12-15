/**
 * Agents seen at work and the steward's moon (convex/beings.ts). Both are
 * public and the same for every page. Each `watch*` calls back on every
 * change and returns an unsubscribe function; with no server configured they
 * call back once with nothing.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

export type AgentAtWork = FunctionReturnType<typeof api.beings.atWork>[number];
export type StewardSkyState = FunctionReturnType<typeof api.beings.sky>;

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
    callback({ inOffice: false, budgetSpent: false, ruling: false, lastRuling: null });
    return () => {};
  }
  return conn.client.onUpdate(api.beings.sky, {}, callback);
}
