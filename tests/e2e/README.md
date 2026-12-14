# End-to-end payment checks

These run against Stripe's **sandbox** and read the results back from the
Convex deployment in this checkout's `.env.local`. They are not part of
`pnpm test`, which never touches the network.

Stripe's hosted Checkout page shows headless Chrome a bot check when Pay is
pressed, and these scripts never try to get past one. So the browser part
proves the account page opens the right Checkout pages for the signed-in
citizen, and the payments are completed with Stripe's own test tools: the
CLI's `trigger checkout.session.completed` fixture and subscriptions paid with
the test card `pm_card_visa`. Both send real, signed sandbox webhooks to the
deployment, so the webhook path is the one production uses.

Before running:

- The deployment has `STRIPE_SECRET_KEY` (an `sk_test_` key), `HOLO_CLAIM_SECRET`
  and `HOLO_SITE_URL=http://localhost:4391` set, and `scripts/stripe-setup.mjs`
  has been run for it (which sets `STRIPE_WEBHOOK_SECRET`).
- The Stripe CLI is paired to the Holo sandbox as the project `holo`.
- Chrome is installed (Playwright drives it with `channel: "chrome"`).

Run:

    sh tests/e2e/run.sh tests/e2e/payments.mjs

`run.sh` builds the app (skip with `SKIP_BUILD=1`), serves it on port 4391,
runs the script and stops the server. Something on this Mac stops stray Next.js
servers now and then, and `npx convex` signals its whole process group on exit,
so `run.sh` restarts its server and `lib.mjs` runs the Convex CLI in a process
group of its own.

`payments.mjs`, in order:

0. Cancels any dues subscription an earlier run left active, so the page offers dues again.
1. Mints a claim code into `.run/claim-code.txt` (never printed) and claims `andy`
   in the browser.
2. Clicks Buy $5 and Pay dues on the account page and checks Stripe's Checkout
   shows the $5 pack and $1.00 a month, for andy, with promotion codes allowed.
3. Completes a $5 pack purchase and waits for the account page to show
   $3.846153 more model cost.
4. Starts dues with the promotion code `HOLOFRIENDS`: $0, recorded in the log,
   nothing in either ledger.
5. Cancels that subscription and waits for `dues.lapsed` on the page.
6. Pays $1 dues with the test card.
7. Draws $1.00 from the balance with `tokens:draw` (a stand-in for a build).
8. Resends the token purchase's Stripe event, finds the webhook's "duplicate"
   log line, and checks the books did not change.
9. Refunds the $5 pack with `stripe refunds create` (Stripe's own test tool;
   Holo's server never starts a refund) and prints the balance, treasury and
   reserve before and after the `payment.reversed` it records.
10. Prints both ledgers and every Stripe event the webhook saw.

Clicking Pay dues holds the way for ten minutes so two tabs cannot start two
subscriptions, so wait that long before running the script again.

Screenshots land in `.run/e2e-*.png`. Amounts are measured from the balance at
the start, so it runs again on a deployment that already has payments.
