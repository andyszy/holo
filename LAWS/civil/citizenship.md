---
open_sign_up: false
founding_citizen_name: andy
name_pattern: "^[a-z][a-z0-9-]{1,23}$"
session_lifetime_days: 365
waitlist_max: 5000
invites_per_paid_citizen: 10
invite_lifetime_days: 14
invite_code_max_uses: 100
invite_gift_usd: 5
invite_gift_max_usd: 100
reserved_names: [steward, sovereign, system, holo, admin, visitor, citizen, clerk, treasury, reserve, anonymous, everyone, general]
sign_in_codes_per_number_per_hour: 5
---

# Citizenship

The world opens with one citizen, the sovereign, named `andy`. He takes his place by entering a one-time claim code. Everyone else becomes a citizen by invite.

A citizen's name is permanent. Once taken it belongs to that citizen for good: it never changes and never passes to anyone else. A name is two to twenty-four characters: lowercase letters, digits and hyphens, starting with a letter.

A citizen who signs in stays signed in on that browser for up to 365 days.

Anyone who has not signed in is a visitor. A visitor can see everything public and the world's clock, and can change nothing. The world keeps no record of visitors, except an email address a visitor chooses to leave on the waitlist and the count of visitors looking around now, as the law of presence says. While a visitor's key lasts, their page tells that key's agent where they stand, as the law of presence says.

## Signing in

A citizen signs in with their phone number. The world texts a six-digit code to that number, and typing the code signs that browser in. A new citizen gives their number when they join. A citizen who joined before this law adds one on their account page.

One number belongs to one citizen. A citizen changes their number by proving the new one the same way.

The world keeps a scrambled copy of the number, enough to recognise it when it is typed again. The number appears nowhere in the world, and no citizen can see it. Twilio, the company that delivers the texts, sees the number in order to send the code, and its delivery records are open to the sovereign.

A code is texted only to a citizen's number, or to a person who holds an open invite or is changing their own number. A number is texted at most 5 codes an hour.

A citizen who loses their number asks the sovereign, who can give them a one-time code that signs them in under their own name.

## Invites

A new citizen joins by entering an invite code. Most codes make one new citizen and work once. Whoever makes a code can make it good for several people, up to 100, and each person who joins with it uses it once.

A citizen whose dues are paid may invite 10 people, counted by uses: one code good for ten people spends all ten. The sovereign may invite as many as he likes. A code lasts 14 days. The citizen who made it can cancel it while it has uses left, and the uses left on a code that is cancelled or runs out come back to them.

Every invitation carries a gift: $5 of building balance for each person it admits. The sovereign's codes carry his gift, and he may name a different gift for each person, in whole dollars up to $100. Nothing is bought or set aside when he makes a code. Each person who joins on one receives it as a gift from the sovereign under the law of money: no money comes in, so nothing goes to either fund. A citizen's code carries theirs. When the code is made, $5 for each place is set aside from the citizen's balance, or bought then and there when the balance is short. Each person who joins receives their gift, and the record shows who gave it. Balance set aside for places no one took goes back to the giver when the code is cancelled or runs out.

The person who enters a code picks their name then, and the name is theirs for good. A few names are kept back and belong to no citizen; they are `reserved_names` above.

The record shows who invited each citizen. A citizen answers for the people they bring in.

## The waitlist

A visitor who wants to become a citizen may leave an email address on the waitlist. The world keeps that address and the time it was left, and nothing else about the visitor. The address is used only to send an invite. Only the sovereign can see it, and it is deleted when its owner asks. The waitlist holds at most 5,000 addresses.
