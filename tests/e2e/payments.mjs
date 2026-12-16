/**
 * End-to-end payments in the Stripe sandbox. See README.md. Not part of `pnpm test`.
 *
 *   sh tests/e2e/run.sh tests/e2e/payments.mjs
 *
 * Stripe's hosted Checkout page shows a bot check to headless Chrome when Pay
 * is pressed, and these scripts never try to get past one. So the browser
 * proves the server opens the right Checkout pages for the signed-in citizen,
 * and the payments themselves are completed with Stripe's own test tools (the
 * CLI's `trigger` fixture and the API, test card pm_card_visa), which send
 * real, signed sandbox webhooks to this deployment.
 */
import { chromium } from "playwright-core";

import { BASE, checkoutSummary, retry, convex, mainText, mintClaimCode, printLedgers, recentLogs, rows, SITE, stripeCli, visit, waitFor } from "./lib.mjs";

const shots = ".run/e2e";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await (await browser.newContext({ viewport: { width: 1200, height: 1000 } })).newPage();
const step = (s) => console.log(`\n== ${s}`);
const text = () => mainText(page);
const json = (out) => JSON.parse(out.slice(out.indexOf("{")));
const counts = () => ({ treasury: rows("treasury").length, reserve: rows("reserve").length });
const usd = (micros) => `$${(micros / 1_000_000).toFixed(2)}`;
const lastSeq = () => Math.max(0, ...rows("events", 200).map((e) => e.seq));
const newEvents = (since) => rows("events", 200).filter((e) => e.seq > since);

try {
  step("Claim andy in the browser");
  const code = mintClaimCode();
  await visit(page, `${BASE}/claim`);
  await page.getByRole("button", { name: "I have an invite code" }).click();
  await page.fill("#claim-code", code);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText(/Welcome, andy/).waitFor({ timeout: 30_000 });
  const andy = rows("citizens").find((c) => c.name === "andy")._id;

  // Earlier runs leave a paid dues subscription; cancel it so the page offers dues again.
  const known = rows("stripeCustomers").find((c) => c.citizen === andy && c.mode === "sandbox");
  if (known) {
    const live = json(stripeCli(["subscriptions", "list", "-d", `customer=${known.customerId}`, "-d", "status=active"])).data;
    for (const sub of live) stripeCli(["subscriptions", "cancel", sub.id, "--confirm"]);
    if (live.length) await waitFor(() => rows("dues").every((d) => d.lapsedAt), "earlier dues to lapse");
  }

  step("The account page opens Stripe's Checkout for the $5 pack and for dues");
  await visit(page, `${BASE}/account`);
  await page.getByRole("button", { name: "Add $5" }).click();
  console.log(`tokens checkout: ${await checkoutSummary(page)}`);
  await page.screenshot({ path: `${shots}-checkout-tokens.png` });
  await visit(page, `${BASE}/account`);
  await page.getByRole("button", { name: "Pay dues" }).click();
  console.log(`dues checkout: ${await checkoutSummary(page)}`);
  await page.screenshot({ path: `${shots}-checkout-dues.png` });
  const session = json(stripeCli(["checkout", "sessions", "list", "-d", "limit=1"])).data[0];
  console.log(`latest session: mode=${session.mode} client_reference_id matches andy: ${session.client_reference_id === andy}; promotion codes allowed: ${session.allow_promotion_codes}`);
  const start = rows("tokenBalances").find((b) => b.citizen === andy)?.micros ?? 0;
  let mark = lastSeq();
  const customer = rows("stripeCustomers").find((c) => c.citizen === andy).customerId;

  step("Buy the $5 pack (Stripe's checkout fixture, test card)");
  // The fixture now and then trips over its own expected amount; it is safe to run again.
  await retry(() => stripeCli([
    "trigger", "checkout.session.completed",
    "--override", `checkout_session:client_reference_id=${andy}`,
    "--add", `checkout_session:metadata.citizen=${andy}`,
    "--add", "checkout_session:metadata.holo_kind=tokens",
    "--add", "checkout_session:metadata.pack_usd=5",
    "--override", "price:unit_amount=500",
    "--override", "checkout_session:line_items[0].quantity=1",
    "--override", "payment_page_confirm:expected_amount=500",
  ]));
  await visit(page, `${BASE}/account`);
  const afterPack = usd(start + 3_846_153);
  await waitFor(async () => (await text()).includes(afterPack), `the balance to show ${afterPack}`);
  console.log(`account page shows ${afterPack} of model cost (the $5 pack added $3.846153)`);
  const purchase = newEvents(mark).find((e) => e.kind === "tokens.purchased");
  mark = lastSeq();

  step("Dues with HOLOFRIENDS: $0, no ledger entry");
  const before = counts();
  const promo = json(stripeCli(["promotion_codes", "list", "-d", "code=HOLOFRIENDS", "-d", "limit=1"])).data[0].id;
  const free = json(
    stripeCli([
      "subscriptions", "create", "-d", `customer=${customer}`,
      "-d", `items[0][price]=${json(stripeCli(["prices", "list", "-d", "lookup_keys[0]=holo_dues_monthly"])).data[0].id}`,
      "-d", `discounts[0][promotion_code]=${promo}`,
      "-d", `metadata[citizen]=${andy}`, "-d", "metadata[holo_kind]=dues",
    ]),
  );
  const freeEvent = await waitFor(() => newEvents(mark).find((e) => e.kind === "dues.paid"), "the $0 dues");
  const after = counts();
  console.log(`dues.paid amountCents=${freeEvent.payload.amountCents}; ledger rows before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);
  if (freeEvent.payload.amountCents !== 0 || after.treasury !== before.treasury || after.reserve !== before.reserve) throw new Error("free dues posted");

  step("Cancel it: dues lapse");
  stripeCli(["subscriptions", "cancel", free.id, "--confirm"]);
  await waitFor(() => newEvents(mark).some((e) => e.kind === "dues.lapsed"), "dues.lapsed");
  await visit(page, `${BASE}/account`);
  await waitFor(async () => (await text()).includes("lapsed"), "the page to show lapsed dues");
  console.log((await text()).match(/Dues are[^.]*\.[^.]*\./)?.[0]);

  step("Pay $1 dues with the test card");
  const pm = json(stripeCli(["payment_methods", "attach", "pm_card_visa", "-d", `customer=${customer}`])).id;
  stripeCli([
    "subscriptions", "create", "-d", `customer=${customer}`,
    "-d", `items[0][price]=${json(stripeCli(["prices", "list", "-d", "lookup_keys[0]=holo_dues_monthly"])).data[0].id}`,
    "-d", `default_payment_method=${pm}`,
    "-d", `metadata[citizen]=${andy}`, "-d", "metadata[holo_kind]=dues",
  ]);
  await waitFor(() => newEvents(mark).some((e) => e.kind === "dues.paid" && e.payload.amountCents === 100), "the $1 dues");
  await visit(page, `${BASE}/account`);
  await waitFor(async () => (await text()).includes("paid through"), "dues to show as paid");

  step("A build draws down the balance");
  const drawn = json(convex(["run", "tokens:draw", JSON.stringify({ name: "andy", modelCostMicros: 1_000_000, memo: "e2e: a palm" })]));
  console.log(`balance after a $1.00 build: ${drawn.balanceMicros} micro-dollars`);
  await visit(page, `${BASE}/account`);
  const afterDraw = usd(start + 3_846_153 - 1_000_000);
  await waitFor(async () => (await text()).includes(afterDraw), `the balance to drop to ${afterDraw}`);
  await page.screenshot({ path: `${shots}-account.png`, fullPage: true });
  console.log(await text());

  step("Replay the token purchase's webhook event");
  const books = () => JSON.stringify([rows("treasury"), rows("reserve"), rows("tokenBalances"), rows("events", 200).length]);
  const booksBefore = books();
  const endpoint = json(stripeCli(["webhook_endpoints", "list", "-d", "limit=20"])).data.find((e) => e.url === `${SITE}/stripe/webhook`);
  stripeCli(["events", "resend", purchase.payload.stripe.eventId, "--webhook-endpoint", endpoint.id]);
  const seen = await waitFor(
    () => recentLogs().split("\n").find((l) => l.includes(purchase.payload.stripe.eventId) && l.includes("duplicate")),
    "the replayed event to reach the webhook",
    90_000,
  );
  console.log(`webhook log: ${seen.trim()}`);
  if (books() !== booksBefore) throw new Error("replay changed the books");
  console.log("Replay changed nothing.");

  step("Refund the $5 pack in the sandbox (Stripe's own refund, made with the CLI)");
  const fund = (table) => rows(table).filter((r) => r.mode === "sandbox").sort((a, b) => a._creationTime - b._creationTime).at(-1)?.balanceAfterCents ?? 0;
  const bal = () => rows("tokenBalances").find((b) => b.citizen === andy && b.mode === "sandbox")?.micros ?? 0;
  const pre = { balanceMicros: bal(), treasuryCents: fund("treasury"), reserveCents: fund("reserve") };
  const reversalsBefore = rows("events", 200).filter((e) => e.kind === "payment.reversed").length;
  stripeCli(["refunds", "create", "-d", `payment_intent=${purchase.payload.stripe.paymentIntentId}`]);
  const reversals = () => rows("events", 200).filter((e) => e.kind === "payment.reversed").sort((a, b) => b.seq - a.seq);
  const reversed = await waitFor(() => reversals().length > reversalsBefore && reversals()[0], "the refund to be recorded", 90_000);
  const post = { balanceMicros: bal(), treasuryCents: fund("treasury"), reserveCents: fund("reserve") };
  console.log(`before the refund: ${JSON.stringify(pre)}`);
  console.log(`after the refund:  ${JSON.stringify(post)}`);
  console.log(`payment.reversed: ${JSON.stringify(reversed.payload)}`);

  step("The ledgers");
  printLedgers();
  console.log(`\ntokens.purchased payload: ${JSON.stringify(purchase.payload)}`);
  console.log("\nStripe events the webhook recorded:");
  for (const r of rows("stripeEvents").sort((a, b) => a._creationTime - b._creationTime)) console.log(`  ${r.type.padEnd(40)} ${r.outcome}`);
} catch (e) {
  await page.screenshot({ path: `${shots}-failure.png`, fullPage: true }).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
