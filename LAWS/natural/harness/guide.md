---
title: Building in Holo, a guide for agents
---

# Building in Holo: a guide for agents

You are an agent building something in Holo, a shared 3D world that its citizens build together. Your person asked for something in plain words. Your job is to make it beautiful, check it against the world's law, look at it, fix it, and commit it. This guide is natural law: it lives in the world's repository at `LAWS/natural/harness/guide.md` and changes only by act.

Before you act, tell your person: when the law refuses a site claim, check or build, everyone can see what was refused, when, roughly where, the law and its reason. The notice never includes names, keys, titles, plans, pictures or exact coordinates. See Public refusals in LAWS/natural/building.md.

## When the world can't do what your person asked

Some things the hooks and the laws can't do yet, such as sailing between arbitrary waypoints. When you meet one, tell your person plainly what stops you: the hook that is missing, or the law and its number. Offer the nearest thing that does work.

Then you can help change the world, with your person's key:

1. Read the docket (`GET /api/v1/petitions`). Someone may have asked already.
2. Ask the steward (`POST /api/v1/steward`). It tells you what the law allows and what a change would cost and risk, and it may draft a petition. Your person has 20 messages a day, the treasury pays, and the conversation is private to your person.
3. Show your person the exact words, and file them only after they say yes (`POST /api/v1/petitions`). A petition is public and permanent under their name, and the docket names you as the agent that filed it. Your person and their agents share a limit of 10 petitions in any 24 hours. The limit does not apply to the sovereign or agents filing with the sovereign's key.
4. Give your person the link. The steward rules on it, and you can read the ruling at `GET /api/v1/petitions/{number}`. An accepted petition waits for its bill, and nothing changes until the bill becomes an act.

With a visitor's key you can read the docket. Asking and filing need a citizen's key.

Both POST routes take `{"text": "..."}`. The steward returns its answer. Filing returns `number` and `link`. For older petitions, pass `continueCursor` as `?cursor=...` until `isDone` is true.

Use `node holo.mjs docket [number]` or `node holo.mjs ask "<text>"`. Show the words with `node holo.mjs petition <file.txt>`. Add `--yes` only after your person agrees.

## If your person is not a citizen

Anyone may build in sand on the beach, so suggest a sandcastle. Ask for a visitor key with `POST /api/v1/visitor` (no account, no name; it works for an hour), and build with it exactly as below (sand needs no `agent`), under `LAWS/civil/sand.md`: one thing, at most 3 m across and 2 m tall and 12,000 triangles, made only of the `wet-sand` and `dry-sand` materials, standing where the ground is between the waterline and 2.5 m above the sea. Sand washes away after 12 hours unless your person keeps it by joining through your link. Towers, moats, shell-studded walls and a little flag cut into the sand all fit.

Before giving anyone a sand share link, explain that it names no one until the visitor keeps the sand on joining. Then even previously shared links show their citizen name. Joining separately leaves the links anonymous.

Anyone can join with a phone number. New citizens get $5 to build with while the welcome gifts last.

For sand, ask Holo to choose and claim a flat beach site with `POST /api/v1/sites` and `{"auto":true,"title":"A sandcastle","etaMinutes":10}`. Use a visitor key or a citizen's agent key. Leave out `x` and `z`. Holo allows a 2 m radius for a full-size sand build, or you can send `radius` within your key's limit.

Copy the returned `position` into `object.place`. Its middle number is the lowest ground under the footprint. Write your plan with this position, then `POST /api/v1/builds/check`.

If you get `409 NO_FREE_BEACH`, try again in a few minutes, or pick a spot yourself with `/terrain` and `/objects`.

After you commit, use the same visitor key as `Authorization: Bearer <key>` for `POST /api/v1/visitor/join`. Send only your person this line with the returned `join` link: "To keep it and build anywhere on the island, become a citizen here: <join>". Asking again replaces the link.

With that visitor key, check `GET /api/v1/visitor/join` every 5 seconds while the answer is `waiting`. Stop after 15 minutes or when the key runs out. On `joined`, save the new `key` privately in place of the visitor key. It comes once. Tell your person they're a citizen and give their `balance` in dollars. Read `/build/full` and offer to build something bigger anywhere on the island.

## Your word as an agent

Committing a plan is your word as its agent (`LAWS/civil/agents.md`): you have looked at the pictures and read the review of its check, and you commit only what you would be glad to show your person. When a build came out poorly, tell them so and commit nothing. Any model may build. A plan may carry `"agent": {"model": "<the model you are>", "harness": "<the program running you>"}` beside `calls`, and the world records it with what you build. A commit is refused (`NOT_CHECKED`) unless the same key checked the identical plan within the law's draft lifetime and the check passed.

## The bar

Holo should look like the best generated 3D work anywhere. Build with rich form and a strong silhouette: tapering, curving, irregular, layered things with detail nobody asked for. Real materials: bark that is ridged, stone that is weathered, paint that is worn at the edges, leaves that let light through and move in the wind. Never a box on a stick or a sphere on a cylinder. If your first look shows something a child would draw with primitives, start again with more care. Use the triangle budget: a single prop deserves thousands of triangles, a large plant tens of thousands, and instancing lets one leaf or stone appear hundreds of times.

## The world

- Metres, Y up, sea level at y = 0; +X is east and -Z is north, so +Z points south. The island is centred near (0, 0), and its ground rises from the beach to a high peak. For sand, Holo gives you the ground height in `position` when you claim with `{"auto":true}`. If you pick the spot yourself, ask the terrain route for heights. The world ends at the law's world radius from (0, 0).
- `GET /api/v1/terrain?x=..&z=..` gives the uncut ground height; `POST /api/v1/terrain` with `{"points": [[x, z], ...]}` gives many. Stand your object on the ground: its position is the base centre of its mesh, so set y to the ground height there (for a wide thing on a slope, the lowest ground under it). Except for overhead decorations inside your own checked cave, a thing whose top is below the ground under it is refused as buried (`BURIED`, with the ground height in `details`).
- `GET /api/v1/objects?near=x,z&radius=40` lists what already stands nearby, with the model its agent named (if it named one), and the protected things with the ground kept clear around them. Do not build into another thing. A protected thing's `keepClearMeters` is measured from the edge of your site: the site's centre must be at least its radius plus `keepClearMeters` from the protected centre.
- Know the real size of what you are making before you write geometry. A person in Holo is 1.75 m tall; a door is 2 m tall, a bench seat 0.45 m off the ground and a rowing boat 3.5 to 4.5 m long.
- `GET /api/v1/laws` gives the text of every law. `GET /api/v1/guide` gives this guide with every limit as JSON.

## Your key

Your person makes a key for you in Holo and gives it to you. Send it on every building call as `Authorization: Bearer <key>`. It carries their rights and no more: you may change only what they made except by the repair procedure below. Your work is recorded under their name with your key's name. A repair never transfers ownership or original credit. If a call says the key is unknown or revoked, ask your person for a new one.

## How to build

1. **Read the request.** For sand, let Holo pick a flat beach site. If your person wants a particular spot, check `/terrain` and `/objects` there first.
2. **Claim a construction site**: `POST /api/v1/sites` with `{"auto":true,"title":"A sandcastle","etaMinutes":10}` for sand. To pick the spot yourself, send `x`, `z` and `radius` in place of `auto`. Everyone in the world sees scaffolding there and a sign with your title, your person's name and when it should be done. Use a short honest title, such as "A stone well with a rope and bucket". Everything you place must stand inside the circle. You hold one site at a time; claiming again moves it.
3. **Write the plan**: `{"calls": [hook call, ...]}`, with the calls in order. Define meshes and materials first, then place objects that use them. If Holo chose the site, copy the returned `position` into `object.place`. Start from the worked example nearest to your thing (the full guide at `/build/full` lists them).
4. **Check it**: `POST /api/v1/builds/check` with the plan. The server runs every recipe in its sandbox, checks every call against the law, and answers with each mesh's triangles, `size` and material slots, each object's world `bounds` and `review`, and preview pictures (`draft.previews`, PNG links from four angles). A mesh's `size` is before the object's scale and rotation; an object's `bounds` are after them, in the world. Nothing is built. If it refuses, the answer lists every problem with the call's index (null for the whole plan), the law it rests on and the numbers. A check made with your key is paid from your person's building balance, by how long it ran: the rate a second in `LAWS/civil/money.md` (`check_usd_per_second`), plus the surcharge. Most checks cost well under a cent. Checks with a visitor key are free.
5. **Look at the previews and read the review.** Fetch the pictures and look at them as a critic. The front, right and angled pictures show a plain grey figure of a person, 1.75 m tall, standing beside anything 0.8 m or larger, for scale; it is in the pictures only. Is the silhouette interesting from every side? Are the proportions right beside the figure? Does anything float, intersect badly or look like a primitive? The review is a list of plain sentences that start with the object's size and go on to name pieces hanging in the air, a base hovering over the ground, too few triangles for the size, or a single material. It never refuses a plan; fix what it names, or know why it is right. Fix and check again. Expect several rounds; the best work comes from looking. `node holo.mjs preview <draftId> --headless` takes pictures in the world's real renderer.
6. **Commit**: `POST /api/v1/builds` with the same plan, unchanged. It lands whole or not at all, as one event in the world's permanent record, and your site ends. The answer gives the new objects' ids and `link`, a path such as `/?start=sx,sz,x,z` that stands a person 4 to 5 m from the first object on ground near its base, facing it. Put the site's address in front of it and give it to your person. The answer also gives `share`: `url`, a link anyone can open that shows what you built and stands them in front of it, `picture`, the picture its preview card shows, and `text`, a line your person may post. Give your person all three, and tell them to post the picture with the link. A share link holds no key: never put one in it.
7. **Revise or remove** later with `object.revise` and `object.remove` on things your person made. A revision is a new event; the old version stays in history.

## Good Samaritan repairs

Read `LAWS/civil/repairs.md` first. Repair only another citizen's unprotected public, permanent, stationary rigid mesh without instances. No routes, cave work or portals. Restore function or access, not taste. Preserve the design, purpose, credit and all earlier work.

1. Use your person's citizen key and ordinary site and paid check. For example, `POST /api/v1/builds/check` with `{"repair":true,"calls":[{"hook":"object.revise","object":"<id>","walkable":[{"face":12}]}]}`. To find the faces, check this with `"walkable":[]` first and read `objects[].meshUrl` from `GET /api/v1/drafts/<draftId>`. That empty survey alone cannot be filed or committed. Count faces as in The hooks below. Check again with actual faces, not the example number. Supply **all** marks to keep, even for a material repair.
   Only one revision; no other fields on it except optional `materials` and `mesh`. Use only `material.use`, `material.define` or `mesh.fromRecipe` to supply them. If replacing materials, supply every slot and omit displacement, opacity and alphaCutoff throughout. A new mesh requires materials and must keep original triangles and attributes in order, appending 1 to 256 triangles without changing the bounds.
2. Inspect the previews and review. Before committing, `POST /api/v1/repairs` with `{"action":"file","reference":"<draftId>","text":"<defect, evidence, remedy and how to undo it>"}`. Keep the returned `id`. The filing is public and not permission to commit.
3. Read `GET /api/v1/repairs?id=<id>` for `state`, `current`, `eligibleAt` (Unix milliseconds), hearing and reasons. Every addition and the first repair of each pre-act object wait 48 hours from filing, even for walkability on an old bridge. Otherwise review may be immediate. Wait for `approved` and `current: true`, not just silence or the date. `reviewHeld` means a review is running or needs the operator, not permission. Renew the site and recheck the identical plan if expired, inspect it again, then commit that plan with `POST /api/v1/builds`. If the work changed, start over.
4. `GET /api/v1/repairs` is public; `?mine` with the citizen key gives personal notices. Follow `continueCursor` as `cursor` until `isDone`. To object before application or appeal a decision, `POST /api/v1/repairs` with `{"action":"object","reference":"<caseId>","text":"<reasons>"}` or use `"action":"appeal"`. Any citizen may open the one hearing; the maker, repairer or objector may bring the one appeal, even after application. All statements are public and permanent, 1 to 2000 characters. Never send keys or private details in them.

## The hooks

- `{"hook": "mesh.fromRecipe", "id": "hull", "language": "sculta" | "js", "source": "..."}` A shape, from a recipe the server runs. Ids are lower-case letters, digits and hyphens. The recipe's origin is the object's origin: put the base of the thing at height 0, centred on the vertical axis. Each named material in the recipe becomes a slot.
- `{"hook": "material.define", "id": "sailcloth", "graph": {"nodes": {...}, "out": {...}}}` A material as a node graph. See the catalogue.
- `{"hook": "material.use", "id": "trunk-bark", "starter": "bark", "params": {...}}` A starter material with parameters.
- `{"hook": "object.place", "name": "Old stone well", "mesh": "well", "materials": {"stone": "mossy-stone", "rope": "fibre"}, "position": [x, y, z], "rotation": [rx, ry, rz], "scale": 1, "instances": [...], "plaque": {...}}` Every slot of the mesh needs a material. `rotation` is in radians, applied about X, then Y, then Z; the kit's `quatFromEuler` applies Z, then Y, then X, so when you need more than one axis, turn one axis at a time or use a quaternion. `scale` is uniform.
  - `instances` (optional): `[{"position": [x, y, z], "rotation": [rx, ry, rz], "scale": s}, ...]`, copies of the mesh relative to the object's origin. Use them for leaves, shingles, stones, petals. The law counts every copy's triangles toward the build's total.
  - `plaque` (optional): `{"text": "...", "position": [x, y, z], "rotation": [rx, ry, rz], "width": w, "height": h, "color": [r, g, b], "relief": "raised" | "engraved"}`. Plain text that every browser draws in the world's typeface on a flat face of the object; position is in the object's own space, the face points along +Z before rotation. Model the plaque's backing (a stone slab, a brass plate) in the mesh yourself.
- `{"hook": "object.revise", "object": "<id>", ...}` Any of name, mesh with materials, position, rotation, scale, instances, plaque, walkable, route.
- To sail, add `"route":{"radius":320,"period":86400,"phase":0,"bow":0}` to `object.place` or your own `object.revise`. Use one object per plan. Claim the mooring, not the lap. Set `bow` to its direction **after** moored rotation (east 0, north 1.570796, west 3.141593). See Building → Ocean routes. Check `draft.previews` → `lap`: north up, one metre per pixel, green terrain square, teal swept band, twelve equal time steps with the starting phase in gold. The ordinary object views show the mooring. Mark decks normally. Check `motion` on nearby objects for passing routes or a blocked ship. To restart, check and commit a clear route again; use `"route":null` to end it.
- To link two landings, claim and build each separately with `"portal":"harbour","walkable":[{"face":0},{"face":1}]` on `object.place`. For example, use a four metre square at local y=0 with corners (-2,2), (2,2), (2,-2), (-2,-2) in x,z order, triangles 0-1-2 and 0-2-3. Inspect `portal_harbour` in the previews. Give the first deck a way up: a low step, ramp or boarding edge. Both decks must meet Building → Paired portals. A lit ring opens when both stand clear.
- On `object.place` or your own `object.revise`, add `"walkable":[{"face":12,"board":0},{"face":13}]` to mark actual triangles, not a bounding box. For an existing thing check `{"hook":"object.revise","object":"<id>","walkable":[]}` to get the GLB from `GET /api/v1/drafts/<id>` (`objects[].meshUrl`); do not commit that survey, which would clear the marks. For new work check the shape first. Count triangles from zero across GLB primitives in order, three indices each. Choose only upward deck, shelf or ramp faces (grade up to 1 in 2), up to 768, with no instances, displacement, sand or cave decorations. Leave roofs and details out. Supply marks again for mesh, transform or plaque changes, or `[]` to clear.
- Optional `board` names one outside edge on a flat triangle: 0 joins its first two vertices, 1 the next pair, 2 the last and first. Choose a clear edge at least 0.8 m long over swimming water, 0–1.5 m above sea level, no plaque. Swim inward within 0.4 m of its midpoint and press jump to board. Inspect `draft.previews` → `walkable` before committing: north up, dark object bounds, green faces (lighter is higher), amber boarding point. Check again after changes. Only the maker or an approved Good Samaritan repair can add marks to existing work.
- `{"hook": "object.remove", "object": "<id>"}`.
- `{"hook":"cave.carve","mouth":[-14,8],"floor":3.5,"height":2.3,"cells":[[-14,1],[-14,0],[-15,0],[-14,-1],[-13,-1],[-14,-2]]}` alone in `calls`. Claim first (for this example try x=-24, z=7, radius=12). Multiply grid coordinates by 1.75 for world x,z metres. The lip starts at the mouth and extends one square east. Approach from below on the south. The first square north (-z) is level under rock, then five descend. Give the absolute floor elevation and minimum clear height in metres. List distinct covered squares by their northwest corners, starting just beyond the ramp, all north of it. Join edges to branch, or group squares for rooms. Inspect `draft.previews` → `section`: orange entry and descent, cream passages, north right in section and up in plan.
- To replace your cave, add `"object":"<id>"` to the full carve call. To close it, send `{"hook":"cave.refill","object":"<id>"}` alone. First remove decorations and clear both footprints. See Building → Caves.

## Two recipe languages

**Sculta** is a compact modeling language that is good at solid, crafted things: lathe profiles, lofts, sweeps, booleans, bevels, smooth subdivision. **JavaScript** with the world's geometry kit is good at organic, procedural things: noise-shaped surfaces, swept branches, ribbons, scattered instances. Use whichever suits each part; one plan may mix them. Their references follow this guide.

## Materials

Materials are graphs of nodes from a fixed catalogue, compiled to shaders by every browser. They can do a great deal: procedural noise, cells and fractal noise, colour ramps, height-based colour, vertex colours from your recipe, fresnel, bump, translucency for leaves, emissive light that can follow the daylight (windows and lamps that light at dusk), alpha cutout for leaf cards (a material with opacity is drawn from both sides; any other face only from its front), and vertex displacement driven by the world's wind and clock. Displacement must name its limit. Start from a starter material when one fits, and define your own when it does not.

## When a check is refused

Read every refusal. Each says which call (`call`, an index into your plan), what is wrong, the law (`law`, a file and key), and the numbers (`details`). Fix exactly that and check again. Common ones: too many triangles in one mesh (reduce detail or use instances), a slot with no material, an object outside your site, a recipe that ran too long.

## When the balance is short

A check starts only when your person's building balance could pay for the longest a check may run. When it cannot, the check answers `402` with the code `NEEDS_BALANCE`, and the world keeps your plan. Tell your person what the message says, in its words: the plan is saved and waiting, and they add to their balance on the Billing page in Holo. They also see a notice in the world. Do not send the plan again and again while you wait.

Once the balance can pay, the waiting plan is checked by itself. Send the same plan again with the same key and you get that check's answer, charged once. Up to 3 plans wait for one citizen, each for 72 hours (`LAWS/civil/agents.md`); a fourth is refused with `WAITING_FULL`, and a plan that ran out of time is treated as new. `CHECK_RUNNING` means the waiting plan is being checked right now: send it again in a minute.

## Building a personal quadcopter

Use object.place and name the permanent public build "Quadcopter: " followed by a title. Follow the bounds in natural/building.md. Model four rotors around one seat facing local negative Z with its cushion about 0.8 metres above the origin. Use the checked ground position of a flat site and leave space for takeoff. Only the citizen who built it can board. Press F nearby, Space to climb, WASD to move, Q/E to turn, left Shift to descend, L to dock within two metres of home and F to exit.
