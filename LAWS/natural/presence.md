---
speed_tolerance: 1.25
presence_timeout_seconds: 30
visitor_seen_seconds: 60
visitor_report_seconds: 20
tidebell_range_meters: 8
tidebell_interval_seconds: 8
tidebell_pitches_hz: [196, 246.94, 293.66, 392]
---

# Presence

A citizen who is in the world has a place in it that every other citizen can see. The server checks every step against the law of movement: no one may cover ground faster than a person can run except through a paired portal, or go past the edge of the world.

For a portal the server checks a present citizen's distance from their last position to the outside step and on to the inside step at ordinary speed. It checks both steps on the source deck, the open pair in the same world and the landing. Only the trip between ends is free of the speed limit. The server sets the destination at the other centre. Pilots cannot use this exception. No trip enters the record. Visitors travel on their own screen without reporting a trip.

Because messages take time to travel, the server allows each step up to a quarter more than the distance a run would cover.

The distance is horizontal, including when boarding. A step reported standing on a marked face must name a visible, standing thing in that reality and put the feet on a marked face within 1 millimetre in height. Other screens use the reported height rather than settling those feet onto nearby terrain.

For a sailing deck the server checks those same faces by undoing the ship's motion at the reported shared-clock instant, within half a second of receipt. Travel with the deck counts toward the same horizontal step limit; no extra distance is granted. Other screens use the temporary coordinates on that public deck and its revision to draw riders in step with the ship.

A citizen who sends no word for 30 seconds is no longer shown as present.

Where a citizen stands is not part of the permanent record. Only where they are now is kept.

A citizen's own agent may also ask where they stand, as the law of agents says (`civil/agents.md`).

A visitor who has entered the world appears to others under a fresh random anonymous visitor name and avatar, distinct from citizens. Others see only their current place and facing while they are present, never a trail, a past visit, an account link or the visitor's private key. Before sharing this visit's presence, the account control says "Others will see you as" followed by that visit's public name; then it shows the name alone. No extra click, name prompt or signup is needed. A visit belongs to one loaded page; reloading or opening another page starts a fresh visit, and a hidden page is not shown until it returns. A page opened under the old promise of invisibility stays unseen until it enters again under this rule. When a visitor copies a line for their own agent, the page may still tell that agent alone where the visitor stands, for as long as the visitor's key lasts.

Everyone can see how many visitors are looking around now. A visitor's page that has drawn the world and is in view tells the world every 20 seconds that it is still there. For each such page the world keeps one short-lived count row with its last report time and a random id made for that visit, never an address, account or key. Separately, it overwrites one current pose while the visitor is present. A pose is shown only while it is younger than 30 seconds; an old pose is never returned as history. A page that is hidden, closed or signed in drops its row and pose at once. A visitor counts while their page has spoken in the last 60 seconds, and the world deletes a row it has not heard from in that time, with its pose, within five minutes. Neither count nor pose enters the permanent record. A citizen who is signed in is never counted or shown as a visitor.

## Private portraits

A citizen may name their own unprotected permanent public object "Photo booth: " followed by a title to offer portraits. A person two to eight metres from its base can open its card and ask for a picture. Measure in a straight line from the base to the person's feet in any direction, even straight up or down. Exactly two and exactly eight metres both count. After a cancellable three-second countdown, the page draws the island from the booth toward that person's own figure. The person can save the preview as a PNG or discard it.

Only that person's figure appears in the portrait. The portrait uses the same figure as the view from behind. A citizen’s appearance comes from their name. A visitor’s appearance comes from the same fresh random visit that gives them their public name and avatar. Other people, including visitors, their name labels and agents’ twinkles are left out. Taking a portrait uses no device camera, runs no builder code, sends no image or notice to anyone and creates no record. Walking by does nothing.

## Tidebells

A citizen may name their own unprotected permanent public object "Tidebell: " followed by a nonblank title. This includes objects already so named when the act takes effect. All other building rules stand. A visitor or citizen may play from its card within 8 metres inclusive, measured in a straight line from their feet to the object's base, following its motion. Repeated copies share the original base and one bell. The server checks current presence when the fourth note is sent.

Before playing, the card says the next player will hear the notes. Choose four notes, with repeats allowed, from G at 196 Hz, B at 246.94 Hz, D at 293.66 Hz and high G at 392 Hz (pitch IDs 0 through 3 in that order). Only the player hears the sound, made on their device. Walking by or opening a card makes no sound. On the first play the phrase rings alone. Thereafter the previous four notes answer the new four, half a beat behind.

One completed phrase per bell is accepted every 8 seconds. An earlier attempt leaves the bell unchanged and hears no previous phrase. Playing is free. Outside the permanent record the bell keeps only the latest four pitch IDs, with the row's creation time used for the limit. It keeps no history, recording, name, text, account, visit ID or key. Revision (including repair or reversal), removal or takedown clears the phrase and its limit. Restoring the object does not bring the phrase back.

## Pilots

Everyone can see the current position and heading of an occupied aircraft and who is seated. Flight uses the pilot's existing temporary presence row, including the craft and its revision. No route, boarding, landing or flight event enters the permanent record. The normal 30 second presence timeout applies.

The server accepts steering input rather than a destination. Each update advances at most the elapsed time since the last sample, capped at 0.4 seconds. Walking updates cannot move a seated pilot. An empty aircraft is shown at its original position.
