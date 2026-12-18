import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

export type RepairPage = FunctionReturnType<typeof api.repairs.notices>;
export type RepairNotice = RepairPage["page"][number];

export function watchRepairs(mine: boolean, cursor: string | null, callback: (page: RepairPage) => void, onError: (error: Error) => void) {
  const conn = connect();
  if (!conn) {
    onError(new Error("This copy of Holo isn't connected to a server."));
    return () => {};
  }
  return conn.client.onUpdate(api.repairs.notices, { mine, paginationOpts: { cursor, numItems: 10 } }, callback, onError);
}

export async function contestRepair(action: "object" | "appeal", reference: string, text: string): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.repairs.contest, { action, reference, text });
}
