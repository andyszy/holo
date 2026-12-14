/**
 * Talking to Stripe: plain `fetch` with form-encoded bodies, no SDK.
 *
 * Which Stripe account a deployment talks to comes only from its own
 * STRIPE_SECRET_KEY. Its prefix says whether that is live or sandbox money,
 * and there is no fallback from one to the other: with no key, or a key of
 * neither kind, payments are simply not open.
 *
 * The only things this server ever asks Stripe to create are customers,
 * Checkout Sessions and customer portal sessions (STRIPE_POST_PATHS). Nothing
 * here can move money out.
 */

export type StripeMode = "live" | "sandbox";

export const STRIPE_VERSION = "2026-05-27.dahlia";
export const NOT_OPEN = "Payments are not open yet.";

/** The dues price, found by lookup key (scripts/stripe-setup.mjs makes it). */
export const DUES_LOOKUP_KEY = "holo_dues_monthly";
/** The building-tokens product, created with this fixed id by scripts/stripe-setup.mjs. */
export const TOKENS_PRODUCT_ID = "holo_building_tokens";

/**
 * Every path this server may POST to: creating customers, checkout pages, and
 * a session on Stripe's customer portal, where a citizen changes the card that
 * pays their dues (convex/billing.ts).
 */
export const STRIPE_POST_PATHS = ["/v1/customers", "/v1/checkout/sessions", "/v1/billing_portal/sessions"] as const;

/** live or sandbox, from a key's prefix; null for anything else. */
export function keyMode(key: string | undefined | null): StripeMode | null {
  if (!key) return null;
  if (/^(sk|rk)_test_/.test(key)) return "sandbox";
  if (/^(sk|rk)_live_/.test(key)) return "live";
  return null;
}

/** The deployment's Stripe key and its mode, or null when payments are not open. */
export function stripeKey(): { key: string; mode: StripeMode } | null {
  const key = process.env.STRIPE_SECRET_KEY;
  const mode = keyMode(key);
  return key && mode ? { key, mode } : null;
}

/** Stripe's form encoding: nested objects and arrays as `a[b][0]=c`. Nulls and undefined are left out. */
export function formEncode(params: Record<string, unknown>): string {
  const pairs: string[] = [];
  const add = (key: string, value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => add(`${key}[${i}]`, v));
    else if (typeof value === "object") for (const [k, v] of Object.entries(value)) add(`${key}[${k}]`, v);
    else pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  return pairs.join("&");
}

export class StripeError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * One request to Stripe. Every POST carries an Idempotency-Key, and may go
 * only to a path in STRIPE_POST_PATHS.
 */
export async function stripeRequest<T = Record<string, unknown>>(
  method: "GET" | "POST",
  path: string,
  params: Record<string, unknown> = {},
  idempotencyKey?: string,
): Promise<T> {
  const account = stripeKey();
  if (!account) throw new StripeError(NOT_OPEN, 503);
  if (!path.startsWith("/v1/")) throw new StripeError("Not a Stripe API path.", 400);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${account.key}`,
    "Stripe-Version": STRIPE_VERSION,
  };
  let url = `https://api.stripe.com${path}`;
  let body: string | undefined;
  if (method === "POST") {
    if (!(STRIPE_POST_PATHS as readonly string[]).includes(path)) throw new StripeError(`This server never posts to ${path}.`, 400);
    if (!idempotencyKey) throw new StripeError("Every POST to Stripe needs an idempotency key.", 400);
    headers["Idempotency-Key"] = idempotencyKey;
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = formEncode(params);
  } else {
    const query = formEncode(params);
    if (query) url += `?${query}`;
  }
  const res = await fetch(url, { method, headers, body });
  const json = (await res.json()) as { error?: { message?: string } } & T;
  if (!res.ok) throw new StripeError(json.error?.message ?? `Stripe answered ${res.status}.`, res.status);
  return json;
}

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Compares two strings in time that depends only on their length. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** HMAC-SHA-256 of `${timestamp}.${body}`, as Stripe signs a webhook. */
export async function signWebhook(body: string, timestamp: number, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`)));
}

/**
 * Checks a `Stripe-Signature` header (`t=...,v1=...`) against the raw body:
 * at least one v1 signature must match, and the timestamp must be within
 * `toleranceSeconds` of now. Anything malformed is refused.
 */
export async function verifyWebhook(
  body: string,
  header: string | null,
  secret: string | undefined,
  nowSeconds: number,
  toleranceSeconds = 300,
): Promise<boolean> {
  if (!header || !secret || header.length > 4096) return false;
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t" && /^\d{1,12}$/.test(v)) timestamp = Number(v);
    else if (k === "v1" && /^[0-9a-f]{64}$/.test(v)) signatures.push(v);
  }
  if (timestamp === null || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = await signWebhook(body, timestamp, secret);
  let ok = false;
  for (const s of signatures) ok = constantTimeEqual(s, expected) || ok;
  return ok;
}

/**
 * Which books this deployment keeps: "live" or "sandbox", from its own Stripe
 * key, or null when no key is set (payments are not open, and nothing is
 * counted or spendable). Every read and write of money goes through this.
 */
export function currentMode(): StripeMode | null {
  return keyMode(process.env.STRIPE_SECRET_KEY);
}
