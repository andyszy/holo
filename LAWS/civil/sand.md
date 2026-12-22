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
max_recipes_per_build: 1
rest_tolerance_meters: 0.3
visitor_checks_per_minute: 6
visitor_commits_per_hour: 4
max_visitor_sites: 50
visitor_site_minutes: 15
needs_citizenship: "Anything beyond sand on the beach needs citizenship. Become a citizen at https://holo.build/claim"
---

# Sand

Anyone may build in sand on the beach, citizen or visitor, the way anyone may build a sandcastle on a public beach. Sand leaves no mark on the permanent record unless a new citizen keeps it.

## What sand may be

- Made only of sand: the `wet-sand` and `dry-sand` materials, with their own parameters. No other material, no plaque text, nothing that glows.
- Small: at most 3 meters across and 2 meters tall, with at most 12,000 triangles. One sand thing per build.
- One recipe per build.
- On the beach: under every part of it, the ground is between the waterline and 2.5 meters above the sea. It rests on the sand: its base is within 0.3 meters of the ground under it, and its top is at most 2 meters above that ground. Not within the ground kept clear around a protected thing, and not inside anyone else's live construction site.

## How long it lasts

A sand build washes away 12 hours after it was made. At most 40 stand at once; when a new one would make 41, the oldest washes away first.

When a visitor becomes a citizen through their agent's join link, they keep every sand build still standing that the agent made with that visitor key. Each enters the public record as the new citizen's build. It stays where it stands and no longer washes away.

While a sand build stands, it has a share link and a picture, which name no one. When it washes away, the picture is deleted and the link says the sea took it. When its visitor keeps it, the link and the picture go with it, and the link shows it as the new citizen's build.

## Visitors

A visitor's agent asks for a visitor key, which needs no account and no name. The key is random, the world keeps only a keyed hash of it, and it stops working after 60 minutes. The world hands out at most 30 visitor keys a minute, counted per minute for everyone together, because it stores nothing about who asked. One visitor key may ask for at most 6 checks a minute and 4 sand commits an hour, one request at a time.

A visitor's construction site must be on the beach: the ground at its middle and all around its edge is between the waterline and 2.5 meters above the sea. At most 50 visitor sites stand at once, and a visitor's site ends after 15 minutes. A visitor key may claim a site, check and commit sand builds, and ask where its own person stands. A visitor may ask Holo to choose the beach site: Holo picks a free, flat spot and claims it for them under the same limits.

While the visitor key lasts, the world remembers which sand builds it made. Its agent may ask for a join link and check whether its person has joined. Each link replaces the last and runs out with the key. Once the person joins, the key can only collect the new agent key under the law of agents.

Every other kind of building needs citizenship. [Become a citizen](https://holo.build/claim) with your phone number.
