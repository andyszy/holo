/**
 * "Islet": sprout grown up a little. The same big round head, dot eyes that
 * blink, rosy cheeks and small smile, on a taller body about four heads high
 * (1.6 to 1.8 m), with knees and elbows that bend. About half of people wear
 * an everyday island hat: a wide sun hat with a band, a cap, a bucket hat, a
 * straw boater, a wide woven hat with a flower on its band, or a visor, now
 * and then with a flower or a small bird on it. The rest wear one of
 * sprout's things on top: a leaf sprout, a flower, a curl, a starfish or a
 * bird. Clothes: a puffed top, a flower-print shirt or a plain tee over
 * shorts, or a dress. All of it, and a little of their size, from the name.
 *
 * The head is modelled at sprout's size around HC and shrunk to HEAD_SCALE
 * about the neck. Feet at 0, facing -z.
 */
import { Euler, Matrix4, Quaternion, Vector3, BufferAttribute, BufferGeometry } from "three";

import { Build, GARMENT_VARIANT, HAIR_VARIANT, SLOT, TRIM_VARIANT, blob, curve, drum, face, lofted, onEllipsoid, place, tube } from "./kit";
import type { Outfit, PuppetLook } from "./puppet";
import { pick, pickApart, stirred, stream } from "./sprout";
import type { Ring } from "./figure";

// --- The head, in sprout's measures. ---
const HC: [number, number, number] = [0, 1.41, 0];
const HR: [number, number, number] = [0.3, 0.285, 0.292];
const HEAD_PIVOT: [number, number, number] = [0, 1.13, 0];
const HEAD_TOP = HC[1] + HR[1] * 1.05;
/** Where a hat sits on the head, and how far it tips back to show the fringe. */
const SEAT_Y = HC[1] + 0.17;
const HAT_TILT = 0.12;

// --- The body, in metres. ---
const HEAD_SCALE = 0.75;
const NECK: [number, number, number] = [0, 1.28, 0];
const HIP: [number, number, number] = [0.095, 0.74, 0];
const KNEE_Y = 0.4;
const SHOULDER: [number, number, number] = [0.175, 1.17, 0];
const ELBOW_Y = 0.93;

const G = GARMENT_VARIANT;
const H = HAIR_VARIANT;

/** Tops: things on the head, then hats. */
export const ISLET_TOPS = ["leaf", "flower", "curl", "starfish", "bird", "sun hat", "cap", "bucket hat", "boater", "woven hat", "visor"] as const;
const SUN = 5;
const CAP = 6;
const BUCKET = 7;
const BOATER = 8;
const WOVEN = 9;
const VISOR = 10;
/** Trim on a hat: 1 a flower on the band, 2 a bird on the crown. */
const TRIM_FLOWER = 1;
const TRIM_BIRD = 2;
/** Which hats can carry which trims. */
const TRIMS: Record<number, number[]> = { [SUN]: [TRIM_FLOWER, TRIM_BIRD], [CAP]: [TRIM_BIRD], [BUCKET]: [TRIM_FLOWER], [BOATER]: [TRIM_FLOWER, TRIM_BIRD] };
export const ISLET_GARMENTS = ["puffed top", "flower shirt", "tee", "dress"] as const;

export const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Soft light on the head (sprout's measures). */
function headShade(_x: number, y: number, z: number, ny: number): number {
  const under = 1 - 0.18 * (1 - smooth(1.13, 1.25, y)) * smooth(-0.05, 0.1, -z + 0.05);
  return under * (0.86 + 0.14 * (ny * 0.5 + 0.5));
}

/** Soft light on the body: darker low down and just under the head. */
function shade(_x: number, y: number, z: number, ny: number): number {
  const ground = 0.72 + 0.28 * smooth(0, 0.5, y);
  const underHead = 1 - 0.2 * smooth(1.05, 1.2, y) * smooth(-0.05, 0.1, -z + 0.05);
  return ground * underHead * (0.86 + 0.14 * (ny * 0.5 + 0.5));
}

export function group(parts: BufferGeometry[], at: [number, number, number], rot: [number, number, number], scale = 1): BufferGeometry[] {
  const m = new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(scale, scale, scale));
  for (const p of parts) p.applyMatrix4(m);
  return parts;
}

/** A surface of revolution through (radius, height) points, outside on the right as you walk the profile. */
export function revolve(profile: [number, number][], seg: number): BufferGeometry {
  const rings: Ring[] = profile.map(([r, y]) => ({ y, rx: r, rz: r }));
  return lofted(rings, 2, seg, 1);
}

/** A hat brim from radius r0 to r1, dropping `droop` at the edge, with a rounded rim. */
export function brim(r0: number, r1: number, droop: number, thick: number, seg: number): BufferGeometry {
  const y = (s: number) => -droop * s * s;
  return revolve(
    [
      [r0, y(0) - thick / 2],
      [r0 + (r1 - r0) * 0.55, y(0.55) - thick / 2],
      [r1, y(1) - thick / 2],
      [r1 + thick * 0.6, y(1)],
      [r1, y(1) + thick / 2],
      [r0 + (r1 - r0) * 0.55, y(0.55) + thick / 2],
      [r0, y(0) + thick / 2],
    ],
    seg,
  );
}

/**
 * The hair over the head: one shell whose hairline runs high over the
 * forehead, down the sides and low at the nape, thinning to nothing at its
 * edge so it meets the skin without a step.
 */
function hairCap(seg: number, rows: number): BufferGeometry {
  const pos: number[] = [];
  const reach = (az: number) => 1.05 + 1.2 * ((1 - Math.cos(az)) / 2) ** 0.85;
  for (let j = 0; j <= rows; j++) {
    const s = j / rows;
    const k = 1.05 - 0.03 * smooth(0.55, 1, s);
    for (let i = 0; i < seg; i++) {
      const az = (i / seg) * Math.PI * 2;
      const th = reach(az) * s;
      pos.push(HC[0] + Math.sin(th) * Math.sin(az) * HR[0] * k, HC[1] + Math.cos(th) * HR[1] * k, HC[2] - Math.sin(th) * Math.cos(az) * HR[2] * k);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * seg + i;
      const b = j * seg + ((i + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      if (j > 0) index.push(a, b, c);
      index.push(b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  // Make sure the outside faces out.
  const n = g.getAttribute("normal");
  const p = g.getAttribute("position");
  const i = seg * Math.floor(rows / 2);
  const out = (p.getX(i) - HC[0]) * n.getX(i) + (p.getY(i) - HC[1]) * n.getY(i) + (p.getZ(i) - HC[2]) * n.getZ(i);
  if (out < 0) {
    const ix = g.index!.array as Uint16Array | Uint32Array;
    for (let t = 0; t < ix.length; t += 3) {
      const s = ix[t + 1]!;
      ix[t + 1] = ix[t + 2]!;
      ix[t + 2] = s;
    }
    g.computeVertexNormals();
  }
  return g;
}

/** A five-petalled flower facing out along `dir` at `at`. Petals in `petal`, heart in sun yellow. */
export function addFlower(b: Build, at: Vector3, dir: Vector3, size: number, variant: number, petal: (typeof SLOT)[keyof typeof SLOT]): void {
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const g = place(blob(0.03 * size, 0.042 * size, 0.012 * size, 6, 4), [Math.sin(a) * 0.04 * size, Math.cos(a) * 0.04 * size, 0], [0, 0, -a]);
    b.add(face(g, at, dir), petal, { variant });
  }
  b.add(face(place(blob(0.022 * size, 0.022 * size, 0.016 * size, 6, 4), [0, 0, -0.008 * size]), at, dir), SLOT.sun, { variant });
}

/** A small bird sitting at `at`, turned `yaw`. Body in `body`. */
export function addBird(b: Build, at: [number, number, number], yaw: number, size: number, variant: number, body: (typeof SLOT)[keyof typeof SLOT], detail: number): void {
  const w = detail;
  const parts = {
    body: place(blob(0.055, 0.05, 0.075, 6 + w, 4 + w), [0, 0.045, 0]),
    head: place(blob(0.04, 0.04, 0.04, 6 + w, 4 + w), [0, 0.105, -0.05]),
    tail: place(blob(0.03, 0.008, 0.055, 5, 3), [0, 0.07, 0.085], [0.5, 0, 0]),
    wingL: place(blob(0.012, 0.035, 0.055, 4, 3), [0.05, 0.05, 0.01], [0.2, 0, 0.15]),
    wingR: place(blob(0.012, 0.035, 0.055, 4, 3), [-0.05, 0.05, 0.01], [0.2, 0, -0.15]),
    beak: place(drum(0, 0.014, 0.034, 6), [0, 0.1, -0.1], [-Math.PI / 2, 0, 0]),
    eyeL: place(blob(0.008, 0.008, 0.006, 4, 3), [0.032, 0.115, -0.068]),
    eyeR: place(blob(0.008, 0.008, 0.006, 4, 3), [-0.032, 0.115, -0.068]),
  };
  group(Object.values(parts), at, [0, yaw, 0], size);
  for (const p of [parts.body, parts.head, parts.tail]) b.add(p, body, { variant });
  for (const p of [parts.wingL, parts.wingR]) b.add(p, SLOT.second, { variant });
  b.add(parts.beak, SLOT.sun, { variant });
  for (const p of [parts.eyeL, parts.eyeR]) b.add(p, SLOT.eye, { variant });
}

/** A hat's parts are built about the seat (0 at the seat, before tipping), then tipped and put on the head. */
function seat(parts: BufferGeometry[]): void {
  group(parts, [0, SEAT_Y, 0.01], [HAT_TILT, 0, 0]);
}

/** Where a point in hat space ends up on the head. */
function seatPoint(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, y, z).applyEuler(new Euler(HAT_TILT, 0, 0)).add(new Vector3(0, SEAT_Y, 0.01));
}
function seatDir(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, y, z).applyEuler(new Euler(HAT_TILT, 0, 0)).normalize();
}

/** Trims for a hat: a flower on its band at radius r, height y; a bird on its crown at height top. */
function trims(b: Build, hat: number, bandR: number, bandY: number, crownTop: number): void {
  const list = TRIMS[hat] ?? [];
  if (list.includes(TRIM_FLOWER)) {
    const a = -0.75;
    const at = seatPoint(Math.sin(a) * (bandR + 0.012), bandY, -Math.cos(a) * (bandR + 0.012));
    addFlower(b, at, seatDir(Math.sin(a), 0.15, -Math.cos(a)), 1.25, TRIM_VARIANT + hat * 4 + TRIM_FLOWER, SLOT.accent3);
  }
  if (list.includes(TRIM_BIRD)) {
    const at = seatPoint(0.06, crownTop - 0.012, 0.02);
    addBird(b, [at.x, at.y, at.z], 0.8, 0.9, TRIM_VARIANT + hat * 4 + TRIM_BIRD, SLOT.accent3, 0);
  }
}

function buildHats(b: Build): void {
  // 5: a wide sun hat with a coloured band.
  {
    const crown = revolve([[0.288, -0.02], [0.284, 0.06], [0.25, 0.135], [0.17, 0.18], [0.08, 0.195], [0, 0.198]], 16);
    const band = revolve([[0.292, 0.0], [0.294, 0.055]], 18);
    const rim = brim(0.27, 0.5, 0.07, 0.016, 18);
    seat([crown, band, rim]);
    b.add(crown, SLOT.accent, { variant: SUN });
    b.add(band, SLOT.accent2, { variant: SUN });
    b.add(rim, SLOT.accent, { variant: SUN });
    trims(b, SUN, 0.294, 0.03, 0.198);
  }
  // 6: a cap with a brim.
  {
    const crown = revolve([[0.296, -0.035], [0.294, 0.03], [0.265, 0.105], [0.19, 0.163], [0.09, 0.186], [0, 0.19]], 16);
    const button = place(blob(0.032, 0.02, 0.032, 6, 3), [0, 0.19, 0]);
    const bill = place(blob(0.21, 0.018, 0.19, 10, 4), [0, -0.025, -0.25], [-0.12, 0, 0]);
    seat([crown, button, bill]);
    b.add(crown, SLOT.accent, { variant: CAP });
    b.add(button, SLOT.accent2, { variant: CAP });
    b.add(bill, SLOT.accent2, { variant: CAP });
    trims(b, CAP, 0.29, 0.03, 0.19);
  }
  // 7: a bucket hat, its brim turned down all round.
  {
    const crown = revolve([[0.29, -0.02], [0.282, 0.08], [0.255, 0.15], [0.2, 0.168], [0, 0.172]], 16);
    const band = revolve([[0.292, -0.012], [0.288, 0.03]], 16);
    const rim = revolve([[0.282, -0.03], [0.36, -0.085], [0.405, -0.105], [0.412, -0.096], [0.4, -0.09], [0.355, -0.07], [0.282, -0.012]], 18);
    seat([crown, band, rim]);
    b.add(crown, SLOT.accent, { variant: BUCKET });
    b.add(band, SLOT.accent2, { variant: BUCKET });
    b.add(rim, SLOT.accent, { variant: BUCKET });
    trims(b, BUCKET, 0.292, 0.01, 0.172);
  }
  // 8: a straw boater, flat on top, with a band.
  {
    const crown = revolve([[0.29, -0.015], [0.29, 0.12], [0.278, 0.138], [0.15, 0.142], [0, 0.142]], 16);
    const band = revolve([[0.296, 0.0], [0.296, 0.06]], 18);
    const rim = brim(0.27, 0.47, 0.0, 0.018, 18);
    seat([crown, band, rim]);
    b.add(crown, SLOT.weave, { variant: BOATER });
    b.add(band, SLOT.accent2, { variant: BOATER });
    b.add(rim, SLOT.weave, { variant: BOATER });
    trims(b, BOATER, 0.296, 0.03, 0.142);
  }
  // 9: a wide woven hat, its crown a low cone, a flower on the band.
  {
    const crown = revolve([[0.29, -0.015], [0.27, 0.07], [0.19, 0.15], [0.08, 0.19], [0, 0.2]], 16);
    const band = revolve([[0.293, 0.0], [0.278, 0.05]], 16);
    const rim = brim(0.27, 0.55, 0.06, 0.016, 18);
    seat([crown, band, rim]);
    b.add(crown, SLOT.weave, { variant: WOVEN });
    b.add(band, SLOT.accent2, { variant: WOVEN });
    b.add(rim, SLOT.weave, { variant: WOVEN });
    const a = -0.75;
    addFlower(b, seatPoint(Math.sin(a) * 0.3, 0.03, -Math.cos(a) * 0.3), seatDir(Math.sin(a), 0.2, -Math.cos(a)), 1.4, WOVEN, SLOT.accent3);
  }
  // 10: a visor, a band round the head and a big brim, the hair showing over it.
  {
    const R = 0.272;
    const band = revolve(
      [
        [R + 0.01, -0.04],
        [R + 0.018, 0.0],
        [R + 0.01, 0.035],
        [R - 0.006, 0.035],
        [R - 0.006, -0.04],
      ],
      18,
    );
    const bill = place(blob(0.23, 0.018, 0.2, 10, 4), [0, -0.03, -0.25], [-0.1, 0, 0]);
    seat([band, bill]);
    b.add(band, SLOT.accent, { variant: VISOR });
    b.add(bill, SLOT.accent, { variant: VISOR });
  }
}

function buildHead(): BufferGeometry {
  const b = new Build();
  b.add(place(blob(HR[0], HR[1], HR[2], 20, 14), HC), SLOT.skin);

  // Eyes, cheeks and smile: sprout's, unchanged.
  for (const side of [-1, 1]) {
    const ex = side * 0.105;
    const e = onEllipsoid(HC, HR, ex, 1.39, 0.004);
    b.add(face(blob(0.034, 0.049, 0.02, 8, 6), e.at, e.n), SLOT.eye, { eye: 1 });
    const g = e.at.clone().add(e.n.clone().multiplyScalar(0.016)).add(new Vector3(-0.011, 0.017, 0));
    b.add(place(blob(0.0125, 0.0125, 0.008, 5, 4), [g.x, g.y, g.z]), SLOT.white, { eye: 1 });
    const lid = [-1, -0.5, 0, 0.5, 1].map((u) => onEllipsoid(HC, HR, ex + u * 0.036, 1.385 + 0.012 * (1 - u * u), 0.005).at);
    b.add(tube(lid, () => 0.008, 5), SLOT.eye, { eye: 2 });
    const k = onEllipsoid(HC, HR, side * 0.178, 1.325, 0.001);
    b.add(face(blob(0.052, 0.032, 0.012, 8, 5), k.at, k.n), SLOT.cheek);
  }
  const smile: Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const x = -0.036 + (i / 6) * 0.072;
    smile.push(onEllipsoid(HC, HR, x, 1.305 + 7 * x * x, 0.004).at);
  }
  b.add(tube(smile, () => 0.0075, 5), SLOT.eye);

  // Hair: one soft cap with a hairline, and the fringe.
  b.add(hairCap(18, 8), SLOT.hair);
  for (const x of [-0.14, -0.05, 0.05, 0.14]) {
    const f = onEllipsoid(HC, [HR[0] * 1.04, HR[1] * 1.03, HR[2] * 1.05], x, 1.535 - Math.abs(x) * 0.12, -0.01);
    b.add(face(blob(0.068, 0.05, 0.035, 7, 5), f.at, f.n), SLOT.hair);
  }
  // Hair choices: short (nothing more), buns, a bob, pigtails.
  for (const side of [-1, 1]) {
    b.add(place(blob(0.085, 0.085, 0.085, 8, 6), [side * 0.2, 1.6, 0.1]), SLOT.hair, { variant: H + 1 });
    b.add(place(blob(0.07, 0.15, 0.17, 10, 7), [side * 0.25, 1.36, 0.08], [0, 0, side * 0.1]), SLOT.hair, { variant: H + 2 });
    const root = new Vector3(side * 0.27, 1.42, 0.08);
    b.add(tube(curve(root, new Vector3(side * 0.38, 1.4, 0.1), new Vector3(side * 0.4, 1.25, 0.1), 5), (t) => 0.05 * (1 - 0.45 * t), 5), SLOT.hair, { variant: H + 3 });
    b.add(place(blob(0.032, 0.032, 0.032, 6, 4), [side * 0.33, 1.41, 0.09]), SLOT.accent2, { variant: H + 3 });
  }

  // Things on top (no hat).
  const top = HEAD_TOP - 0.015;
  // 0: a leaf sprout.
  b.add(tube(curve(new Vector3(0, top - 0.02, 0), new Vector3(0, top + 0.08, 0.01), new Vector3(0.015, top + 0.14, 0), 4), (t) => 0.016 * (1 - 0.3 * t), 6), SLOT.accent, { variant: 0 });
  for (const side of [-1, 1]) {
    b.add(place(blob(0.11, 0.016, 0.055, 8, 4), [side * 0.1 + 0.015, top + 0.165, 0], [0.15, side * 0.25, side * 0.45]), SLOT.accent, { variant: 0 });
  }
  // 1: a flower, tipped forward.
  {
    const parts: BufferGeometry[] = [];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      parts.push(place(blob(0.046, 0.012, 0.028, 6, 4), [Math.cos(a) * 0.045, 0, Math.sin(a) * 0.045], [0, -a, 0]));
    }
    const centre = place(blob(0.024, 0.016, 0.024, 6, 5), [0, 0.008, 0]);
    group([...parts, centre], [0.09, top + 0.04, -0.05], [-0.55, 0, -0.35]);
    for (const p of parts) b.add(p, SLOT.accent, { variant: 1 });
    b.add(centre, SLOT.accent2, { variant: 1 });
    b.add(tube(curve(new Vector3(0.05, top - 0.03, -0.02), new Vector3(0.07, top + 0.01, -0.03), new Vector3(0.09, top + 0.035, -0.05), 3), () => 0.009, 5, false), SLOT.second, { variant: 1 });
  }
  // 2: a curl of hair.
  {
    const pts = [
      new Vector3(0, top - 0.03, 0.04),
      new Vector3(0, top + 0.07, 0.03),
      new Vector3(0, top + 0.13, -0.01),
      new Vector3(0, top + 0.12, -0.07),
      new Vector3(0, top + 0.07, -0.08),
      new Vector3(0, top + 0.05, -0.05),
    ];
    b.add(tube(pts, (t) => 0.032 * (1 - 0.7 * t), 6), SLOT.hair, { variant: 2 });
  }
  // 3: a starfish lying on the head.
  {
    const parts: BufferGeometry[] = [place(blob(0.045, 0.022, 0.045, 8, 5), [0, 0, 0])];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      parts.push(place(blob(0.032, 0.018, 0.08, 6, 4), [Math.sin(a) * 0.065, 0, -Math.cos(a) * 0.065], [0, -a, 0]));
    }
    group(parts, [0.05, top + 0.02, -0.02], [-0.5, 0.3, -0.25]);
    for (const p of parts) b.add(p, SLOT.accent, { variant: 3 });
  }
  // 4: a small bird.
  addBird(b, [-0.02, top - 0.005, 0.02], 0.7, 1, 4, SLOT.accent, 2);

  // 5..10: hats.
  buildHats(b);

  const g = b.done(headShade, HEAD_PIVOT);
  g.scale(HEAD_SCALE, HEAD_SCALE, HEAD_SCALE);
  return g;
}

function buildTorso(): BufferGeometry {
  const b = new Build();
  // Shorts (under a dress they stay hidden).
  b.add(
    lofted(
      [
        { y: 0.6, rx: 0, rz: 0 },
        { y: 0.615, rx: 0.185, rz: 0.155 },
        { y: 0.72, rx: 0.2, rz: 0.165 },
        { y: 0.84, rx: 0.198, rz: 0.162 },
        { y: 0.86, rx: 0, rz: 0 },
      ],
      2,
      14,
      1,
    ),
    SLOT.second,
  );
  b.add(place(drum(0.068, 0.074, 0.12, 10), [0, 1.255, 0]), SLOT.skin);
  const top = (rings: Ring[], variant: number) => b.add(lofted(rings, 2, 16, 1), SLOT.main, { variant });
  const shoulders: Ring[] = [
    { y: 1.14, rx: 0.18, rz: 0.148 },
    { y: 1.21, rx: 0.14, rz: 0.12 },
    { y: 1.25, rx: 0.08, rz: 0.072 },
    { y: 1.262, rx: 0, rz: 0 },
  ];
  // 0: a soft top, a little puffed at the hem.
  top(
    [
      { y: 0.69, rx: 0, rz: 0 },
      { y: 0.695, rx: 0.222, rz: 0.183 },
      { y: 0.75, rx: 0.218, rz: 0.18 },
      { y: 0.9, rx: 0.205, rz: 0.168 },
      { y: 1.04, rx: 0.196, rz: 0.16 },
      ...shoulders,
    ],
    G + 0,
  );
  // 1: a flower-print shirt, boxy and loose, with a collar and buttons.
  top(
    [
      { y: 0.665, rx: 0, rz: 0 },
      { y: 0.67, rx: 0.226, rz: 0.186 },
      { y: 0.74, rx: 0.224, rz: 0.184 },
      { y: 0.9, rx: 0.214, rz: 0.175 },
      { y: 1.05, rx: 0.205, rz: 0.166 },
      ...shoulders,
    ],
    G + 1,
  );
  for (const side of [-1, 1]) {
    b.add(place(blob(0.06, 0.012, 0.05, 6, 3), [side * 0.05, 1.215, -0.085], [0.9, side * 0.5, side * 0.35]), SLOT.main, { variant: G + 1 });
  }
  for (const y of [0.8, 0.92, 1.04]) {
    const z = -0.184 + (y - 0.74) * 0.06;
    b.add(place(blob(0.013, 0.013, 0.006, 5, 3), [0, y, z - 0.004]), SLOT.white, { variant: G + 1 });
  }
  // 2: a plain tee with a ribbed neck.
  top(
    [
      { y: 0.7, rx: 0, rz: 0 },
      { y: 0.705, rx: 0.205, rz: 0.17 },
      { y: 0.76, rx: 0.205, rz: 0.17 },
      { y: 0.9, rx: 0.202, rz: 0.166 },
      { y: 1.04, rx: 0.195, rz: 0.16 },
      ...shoulders,
    ],
    G + 2,
  );
  b.add(place(drum(0.078, 0.082, 0.024, 12), [0, 1.232, 0]), SLOT.second, { variant: G + 2 });
  // 3: a dress, flaring to just above the knee, with a sash.
  top(
    [
      { y: 0.5, rx: 0, rz: 0 },
      { y: 0.505, rx: 0.3, rz: 0.262 },
      { y: 0.56, rx: 0.29, rz: 0.252 },
      { y: 0.7, rx: 0.255, rz: 0.217 },
      { y: 0.86, rx: 0.214, rz: 0.18 },
      { y: 0.97, rx: 0.198, rz: 0.163 },
      { y: 1.06, rx: 0.196, rz: 0.16 },
      ...shoulders,
    ],
    G + 3,
  );
  b.add(
    lofted(
      [
        { y: 0.9, rx: 0.212, rz: 0.177 },
        { y: 0.95, rx: 0.205, rz: 0.17 },
      ],
      2,
      16,
      1,
    ),
    SLOT.accent2,
    { variant: G + 3 },
  );
  return b.done(shade);
}

function buildThigh(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        { y: 0.55, rx: 0, rz: 0 },
        { y: 0.56, rx: 0.097, rz: 0.097 },
        { y: 0.76, rx: 0.097, rz: 0.097 },
        { y: 0.78, rx: 0, rz: 0 },
      ],
      2,
      10,
      1,
    ),
    SLOT.second,
  );
  b.add(tube([new Vector3(0, 0.66, 0), new Vector3(0, KNEE_Y + 0.02, 0)], () => 0.074, 8, false), SLOT.skin);
  b.add(place(blob(0.074, 0.076, 0.074, 8, 5), [0, KNEE_Y, 0]), SLOT.skin);
  return b.done(shade, [0, HIP[1], 0]);
}

function buildShin(): BufferGeometry {
  const b = new Build();
  b.add(tube([new Vector3(0, KNEE_Y, 0), new Vector3(0, 0.08, -0.004)], (t) => 0.07 - 0.008 * t, 8, false), SLOT.skin);
  b.add(place(blob(0.08, 0.062, 0.12, 9, 6), [0, 0.055, -0.035]), SLOT.shoe);
  return b.done(shade, [0, KNEE_Y, 0]);
}

function buildArm(): BufferGeometry {
  const b = new Build();
  b.add(tube([new Vector3(0, 1.12, 0), new Vector3(0, ELBOW_Y, 0)], () => 0.05, 7, false), SLOT.skin);
  b.add(place(blob(0.051, 0.053, 0.051, 7, 4), [0, ELBOW_Y, 0]), SLOT.skin);
  // Sleeves: puffed (top and dress), loose and short (shirt), plain (tee).
  for (const v of [G + 0, G + 3]) b.add(place(blob(0.074, 0.085, 0.074, 8, 5), [0, 1.13, 0]), SLOT.main, { variant: v });
  b.add(tube([new Vector3(0, 1.19, 0), new Vector3(0, 1.03, -0.004)], (t) => 0.062 + 0.008 * t, 9, true), SLOT.main, { variant: G + 1 });
  b.add(tube([new Vector3(0, 1.18, 0), new Vector3(0, 1.06, -0.003)], () => 0.058, 9, true), SLOT.main, { variant: G + 2 });
  return b.done(shade, [0, SHOULDER[1], 0]);
}

function buildForearm(): BufferGeometry {
  const b = new Build();
  b.add(tube([new Vector3(0, ELBOW_Y, 0), new Vector3(0, 0.71, -0.006)], (t) => 0.049 - 0.004 * t, 7, false), SLOT.skin);
  b.add(place(blob(0.056, 0.064, 0.054, 7, 5), [0, 0.665, -0.01]), SLOT.skin);
  return b.done(shade, [0, ELBOW_Y, 0]);
}

function buildFar(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        { y: 0.6, rx: 0, rz: 0 },
        { y: 0.62, rx: 0.22, rz: 0.18 },
        { y: 0.9, rx: 0.21, rz: 0.17 },
        { y: 1.15, rx: 0.17, rz: 0.14 },
        { y: 1.26, rx: 0, rz: 0 },
      ],
      2,
      8,
      1,
    ),
    SLOT.main,
  );
  const s = HEAD_SCALE;
  const hy = NECK[1] + (HC[1] - HEAD_PIVOT[1]) * s;
  b.add(place(blob(HR[0] * s, HR[1] * s, HR[2] * s, 10, 7), [0, hy, 0]), SLOT.skin);
  b.add(place(blob(HR[0] * s * 1.05, HR[1] * s * 0.8, HR[2] * s * 1.06, 10, 4), [0, hy + 0.05, 0.015]), SLOT.hair);
  const crown = NECK[1] + (SEAT_Y - HEAD_PIVOT[1]) * s;
  for (let t = 0; t < 11; t++) {
    if (t < SUN) {
      b.add(place(blob(0.06, 0.045, 0.06, 6, 3), [0, NECK[1] + (HEAD_TOP - HEAD_PIVOT[1]) * s + 0.02, 0]), SLOT.accent, { variant: t });
    } else {
      const r = t === CAP || t === VISOR ? 0.23 * s : t === WOVEN ? 0.55 * s : t === BUCKET ? 0.41 * s : 0.48 * s;
      // A brim, and for all but the visor a crown: one cone.
      b.add(place(drum(t === VISOR ? r * 0.6 : 0.12 * s, r, t === VISOR ? 0.02 : 0.15 * s, 8), [0, crown + (t === VISOR ? 0 : 0.06 * s), t === CAP || t === VISOR ? -0.08 : 0]), SLOT.accent, { variant: t });
    }
  }
  for (const side of [-1, 1]) {
    b.add(place(blob(0.08, 0.36, 0.08, 6, 4), [side * 0.095, 0.36, -0.01]), SLOT.skin);
    b.add(place(blob(0.05, 0.26, 0.05, 5, 3), [side * 0.25, 0.92, 0]), SLOT.skin);
  }
  return b.done(shade);
}

// --- Dressing. ---

const SKIN = [0xf6d7bd, 0xeec19c, 0xdda57c, 0xc68a5e, 0xa86d45, 0x8a5434, 0x6b3f26, 0xf2c9a6];
const HAIR = [0x2a1c15, 0x4a2c1c, 0x75452a, 0xb36a35, 0xd9ad62, 0x1b1820, 0x8c3b22, 0x5a3a2a, 0x2a1c15, 0x4a2c1c];
const CLOTH = [0xe4572e, 0xf2a541, 0x2e78c7, 0x7a4fb0, 0xf25f7a, 0x2a3f7a, 0xffd23f, 0xf3efe6, 0xc2185b, 0xff8c42, 0xa98bd9, 0x5bc0eb, 0x2ec4b6];
const BOTTOMS = [0x2a3f7a, 0x3b5f8f, 0x8b5a3c, 0x3a3a44, 0xf3efe6, 0xe9b44c, 0xb5452f, 0x6c4f8f, 0x2e8b74];
const SHOES = [0x7a3b1d, 0xd7263d, 0xffd23f, 0xf3efe6, 0x2b2b33, 0x2e78c7, 0xf28c28];
const LEAF = [0x5fae3c, 0x7cc243, 0x3f8f3a, 0x94c94a];
const PETAL = [0xf25c78, 0xffd23f, 0xfaf7f0, 0xff7b39, 0xb06ae0, 0xe63946];
const STRAW = [0xe8c97f, 0xdcb66a, 0xf0dca8];
const STAR = [0xff8a5c, 0xf4a259, 0xe76f9a, 0xb084cc, 0xf6c445];
const BIRD = [0xe63946, 0x3a86ff, 0xffd23f, 0xf3efe6, 0x2ec4b6];
/** Hat cloth: clear, sunny colours, and a few pale ones. */
const HATS = [0xe4572e, 0x2e78c7, 0xffd23f, 0xf3efe6, 0x2ec4b6, 0xf25f7a, 0x2a3f7a, 0xff8c42, 0x7a4fb0, 0xe9d8b4, 0x5bc0eb];
/** Twelve ways the hash can fall: six hats (half of people), then the things on top, the leaf twice. */
const TOP_BY_SLOT = [SUN, CAP, BUCKET, BOATER, WOVEN, VISOR, 0, 1, 2, 3, 4, 0];

function dress(name: string): Outfit {
  const r = stream(name);
  const top = TOP_BY_SLOT[stirred(name) % TOP_BY_SLOT.length]!;
  r();
  const hat = top >= SUN;
  const garment = pick(r, [0, 0, 1, 2, 3]);
  const main = pick(r, CLOTH);
  const second = pickApart(r, BOTTOMS, [main]);
  const hair = r() < 0.1 ? 0xcfc8be : pick(r, HAIR);
  const straw = top === BOATER || top === WOVEN;
  const accent = top === 0 ? pick(r, LEAF) : top === 1 ? pick(r, PETAL) : top === 3 ? pick(r, STAR) : top === 4 ? pick(r, BIRD) : straw ? pick(r, STRAW) : hat ? pickApart(r, HATS, [main]) : hair;
  const accent2 = top === 1 ? (accent === 0xffd23f ? 0x8a5a2b : 0xffc93c) : top === 4 ? 0xf4a259 : pickApart(r, CLOTH, [main, accent]);
  const trimRoll = r();
  const can = TRIMS[top] ?? [];
  const extra = can.length && trimRoll < 0.4 ? can[Math.floor((trimRoll / 0.4) * can.length)]! : 0;
  const accent3 = extra === TRIM_BIRD ? pick(r, BIRD) : pickApart(r, PETAL, [accent2]);
  const patternId = garment === 1 ? 7 : garment === 2 ? pick(r, [0, 0, 1]) : pick(r, [0, 0, 1, 2, 1, 2, 6]);
  const pattern = garment === 1 ? pickApart(r, [0xfaf7f0, 0xffd23f, 0xf25c78, 0x2ec4b6, 0xff8c42], [main]) : main === 0xf3efe6 ? pick(r, [0x2e78c7, 0xe4572e]) : 0xfaf7f0;
  let hairStyle = Math.floor(r() * 4);
  // Buns would push through a hat's crown: under a hat they become pigtails.
  if (hat && hairStyle === 1) hairStyle = 3;
  return {
    skin: pick(r, SKIN),
    main,
    second,
    accent,
    hair,
    shoe: pickApart(r, SHOES, [second]),
    accent2,
    accent3,
    pattern,
    top,
    hairStyle,
    patternId,
    garment,
    extra,
    height: 0.93 + r() * 0.12,
    width: 0.93 + r() * 0.14,
  };
}

export function isletLook(): PuppetLook {
  return {
    name: "islet",
    torso: buildTorso(),
    head: buildHead(),
    leg: buildThigh(),
    shin: buildShin(),
    arm: buildArm(),
    forearm: buildForearm(),
    far: buildFar(),
    neck: NECK,
    hip: HIP,
    shoulder: SHOULDER,
    knee: [0, KNEE_Y - HIP[1], 0],
    elbow: [0, ELBOW_Y - SHOULDER[1], 0],
    motion: {
      stride: 1.15,
      legSwing: 0.5,
      armSwing: 0.55,
      bounce: 0.05,
      waddle: 0.06,
      stepSquash: 0.035,
      legLift: 0.04,
      armSplay: 0.2,
      armsUp: 1.9,
      lean: 0.16,
      kneeBend: 0.85,
      elbowBend: 0.7,
    },
    nameHeight: 2.0,
    swimLift: 0.38,
    bandY: 0.9,
    dress,
  };
}
