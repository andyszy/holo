---
dues_usd_per_month: 1
token_surcharge: 0.30
reserve_share: 0.10
token_packs_usd: [5, 10, 25]
check_usd_per_second: 0.0001
builtin_agent_floor_usd: 0.25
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

The sovereign may give a citizen building balance, with a note saying why. This includes the welcome gift and the gifts on his invitations under the law of citizenship. No money comes in, so nothing goes to either fund.

A citizen gives balance with an invitation, as the law of citizenship says. The gift leaves the giver's balance and arrives in the new citizen's, and the record shows who gave it. Nothing goes to either fund, because the money came in when the giver bought it.

When Stripe takes back a payment, balance already given away counts as spent.

## The built-in agent

The built-in agent is off until the sovereign switches it on.

Holo's built-in agent builds with a key made for the citizen who starts it, with that citizen's rights. A session starts only when the citizen's building balance holds at least the floor of 25 cents. While it runs, Holo reads OpenAI's count of what the agent's own work has used every few seconds and charges each rise at once, at cost plus the surcharge in force, as a check is charged: from what the balance holds, with any rest recorded as shortfall. Only OpenAI's count is charged: a reading without one charges nothing. Checks of the agent's plans are charged as for any agent.

A citizen can start a session ten times in 24 hours, counting starts that failed. The agent works on one message at a time: the next can be sent once it has answered. A session stops the moment anything takes the balance below the floor, when the citizen ends it or revokes its key, after 20 minutes with nothing to do, or after three hours. Its key is revoked as soon as it stops, and stops working at three hours whatever else happens, and a plan it left waiting for balance is dropped, since no agent is left to ask for the result. OpenAI may still count the work the agent had under way when it stopped. Holo charges that count whenever it arrives, after the session has ended too, so a session can spend past the floor by at most the work already under way when the balance fell below it. Holo also tells OpenAI to stop a session once it has used 95 percent of what the balance held when it started, at cost, since OpenAI may stop late. Holo pays for any work OpenAI may have done that Holo cannot read, such as a session whose reply to being made was lost, or a message that reached the agent after the last count.

When Stripe takes back a payment, the balance is taken back as this law says for any balance, whether or not a session is running. If that leaves less than the floor, the session stops in the same step.

The conversation is private to the citizen.

## What no one can do

No one is paid out of the world. A building balance is never paid back as cash, and nothing moves money from either fund to a citizen.
