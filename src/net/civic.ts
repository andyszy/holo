/**
 * What the interface reads and writes beyond the scene itself: #general, the
 * population, the public books, agent keys and a citizen's own
 * sites. Each `watch*` calls back on every change and returns an unsubscribe
 * function; with no server configured it calls back once with an empty value.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { connect } from "./connection";

export type Channel = "general";
export type ChatPost = FunctionReturnType<typeof api.chat.list>[number];
export type Books = FunctionReturnType<typeof api.payments.books>;
export type AgentKey = FunctionReturnType<typeof api.agents.list>[number];

/** A channel's posts, oldest first. Anyone may read them. */
export function watchChat(channel: Channel, callback: (posts: ChatPost[]) => void, focus?: ChatPost["id"]): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.chat.list, { channel, focus }, callback);
}

export type MentionInbox = FunctionReturnType<typeof api.chat.mentions>;

export function watchMentions(callback: (inbox: MentionInbox) => void, onError: (error: Error) => void) {
  const conn = connect();
  if (!conn) {
    onError(new Error("This copy of Holo isn't connected to a server."));
    return () => {};
  }
  return conn.client.onUpdate(api.chat.mentions, {}, callback, onError);
}

export async function readMention(event: ChatPost["id"]) {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.chat.readMention, { event });
}

/** Post as the signed-in citizen. A refusal rejects with the server's plain words in `data.message`. */
export async function postChat(channel: Channel, text: string): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.chat.post, { channel, text });
}

/** How many citizens there are. Null until the server answers, or with no server. */
export function watchPopulation(callback: (population: number | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.citizens.population, {}, callback);
}

/** The treasury and the reserve, public because the money is. */
export function watchBooks(callback: (books: Books | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.payments.books, {}, callback);
}

/** The signed-in citizen's agent keys, without their secrets. Empty for a visitor. */
export function watchKeys(callback: (keys: AgentKey[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.agents.list, {}, callback);
}

/** Make a key for an agent. The key itself comes back once, here, and never again. */
export async function mintKey(name: string): Promise<{ id: string; key: string }> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  return await conn.client.mutation(api.agents.mint, { name });
}

export async function revokeKey(id: string): Promise<void> {
  const conn = connect();
  if (!conn) return;
  await conn.client.mutation(api.agents.revoke, { id: id as Id<"agentKeys"> });
}

/** Stop a build of the signed-in citizen's and give its site back. */
export async function releaseSite(id: string): Promise<void> {
  const conn = connect();
  if (!conn) return;
  await conn.client.mutation(api.sites.releaseMine, { id: id as Id<"sites"> });
}
