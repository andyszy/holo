---
title: The Sculta recipe language
---

# Recipes in Sculta

Sculta-Pipe is a declarative modeling language (the `sculta-3d` engine, version 0.4.7, run only on the world's server). A recipe is a list of assignments: `name = shape | operation | operation`. Every named part is kept and merged into one mesh; names starting with `_` are temporary and left out.

**Axes.** Sculta is **Z-up**: write heights on z. The server turns the result to the world's Y-up when it reads it, so a part resting on z = 0 stands on the ground. Numbers are metres.

**Materials and slots.** `| mat("bark", color=(0.35,0.25,0.15))` puts faces in the slot `bark`. Every slot must be mapped to a material in `object.place`. The colour you give becomes the vertex colour, which a material can read with the `vertexColor` node.

**Shapes.** `box(sx, sy, sz)`, `cyl(r, h, segs=)` (centred on its height unless you give `z0=`), `cone(r0, r1, h, segs=)`, `pipe(r_out, r_in, h)`, `sphere(r, segs=)`, `icosphere(r, subdiv=)`, `torus(R, r)`, `revolve([(r, z), ...], segs=)` (a lathe profile about Z), `loft([(z, [(x, y), ...]), ...])`, `sweep(profile2d, path3d)`, `tube([(x, y, z), ...], r=)`, `arc_tube(...)`, `extrude2d([(x, y), ...], z0=, z1=)`, `sheet(grid, t=)` (a thickened surface through a grid of points), `text3d(...)`. Placement keywords: `at=(x,y,z)` or `at=[(x,y,z), ...]` for several copies in one part, `z0=` (rest the bottom at z), `rot=(rx,ry,rz)` in degrees.

**Operations.** `add(b)`, `cut(b)`, `intersect(b)`, `bevel(edges, w, segs=)`, `shell(t)`, `inset(faces, amt, depth=)`, `extrude(faces, d)`, `subsurf(levels)`, `mirror(axis)`, `radial(n, r=)`, `array(n, step)`, `move(x,y,z)`, `rot(rx,ry,rz)`, `scale(sx,sy,sz)`, `align(axis, min|center|max, value)`, `on(base, gap=0)`, `decimate(ratio=)`, `vcolor(color=)`.

**Logic.** Arithmetic and `sin cos tan atan2 sqrt pow min max clamp floor`, `def f(a, b=1) = expr` macros, list comprehensions `[expr for i in range(n)]` (at most 512 per range) make lists of values, such as the points for `at=[...]` or a profile; a list of shapes assigned to a name is not a part, so place copies with `at=[...]` or combine them with `add`, and `rand(i, seed=)`, a seeded number in [0, 1) for repeatable variety.

**Reference.** The engine's own language reference ships with it as `llms.txt` in the `sculta-3d` package (version 0.4.7); this page covers what the world's server accepts.

**Limits.** A recipe runs at most the law's sandbox time, and Sculta refuses some sizes itself (for example very large ranges or segment counts). The check reports Sculta's own diagnostics, including when parts interpenetrate or float.

**Craft.** Profiles with many points and gentle irregularity (`rand`) read as made by hand; perfect primitives read as placeholders. Bevel hard edges. Use `subsurf` on rough cages for organic forms. Vary repeated parts with `rand` so no two are the same.
