/**
 * "Sprout": a small, round, warm person about three heads tall. A big head
 * with dot eyes that blink and catch the light, rosy cheeks and a small
 * smile; a soft body in a clear-coloured top over shorts; stubby legs in
 * round shoes; short arms with mitten hands. On top, one of six things that
 * differs from person to person: a leaf sprout, a flower, a straw hat, a
 * curl of hair, a starfish or a small bird. Hair, colours, the cloth's
 * pattern and a little of their size come from their name too.
 *
 * Built at 1.70 m to the top of the head, feet at 0, facing -z.
 */
import { Matrix4, Quaternion, Vector3, Euler, type BufferGeometry } from "three";

import { nameHash } from "./palette";
import { Build, HAIR_VARIANT, SLOT, blob, curve, drum, face, lofted, onEllipsoid, place, shell, tube } from "./kit";
import type { Outfit, PuppetLook } from "./puppet";

const HC: [number, number, number] = [0, 1.41, 0];
const HR: [number, number, number] = [0.3, 0.285, 0.28];
const NECK: [number, number, number] = [0, 1.13, 0];
const HIP: [number, number, number] = [0.1, 0.42, 0];
const SHOULDER: [number, number, number] = [0.19, 1.02, 0];
const HEAD_TOP = HC[1] + HR[1] * 1.03;

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Soft light: darker low down, under the head, and on faces turned to the ground. */
function shade(_x: number, y: number, z: number, ny: number): number {
  const ground = 0.72 + 0.28 * smooth(0, 0.55, y);
  const underHead = 1 - 0.2 * smooth(0.9, 1.1, y) * (1 - smooth(1.13, 1.2, y)) * smooth(-0.05, 0.1, -z + 0.05);
  const facing = 0.86 + 0.14 * (ny * 0.5 + 0.5);
  return ground * underHead * facing;
}

/** Move several parts together. */
function group(parts: BufferGeometry[], at: [number, number, number], rot: [number, number, number]): BufferGeometry[] {
  const m = new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(1, 1, 1));
  for (const p of parts) p.applyMatrix4(m);
  return parts;
}

function buildTorso(): BufferGeometry {
  const b = new Build();
  // Shorts, then a top whose hem stands a little proud of them.
  b.add(
    lofted(
      [
        { y: 0.32, rx: 0, rz: 0 },
        { y: 0.34, rx: 0.17, rz: 0.145 },
        { y: 0.44, rx: 0.205, rz: 0.17 },
        { y: 0.56, rx: 0.215, rz: 0.178 },
        { y: 0.66, rx: 0.21, rz: 0.174 },
        { y: 0.68, rx: 0, rz: 0 },
      ],
      2,
      14,
      1,
    ),
    SLOT.second,
  );
  b.add(
    lofted(
      [
        { y: 0.545, rx: 0, rz: 0 },
        { y: 0.55, rx: 0.232, rz: 0.192 },
        { y: 0.63, rx: 0.23, rz: 0.19 },
        { y: 0.8, rx: 0.218, rz: 0.178 },
        { y: 0.96, rx: 0.196, rz: 0.162 },
        { y: 1.07, rx: 0.17, rz: 0.142 },
        { y: 1.15, rx: 0.125, rz: 0.11 },
        { y: 1.19, rx: 0.06, rz: 0.055 },
        { y: 1.2, rx: 0, rz: 0 },
      ],
      2,
      18,
      2,
    ),
    SLOT.main,
  );
  return b.done(shade);
}

function buildHead(): BufferGeometry {
  const b = new Build();
  b.add(place(blob(HR[0], HR[1], HR[2], 20, 14), HC), SLOT.skin);

  // Eyes: dark ovals with a glint; a blink swaps them for closed arcs.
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
  // A small smile.
  const smile: Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const x = -0.036 + (i / 6) * 0.072;
    smile.push(onEllipsoid(HC, HR, x, 1.305 + 7 * x * x, 0.004).at);
  }
  b.add(tube(smile, () => 0.0075, 5), SLOT.eye);

  // Hair always: a cap over the top and back, and a fringe.
  b.add(place(shell(HR[0] * 1.045, HR[1] * 1.03, HR[2] * 1.05, 0, Math.PI * 2, 0, 1.12, 18, 6), HC), SLOT.hair);
  b.add(place(shell(HR[0] * 1.045, HR[1] * 1.03, HR[2] * 1.05, -0.55, Math.PI + 1.1, 0.95, 1.1, 12, 4), HC), SLOT.hair);
  for (const x of [-0.14, -0.05, 0.05, 0.14]) {
    const f = onEllipsoid(HC, [HR[0] * 1.04, HR[1] * 1.03, HR[2] * 1.05], x, 1.535 - Math.abs(x) * 0.12, -0.01);
    b.add(face(blob(0.068, 0.05, 0.035, 7, 5), f.at, f.n), SLOT.hair);
  }
  // Hair choices: short (nothing more), buns, a bob, pigtails.
  const H = HAIR_VARIANT;
  for (const side of [-1, 1]) {
    b.add(place(blob(0.085, 0.085, 0.085, 8, 6), [side * 0.2, 1.6, 0.1]), SLOT.hair, { variant: H + 1 });
    b.add(place(blob(0.07, 0.16, 0.18, 10, 8), [side * 0.25, 1.39, 0.07], [0, 0, side * 0.12]), SLOT.hair, { variant: H + 2 });
    const root = new Vector3(side * 0.27, 1.42, 0.08);
    b.add(tube(curve(root, new Vector3(side * 0.38, 1.4, 0.1), new Vector3(side * 0.4, 1.25, 0.1), 5), (t) => 0.05 * (1 - 0.45 * t), 6), SLOT.hair, { variant: H + 3 });
    b.add(place(blob(0.032, 0.032, 0.032, 6, 4), [side * 0.33, 1.41, 0.09]), SLOT.accent2, { variant: H + 3 });
  }

  // On top, one of six.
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
  // 2: a little straw hat with a band.
  {
    const crown = place(drum(0.18, 0.205, 0.11, 16), [0, 0.055, 0]);
    const brim = place(drum(0.37, 0.37, 0.016, 24), [0, -0.005, 0]);
    const band = place(drum(0.209, 0.209, 0.034, 16), [0, 0.02, 0]);
    group([crown, brim, band], [0, top - 0.06, 0.02], [-0.1, 0, 0.12]);
    b.add(crown, SLOT.weave, { variant: 2 });
    b.add(brim, SLOT.weave, { variant: 2 });
    b.add(band, SLOT.accent2, { variant: 2 });
  }
  // 3: a curl of hair.
  {
    const pts = [
      new Vector3(0, top - 0.03, 0.04),
      new Vector3(0, top + 0.07, 0.03),
      new Vector3(0, top + 0.13, -0.01),
      new Vector3(0, top + 0.12, -0.07),
      new Vector3(0, top + 0.07, -0.08),
      new Vector3(0, top + 0.05, -0.05),
    ];
    b.add(tube(pts, (t) => 0.032 * (1 - 0.7 * t), 6), SLOT.hair, { variant: 3 });
  }
  // 4: a starfish lying on the head.
  {
    const parts: BufferGeometry[] = [place(blob(0.045, 0.022, 0.045, 8, 5), [0, 0, 0])];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      parts.push(place(blob(0.032, 0.018, 0.08, 6, 4), [Math.sin(a) * 0.065, 0, -Math.cos(a) * 0.065], [0, -a, 0]));
    }
    group(parts, [0.05, top + 0.02, -0.02], [-0.5, 0.3, -0.25]);
    for (const p of parts) b.add(p, SLOT.accent, { variant: 4 });
  }
  // 5: a small bird, looking out to one side.
  {
    const body = place(blob(0.055, 0.05, 0.075, 8, 6), [0, 0.045, 0]);
    const head = place(blob(0.04, 0.04, 0.04, 8, 6), [0, 0.105, -0.05]);
    const tail = place(blob(0.03, 0.008, 0.055, 5, 3), [0, 0.07, 0.085], [0.5, 0, 0]);
    const wingL = place(blob(0.012, 0.035, 0.055, 5, 4), [0.05, 0.05, 0.01], [0.2, 0, 0.15]);
    const wingR = place(blob(0.012, 0.035, 0.055, 5, 4), [-0.05, 0.05, 0.01], [0.2, 0, -0.15]);
    const beak = place(drum(0, 0.014, 0.034, 6), [0, 0.1, -0.1], [-Math.PI / 2, 0, 0]);
    const eyes = [place(blob(0.008, 0.008, 0.006, 5, 4), [0.032, 0.115, -0.068]), place(blob(0.008, 0.008, 0.006, 5, 4), [-0.032, 0.115, -0.068])];
    group([body, head, tail, wingL, wingR, beak, ...eyes], [-0.02, top - 0.005, 0.02], [0, 0.7, 0]);
    for (const p of [body, head, tail]) b.add(p, SLOT.accent, { variant: 5 });
    for (const p of [wingL, wingR]) b.add(p, SLOT.second, { variant: 5 });
    b.add(beak, SLOT.accent2, { variant: 5 });
    for (const e of eyes) b.add(e, SLOT.eye, { variant: 5 });
  }
  return b.done(shade, NECK);
}

function buildLeg(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        { y: 0.47, rx: 0, rz: 0 },
        { y: 0.45, rx: 0.08, rz: 0.08 },
        { y: 0.32, rx: 0.08, rz: 0.08 },
        { y: 0.31, rx: 0, rz: 0 },
      ],
      2,
      10,
      1,
    ),
    SLOT.second,
  );
  b.add(tube([new Vector3(0, 0.34, 0), new Vector3(0, 0.08, -0.005)], () => 0.054, 8, false), SLOT.skin);
  b.add(place(blob(0.078, 0.058, 0.11, 10, 7), [0, 0.052, -0.032]), SLOT.shoe);
  return b.done(shade, [0, HIP[1], 0]);
}

function buildArm(): BufferGeometry {
  const b = new Build();
  b.add(place(blob(0.072, 0.088, 0.072, 10, 6), [0, 0.97, 0]), SLOT.main);
  b.add(tube([new Vector3(0, 0.94, 0), new Vector3(0, 0.75, -0.01)], () => 0.043, 7, false), SLOT.skin);
  b.add(place(blob(0.054, 0.058, 0.052, 8, 6), [0, 0.71, -0.012]), SLOT.skin);
  return b.done(shade, [0, SHOULDER[1], 0]);
}

function buildFar(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        { y: 0.3, rx: 0, rz: 0 },
        { y: 0.34, rx: 0.2, rz: 0.17 },
        { y: 0.6, rx: 0.23, rz: 0.19 },
        { y: 0.95, rx: 0.2, rz: 0.165 },
        { y: 1.18, rx: 0.1, rz: 0.09 },
        { y: 1.2, rx: 0, rz: 0 },
      ],
      2,
      8,
      1,
    ),
    SLOT.main,
  );
  b.add(place(blob(HR[0], HR[1], HR[2], 10, 7), HC), SLOT.skin);
  b.add(place(shell(HR[0] * 1.05, HR[1] * 1.04, HR[2] * 1.06, 0, Math.PI * 2, 0, 1.4, 10, 3), HC), SLOT.hair);
  b.add(place(blob(0.08, 0.05, 0.08, 6, 4), [0, HEAD_TOP + 0.02, 0]), SLOT.accent);
  for (const side of [-1, 1]) {
    b.add(place(blob(0.09, 0.2, 0.09, 6, 4), [side * 0.1, 0.18, -0.01]), SLOT.second);
    b.add(place(blob(0.06, 0.15, 0.06, 5, 3), [side * 0.3, 0.86, 0]), SLOT.skin);
  }
  return b.done(shade);
}

// --- Dressing: colours and choices from the name. ---

const SKIN = [0xf6d7bd, 0xeec19c, 0xdda57c, 0xc68a5e, 0xa86d45, 0x8a5434, 0x6b3f26, 0xf2c9a6];
const HAIR = [0x2a1c15, 0x4a2c1c, 0x75452a, 0xb36a35, 0xd9ad62, 0x1b1820, 0x8c3b22, 0x5a3a2a, 0x2a1c15, 0x4a2c1c];
/** Clear cloth colours, picked to stand apart from grass, sand and sea. */
const CLOTH = [0xe4572e, 0xf2a541, 0x2e78c7, 0x7a4fb0, 0xf25f7a, 0x2a3f7a, 0xffd23f, 0xf3efe6, 0xc2185b, 0xff8c42, 0xa98bd9, 0x5bc0eb];
const BOTTOMS = [0x2a3f7a, 0x3b5f8f, 0x8b5a3c, 0x3a3a44, 0xf3efe6, 0xe9b44c, 0xb5452f, 0x6c4f8f];
const SHOES = [0x7a3b1d, 0xd7263d, 0xffd23f, 0xf3efe6, 0x2b2b33, 0x2e78c7, 0xf28c28];
const LEAF = [0x5fae3c, 0x7cc243, 0x3f8f3a, 0x94c94a];
const PETAL = [0xf25c78, 0xffd23f, 0xfaf7f0, 0xff7b39, 0xb06ae0, 0xe63946];
const STRAW = [0xe8c97f, 0xdcb66a, 0xf0dca8];
const STAR = [0xff8a5c, 0xf4a259, 0xe76f9a, 0xb084cc, 0xf6c445];
const BIRD = [0xe63946, 0x3a86ff, 0xffd23f, 0xf3efe6, 0x2ec4b6];

/** The name's hash, well stirred, so short names spread evenly over a few choices. */
export function stirred(name: string): number {
  let h = nameHash(name);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** A tiny steady random stream from a name. */
export function stream(name: string): () => number {
  let x = stirred(name) || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

export const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length) % list.length]!;

/** A cloth colour unlike `not` (and unlike the others in `not`). */
export function pickApart(r: () => number, list: readonly number[], not: number[]): number {
  for (let tries = 0; tries < 8; tries++) {
    const c = pick(r, list);
    if (not.every((n) => distance(c, n) > 90)) return c;
  }
  return pick(r, list);
}

function distance(a: number, b: number): number {
  const dr = ((a >> 16) & 255) - ((b >> 16) & 255);
  const dg = ((a >> 8) & 255) - ((b >> 8) & 255);
  const db = (a & 255) - (b & 255);
  return Math.sqrt(dr * dr * 2 + dg * dg * 3 + db * db);
}

function dress(name: string): Outfit {
  const r = stream(name);
  // The first draw from the hash is the thing on top, so names spread over all six.
  const top = stirred(name) % 6;
  r();
  const main = pick(r, CLOTH);
  const second = pickApart(r, BOTTOMS, [main]);
  const hair = r() < 0.1 ? 0xcfc8be : pick(r, HAIR);
  const accent = top === 0 ? pick(r, LEAF) : top === 1 ? pick(r, PETAL) : top === 2 ? pick(r, STRAW) : top === 4 ? pick(r, STAR) : pick(r, BIRD);
  const accent2 = top === 1 ? (accent === 0xffd23f ? 0x8a5a2b : 0xffc93c) : top === 5 ? 0xf4a259 : pickApart(r, CLOTH, [main, accent]);
  const patternId = pick(r, [0, 0, 1, 2, 1, 2, 6]);
  return {
    skin: pick(r, SKIN),
    main,
    second,
    accent,
    hair,
    shoe: pickApart(r, SHOES, [second]),
    accent2,
    pattern: main === 0xf3efe6 ? pick(r, [0x2e78c7, 0xe4572e]) : 0xfaf7f0,
    top,
    hairStyle: Math.floor(r() * 4),
    patternId,
    height: 0.9 + r() * 0.1,
    width: 0.95 + r() * 0.1,
  };
}

export function sproutLook(): PuppetLook {
  return {
    name: "sprout",
    torso: buildTorso(),
    head: buildHead(),
    leg: buildLeg(),
    arm: buildArm(),
    far: buildFar(),
    neck: NECK,
    hip: HIP,
    shoulder: SHOULDER,
    motion: {
      stride: 0.95,
      legSwing: 0.6,
      armSwing: 0.65,
      bounce: 0.05,
      waddle: 0.075,
      stepSquash: 0.035,
      legLift: 0.045,
      armSplay: 0.36,
      armsUp: 1.9,
      lean: 0.16,
    },
    nameHeight: 1.98,
    swimLift: 0.5,
    bandY: 0.62,
    dress,
  };
}
