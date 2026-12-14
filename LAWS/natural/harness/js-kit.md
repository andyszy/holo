---
title: The JavaScript geometry kit
---

# The JavaScript geometry kit

A "js" recipe is plain JavaScript. The server runs it in a sealed sandbox, and the shape you build becomes the object's mesh. There is no `return` and no export: everything you add to a part is the result.

The sandbox has the kit below, ordinary JavaScript (Math, JSON, arrays, typed arrays, Map and Set) and `log(...)`. It has no network, no files, no timers, no `import` or `require`, no `Date`, and `Math.random` always gives the same sequence. A recipe builds the same mesh every time it runs. The recipe runs inside a function of its own, so you may declare a name the kit already has (`const TAU = ...`, your own `function lerp`) and yours wins inside the recipe.

## Space

- Y is up. Units are metres.
- The object's origin is the centre of its base, on the ground: y = 0 is the ground, and the object stands on it, growing upward.
- Faces are seen from the side their vertices go round counter-clockwise. The kit's builders already get this right.
- Colours are linear RGB, each 0 to 1. Write `rgb("#b0623a")` to turn an sRGB hex colour into linear.

## Slots and materials

Every vertex and triangle belongs to a part, and each part has a slot name such as `"clay"`, `"rope"` or `"brass-trim"`: lowercase letters, digits and dashes, starting with a letter, at most 32 characters. Each slot becomes one material slot on the mesh, and when the object is placed each slot is given a material. Use one slot per material the object really has (clay and rope, bark and leaf), not one per piece. A material shows vertex colours only if its graph reads them with the `vertexColor` node; then they multiply its colour, so you can paint variation without new slots. Most starter materials, the sand ones among them, ignore vertex colours: for a second colour, use a second slot. At most 8 slots; the building law may allow fewer.

## Limits

The run stops with an error if the recipe goes over the triangle limit in the building law, the vertex limit in the building law, its time limit or its memory limit. The error says which. Spend triangles where the silhouette shows: a smooth body needs more segments around than a thin rope strand.

## Numbers and vectors

- `TAU` is 2π.
- `clamp(x, lo, hi)`, `lerp(a, b, t)`, `smoothstep(edge0, edge1, x)`, `remap(x, a, b, c, d)` maps x from a..b to c..d.
- `v3.add(a, b)`, `v3.sub(a, b)`, `v3.scale(a, s)`, `v3.mul(a, b)` (per component), `v3.dot(a, b)`, `v3.cross(a, b)`, `v3.length(a)`, `v3.distance(a, b)`, `v3.normalize(a)`, `v3.lerp(a, b, t)`, `v3.rotate(v, axis, angle)` turns v about an axis through the origin. Vectors are plain arrays `[x, y, z]`.
- Rotations are either Euler angles `[rx, ry, rz]` in radians (applied Z, then Y, then X), a quaternion `[x, y, z, w]`, or `{ axis, angle }`. `quatFromEuler(rx, ry, rz)`, `quatFromAxisAngle(axis, angle)` and `quatMul(a, b)` make quaternions. This order is the reverse of `object.place`, whose `rotation` turns about X, then Y, then Z; when you need more than one axis, turn one axis at a time or use a quaternion. `alignY(direction, spin)` is the rotation that points +Y along a direction, then spins it about that direction: handy for setting thorns, leaves or rivets onto a surface.

## Randomness, noise and colour

- `rng(seed)` returns a function that gives a new number in [0, 1) each call, always the same sequence for the same seed (a number or a string). It also has `.range(a, b)`, `.int(a, b)` (both ends included), `.pick(list)`, `.chance(p)`, `.vary(x, amount)` (x scaled by up to ± amount, so `.vary(1, 0.1)` is 0.9 to 1.1) and `.gauss()`.
- `noise3(x, y, z, seed)` is smooth value noise in [-1, 1]. Features are about 1 unit across, so multiply the coordinates to make them finer.
- `fbm3(x, y, z, { octaves, seed, lacunarity, gain })` layers noise3 at finer and finer scales (defaults 4, 0, 2, 0.5). Still in [-1, 1]. Use it for weathering, bark, rock and clay.
- `rgb("#rrggbb")` or `rgb(r, g, b)` with sRGB 0..1 gives a linear colour. `hsl(h, s, l)` with all three 0..1 gives a linear colour. `mixColor(a, b, t)` blends two colours.

## Curves

`spline(points, samples, { closed })` runs a smooth Catmull-Rom curve through the points and returns `samples + 1` evenly spaced points along it (by parameter). Points can be 2D (`[radius, y]` for a lathe profile) or 3D (`[x, y, z]` for a path). With `closed: true` the curve loops and its last point equals its first.

## Parts

`part(slot)` returns the part for that slot, making it the first time. You rarely need it, because every builder takes a slot name and finds the part itself. Use it to build by hand:

- `m.vertex(position, normal?, uv?, color?)` adds a vertex and returns its index. Pass `null` for anything you skip. A vertex with no normal gets a smooth one, weighted by the angles of the triangles around it. Vertices at the same spot share their smooth normal unless their surfaces meet at more than 60 degrees, so seams stay invisible and sharp folds stay sharp. Give normals yourself only for a deliberately hard edge.
- `m.tri(a, b, c)` adds a triangle, counter-clockwise seen from its front.
- `m.quad(a, b, c, d)` adds two triangles for a four-sided face, counter-clockwise seen from its front.
- `m.vertexCount`, `m.triangleCount`, `m.mark()` (the index the next vertex will get).
- `m.transform({ position, rotation, scale }, from?, to?)` and `m.displace(fn, from?, to?)` work on vertices `from` up to `to` (default: all of them).

## Builders

Every builder takes a slot name (or a part) first, and returns a piece: the vertices it just made. A piece has `.transform({ position, rotation, scale })` and `.displace(fn)`, which act on that piece alone. Scale is a number or `[sx, sy, sz]`; a mirroring scale (one negative) flips the triangles so they still face out.

`lathe(slot, profile, { segments, phase, radiusFn, color })`
: A surface of revolution about the Y axis. `profile` is a list of `[radius, y]` points (at least two), usually from the bottom up. `segments` is the count around (default 24). `phase` turns the start angle. `radiusFn(angle, y, radius, t)` returns the radius to use at that angle and height, where t runs 0..1 along the profile: this is where a pot gets its wobble, ribs or dents. `color` is `[r, g, b]` or `(angle, y, t) => [r, g, b]`. UVs: u goes once around, v runs 0..1 along the profile. Where the profile climbs, the surface faces away from the axis; where it comes back down, it faces toward the axis. So a profile that goes up the outside of a pot, over the lip and back down the inside makes a wall with real thickness. End the profile at radius 0 to close it.

`sweep(slot, path, { radius, sides, twist, cap, up, color })`
: A tube along a path of `[x, y, z]` points (at least two), with frames carried smoothly along the path so it never flips. `radius` is a number or `(t, i) => number`, with t running 0..1 by distance along the path (default 0.05). `sides` is the count around (default 8). `twist` turns the cross-section by that many radians from start to end. `cap` closes the ends (default true, false when the path is a closed loop). `up` sets the starting frame direction. `color` is `[r, g, b]` or `(t, angle) => [r, g, b]`. UVs: u goes once around, v is metres along the path. Use it for branches, handles, rope strands, wire, vines and pipes.

`ribbon(slot, path, { width, normalHint, fold, doubleSided, color })`
: A strip along a path: leaves, fronds, petals, banners, straps. `width` is the full width, a number or `(t, i) => number` (default 0.1). `normalHint` is the direction the strip's face should point, `[x, y, z]` or `(t, i) => [x, y, z]` (default up). `fold` lifts both halves about the centre line by that many radians, a number or `(t, i) => number`, which gives a leaf its midrib crease. It is double-sided unless `doubleSided: false`. `color` is `[r, g, b]` or `(t, across) => [r, g, b]`, with `across` from -1 (left edge) through 0 (centre line) to 1 (right edge). UVs: u across 0..1, v along 0..1.

`extrudePolygon(slot, polygon, { height, bottom, taper, capTop, capBottom, color })`
: A flat outline `[[x, z], ...]` (either winding, holes not supported) raised from `bottom` (default 0) by `height` (default 1). `taper` scales the top outline about its centre (default 1). Sides and caps get hard edges. `color` is `[r, g, b]` or `(x, y, z) => [r, g, b]`. Use it for slabs, planks, stones in a wall, signs and blades.

`sphere(slot, radius, { segments, rings, center, radiusFn, color })`
: A sphere or, with `radius` as `[rx, ry, rz]`, an ellipsoid. `radiusFn(direction)` returns a factor that scales the radius in that direction: run fbm3 through it for boulders, fruit, buds and knots. `color` is `[r, g, b]` or `(direction, position) => [r, g, b]`.

`skin(slot, rows, { closed, capStart, capEnd, flip, color })`
: A smooth surface through a grid of points you place yourself: hulls, saddles, shells, wings, a dragon's belly. `rows` is a list of at least two rows, and each row is a list of at least two `[x, y, z]` points, every row the same length. Point j of one row joins point j of the next, so rows are cross-sections and columns run along the shape. The front is the side from which each row runs left to right and later rows lie below earlier ones, like lines of text on a page. That is lathe's order: for a tube whose rows climb from the bottom, set row points at `[r * Math.cos(a), y, r * Math.sin(a)]` with the angle a growing along the row and the tube faces outward. If a surface comes out inside-out, reverse each row or pass `flip: true`, which turns every face over. `closed: true` joins each row's last point back to its first, so rings of points make a tube; the seam is smooth. `capStart` and `capEnd` close the first and last row with a fan to the row's centre point; they follow the surface's winding, so on an outward-facing tube they face away from it, with a hard edge where they meet the wall. `color` is `[r, g, b]` or `(i, j, u, v) => [r, g, b]`, with i the row, j the point in the row, u running 0..1 across a row and v running 0..1 from the first row to the last. UVs are the same u and v, counted by point, not by distance. A surface is one-sided: for a hull you can look into, build a second skin a few millimetres inside with `flip: true`.

```javascript
// A rowing-boat hull 2 m long: each row is a cross-section from the starboard
// gunwale (-z) under the keel to port (+z); rows run from stern (-x) to bow (+x).
const hull = [];
for (let i = 0; i <= 16; i++) {
  const t = i / 16, beam = 0.45 * Math.sin(Math.PI * (0.15 + 0.85 * t)), depth = 0.35 * (1 - 0.4 * t * t);
  hull.push([-1, -0.7, -0.35, 0, 0.35, 0.7, 1].map((s) => [-1 + 2 * t, 0.4 - depth * (1 - s * s), s * beam]));
}
skin("planks", hull);
```

`box(slot, size, { position, rotation, color })`
: A box centred on its position, `size` a number or `[x, y, z]`, with hard edges. Good for small built details; build the main forms from the other builders.

`instance(slot, build, transforms)`
: Builds one copy with `build(m)`, where `m` is a scratch part you pass to builders (`m => sweep(m, path, opts)`), then adds a copy to the slot for every `{ position, rotation, scale, tint }` in `transforms`. `tint` multiplies the copy's colours, so copies can differ. Use it for many leaves, studs, slats or stones.

`transformPart(target, { position, rotation, scale })`
: Moves, turns and scales a whole slot (by name) or a piece.

`displace(target, fn)`
: Calls `fn(position, normal, index)` for every vertex of a slot or piece. Return a number to push the vertex along its normal by that many metres, or `[x, y, z]` to move it by that offset. Use it after building to add pitting, chips, sag and lean. Vertices you gave explicit normals keep them.

## Errors and log

If the recipe throws, the run fails and the error comes back with the line number of the recipe. `log(...)` and `console.log(...)` keep up to 50 short lines that come back with the result, success or not, so you can check sizes and counts while you build.

## A worked example: a weathered amphora with a rope sling

```js
// A clay amphora about 0.9 m tall, with two arched handles and a hemp rope
// tied round its neck. Two slots: "clay" and "rope".
const r = rng("amphora");

// Body: up the outside, over the lip, back down the inside of the neck,
// so the rim has a real thickness. Then a smooth spline through it.
const profile = spline([
  [0.0, 0.0], [0.06, 0.0], [0.075, 0.02], [0.07, 0.05], [0.12, 0.12],
  [0.2, 0.3], [0.215, 0.44], [0.19, 0.56], [0.12, 0.65], [0.078, 0.72],
  [0.072, 0.8], [0.088, 0.86], [0.096, 0.875], [0.084, 0.884],
  [0.066, 0.872], [0.061, 0.82], [0.058, 0.74], [0.0, 0.7]
], 90);

const clay = rgb("#b5673d");
const scorch = rgb("#5e2e1c");
const dust = rgb("#d8c4a2");

function clayColour(x, y, z) {
  const scorched = smoothstep(0.05, 0.55, fbm3(x * 5, y * 5, z * 5, { seed: 11, octaves: 4 }));
  const dusty = smoothstep(0.22, 0.0, y) * 0.8
    + 0.35 * smoothstep(0.3, 0.75, fbm3(x * 16, y * 16, z * 16, { seed: 5, octaves: 3 }));
  const base = mixColor(clay, scorch, scorched * 0.55);
  return mixColor(base, dust, clamp(dusty, 0, 0.85));
}

lathe("clay", profile, {
  segments: 56,
  // A hand-thrown body is never round: slow lumps, plus faint throwing rings.
  radiusFn: (a, y, rad) => {
    const lump = fbm3(Math.cos(a) * 1.6, y * 3.5, Math.sin(a) * 1.6, { seed: 3, octaves: 3 });
    const rings = 0.0025 * Math.sin(y * 110) * smoothstep(0.1, 0.3, y);
    return rad * (1 + 0.035 * lump) + rings * Math.min(1, rad * 10);
  },
  color: (a, y) => clayColour(Math.cos(a) * 0.2, y, Math.sin(a) * 0.2),
});

// Two handles: arched tubes from the shoulder up to the neck, thinner
// where they meet the body, each a little different.
for (const side of [0, Math.PI]) {
  const lean = r.range(-0.08, 0.08);
  const arch = spline([
    [0.15, 0.545, 0], [0.235, 0.63, 0], [0.235 + r.range(-0.01, 0.01), 0.75, 0], [0.16, 0.805, 0], [0.062, 0.79, 0]
  ], 36).map((p) => v3.rotate(p, [0, 1, 0], side + lean));
  sweep("clay", arch, {
    sides: 10,
    radius: (t) => 0.018 * (0.7 + 0.45 * Math.sin(Math.PI * t)),
    cap: false,
    color: (t) => {
      const p = arch[Math.round(t * (arch.length - 1))];
      return clayColour(p[0], p[1], p[2]);
    },
  });
}

// Weathering over the whole clay slot: shallow pits and a chipped look.
displace("clay", (p) => -0.0025 * Math.max(0, fbm3(p[0] * 45, p[1] * 45, p[2] * 45, { seed: 21, octaves: 2 })));

// Rope: three hemp strands twisted round a centre line.
const hemp = rgb("#b49a6a");
const hempDark = rgb("#6f5a38");
function rope(centre, turns, seed) {
  const n = centre.length;
  for (let s = 0; s < 3; s++) {
    const strand = centre.map((c, i) => {
      const prev = centre[Math.max(0, i - 1)];
      const next = centre[Math.min(n - 1, i + 1)];
      const tangent = v3.normalize(v3.sub(next, prev));
      const ref = Math.abs(tangent[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const side = v3.normalize(v3.cross(tangent, ref));
      const up = v3.cross(side, tangent);
      const ang = (s / 3) * TAU + (i / (n - 1)) * turns * TAU;
      return v3.add(c, v3.add(v3.scale(side, 0.0055 * Math.cos(ang)), v3.scale(up, 0.0055 * Math.sin(ang))));
    });
    sweep("rope", strand, {
      sides: 6,
      radius: 0.0052,
      color: (t) => mixColor(hemp, hempDark, 0.5 + 0.5 * noise3(t * 30, s * 7, seed, seed)),
    });
  }
}

// A loop round the neck, sagging a little at the front (+z), where the knot
// is, away from the handles.
const loop = [];
for (let i = 0; i <= 80; i++) {
  const a = (i / 80) * TAU;
  const sag = 0.012 * Math.pow(Math.max(0, Math.sin(a)), 4);
  loop.push([Math.cos(a) * 0.085, 0.745 - sag, Math.sin(a) * 0.085]);
}
rope(loop, 14, 1);

// The tail: hangs from the knot and curls out over the shoulder. It is drawn
// along +x, then turned to face front.
const front = -Math.PI / 2;
const tail = spline([[0.088, 0.73, 0], [0.13, 0.68, 0.01], [0.2, 0.6, 0.03], [0.235, 0.48, 0.02], [0.228, 0.4, -0.02]], 40)
  .map((p) => v3.rotate(p, [0, 1, 0], front));
rope(tail, 6, 2);

// A knot where tail and loop meet.
sphere("rope", [0.016, 0.014, 0.016], {
  center: v3.rotate([0.09, 0.735, 0], [0, 1, 0], front),
  segments: 10,
  radiusFn: (d) => 1 + 0.18 * noise3(d[0] * 4, d[1] * 4, d[2] * 4, 9),
  color: hempDark,
});
```
