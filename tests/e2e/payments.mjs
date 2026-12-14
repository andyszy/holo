/**
 * End-to-end payments in the Stripe sandbox. See README.md. Not part of `pnpm test`.
 *
 *   node tests/e2e/payments.mjs
 */
import { chromium } from "playwright-core";

import { BASE, SITE, convex, mintClaimCode, payOnStripe, printLedgers, recentLogs, rows, stripeCli, waitFor } from "./lib.mjs";

const shots = ".run/e2e";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1200, height: 1000 } })).newPage();
const step = (s) => console.log(`\n== ${s}`);
const text = async () => (await page.locator("main").innerText()).replace(/\s+/g, " ");

try {
  step("Claim andy");
  const code = mintClaimCode();
  await page.goto(`${BASE}/claim`);
  await page.fill("#claim-code", code);
  await page.getByRole("button", { name: "Claim" }).click();
  await page.getByText(/Welcome, andy/).waitFor({ timeout: 30_000 });

  step("Buy the $5 pack with the test card");
  await page.goto(`${BASE}/account`);
  await page.getByRole("button", { name: "Buy $5" }).click();
  await payOnStripe(page);
  await page.waitForURL(/\/account\?paid=tokens/, { timeout: 90_000 });
  await waitFor(async () => (await text()).includes("$3.85"), "the $5 pack to show as $3.85 of model cost");
  await page.screenshot({ path: `${shots}-tokens.png`, fullPage: true });
  console.log(await text());

  step("Dues with HOLOFRIENDS: $0, no ledger entry");
  const before = { t: rows("treasury").length, r: rows("reserve").length };
  await page.getByRole("button", { name: "Pay dues" }).click();
  await payOnStripe(page, { promo: "HOLOFRIENDS" });
  await page.waitForURL(/\/account\?paid=dues/, { timeout: 90_000 });
  await waitFor(async () => (await text()).includes("paid through"), "dues to show as paid");
  const free = rows("events").find((e) => e.kind === "dues.paid");
  console.log(`dues.paid amountCents=${free.payload.amountCents}`);
  const after = { t: rows("treasury").length, r: rows("reserve").length };
  if (free.payload.amountCents !== 0 || after.t !== before.t || after.r !== before.r) throw new Error("HOLOFRIENDS dues posted to a ledger");
  console.log("HOLOFRIENDS: $0 dues recorded, no ledger entry.");

  step("Cancel that subscription in the sandbox: dues lapse");
  stripeCli(["subscriptions", "cancel", free.payload.stripe.subscriptionId]);
  await waitFor(() => rows("events").some((e) => e.kind === "dues.lapsed"), "dues.lapsed");
  await page.reload();
  await waitFor(async () => (await text()).includes("lapsed"), "the page to show lapsed dues");
  console.log((await text()).match(/Dues are[^.]*\.[^.]*\./)?.[0]);

  step("Pay $1 dues with the test card");
  await page.goto(`${BASE}/account`);
  await page.getByRole("button", { name: "Pay dues" }).click();
  await payOnStripe(page);
  await page.waitForURL(/\/account\?paid=dues/, { timeout: 90_000 });
  await waitFor(() => rows("events").filter((e) => e.kind === "dues.paid").some((e) => e.payload.amountCents === 100), "the $1 dues");
  await waitFor(async () => (await text()).includes("paid through"), "dues to show as paid");

  step("A build draws down the balance");
  const drawn = JSON.parse(
    convex(["run", "tokens:draw", JSON.stringify({ name: "andy", modelCostMicros: 1_000_000, memo: "e2e: a palm" })]),
  );
  console.log(`balance after a $1.00 build: ${drawn.balanceMicros} micro-dollars`);
  await waitFor(async () => (await text()).includes("$2.85"), "the balance to drop to $2.85");
  await page.screenshot({ path: `${shots}-account.png`, fullPage: true });
  console.log(await text());

  step("Replay the token purchase's webhook event");
  const purchase = rows("events").find((e) => e.kind === "tokens.purchased");
  const ledgerBefore = JSON.stringify([rows("treasury"), rows("reserve"), rows("tokenBalances")]);
  const endpoint = JSON.parse(stripeCli(["webhook_endpoints", "list", "--limit", "20"])).data.find((e) =>
    e.url.endsWith("/stripe/webhook") && e.url.includes(new URL(SITE).host),
  );
  stripeCli(["events", "resend", purchase.payload.stripe.eventId, ...(endpoint ? ["--webhook-endpoint", endpoint.id] : [])]);
  const seen = await waitFor(
    () => recentLogs().split("\n").filter((l) => l.includes(purchase.payload.stripe.eventId)).find((l) => l.includes("duplicate")),
    "the replayed event to reach the webhook",
    90_000,
  );
  console.log(`webhook log: ${seen.trim()}`);
  const ledgerAfter = JSON.stringify([rows("treasury"), rows("reserve"), rows("tokenBalances")]);
  console.log(ledgerAfter === ledgerBefore ? "Replay changed nothing." : "REPLAY CHANGED THE BOOKS");
  if (ledgerAfter !== ledgerBefore) throw new Error("replay changed the books");

  step("The ledgers");
  printLedgers();
  console.log("\ntokens.purchased:", JSON.stringify({ ...purchase.payload, stripe: Object.keys(purchase.payload.stripe) }));
  console.log("\nstripeEvents:");
  for (const r of rows("stripeEvents").sort((a, b) => a._creationTime - b._creationTime)) console.log(`  ${r.type.padEnd(40)} ${r.outcome}`);
} catch (e) {
  await page.screenshot({ path: `${shots}-failure.png`, fullPage: true }).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
