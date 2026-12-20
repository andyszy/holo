/**
 * A visitor's page sends its private row id. Everyone watching the count gets
 * one number; when enacted, current poses have a separate subscription.
 */
import { ConvexHttpClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW_TEXTS } from "../../convex/law";
import { connect } from "./connection";
import { worldTime } from "./clock";
import { PRESENCE_TIMEOUT_MS } from "@/world/people/rates";
import type { WorldObject } from "./world";

export type Pitch = 0 | 1 | 2 | 3;
export type Bell = Extract<WorldObject, { expiresAt: null }>;

export async function playTidebell(bell: Bell, notes: Pitch[], row?: Id<"visitorsHere">) {
  const conn = connect();
  if (!conn || !bell.tidebell) throw new Error("No live Tidebell.");
  return conn.client.mutation(api.visitors.playTidebell, {
    object: bell.id, revision: bell.updatedBy, notes, row,
  });
}

export type VisitorPose = FunctionReturnType<typeof api.visitors.here>[number];

const VISITOR_VISIBILITY_RULE = "A visitor who has entered the world appears to others under a fresh random anonymous visitor name and avatar, distinct from citizens.";

let reporter: ConvexHttpClient | null = null;

/**
 * Sent over plain HTTP, never on the socket: the socket's client asks "Leave
 * site?" when a page closes with a mutation of its own in flight, and a visitor
 * has nothing to lose. A session's token rides along when there is one, so the
 * server can still refuse to count a citizen.
 */
export async function reportHere(row: Id<"visitorsHere"> | null, publicId?: string): Promise<Id<"visitorsHere"> | null> {
  const conn = connect();
  if (!conn) return null;
  await conn.ready;
  reporter ??= new ConvexHttpClient(conn.url, { logger: false });
  const token = conn.auth.getAccessToken();
  if (token) reporter.setAuth(token);
  else reporter.clearAuth();
  return await reporter.mutation(api.visitors.report, row === null ? (publicId ? { publicId } : {}) : { row });
}

export async function moveVisitor(row: Id<"visitorsHere">, position: { x: number; y: number; z: number }, heading: number): Promise<void> {
  const conn = connect();
  if (!conn) return;
  await conn.client.mutation(api.visitors.move, { row, position, heading });
}

export async function clearVisitor(row: Id<"visitorsHere">): Promise<void> {
  const conn = connect();
  if (!conn) return;
  const http = new ConvexHttpClient(conn.url, {
    logger: false,
    fetch: (input, init) => fetch(input, { ...init, keepalive: true }),
  });
  await http.mutation(api.visitors.clearPosition, { row }, { skipQueue: true });
}

/** Unknown until the docket answers; only a proclaimed act with matching bundled law can activate a visit. */
export function watchVisitorAvatarAct(callback: (active: boolean | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  const law = LAW_TEXTS["natural/presence.md"] ?? "";
  const lawful = law.includes(VISITOR_VISIBILITY_RULE) &&
    !law.includes("A visitor is seen by no one.") &&
    !law.includes("No one can see who they are or where they stand.");
  return conn.client.onUpdate(api.bills.forPetition, { number: 10 }, (docket) => {
    callback(lawful && (docket?.bills.some((bill) => bill.act !== null) ?? false));
  });
}

export function watchVisitorPresence(callback: (rows: VisitorPose[]) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback([]);
    return () => {};
  }
  let since = 0;
  let stop = () => {};
  const refresh = () => {
    const next = Math.floor(worldTime() * 1000 / COUNT_STEP_MS) * COUNT_STEP_MS - PRESENCE_TIMEOUT_MS;
    if (since === next) return;
    since = next;
    stop();
    stop = conn.client.onUpdate(api.visitors.here, { since }, callback);
  };
  refresh();
  const timer = setInterval(refresh, COUNT_STEP_MS);
  return () => {
    clearInterval(timer);
    stop();
  };
}

const COUNT_STEP_MS = 5000;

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
