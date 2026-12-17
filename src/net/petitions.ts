/**
 * Petitions and the docket (LAWS/civil/petitions.md). Anyone reads; only a
 * citizen's session may file or withdraw, and the server refuses everyone else.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

export type Docket = FunctionReturnType<typeof api.petitions.docket>;
export type DocketPetition = Docket["page"][number];
export type Petition = NonNullable<FunctionReturnType<typeof api.petitions.one>>;
export type PetitionStatus = DocketPetition["status"];

export function watchBillHandoff(cursor: string | null, callback: (page: Docket) => void, onError: (error: Error) => void) {
  const conn = connect();
  if (!conn) {
    onError(new Error("This copy of Holo isn't connected to a server."));
    return () => {};
  }
  return conn.client.onUpdate(api.petitions.docket, { awaitingBill: true, paginationOpts: { numItems: 8, cursor } }, callback, onError);
}

/** The newest `count` petitions, newest first, and whether there are older ones. */
export function watchDocket(count: number, callback: (docket: { petitions: DocketPetition[]; more: boolean }) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback({ petitions: [], more: false });
    return () => {};
  }
  return conn.client.onUpdate(api.petitions.docket, { paginationOpts: { numItems: count, cursor: null } }, (d) => callback({ petitions: d.page, more: !d.isDone }));
}

/** One petition by its number, with its history; null if there is none. */
export function watchPetition(number: number, callback: (petition: Petition | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.petitions.one, { number }, callback);
}

/** File a petition as the signed-in citizen; resolves to its number. A refusal rejects with the server's words in `data.message`. */
export async function filePetition(text: string): Promise<number> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  return (await conn.client.mutation(api.petitions.file, { text })).number;
}

/** Withdraw one of the signed-in citizen's own petitions while it waits. */
export async function withdrawPetition(number: number): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.petitions.withdraw, { number });
}
