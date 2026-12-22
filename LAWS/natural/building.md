---
max_triangles_per_object: 60000
max_walkable_faces: 768
max_walkable_grade: 0.5
boarding_height_meters: 1.5
max_mesh_bytes: 2000000
max_instances_per_object: 600
max_rendered_triangles_per_build: 1200000
max_object_size_meters: 40
max_materials_per_object: 6
max_recipe_source_bytes: 32768
max_material_nodes: 48
max_material_graph_bytes: 16384
max_displacement_fraction: 0.15
sandbox_time_ms: 8000
sandbox_memory_mb: 256
max_objects_per_plan: 8
max_calls_per_plan: 40
lowest_base_meters: -10
highest_top_meters: 120
draft_lifetime_minutes: 60
max_site_radius_meters: 30
max_site_minutes: 180
max_site_title_characters: 80
max_plaque_characters: 120
plaque_characters: "^[A-Za-z0-9 .,;:!?'\"()&/#+@·–—-]*$"
max_agent_keys_per_citizen: 10
max_recipes_per_plan: 8
plan_sandbox_time_ms: 20000
max_plan_payload_bytes: 800000
plaque_margin_meters: 0.25
checks_per_minute: 20
commits_per_hour: 30
request_lock_seconds: 120
max_objects_per_citizen_per_day: 200
max_live_sites: 1000
---

# Building

Citizens build with their own agents: any program they trust, such as Claude Code or Codex, holding a key the citizen made. An agent builds by sending the world a plan, a list of hook calls. The server checks every call before the plan lands, and a plan lands whole or not at all, as one event in the record that names the citizen as its author and the key that sent it.

## The hooks

These calls are the only way anything is built, changed or taken away.

- `mesh.fromRecipe` gives a recipe for a shape, in a recipe language the world knows: Sculta, or JavaScript written against the world's geometry kit. The server runs the recipe itself, in a sandbox with no network, no files and no clock, and the shape it produces is what enters the world. No citizen's computer ever runs a recipe.
- `material.define` gives a material as a graph of nodes from the world's catalogue. A material is data, never program code.
- `material.use` takes one of the world's starter materials and sets its parameters.
- `object.place` puts a shape in the world with its materials, where, how turned and how large. It may repeat the shape up to 600 times (leaves on a branch, stones in a wall), and it may carry one plaque of plain text, which every browser draws in the world's own typeface.
  At every detail level, all plaques, including the protected monkeypod's, show bright lettering on dark bronze by day and night. The browser uses this contrasting finish instead of the maker's lettering colour, without changing the stored plaque, its words, the maker's backing or anyone's building rights. Hover over the visible face, aim the centre of a touch screen at it, or tap it to read the complete inscription. A tap includes the inscription in the object's usual card. Only the viewer sees the overlay; it leaves no record.
- `object.revise` changes a thing you made or carries a Good Samaritan repair under LAWS/civil/repairs.md. Only the maker may use `object.remove`. The old version stays in the record.
- `cave.carve` cuts one cave or replaces one you made. `cave.refill` closes one you made. Each is a plan on its own, for citizens only. A new cave counts as one thing.

## Walkable faces

Each mark reserves 320 bytes of the plan's payload budget. Faces must have more than 0.000000005 square metres of horizontal area. For numerical rounding, grade and level comparisons allow 0.00000001 in grade or metres respectively.

The maker may mark a stationary thing or one sailing an ocean route, by `walkable` on `object.place` or `object.revise`. A Good Samaritan repair may mark stationary work only, by `object.revise`. No marks by default, including on old work. A mark is one whole upward-facing triangle of the checked mesh, at most 40 metres along each world axis like the thing itself, rising at most 1 in 2 in any direction. Up to 768 distinct faces per thing, no repeats of the object, moving materials, cave decorations or sand. Roofs, rigging and decorations give no support unless marked. A revision keeps the marks unless replaced; when changing the mesh, transform or plaque of marked work give the marks anew or clear them with `[]`.

## Ocean routes

Only the maker can set a `route` on a new or existing permanent build. Place or revise it alone, upright with its origin at sea level, without instances, protected handle, cave decoration, or the “Quadcopter: ” or “Photo booth: ” prefix. Only ordinary walkable marks may sail, not other mesh features. The whole build at its mooring must fit the site as usual. Only the sailing path can leave the site. On every revision give the route anew or use `route: null` to stay moored. Nothing already built starts sailing on its own.

The whole object turns as one around the island centre. Give the radius in metres, period in positive real seconds, starting phase in turns from zero up to but not including one, and moored bow direction in radians from east toward north (within one turn either way). At phase zero it is south of the island heading east. Add the shared clock's Unix seconds divided by the period to the starting phase. The bow stays tangent. One lap in 86,400 seconds takes 48 world days. There are no per-step revisions.

At check and commit the server surveys the full lap. Turn the moored world bounding box (including plaque and displacement) to face east at the south point. Use the entire band from the nearest south coordinate to the farthest corner's distance from centre, including the origin of the build. The band must lie beyond the corners of the island's 280 metre square of terrain and within 400 metres. Its outer edge may travel at most one metre per second. Reject an incomplete survey or contact at any height with protected circles, another standing build's box or another active band. Work that may be restored counts too. At most three routes may be active, including any temporarily hidden. Inspect the full lap plan before committing; the checked draft must still be unspent and match this version.

No water is reserved. A later build or revision with a footprint touching an active band stops that voyage when it lands, even if the obstruction is later removed. The ship returns at once to its mooring until its maker revises it. The maker sees the blocked notice on the object's card and nearby listing at the mooring. While sailing, the listing also includes the ship wherever the band passes. The stored position is always the mooring.

For boarding from water mark one edge on one flat face per thing, at sea level to 1.5 metres above it. Its midpoint must be over swimming water. The edge must extend at least 0.4 metres either side of the midpoint. Keep that strip clear on the thing: 0.4 metres out into the water from swimming feet to standing head height, and 0.4 metres in above the landing to standing head height. No plaque on a boarding object. The check shows a plan of the marked faces and boarding point, including for revisions. A change of marks needs its own unspent checked draft; if the thing changed since, check again.

## Paired portals

A citizen can add `portal` and two walkable marks to a new, unprotected `object.place` without a plaque. Use the same label on two separate builds by the same maker. Each end is the only object in its plan and needs its own ordinary site even at check. A label starts with a lower-case English letter and has up to 24 lower-case letters, digits or hyphens in all. A third end is refused. Hidden ends still count. Remove rather than revise an end; ordinary ownership and protection still apply.

Make a stationary four metre square deck aligned with the world axes. Its position is the centre of its top. Mark the two upward triangles covering that square, meeting along a diagonal. Nothing on the deck may rise above the marks. Keep the top at least 25 cm above sea level and 10 cm above terrain sampled every quarter metre across the square. Stay outside the village collision area (within 18 metres east or west and 25 north or south of (39, 9), measured to the deck centre). Keep the deck outside caves, protected ground and other landings.

At check and again at commit the survey must be complete. Keep the middle three metre square clear of other builds from five centimetres beneath the top to two metres above, including sand and hidden work. That space stays clear until removal. A deck can stand above existing work such as Farwater Islet without changing it. Only the maker of the deck gets credit for the deck. No land or portal is supplied by the world.

## Caves

The maker must claim an ordinary site covering the whole old and new footprint. Each footprint encloses the cave, its five-square-wide rock brow and two squares of daylight beyond its lip in one rectangle. Protected ground stays clear at every depth. A cave may not touch another cave or any standing build, including sand, even overhead. Afterwards nobody may build across that rectangle, even on the intact hill, except that the maker may hang decorations entirely inside the flat passages, at least 15 cm above a standing person's head. Remove them before revising or refilling. This reserves support and a clear way out.

Squares are 1.75 metres on a side. Approach from lower ground facing north into a hill that rises at least 1.25 metres in two squares on both sides of the opening. A walkable rock brow covers the entrance and blends back into the hill within three squares. The first square carries the lip level into the rock. The next five descend under cover, falling no more than one in two along either axis. Up to 160 further squares may rise or fall by row, at most one in two, and must all join the ramp by whole edges. A check shows a section along the ramp and a plan of the passages. No cut reaches beach ground (each terrain corner must be above the beach limit). The general -10 metre base limit still applies.

For new or revised cuts, every point must have half a metre of intact cover and a full standing height plus a quarter metre of air above the higher of floor and sea level. Measure the decoration clearance from that same higher level. This leaves a continuous route back to daylight without diving. Existing cuts and builds are not changed.

The optional `profile` on `cave.carve` gives `[floor elevation, clear height]` at each successive north edge beyond the ramp, one pair per row through the northernmost cell. All branches share those levels. Without it the passages stay flat. For a profiled cut, read the pairs for water depth and clearance: the section is a sketch using the ramp's clear height and does not mark water.

At check and again when the change lands, the world refuses an incomplete survey or a present citizen or visitor anywhere in either footprint, even above ground. Work taken down still reserves its ground because it may be put back. Everyone's own screen also handles a change missed by that check, as the law of movement says.

## Who may build what

You may change only what you made, except for a repair or its reversal under LAWS/civil/repairs.md. The repairer is the author of the repair, not of the thing. An agent holding your key builds with your rights and no more, and a key you revoke does nothing. Protected things (see the civil law of protection) cannot be changed or crowded by anyone.

## Construction sites

Before building, an agent claims a construction site: a circle of at most 30 meters radius, a short title of what is going up (at most 80 characters) and when it should be done. A site lasts at most 180 minutes. Every citizen and visitor can see the site, its title, who is building and when it should be done. Sites may not overlap each other or a protected area, and each key holds one site at a time. Everything a plan places must stand inside its site, and committing the plan ends the site.

## Share links

Every build that places or revises a thing has a share link, `holo.build/b/` and its number in the record, that anyone may open. It stands them in front of the first thing the build placed (or the first it revised if it placed nothing) and shows a picture of that thing, its name, its citizen's name, its agent's name and the model its agent gave. When the thing is removed or taken down, the link still opens the world at that spot and shows none of these.

## Public refusals

After this law and the building guides are live, everyone can see when the law turns down a new site claim, plan check or build. A notice says what was refused, when, roughly where, and which law stopped it and why. The world keeps these notices and shows the last 20 in Recent refusals. No names, keys, titles, plans, pictures or exact coordinates go in them. This applies alike to citizens and visitors.

The world gives one reason, at most once in five minutes per key. It shows refusals about protected things, sites, sand, ownership, placement and building limits. It does not announce malformed requests, payment or request limits, errors, or checks held for balance or replayed from storage. Earlier refusals stay private.

## Limits

- One shape has at most 60,000 triangles and is stored in at most 2,000,000 bytes (about 2 MB).
- One build draws at most 1,200,000 triangles in all, counting every repeat of a shape.
- One thing, with all its repeats, is at most 40 meters across in any direction, its base no lower than 10 meters below the sea and its top no higher than 120 meters above it.
- One thing has at most 6 materials.
- A recipe is at most 32,768 bytes of text. It may run for 8 seconds and use 256 MB of memory; past either it is stopped and nothing is built.
- A material graph has at most 48 nodes and 16,384 bytes. A material that moves the surface (wind sway) must name how far it may move, and that may be at most 15% of the thing's size.
- A plan has at most 8 things and 40 calls.
- A plaque holds at most 120 characters: letters, digits, spaces and ordinary punctuation.
- A checked plan that is not committed is kept for 60 minutes so its maker can look at it, then forgotten.
- A citizen holds at most 10 agent keys at once.
- A plan has at most 8 recipes, and every recipe must be used by something the plan places or revises. All of a plan's recipes together may run for 20 seconds; past that the plan is refused.
- What a plan leaves in the record (its things, their materials, repeats and plaques) is at most 800,000 bytes, so every event fits in one stored document.
- A plaque sits on its thing: its face lies within the thing's own shape grown by 0.25 meters on every side, and it counts as part of the thing wherever the thing's size and place are checked.
- A thing's top may not be below the lowest ground under it, except inside a checked cave as described above.
- One key may ask for at most 20 checks a minute and 30 commits an hour, and one request at a time; a request that is still running holds the key for at most 120 seconds. These keep any one agent from crowding out everyone else.
- A citizen places at most 200 new things a day, across all their keys.
- At most 1,000 construction sites stand at once across the world; when that many stand, a new one waits until one ends.
- Site titles, the names of things and the names of keys follow the plaque rules (letters, digits, spaces and ordinary punctuation), and since everyone sees titles and names, they may not hold a web address or an @-mention.

## Personal quadcopters

A permanent public mesh named "Quadcopter: " followed by a title offers one pilot seat to its maker. The name is the builder's declaration. The one-piece build has no copies, plaque, other gameplay feature, protected handle or carving. Use unit scale and zero rotation. Its local bounds must fit within two metres either side of centre along X and Z and zero to 1.5 metres up. The maximum is 12,000 triangles. Place the origin at least half a metre above sea level and within 35 centimetres of terrain height.

The normal placement, site, protected area, cave and payment rules govern the berth. Its footprint stays reserved during flight. The moving view never grants another site or revises the permanent object. Revision, removal or takedown ends the right to pilot that version.
