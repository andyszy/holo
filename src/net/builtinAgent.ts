import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { connect } from "./connection";

export type BuiltinAgentState = FunctionReturnType<typeof api.builtinAgent.state>;

export function watchBuiltinAgent(callback: (state: BuiltinAgentState) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback({ enabled: false });
    return () => {};
  }
  return conn.client.onUpdate(api.builtinAgent.state, {}, callback);
}

async function readyClient() {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  return conn.client;
}

export async function startBuiltinAgent(): Promise<void> {
  const client = await readyClient();
  await client.action(api.builtinAgent.start, {});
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
