/**
 * The steward (LAWS/civil/steward.md): whether it is in office, and a
 * citizen's own private conversation with it. The server reads only the
 * signed-in citizen's conversation; there is no way to ask for anyone else's.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { connect } from "./connection";

export type Conversation = NonNullable<FunctionReturnType<typeof api.conversations.mine>>;
export type ConversationTurn = Conversation["turns"][number];
export type EarlierConversation = NonNullable<FunctionReturnType<typeof api.conversations.earlier>>;

/** Whether the steward is in office on this server. False with no server. */
export function watchOffice(callback: (inOffice: boolean) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(false);
    return () => {};
  }
  return conn.client.onUpdate(api.office.status, {}, (s) => callback(s.inOffice));
}

/** The signed-in citizen's conversation with the steward; null for a visitor or with no server. */
export function watchConversation(callback: (conversation: Conversation | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.conversations.mine, {}, callback);
}

/** One of the signed-in citizen's earlier conversations. */
export function watchEarlierConversation(id: string, callback: (conversation: EarlierConversation | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.conversations.earlier, { id: id as Id<"conversations"> }, callback);
}

/** Send the steward a message. Resolves once the answer is stored; a refusal rejects with the server's words in `data.message`. */
export async function sendToSteward(text: string): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.action(api.conversations.send, { text });
}

/** Start a new conversation; the current one stays readable to its citizen. */
export async function startNewConversation(): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.conversations.startNew, {});
}
