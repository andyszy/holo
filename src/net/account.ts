/**
 * The signed-in citizen's own money: dues, building balance and recent
 * entries, and the two ways to pay. Payments happen on Stripe's own pages;
 * this only asks the server for the page's address and goes there. Nothing
 * the browser says afterwards credits anything: only Stripe's webhook does.
 */
import type { FunctionReturnType } from "convex/server";

import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

/** Null for visitors. */
export type Account = FunctionReturnType<typeof api.payments.account>;

export function watchAccount(callback: (account: Account) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.payments.account, {}, callback);
}

async function go(start: (origin: string) => Promise<{ url: string }>): Promise<void> {
  const { url } = await start(window.location.origin);
  if (!/^https:\/\/checkout\.stripe\.com\//.test(url)) throw new Error("Unexpected payment page.");
  window.location.assign(url);
}

/** Sends the browser to Stripe to start paying dues. */
export async function startDuesCheckout(): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await go((origin) => conn.client.action(api.payments.startDuesCheckout, { origin }));
}

/** Sends the browser to Stripe to buy one pack of building tokens. */
export async function startTokenCheckout(packUsd: number): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await go((origin) => conn.client.action(api.payments.startTokenCheckout, { packUsd, origin }));
}
