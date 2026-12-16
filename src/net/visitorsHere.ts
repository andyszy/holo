/**
 * A visitor's page sends only its row id. Everyone watching the count gets
 * one number, and a page with no server hears null.
 */
import { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { connect } from "./connection";

let reporter: ConvexHttpClient | null = null;

/**
 * Sent over plain HTTP, never on the socket: the socket's client asks "Leave
 * site?" when a page closes with a mutation of its own in flight, and a visitor
 * has nothing to lose. A session's token rides along when there is one, so the
 * server can still refuse to count a citizen.
 */
export async function reportHere(row: Id<"visitorsHere"> | null): Promise<Id<"visitorsHere"> | null> {
  const conn = connect();
  if (!conn) return null;
  await conn.ready;
  reporter ??= new ConvexHttpClient(conn.url, { logger: false });
  const token = conn.auth.getAccessToken();
  if (token) reporter.setAuth(token);
  else reporter.clearAuth();
  return await reporter.mutation(api.visitors.report, row === null ? {} : { row });
}

/** As in leave.ts, start the request while the page is still open so it can finish after the tab closes. */
export async function leaveHere(row: Id<"visitorsHere">): Promise<void> {
  const conn = connect();
  if (!conn) return;
  const http = new ConvexHttpClient(conn.url, {
    logger: false,
    fetch: (input, init) => fetch(input, { ...init, keepalive: true }),
  });
  await http.mutation(api.visitors.leave, { row }, { skipQueue: true });
}

export function watchVisitorsHere(since: number, callback: (n: number | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.visitors.count, { since }, callback);
}
