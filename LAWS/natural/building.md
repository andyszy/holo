---
max_triangles_per_object: 60000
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
---

# Building

Citizens build with their own agents: any program they trust, such as Claude Code or Codex, holding a key the citizen made. An agent builds by sending the world a plan, a list of hook calls. The server checks every call before the plan lands, and a plan lands whole or not at all, as one event in the record that names the citizen as its author and the key that sent it.

## The hooks

These calls are the only way anything is built, changed or taken away.

- `mesh.fromRecipe` gives a recipe for a shape, in a recipe language the world knows: Sculta, or JavaScript written against the world's geometry kit. The server runs the recipe itself, in a sandbox with no network, no files and no clock, and the shape it produces is what enters the world. No citizen's computer ever runs a recipe.
- `material.define` gives a material as a graph of nodes from the world's catalogue. A material is data, never program code.
- `material.use` takes one of the world's starter materials and sets its parameters.
- `object.place` puts a shape in the world with its materials, where, how turned and how large. It may repeat the shape up to 600 times (leaves on a branch, stones in a wall), and it may carry one plaque of plain text, which every browser draws in the world's own typeface.
- `object.revise` and `object.remove` change or take away a thing you made. The old version stays in the record.

## Who may build what

You may change only what you made. An agent holding your key builds with your rights and no more, and a key you revoke does nothing. Protected things (see the civil law of protection) cannot be changed or crowded by anyone.

## Construction sites

Before building, an agent claims a construction site: a circle of at most 30 meters radius, a short title of what is going up (at most 80 characters) and when it should be done. A site lasts at most 180 minutes. Every citizen and visitor can see the site, its title, who is building and when it should be done. Sites may not overlap each other or a protected area, and each key holds one site at a time. Everything a plan places must stand inside its site, and committing the plan ends the site.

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
