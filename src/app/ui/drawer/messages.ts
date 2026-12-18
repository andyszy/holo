import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import { connect } from "@/net/connection";

export type Inbox = FunctionReturnType<typeof api.messages.inbox>;
export type Thread = FunctionReturnType<typeof api.messages.thread>;
export type MessageOp = FunctionArgs<typeof api.messages.change>["op"];
export type MessageAlert = FunctionReturnType<typeof api.messages.alert>;

export function watchMessageAlert(account: string, callback: (value: MessageAlert) => void, onError: () => void) {
  const conn = connect();
  if (!conn) {
    onError();
    return () => {};
  }
  return conn.client.onUpdate(api.messages.alert, { account }, callback, onError);
}

export function watchInbox(account: string, callback: (value: Inbox) => void) {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.messages.inbox, { account }, callback, () => callback(null));
}

export function watchThread(account: string, peer: string, callback: (value: Thread) => void) {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.messages.thread, { account, peer }, callback, () => callback(null));
}

export async function changeMessage(account: string, peer: string, op: MessageOp) {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await conn.client.mutation(api.messages.change, { account, peer, op });
}
