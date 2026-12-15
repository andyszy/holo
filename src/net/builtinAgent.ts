import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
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

export async function sendToBuiltinAgent(text: string): Promise<void> {
  const client = await readyClient();
  await client.action(api.builtinAgent.send, { text });
}

export async function closeBuiltinAgent(): Promise<void> {
  const client = await readyClient();
  await client.action(api.builtinAgent.close, {});
}
