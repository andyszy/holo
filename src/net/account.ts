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
/** Null for visitors and when payments are not open. */
export type Transactions = FunctionReturnType<typeof api.billing.transactions>;
export type TransactionRow = NonNullable<Transactions>["rows"][number];
export type PaymentMethod = FunctionReturnType<typeof api.billing.paymentMethod>;
/** The citizen's own plans waiting for balance, and what would let them run. Null for visitors. */
export type WaitingChecks = FunctionReturnType<typeof api.checks.mine>;

export function watchWaitingChecks(callback: (waiting: WaitingChecks) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.checks.mine, {}, callback);
}

export function watchAccount(callback: (account: Account) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.payments.account, {}, callback);
}

/** The newest `limit` of the citizen's own transactions, and whether there are more. */
export function watchTransactions(limit: number, callback: (rows: Transactions) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.billing.transactions, { limit }, callback);
}

/** The card that pays the citizen's dues, read from Stripe now: brand, last four and expiry only. */
export async function readPaymentMethod(): Promise<PaymentMethod> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  return await conn.client.action(api.billing.paymentMethod, {});
}

export async function go(start: (origin: string) => Promise<{ url: string }>, page = /^https:\/\/checkout\.stripe\.com\//): Promise<void> {
  const { url } = await start(window.location.origin);
  if (!page.test(url)) throw new Error("Unexpected payment page.");
  window.location.assign(url);
}

/** Sends the browser to Stripe's customer portal to change the card that pays dues. It comes back to /account. */
export async function startCardPortal(): Promise<void> {
  const conn = connect();
  if (!conn) throw new Error("This copy of Holo isn't connected to a server.");
  await conn.ready;
  await go((origin) => conn.client.action(api.billing.startCardPortal, { origin }), /^https:\/\/billing\.stripe\.com\//);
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
