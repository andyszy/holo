/**
 * What the interface reads and writes beyond the scene itself: #general, the
 * population, the public books, the waitlist, agent keys and a citizen's own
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
/** "ok" also when the address was already on the list. */
export type WaitlistResult = "ok" | "BAD_EMAIL" | "FULL" | "SLOW_DOWN" | "NO_SERVER";

/** A channel's posts, oldest first. Anyone may read them. */
export function watchChat(channel: Channel, callback: (posts: ChatPost[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  return conn.client.onUpdate(api.chat.list, { channel }, callback);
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

/**
 * Leave an email address on the waitlist (LAWS/civil/citizenship.md). A visitor
 * can call no mutation, so this goes through the public HTTP route, as a
 * visitor's sand key does.
 */
export async function joinWaitlist(email: string): Promise<WaitlistResult> {
  if (!connect()) return "NO_SERVER";
  try {
    const res = await fetch("/api/v1/waitlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) });
    if (res.ok) return "ok";
    const code = ((await res.json()) as { error?: { code?: string } }).error?.code;
    return code === "BAD_EMAIL" || code === "FULL" || code === "SLOW_DOWN" ? code : "NO_SERVER";
  } catch {
    return "NO_SERVER";
  }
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
