# End-to-end payment checks

These drive a real browser through Stripe's hosted Checkout in the **sandbox**
and read the results back from the Convex deployment in this checkout's
`.env.local`. They are not part of `pnpm test`, which never touches the network.

Before running:

- The deployment has `STRIPE_SECRET_KEY` (an `sk_test_` key), `HOLO_CLAIM_SECRET`
  and `HOLO_SITE_URL=http://localhost:4391` set, and `scripts/stripe-setup.mjs`
  has been run for it (which sets `STRIPE_WEBHOOK_SECRET`).
- The Stripe CLI is paired to the Holo sandbox as the project `holo`.
- Chrome is installed (Playwright drives it with `channel: "chrome"`).

Run:

    sh tests/e2e/run.sh tests/e2e/payments.mjs

`run.sh` builds the app, serves it on port 4391, runs the script and stops the
server. (`npx convex run` stops a running `next dev` on this Mac, so it uses
`next start`.)

`payments.mjs`, in order:

1. Mints a claim code into `.run/claim-code.txt` (never printed) and claims `andy`.
2. Buys the $5 pack on Stripe's page with the test card 4242 4242 4242 4242 and
   waits for the account page to show $3.85 of model cost.
3. Starts dues with the promotion code `HOLOFRIENDS`: $0, recorded in the log,
   nothing in either ledger.
4. Cancels that subscription in the sandbox and waits for `dues.lapsed`.
5. Pays $1 dues with the test card.
6. Draws $1.00 from the balance with `tokens:draw` (a stand-in for a build).
7. Resends the token purchase's Stripe event and checks the books did not change.
8. Prints both ledgers and every Stripe event the webhook saw.

Screenshots land in `.run/e2e-*.png`. The script assumes a fresh deployment;
on one that already has payments, the dollar amounts it waits for will differ.
