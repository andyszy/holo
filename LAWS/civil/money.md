---
dues_usd_per_month: 1
token_surcharge: 0.30
reserve_share: 0.10
token_packs_usd: [5, 10, 25]
check_usd_per_second: 0.0001
builtin_agent_hold_usd: 2
---

# Money

Dues are $1 a month.

A dollar paid for building tokens is a dollar of building balance. Building is priced at what it costs to run, plus a surcharge of 30%, and the balance is drawn down at that price. The price never falls below cost.

A tenth of every payment into the world goes first to the reserve. The rest goes to the treasury.

## Dues

A citizen pays dues as a monthly subscription. Each paid month is recorded in the log, and the citizen's dues are paid through the end of that month. A tenth of the payment goes to the reserve first, and the rest goes to the treasury as dues.

A month with nothing to pay, such as one covered by a friends-and-family code, is recorded in the log the same way, and nothing goes to either fund.

When a subscription is cancelled or goes unpaid, the log records that the dues have lapsed. For now nothing is taken away from a citizen whose dues have lapsed.

## Building tokens

A citizen buys building tokens in packs of $5, $10 or $25, or in the exact amount of the gifts an invitation carries. The whole payment becomes building balance, dollar for dollar.

On the books the payment splits three ways:

- **The reserve's share.** A tenth of the whole payment, rounded up to the cent, posted first.
- **The surcharge.** The surcharge's part of the price, less the reserve's share, posted to the treasury.
- **Cost.** The rest. It pays for the computing the balance will buy, and it never enters either fund.

If these numbers ever made the surcharge fall below zero, the law is refused until they are fixed.

Whatever a citizen's building uses is priced at its cost plus the surcharge in force at that moment, rounded up to the millionth of a dollar, and drawn from their balance. Balance bought earlier spends at today's surcharge.

## Checks

Checking a plan runs on the world's computers. A check made with a citizen's key is priced by how long it ran: $0.0001 a second of cost, plus the surcharge. A check starts only when the balance could pay for the longest a check may run. When the balance is short the plan waits, as the law of agents says.

Checks made with a visitor's key, for sand, are free.

## Refunds and disputes

Holo never starts a refund; it records what Stripe reports. When Stripe takes back some or all of a payment, the building balance that payment bought comes back in proportion, as far as the balance still holds it, and the log records any part already spent. Dues it paid for lapse. The reserve is not touched. The treasury records the whole amount taken back, even if that leaves it below zero. Nothing is ever taken back twice, or more than was paid.

## Gifts

Building balance can be given.

The sovereign may give a citizen building balance, with a note saying why. No money comes in, so nothing goes to either fund. This is how friends and family build for free.

A citizen gives balance with an invitation, as the law of citizenship says. The gift leaves the giver's balance and arrives in the new citizen's, and the record shows who gave it. Nothing goes to either fund, because the money came in when the giver bought it.

When Stripe takes back a payment, balance already given away counts as spent.

## The built-in agent

The built-in agent is off until the sovereign switches it on.

Holo's built-in agent builds with a key made for the citizen who starts it, with that citizen's rights, and the key is revoked as soon as the session begins to end. A session runs three hours at most, and its key stops working then whatever else happens. While a session is open, Holo holds $2 of the citizen's building balance for the agent's own work. What that work uses is priced at its cost plus the surcharge in force and drawn from the hold when the session ends; the rest of the hold goes back to the balance. A session never draws more than its hold, and if it uses more, Holo pays the difference. Checks of the agent's plans are charged from the balance as for any agent, so a session starts only when the balance can pay for the hold and one check besides. A plan the agent left waiting for balance is dropped when its session ends, since no agent is left to ask for the result. If Stripe takes back a payment that paid into the balance while a session is open, the session ends first, and the payment is taken back only once the session has paid for what it used, by OpenAI's final count, and the rest of its hold is back in the balance. Until then nothing is spent from that balance and no place set aside from it is given. The conversation is private to the citizen.

## What no one can do

No one is paid out of the world. A building balance is never paid back as cash, and nothing moves money from either fund to a citizen.
