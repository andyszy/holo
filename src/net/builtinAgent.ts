import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { connect } from "./connection";

export type BuiltinAgentState = FunctionReturnType<typeof api.builtinAgent.state>;

/** `onError` hears a failed subscription, so the page can say so rather than draw nothing. */
export function watchBuiltinAgent(callback: (state: BuiltinAgentState) => void, onError?: (e: Error) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback({ enabled: false });
    return () => {};
  }
  return conn.client.onUpdate(api.builtinAgent.state, {}, callback, onError);
}

async function readyClient() {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  return conn.client;
}

export async function startBuiltinAgent(idea?: string): Promise<void> {
  const client = await readyClient();
  await client.action(api.builtinAgent.start, idea === undefined ? {} : { idea });
}

/** Names the session the page shows, so a stale tab cannot reach a newer one. */
export async function sendToBuiltinAgent(session: Id<"builtinSessions">, text: string): Promise<void> {
  const client = await readyClient();
  await client.action(api.builtinAgent.send, { session, text });
}

export async function closeBuiltinAgent(session: Id<"builtinSessions">): Promise<void> {
  const client = await readyClient();
  await client.action(api.builtinAgent.close, { session });
}
