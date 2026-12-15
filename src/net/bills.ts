/**
 * Bills and acts (LAWS/civil/bills.md), as anyone reads them: a petition's
 * bills with their reviews, and each act as it is proclaimed while the page is
 * open. Every string here came from GitHub or the steward and is shown as
 * plain text.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

export type PetitionBills = NonNullable<FunctionReturnType<typeof api.bills.forPetition>>;
export type Bill = PetitionBills["bills"][number];
export type BillReview = Bill["reviews"][number];

/** A petition's bills, oldest first; null when there is no such petition. */
export function watchBills(number: number, callback: (bills: PetitionBills | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.bills.forPetition, { number }, callback);
}

/** An act as its proclamation names it. `id` is its `act.enacted` event. */
export interface Proclamation {
  id: string;
  act: number;
  petition: number;
  sha: string;
  description: string;
}

/** The acts among a page of public events, as proclamations, for the commit `sha`. Events taken down carry no payload and are left out. */
export function proclamationsIn(events: readonly { id: string; kind: string; payload: unknown }[], sha: string): Proclamation[] {
  const out: Proclamation[] = [];
  for (const e of events) {
    if (e.kind !== "act.enacted" || e.payload === null || typeof e.payload !== "object") continue;
    const p = e.payload as { act?: unknown; number?: unknown; sha?: unknown; description?: unknown };
    if (p.sha !== sha || typeof p.act !== "number" || typeof p.number !== "number" || typeof p.description !== "string") continue;
    out.push({ id: e.id, act: p.act, petition: p.number, sha: p.sha, description: p.description });
  }
  return out;
}

/**
 * Calls back with each act proclaimed after this was called, once per change
 * of the commit in force. It watches only which commit is in force (a few
 * bytes), and reads the newest public events once when that changes, so no
 * client keeps a large review in its subscription. A deploy that proclaimed
 * nothing calls back with nothing.
 */
export function watchProclamations(callback: (acts: Proclamation[]) => void): () => void {
  const conn = connect();
  if (!conn) return () => {};
  let known: string | null | undefined;
  let stopped = false;
  const stop = conn.client.onUpdate(api.acts.reviewGate, {}, (gate) => {
    const sha = gate.inForceSha;
    const first = known === undefined;
    const changed = sha !== known;
    known = sha;
    // Acts proclaimed before the page opened raise nothing.
    if (first || !changed || sha === null) return;
    void conn.client
      .query(api.log.page, { reality: "main", paginationOpts: { numItems: 10, cursor: null } })
      .then((page) => {
        if (!stopped) callback(proclamationsIn(page.page, sha));
      })
      .catch(() => {
        /* the notice is a courtesy: the docket still shows the act */
      });
  });
  return () => {
    stopped = true;
    stop();
  };
}
