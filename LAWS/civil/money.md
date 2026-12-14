---
dues_usd_per_month: 1
token_surcharge: 0.30
reserve_share: 0.10
token_packs_usd: [5, 10, 25]
---

# Money

Dues are $1 a month.

Building tokens cost what the model provider charges, plus a surcharge of 30%. The price never falls below cost.

A tenth of every payment into the world goes first to the reserve. The rest goes to the treasury.

## Dues

A citizen pays dues as a monthly subscription. Each paid month is recorded in the log, and the citizen's dues are paid through the end of that month. A tenth of the payment goes to the reserve first, and the rest goes to the treasury as dues.

A month with nothing to pay, such as one covered by a friends-and-family code, is recorded in the log the same way, and nothing goes to either fund.

When a subscription is cancelled or goes unpaid, the log records that the dues have lapsed. For now nothing is taken away from a citizen whose dues have lapsed.

## Building tokens

A citizen buys building tokens in packs of $5, $10 or $25. A payment is in whole cents, and it splits three ways:

- **Cost.** The part of the price that pays the model provider. It becomes the citizen's own building balance, counted in dollars of what the provider charges, rounded down to the millionth of a dollar. It is the citizen's money for their own builds. It is not treasury money and never enters either fund.
- **The reserve's share.** A tenth of the whole payment, rounded up to the cent, posted first.
- **The surcharge.** What is left, posted to the treasury.

So the price is exactly the cost plus the surcharge, and the reserve's share comes out of the surcharge. The ledgers hold whole cents, so the part of the last cent of cost that buys no credit goes to no fund and no balance, and the log records it with the purchase. If these numbers ever made the surcharge fall below zero, the law is refused until they are fixed.

A build draws the citizen's balance down by what the models actually charged. A build that costs more than the balance holds does not run.

## Refunds and disputes

Holo never starts a refund; it records what Stripe reports. When Stripe takes back some or all of a payment, the building credit that payment bought comes back in proportion, as far as the balance still holds it, and the log records any part already spent. Dues it paid for lapse. The reserve is not touched. The treasury records the whole amount taken back, even if that leaves it below zero. Nothing is ever taken back twice, or more than was paid.

## Gifts

The sovereign may give a citizen building credit, with a note saying why. No money comes in, so nothing goes to either fund. This is how friends and family build for free.

## What no one can do

No one is paid out of the world. A building balance is never paid back as cash, and nothing moves money from either fund to a citizen.
