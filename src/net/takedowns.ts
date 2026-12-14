/**
 * Taking content down and putting it back (charter, article 1.3), and the
 * builds in the record. Anyone reads; only the sovereign's session may take
 * something down or put it back, and the server refuses everyone else.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

export type RecordBuild = FunctionReturnType<typeof api.takedowns.builds>[number];
/** What a takedown notice says: why, when, and who ("sovereign" or "steward"). */
export type Notice = { reason: string; at: number; by: string };

/** The newest builds in the record, newest first. */
export function watchRecord(callback: (builds: RecordBuild[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.takedowns.builds, {}, callback);
}

/** Take down what `target` names (an event, object or post id). A refusal rejects with the server's words in `data.message`. */
export async function takeDown(target: string, reason: string): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.takedowns.takeDown, { target, reason });
}

/** Put back what a takedown took down; `target` names the thing or its takedown. */
export async function putBack(target: string, reason: string): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.takedowns.putBack, { target, reason });
}
