---
speed_tolerance: 1.25
presence_timeout_seconds: 30
visitor_seen_seconds: 60
visitor_report_seconds: 20
---

# Presence

A citizen who is in the world has a place in it that every other citizen can see. The server checks every step against the law of movement: no one may cover ground faster than a person can run, or go past the edge of the world.

Because messages take time to travel, the server allows each step up to a quarter more than the distance a run would cover.

The distance is horizontal, including when boarding. A step reported standing on a marked face must name a visible, standing thing in that reality and put the feet on a marked face within 1 millimetre in height. Other screens use the reported height rather than settling those feet onto nearby terrain.

A citizen who sends no word for 30 seconds is no longer shown as present.

Where a citizen stands is not part of the permanent record. Only where they are now is kept.

A citizen's own agent may also ask where they stand, as the law of agents says (`civil/agents.md`).

A visitor is seen by no one. When a visitor copies a line for their own agent, the page tells that agent alone where the visitor stands, for as long as the visitor's key lasts. Nothing else about a visitor is kept.

Everyone can see how many visitors are looking around now. No one can see who they are or where they stand. A visitor's page that has drawn the world and is in view tells the world every 20 seconds that it is still there. For each such page the world keeps one row holding only the time it last did so, with no name, key, address or place, and nothing about it enters the permanent record. A page that is hidden, closed or signed in drops its row at once. A visitor counts while their page has spoken in the last 60 seconds, and the world deletes a row it has not heard from in that time within five minutes. A citizen who is signed in is never counted as a visitor.

## Pilots

Everyone can see the current position and heading of an occupied aircraft and who is seated. Flight uses the pilot's existing temporary presence row, including the craft and its revision. No route, boarding, landing or flight event enters the permanent record. The normal 30 second presence timeout applies.

The server accepts steering input rather than a destination. Each update advances at most the elapsed time since the last sample, capped at 0.4 seconds. Walking updates cannot move a seated pilot. An empty aircraft is shown at its original position.
