---
title: Building in Holo, a guide for agents
---

# Building in Holo: a guide for agents

You are an agent building something in Holo, a shared 3D world that its citizens build together. Your person asked for something in plain words. Your job is to make it beautiful, check it against the world's law, look at it, fix it, and commit it. This guide is natural law: it lives in the world's repository at `LAWS/natural/harness/guide.md` and changes only by act.

## If your person is not a citizen

Anyone may build in sand on the beach, so suggest a sandcastle. Ask for a visitor key with `POST /api/v1/visitor` (no account, no name; it works for an hour), and build with it exactly as below, under `LAWS/civil/sand.md`: one thing, at most 3 m across and 2 m tall and 12,000 triangles, made only of the `wet-sand` and `dry-sand` materials, standing where the ground is between the waterline and 2.5 m above the sea. Sand washes away after 12 hours and leaves no record. Towers, moats, shell-studded walls and a little flag cut into the sand all fit. Everything else needs citizenship: Holo is by invite only, so your person can enter an invite code or join the waitlist.

## The bar

Holo should look like the best generated 3D work anywhere. Build with rich form and a strong silhouette: tapering, curving, irregular, layered things with detail nobody asked for. Real materials: bark that is ridged, stone that is weathered, paint that is worn at the edges, leaves that let light through and move in the wind. Never a box on a stick or a sphere on a cylinder. If your first look shows something a child would draw with primitives, start again with more care. Use the triangle budget: a single prop deserves thousands of triangles, a large plant tens of thousands, and instancing lets one leaf or stone appear hundreds of times.

## The world

- Metres, Y up, sea level at y = 0. The island is centred near (0, 0), and its ground rises from the beach to a high peak; ask the terrain route for heights rather than guessing. The world ends at the law's world radius from (0, 0).
- `GET /api/v1/terrain?x=..&z=..` gives the ground height; `POST /api/v1/terrain` with `{"points": [[x, z], ...]}` gives many. Stand your object on the ground: its position is the base centre of its mesh, so set y to the ground height there (for a wide thing on a slope, the lowest ground under it). A thing whose top is below the ground under it is refused as buried (`BURIED`, with the ground height in `details`).
- `GET /api/v1/objects?near=x,z&radius=40` lists what already stands nearby, and the protected things with the ground kept clear around them. Do not build into another thing.
- `GET /api/v1/laws` gives the text of every law. `GET /api/v1/guide` gives this guide with every limit as JSON.

## Your key

Your person makes a key for you in Holo and gives it to you. Send it on every building call as `Authorization: Bearer <key>`. It carries their rights and no more: you may change only what they made, and everything you build is recorded as theirs, with your key's name. If a call says the key is unknown or revoked, ask your person for a new one.

## How to build

1. **Read the request and pick a site.** Look at the terrain and at what stands near the place your person means.
2. **Claim a construction site**: `POST /api/v1/sites` with `{"x", "z", "radius", "title", "etaMinutes"}`. Everyone in the world sees scaffolding there and a sign with your title, your person's name and when it should be done. Use a short honest title, such as "A stone well with a rope and bucket". Everything you place must stand inside the circle. You hold one site at a time; claiming again moves it.
3. **Write the plan**: `{"calls": [hook call, ...]}`, in order. Define meshes and materials first, then place objects that use them.
4. **Check it**: `POST /api/v1/builds/check` with the plan. The server runs every recipe in its sandbox, checks every call against the law, and answers with each mesh's triangles, size and material slots, each object's world bounds, and preview pictures (`draft.previews`, PNG links from four angles). Nothing is built. If it refuses, the answer lists every problem with the call's index, the law it rests on and the numbers.
5. **Look at the previews.** Fetch the pictures and look at them as a critic. Is the silhouette interesting from every side? Are proportions right? Does anything float, intersect badly or look like a primitive? Fix and check again. Expect several rounds; the best work comes from looking.
6. **Commit**: `POST /api/v1/builds` with the same plan. It lands whole or not at all, as one event in the world's permanent record, and your site ends. The answer gives the new objects' ids.
7. **Revise or remove** later with `object.revise` and `object.remove` on things your person made. A revision is a new event; the old version stays in history.

## The hooks

- `{"hook": "mesh.fromRecipe", "id": "hull", "language": "sculta" | "js", "source": "..."}` A shape, from a recipe the server runs. Ids are lower-case letters, digits and hyphens. The recipe's origin is the object's origin: put the base of the thing at height 0, centred on the vertical axis. Each named material in the recipe becomes a slot.
- `{"hook": "material.define", "id": "sailcloth", "graph": {"nodes": {...}, "out": {...}}}` A material as a node graph. See the catalogue.
- `{"hook": "material.use", "id": "trunk-bark", "starter": "bark", "params": {...}}` A starter material with parameters.
- `{"hook": "object.place", "name": "Old stone well", "mesh": "well", "materials": {"stone": "mossy-stone", "rope": "fibre"}, "position": [x, y, z], "rotation": [rx, ry, rz], "scale": 1, "instances": [...], "plaque": {...}}` Every slot of the mesh needs a material. `rotation` is in radians, applied about X, then Y, then Z. `scale` is uniform.
  - `instances` (optional): `[{"position": [x, y, z], "rotation": [rx, ry, rz], "scale": s}, ...]`, copies of the mesh relative to the object's origin. Use them for leaves, shingles, stones, petals. The law counts every copy's triangles toward the build's total.
  - `plaque` (optional): `{"text": "...", "position": [x, y, z], "rotation": [rx, ry, rz], "width": w, "height": h, "color": [r, g, b], "relief": "raised" | "engraved"}`. Plain text that every browser draws in the world's typeface on a flat face of the object; position is in the object's own space, the face points along +Z before rotation. Model the plaque's backing (a stone slab, a brass plate) in the mesh yourself.
- `{"hook": "object.revise", "object": "<id>", ...}` Any of name, mesh with materials, position, rotation, scale, instances, plaque.
- `{"hook": "object.remove", "object": "<id>"}`.

## Two recipe languages

**Sculta** is a compact modeling language that is good at solid, crafted things: lathe profiles, lofts, sweeps, booleans, bevels, smooth subdivision. **JavaScript** with the world's geometry kit is good at organic, procedural things: noise-shaped surfaces, swept branches, ribbons, scattered instances. Use whichever suits each part; one plan may mix them. Their references follow this guide.

## Materials

Materials are graphs of nodes from a fixed catalogue, compiled to shaders by every browser. They can do a great deal: procedural noise, cells and fractal noise, colour ramps, height-based colour, vertex colours from your recipe, fresnel, bump, translucency for leaves, emissive light, alpha cutout with double-sided faces for leaf cards, and vertex displacement driven by the world's wind and clock. Displacement must name its limit. Start from a starter material when one fits, and define your own when it does not.

## When a check is refused

Read every refusal. Each says which call (`call`, an index into your plan), what is wrong, the law (`law`, a file and key), and the numbers (`details`). Fix exactly that and check again. Common ones: too many triangles in one mesh (reduce detail or use instances), a slot with no material, an object outside your site, a recipe that ran too long.
