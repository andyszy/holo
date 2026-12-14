---
materials: [wet-sand, dry-sand]
max_across_meters: 3
max_height_meters: 2
max_triangles: 12000
max_objects_per_build: 1
waterline_meters: 0
beach_highest_meters: 2.5
lifetime_hours: 12
max_sand_builds: 40
visitor_key_minutes: 60
visitor_keys_per_minute: 30
needs_citizenship: "visitors build in sand on the beach; this needs citizenship: holo.build is by invite only, enter an invite code or join the waitlist"
---

# Sand

Anyone may build in sand on the beach, citizen or visitor, the way anyone may build a sandcastle on a public beach. Sand is play: it washes away, and it leaves no mark on the world's permanent record.

## What sand may be

- Made only of sand: the `wet-sand` and `dry-sand` materials, with their own parameters. No other material, no plaque text, nothing that glows.
- Small: at most 3 meters across and 2 meters tall, with at most 12,000 triangles. One sand thing per build.
- On the beach: where it stands, the ground is between the waterline and 2.5 meters above the sea. Not within the ground kept clear around a protected thing, and not inside anyone else's live construction site.

## How long it lasts

A sand build washes away 12 hours after it was made. At most 40 stand at once; when a new one would make 41, the oldest washes away first.

## Visitors

A visitor's agent asks for a visitor key, which needs no account and no name. The key is random, the world keeps only a keyed hash of it, and it stops working after 60 minutes. The world hands out at most 30 visitor keys a minute, counted per minute without storing who asked. A visitor key may claim a site, check and commit sand builds, and nothing else. The world keeps no record of which visitor built what, beyond the key's hash while the sand stands.

Every other kind of building needs citizenship. Holo is by invite only: enter an invite code, or join the waitlist.
