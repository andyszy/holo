/**
 * The worked example on /build: a sandcastle recipe that passes LAWS/civil/sand.md.
 * It was checked, looked at in the world and committed to the beach; change it
 * only by running it through /api/v1/builds/check again.
 */
export const CASTLE_RECIPE = `// A sandcastle about 2.9 m across and 1.7 m tall: a moat ring round a packed
// mound, four tapered corner towers and a keep with crenellations, curtain
// walls with a gate arch, a bridge over the moat, a drip spire on the keep,
// and shells pressed into the walls. Slots: "packed", "loose", "shell".
const r = rng("castle");
const lump = (s) => (a, y, rad) => rad * (1 + 0.05 * fbm3(Math.cos(a) * 2, y * 4, Math.sin(a) * 2, { seed: s, octaves: 3 }));

// Ground: an outer bank, the moat, and the mound the castle stands on.
lathe("loose", spline([
  [1.48, 0], [1.42, 0.06], [1.35, 0.09], [1.29, 0.05], [1.24, 0.015], [1.16, 0.015],
  [1.11, 0.07], [1.07, 0.15], [1.0, 0.17], [0.6, 0.18], [0, 0.18]
], 22), { segments: 56, radiusFn: lump(1) });

// A tapered tower with a corbelled lip, as a lathe profile.
function tower(x, z, h, rBase, rTop, seed) {
  const top = 0.12 + h;
  const prof = [
    [rBase * 1.08, 0.12], [rBase, 0.2], [lerp(rBase, rTop, 0.45), 0.12 + h * 0.45],
    [lerp(rBase, rTop, 0.47) + 0.022, 0.12 + h * 0.47], [lerp(rBase, rTop, 0.5) + 0.022, 0.12 + h * 0.5],
    [lerp(rBase, rTop, 0.52), 0.12 + h * 0.52],
    [rTop, top - 0.06], [rTop * 1.16, top - 0.03], [rTop * 1.2, top], [rTop * 0.86, top],
    [rTop * 0.86, top - 0.04], [0, top - 0.04]
  ];
  lathe("packed", prof, { segments: 28, radiusFn: lump(seed) }).transform({ position: [x, 0, z] });
  // Merlons round the lip.
  const n = 7;
  instance("packed", (m) => box(m, [0.075, 0.1, 0.06]),
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU + seed;
      const rr = rTop * 1.03;
      return { position: [x + Math.cos(a) * rr, top + 0.05, z + Math.sin(a) * rr], rotation: [0, -a, 0], scale: r.vary(1, 0.1) };
    }));
  return top;
}

const C = 0.58;
for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) tower(sx * C, sz * C, r.range(0.9, 1.0), 0.24, 0.18, sx * 3 + sz);

// The keep, taller, with a drip-sand spire.
const keepTop = tower(0, -0.05, 1.12, 0.34, 0.25, 9);
lathe("packed", spline([
  [0.17, keepTop - 0.05], [0.15, keepTop + 0.08], [0.12, keepTop + 0.16], [0.13, keepTop + 0.2],
  [0.09, keepTop + 0.28], [0.1, keepTop + 0.31], [0.06, keepTop + 0.38], [0.065, keepTop + 0.41],
  [0.03, keepTop + 0.47], [0, keepTop + 0.5]
], 30), { segments: 20, radiusFn: (a, y, rad) => rad * (1 + 0.18 * noise3(Math.cos(a) * 2.5, y * 9, Math.sin(a) * 2.5, 4)) })
  .transform({ position: [0, 0, -0.05] });

// Curtain walls, drawn in elevation (x, y) and turned upright. The front wall has a gate arch.
const W0 = 0.14, W1 = 0.6, T = 0.13;
const plain = [[-C, W0], [C, W0], [C, W1], [-C, W1]];
const arch = [[-C, W0], [-0.12, W0], [-0.12, 0.36]];
for (let i = 1; i < 12; i++) { const a = Math.PI - (i / 12) * Math.PI; arch.push([0.12 * Math.cos(a), 0.36 + 0.12 * Math.sin(a)]); }
arch.push([0.12, 0.36], [0.12, W0], [C, W0], [C, W1], [-C, W1]);
const sides = [
  { outline: arch, ry: 0, at: [0, 0, C] },
  { outline: plain, ry: Math.PI / 2, at: [C, 0, 0] },
  { outline: plain, ry: Math.PI, at: [0, 0, -C] },
  { outline: plain, ry: -Math.PI / 2, at: [-C, 0, 0] },
];
for (const s of sides) {
  // extrudePolygon raises along +y; turning -90 deg about X sends the outline's
  // second coordinate to height and the thickness to -z, so shift it back by T/2.
  const p = extrudePolygon("packed", s.outline, { height: T });
  p.transform({ rotation: [-Math.PI / 2, 0, 0], position: [0, 0, T / 2] });
  p.transform({ rotation: [0, s.ry, 0], position: s.at });
  // Merlons along the top.
  instance("packed", (m) => box(m, [0.08, 0.09, T]),
    [-0.36, -0.2, -0.04, 0.12, 0.28].map((u) => ({ position: v3.add(s.at, v3.rotate([u + 0.04, W1 + 0.045, 0], [0, 1, 0], s.ry)), rotation: [0, s.ry, 0] })));
}

// A bridge over the moat to the gate.
extrudePolygon("loose", [[-0.13, 0.62], [0.13, 0.62], [0.15, 1.36], [-0.15, 1.36]], { height: 0.05, bottom: 0.06, taper: 0.96 });

// Shells pressed into the outer faces of the walls: little ribbed scallops.
const shell = (m) => sphere(m, [0.042, 0.036, 0.012], { segments: 10, rings: 5,
  radiusFn: (d) => 1 + 0.12 * Math.abs(Math.sin(Math.atan2(d[1], d[0]) * 7)) });
const shells = [];
for (const s of sides) {
  for (const u of [-0.42, -0.27, 0.27, 0.42]) {
    shells.push({ position: v3.add(s.at, v3.rotate([u, r.range(0.24, 0.42), T / 2 + 0.006], [0, 1, 0], s.ry)), rotation: [0, s.ry, r.range(-0.6, 0.6)], scale: r.vary(1, 0.2) });
  }
}
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * TAU + 0.2;
  shells.push({ position: [Math.cos(a) * 0.305, 0.75, -0.05 + Math.sin(a) * 0.305], rotation: [0, Math.PI / 2 - a, 0], scale: r.vary(0.9, 0.15) });
}
instance("shell", shell, shells);

// Hand-packed: everything packed gets a slight lumpy push.
displace("packed", (p) => 0.006 * fbm3(p[0] * 14, p[1] * 14, p[2] * 14, { seed: 31, octaves: 2 }));
`;
