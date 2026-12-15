#!/usr/bin/env node
/**
 * Sets up Holo's Stripe objects in whichever Stripe account STRIPE_SECRET_KEY
 * belongs to, and runs twice without changing anything:
 *
 *   - the dues product (id holo_dues) and its monthly price, lookup key
 *     holo_dues_monthly, at the dues in LAWS/civil/money.md
 *   - the building-tokens product (id holo_building_tokens)
 *   - the friends-and-family coupon (100% off dues, forever, at most 5 people)
 *     and its promotion code HOLOFRIENDS
 *   - the customer portal configuration (metadata holo=portal): change the card
 *     that pays dues, or cancel dues at the end of the paid month
 *   - one webhook endpoint for exactly --webhook-url, listening to the events
 *     convex/payments.ts handles. When it creates the endpoint, it sets
 *     STRIPE_WEBHOOK_SECRET on the named Convex deployment, through stdin,
 *     without printing it.
 *
 *   STRIPE_SECRET_KEY=... node scripts/stripe-setup.mjs \
 *     --webhook-url https://<deployment>.convex.site/stripe/webhook --convex-env dev
 *
 * It refuses unless --webhook-url is the deployment's own site and the key is
 * the same kind (live or sandbox) as the one already set on the deployment.
 * A live key also needs --live, and --live refuses a sandbox key. It prints only the mode, the account id and
 * the ids of what it found or made. It creates nothing that moves money.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import yaml from "js-yaml";

const STRIPE_VERSION = "2026-05-27.dahlia";
const EVENTS = [
  "charge.refunded",
  "charge.dispute.created",
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "invoice.paid",
  "customer.subscription.updated",
  "customer.subscription.deleted",
];
const DUES_PRODUCT = "holo_dues";
const TOKENS_PRODUCT = "holo_building_tokens";
const DUES_LOOKUP_KEY = "holo_dues_monthly";
const COUPON = "holo_friends_dues";
const PROMO_CODE = "HOLOFRIENDS";

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const key = process.env.STRIPE_SECRET_KEY;
if (!key) fail("Set STRIPE_SECRET_KEY in the environment first.");
const mode = /^(sk|rk)_test_/.test(key) ? "sandbox" : /^(sk|rk)_live_/.test(key) ? "live" : null;
if (!mode) fail("STRIPE_SECRET_KEY is neither a live nor a sandbox secret key.");
if (mode === "live" && !process.argv.includes("--live")) fail("This is a live key. Pass --live to set up live Stripe.");

const webhookUrl = arg("--webhook-url");
const convexEnv = arg("--convex-env");
if (!webhookUrl || !/^https:\/\/[a-z0-9-]+\.convex\.site\/stripe\/webhook$/.test(webhookUrl)) {
  fail("Pass --webhook-url https://<deployment>.convex.site/stripe/webhook");
}
if (convexEnv !== "dev" && convexEnv !== "prod") fail("Pass --convex-env dev or --convex-env prod");
if (mode === "sandbox" && process.argv.includes("--live")) fail("--live was passed, but this is a sandbox key.");

/** One value from the target Convex deployment's environment, or "" if unset. Never printed by this script. */
function convexEnvGet(name) {
  try {
    // Its own process group: the Convex CLI signals its whole group when it exits.
    return execFileSync("perl", ["-e", "setpgrp(0,0); exec @ARGV", "npx", "convex", "env", "get", name, ...(convexEnv === "prod" ? ["--prod"] : [])], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

// The webhook must point at this deployment, and the key must be the same kind as the one it already holds.
const site = convexEnvGet("CONVEX_SITE_URL");
if (!site) fail(`Could not read the Convex ${convexEnv} deployment's site URL.`);
if (webhookUrl !== `${site}/stripe/webhook`) fail(`--webhook-url must be this deployment's own: ${site}/stripe/webhook`);
const deployedKey = convexEnvGet("STRIPE_SECRET_KEY");
const deployedMode = /^(sk|rk)_test_/.test(deployedKey) ? "sandbox" : /^(sk|rk)_live_/.test(deployedKey) ? "live" : null;
if (deployedMode === null) fail(`Set STRIPE_SECRET_KEY on the Convex ${convexEnv} deployment first.`);
if (deployedMode !== mode) fail(`The Convex ${convexEnv} deployment holds a ${deployedMode} key, and this script was run with a ${mode} key.`);

const lawText = readFileSync(path.join(process.cwd(), "LAWS", "civil", "money.md"), "utf8");
const law = yaml.load(/^---\r?\n([\s\S]*?)\r?\n---/.exec(lawText)[1]);
const duesCents = Math.round(law.dues_usd_per_month * 100);

function form(params, prefix = "", out = []) {
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? form(x, `${name}[${i}]`, out) : out.push(`${encodeURIComponent(`${name}[${i}]`)}=${encodeURIComponent(x)}`)));
    else if (typeof v === "object") form(v, name, out);
    else out.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(v))}`);
  }
  return out.join("&");
}

async function stripe(method, p, params = {}) {
  const headers = { Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_VERSION };
  let url = `https://api.stripe.com${p}`;
  let body;
  if (method === "POST") {
    headers["Idempotency-Key"] = `holo-setup-${randomUUID()}`;
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = form(params);
  } else if (Object.keys(params).length) {
    url += `?${form(params)}`;
  }
  const res = await fetch(url, { method, headers, body });
  const json = await res.json();
  if (res.status === 404 && method === "GET") return null;
  if (!res.ok) fail(`Stripe ${method} ${p}: ${json.error?.message ?? res.status}`);
  return json;
}

const account = await stripe("GET", "/v1/account");
console.log(`About to set up Stripe ${mode}, account ${account.id}, for ${webhookUrl}`);

// Products, with fixed ids.
for (const [id, name, description] of [
  [DUES_PRODUCT, "Holo dues", "Citizenship dues for Holo, monthly."],
  [TOKENS_PRODUCT, "Holo building tokens", "Building balance for Holo. A dollar paid is a dollar of balance. Building is priced at what it costs to run plus the surcharge set by law."],
]) {
  const found = await stripe("GET", `/v1/products/${id}`);
  if (found && (found.name !== name || found.description !== description)) {
    // The words a citizen reads on Stripe's page follow the money law.
    await stripe("POST", `/v1/products/${id}`, { name, description });
    console.log(`product ${id}: exists, words updated`);
  } else if (found) console.log(`product ${id}: exists`);
  else {
    await stripe("POST", "/v1/products", { id, name, description });
    console.log(`product ${id}: created`);
  }
}

// The dues price, found by lookup key; replaced if the law's dues changed.
const prices = await stripe("GET", "/v1/prices", { lookup_keys: [DUES_LOOKUP_KEY], active: true });
const price = prices.data[0];
if (price && price.unit_amount === duesCents && price.currency === "usd" && price.recurring?.interval === "month") {
  console.log(`price ${price.id} (${DUES_LOOKUP_KEY}, ${duesCents} cents a month): exists`);
} else {
  const made = await stripe("POST", "/v1/prices", {
    product: DUES_PRODUCT,
    currency: "usd",
    unit_amount: duesCents,
    recurring: { interval: "month" },
    lookup_key: DUES_LOOKUP_KEY,
    transfer_lookup_key: true,
    nickname: "Holo dues, monthly",
  });
  console.log(`price ${made.id} (${DUES_LOOKUP_KEY}, ${duesCents} cents a month): created`);
}

// Friends and family: 100% off dues, forever, for at most 5 people.
const coupon = await stripe("GET", `/v1/coupons/${COUPON}`);
if (coupon) console.log(`coupon ${COUPON}: exists`);
else {
  await stripe("POST", "/v1/coupons", {
    id: COUPON,
    name: "Friends and family: free dues",
    percent_off: 100,
    duration: "forever",
    max_redemptions: 5,
    applies_to: { products: [DUES_PRODUCT] },
  });
  console.log(`coupon ${COUPON}: created`);
}
const promos = await stripe("GET", "/v1/promotion_codes", { code: PROMO_CODE, limit: 10 });
const promo = promos.data.find((p) => p.code === PROMO_CODE);
if (promo) console.log(`promotion code ${PROMO_CODE} (${promo.id}): exists`);
else {
  const made = await stripe("POST", "/v1/promotion_codes", { promotion: { type: "coupon", coupon: COUPON }, code: PROMO_CODE });
  console.log(`promotion code ${PROMO_CODE} (${made.id}): created`);
}

// The customer portal, where a citizen changes the card that pays their dues
// or cancels their dues at the end of the month they have paid for. Nothing
// else is switched on there: no invoices, no changing plans, no editing the
// customer's details. convex/billing.ts finds it by its
// metadata. Running this again sets an existing one back to these features.
const portalFeatures = {
  payment_method_update: { enabled: true },
  invoice_history: { enabled: false },
  subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
  subscription_update: { enabled: false },
  customer_update: { enabled: false },
};
const portals = await stripe("GET", "/v1/billing_portal/configurations", { active: true, limit: 100 });
const portal = portals.data.find((c) => c.metadata?.holo === "portal");
if (portal) {
  await stripe("POST", `/v1/billing_portal/configurations/${portal.id}`, { features: portalFeatures });
  console.log(`customer portal configuration ${portal.id}: exists, features set`);
} else {
  const made = await stripe("POST", "/v1/billing_portal/configurations", {
    name: "Holo dues",
    metadata: { holo: "portal" },
    features: portalFeatures,
  });
  console.log(`customer portal configuration ${made.id}: created`);
}

// The webhook endpoint for exactly this URL.
const endpoints = await stripe("GET", "/v1/webhook_endpoints", { limit: 100 });
const endpoint = endpoints.data.find((e) => e.url === webhookUrl);
if (endpoint) {
  const same = endpoint.enabled_events.length === EVENTS.length && EVENTS.every((e) => endpoint.enabled_events.includes(e));
  if (same) console.log(`webhook ${endpoint.id}: exists`);
  else {
    await stripe("POST", `/v1/webhook_endpoints/${endpoint.id}`, { enabled_events: EVENTS });
    console.log(`webhook ${endpoint.id}: events updated`);
  }
  if (!convexEnvGet("STRIPE_WEBHOOK_SECRET")) {
    console.log("The Convex deployment has no STRIPE_WEBHOOK_SECRET, and Stripe shows an endpoint's secret only once.");
    console.log("Delete this endpoint in the Stripe dashboard and run this script again.");
    process.exit(1);
  }
} else {
  const made = await stripe("POST", "/v1/webhook_endpoints", {
    url: webhookUrl,
    enabled_events: EVENTS,
    api_version: STRIPE_VERSION,
    description: `Holo (${convexEnv})`,
  });
  // The signing secret goes straight to Convex through stdin and is never printed.
  execFileSync("perl", ["-e", "setpgrp(0,0); exec @ARGV", "npx", "convex", "env", "set", "STRIPE_WEBHOOK_SECRET", ...(convexEnv === "prod" ? ["--prod"] : [])], {
    input: made.secret,
    stdio: ["pipe", "ignore", "inherit"],
  });
  console.log(`webhook ${made.id}: created; STRIPE_WEBHOOK_SECRET set on Convex ${convexEnv}`);
}
console.log("Done.");
