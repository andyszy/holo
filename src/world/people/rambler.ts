/**
 * "Rambler": a traveller in a patterned poncho, a hat and stout little
 * boots. A friendly face under the brim (dot eyes, a button nose, rosy
 * cheeks, eyebrows and a smile), hands poking out from the poncho's sides,
 * tassels along its hem. The poncho swings with each step.
 *
 * What differs by name: the hat (a wide woven hat, a floppy sun hat with a
 * flower, a felt hat with a feather, a knitted beanie with a bobble), the
 * hair (tufts, two braids, a big beard), the poncho's colours and its band
 * (zigzag, diamonds, hem stripes, stripes all over, dots), trousers, boots,
 * skin, and a little of their size.
 *
 * Built about 1.80 m to the crown of the hat, feet at 0, facing -z.
 */
import { Euler, Matrix4, Quaternion, Vector3, type BufferGeometry } from "three";

import { Build, HAIR_VARIANT, SLOT, blob, curve, drum, face, lofted, onEllipsoid, place, shell, tube } from "./kit";
import type { Outfit, PuppetLook } from "./puppet";
import { pick, pickApart, stirred, stream } from "./sprout";

const HC: [number, number, number] = [0, 1.5, 0];
const HR: [number, number, number] = [0.152, 0.168, 0.152];
const NECK: [number, number, number] = [0, 1.33, 0];
const HIP: [number, number, number] = [0.1, 0.8, 0];
const SHOULDER: [number, number, number] = [0.12, 1.06, 0];
const HEM = 0.7;

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function shade(_x: number, y: number, _z: number, ny: number): number {
  const ground = 0.7 + 0.3 * smooth(0, 0.6, y);
  const underPoncho = 1 - 0.25 * smooth(0.5, 0.72, y) * (1 - smooth(0.74, 0.8, y));
  const facing = 0.86 + 0.14 * (ny * 0.5 + 0.5);
  return ground * underPoncho * facing;
}

function group(parts: BufferGeometry[], at: [number, number, number], rot: [number, number, number]): BufferGeometry[] {
  const m = new Matrix4().compose(new Vector3(...at), new Quaternion().setFromEuler(new Euler(...rot)), new Vector3(1, 1, 1));
  for (const p of parts) p.applyMatrix4(m);
  return parts;
}

/** How far the poncho's hem drops at angle a (0 = front): it hangs in points front and back. */
const hemDrop = (a: number) => 0.075 * Math.cos(a) ** 4 + 0.008 * Math.sin(a * 8);

function poncho(segments: number): BufferGeometry {
  const g = lofted(
    [
      { y: HEM + 0.05, rx: 0, rz: 0 },
      { y: HEM, rx: 0.34, rz: 0.275 },
      { y: 0.8, rx: 0.34, rz: 0.272 },
      { y: 0.95, rx: 0.318, rz: 0.255 },
      { y: 1.08, rx: 0.29, rz: 0.242 },
      { y: 1.19, rx: 0.225, rz: 0.19 },
      { y: 1.27, rx: 0.155, rz: 0.135 },
      { y: 1.315, rx: 0.095, rz: 0.088 },
      { y: 1.33, rx: 0, rz: 0 },
    ],
    2.2,
    segments,
    segments > 12 ? 2 : 1,
  );
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = 1 - smooth(HEM, 0.86, y);
    if (k <= 0) continue;
    const a = Math.atan2(p.getX(i), -p.getZ(i));
    p.setY(i, y - hemDrop(a) * k);
  }
  g.computeVertexNormals();
  return g;
}

function buildTorso(): BufferGeometry {
  const b = new Build();
  b.add(poncho(14), SLOT.main);
  // Little pompoms along the hem.
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 + 0.13;
    const x = Math.sin(a) * 0.33;
    const z = -Math.cos(a) * 0.265;
    const y = HEM - hemDrop(a) - 0.012;
    b.add(place(blob(0.024, 0.024, 0.024, 5, 4), [x, y, z]), SLOT.accent2);
  }
  // A rolled collar and the neck.
  b.add(place(drum(0.078, 0.095, 0.055, 16), [0, 1.345, 0]), SLOT.second);
  b.add(place(drum(0.052, 0.056, 0.09, 12), [0, 1.39, 0]), SLOT.skin);
  // Hips under the poncho.
  b.add(place(blob(0.17, 0.12, 0.13, 8, 5), [0, 0.8, 0]), SLOT.second);
  return b.done(shade);
}

function buildHead(): BufferGeometry {
  const b = new Build();
  b.add(place(blob(HR[0], HR[1], HR[2], 14, 10), HC), SLOT.skin);
  for (const side of [-1, 1]) {
    // Eye with a glint.
    const e = onEllipsoid(HC, HR, side * 0.054, 1.508, 0.003);
    b.add(face(blob(0.019, 0.027, 0.011, 7, 5), e.at, e.n), SLOT.eye, { eye: 1 });
    const g = e.at.clone().add(e.n.clone().multiplyScalar(0.009)).add(new Vector3(-0.006, 0.009, 0));
    b.add(place(blob(0.0068, 0.0068, 0.005, 4, 3), [g.x, g.y, g.z]), SLOT.white, { eye: 1 });
    const lid = [-1, -0.5, 0, 0.5, 1].map((u) => onEllipsoid(HC, HR, side * 0.054 + u * 0.02, 1.505 + 0.007 * (1 - u * u), 0.003).at);
    b.add(tube(lid, () => 0.0045, 4), SLOT.eye, { eye: 2 });
    // Cheek, ear, eyebrow.
    const k = onEllipsoid(HC, HR, side * 0.088, 1.462, 0.001);
    b.add(face(blob(0.03, 0.018, 0.007, 6, 4), k.at, k.n), SLOT.cheek);
    b.add(place(blob(0.022, 0.038, 0.026, 6, 4), [side * 0.148, 1.49, 0.012]), SLOT.skin);
    const brow = [0.034, 0.052, 0.072].map((x, i) => onEllipsoid(HC, HR, side * x, 1.552 + (i === 1 ? 0.007 : 0), 0.003).at);
    b.add(tube(brow, () => 0.0058, 4), SLOT.hair);
  }
  const nose = onEllipsoid(HC, HR, 0, 1.478, 0.009);
  b.add(place(blob(0.026, 0.024, 0.022, 8, 6), [nose.at.x, nose.at.y, nose.at.z]), SLOT.skin);
  const smile: Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const x = -0.032 + (i / 6) * 0.064;
    smile.push(onEllipsoid(HC, HR, x, 1.436 + 6 * x * x, 0.003).at);
  }
  b.add(tube(smile, () => 0.0052, 4), SLOT.eye);

  // Hair always: over the top and down the back.
  b.add(place(shell(HR[0] * 1.06, HR[1] * 1.04, HR[2] * 1.07, 0, Math.PI * 2, 0, 0.95, 12, 4), HC), SLOT.hair);
  b.add(place(shell(HR[0] * 1.07, HR[1] * 1.04, HR[2] * 1.08, 0, Math.PI, 0.85, 1.15, 10, 4), HC), SLOT.hair);
  const H = HAIR_VARIANT;
  for (const side of [-1, 1]) {
    // Tufts over the ears (tufts, and with the beard).
    for (const v of [H, H + 2]) b.add(place(blob(0.048, 0.06, 0.06, 7, 5), [side * 0.135, 1.5, 0.05], [0, 0, side * 0.3]), SLOT.hair, { variant: v });
    // Two braids with ties.
    const root = new Vector3(side * 0.12, 1.47, 0.08);
    const braid = curve(root, new Vector3(side * 0.17, 1.38, 0.07), new Vector3(side * 0.17, 1.22, 0.01), 4);
    for (let i = 0; i < braid.length; i++) {
      const p = braid[i]!;
      const r = 0.042 - i * 0.004;
      b.add(place(blob(r, r * 1.15, r, 6, 4), [p.x, p.y, p.z]), SLOT.hair, { variant: H + 1 });
    }
    b.add(place(blob(0.026, 0.022, 0.026, 6, 4), [side * 0.17, 1.17, 0.0]), SLOT.accent2, { variant: H + 1 });
    b.add(place(blob(0.022, 0.035, 0.022, 6, 4), [side * 0.17, 1.13, 0.0]), SLOT.hair, { variant: H + 1 });
  }
  // A big round beard and a moustache.
  b.add(place(blob(0.132, 0.115, 0.1, 10, 7), [0, 1.385, -0.06]), SLOT.hair, { variant: H + 2 });
  b.add(
    tube(
      [new Vector3(-0.058, 1.445, -0.142), new Vector3(-0.025, 1.458, -0.158), new Vector3(0, 1.452, -0.162), new Vector3(0.025, 1.458, -0.158), new Vector3(0.058, 1.445, -0.142)],
      (t) => 0.019 * (1 - 0.4 * Math.abs(t - 0.5) * 2),
      8,
    ),
    SLOT.hair,
    { variant: H + 2 },
  );

  const top = HC[1] + HR[1];
  // 0: a wide woven hat with a band.
  {
    const brim = place(drum(0.39, 0.39, 0.016, 22), [0, top - 0.045, 0]);
    const crown = place(drum(0.13, 0.158, 0.13, 16), [0, top + 0.02, 0]);
    const band = place(drum(0.161, 0.161, 0.032, 16), [0, top - 0.02, 0]);
    group([brim, crown, band], [0, 0, 0.01], [-0.06, 0, 0]);
    b.add(brim, SLOT.weave, { variant: 0 });
    b.add(crown, SLOT.weave, { variant: 0 });
    b.add(band, SLOT.accent2, { variant: 0 });
  }
  // 1: a floppy sun hat with a flower.
  {
    const brim = drum(0.36, 0.36, 0.014, 22);
    const p = brim.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getZ(i));
      const a = Math.atan2(p.getZ(i), p.getX(i));
      const droop = r > 0.15 ? ((r - 0.15) / 0.21) ** 2 * 0.07 : 0;
      p.setY(i, p.getY(i) - droop + 0.008 * Math.sin(a * 5) * (r / 0.36));
    }
    brim.computeVertexNormals();
    place(brim, [0, top - 0.04, 0.01]);
    const crown = place(shell(0.158, 0.1, 0.158, 0, Math.PI * 2, 0, Math.PI / 2, 16, 5), [0, top - 0.035, 0.01]);
    b.add(brim, SLOT.weave, { variant: 1 });
    b.add(crown, SLOT.weave, { variant: 1 });
    const petals: BufferGeometry[] = [];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      petals.push(place(blob(0.03, 0.03, 0.01, 6, 4), [Math.cos(a) * 0.03, Math.sin(a) * 0.03, 0], [0, 0, a]));
    }
    const centre = place(blob(0.016, 0.016, 0.012, 5, 4), [0, 0, -0.006]);
    group([...petals, centre], [0.12, top - 0.005, -0.1], [0, -0.8, 0]);
    for (const p2 of petals) b.add(p2, SLOT.accent2, { variant: 1 });
    b.add(centre, SLOT.eye, { variant: 1 });
  }
  // 2: a felt hat, brim turned up at the sides, with a feather.
  {
    const brim = drum(0.27, 0.27, 0.014, 24);
    const p = brim.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      p.setY(i, p.getY(i) + 0.06 * (x / 0.27) ** 2);
    }
    brim.computeVertexNormals();
    place(brim, [0, top - 0.04, 0]);
    const crown = place(drum(0.12, 0.152, 0.14, 16), [0, top + 0.03, 0]);
    const dent = place(blob(0.12, 0.03, 0.09, 10, 5), [0, top + 0.1, 0]);
    const band = place(drum(0.155, 0.155, 0.03, 16), [0, top - 0.015, 0]);
    const feather = tube(curve(new Vector3(0.14, top - 0.01, 0.03), new Vector3(0.19, top + 0.08, 0.06), new Vector3(0.17, top + 0.16, 0.13), 6), (t) => 0.018 * Math.sin(Math.PI * (0.15 + 0.85 * t)) + 0.003, 6);
    group([brim, crown, dent, band, feather], [0, 0, 0], [-0.05, 0, 0.06]);
    for (const p2 of [brim, crown, dent]) b.add(p2, SLOT.accent, { variant: 2 });
    b.add(band, SLOT.second, { variant: 2 });
    b.add(feather, SLOT.accent2, { variant: 2 });
  }
  // 3: a knitted beanie with a bobble.
  {
    const cap = place(shell(0.166, 0.15, 0.166, 0, Math.PI * 2, 0, Math.PI / 2 + 0.05, 16, 6), [0, top - 0.06, 0.005]);
    const cuff = place(drum(0.17, 0.172, 0.05, 16), [0, top - 0.07, 0.005]);
    const bobble = place(blob(0.055, 0.052, 0.055, 8, 6), [0, top + 0.13, 0.0]);
    b.add(cap, SLOT.weave, { variant: 3 });
    b.add(cuff, SLOT.accent, { variant: 3 });
    b.add(bobble, SLOT.accent2, { variant: 3 });
  }
  return b.done(shade, NECK);
}

function buildLeg(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        { y: 0.86, rx: 0, rz: 0 },
        { y: 0.84, rx: 0.088, rz: 0.09 },
        { y: 0.6, rx: 0.083, rz: 0.086 },
        { y: 0.36, rx: 0.073, rz: 0.075 },
        { y: 0.22, rx: 0.07, rz: 0.072 },
        { y: 0.21, rx: 0, rz: 0 },
      ],
      2,
      10,
      1,
    ),
    SLOT.second,
  );
  // Boots: a shaft, a turned-down cuff and a round toe.
  b.add(
    lofted(
      [
        { y: 0.28, rx: 0, rz: 0 },
        { y: 0.27, rx: 0.079, rz: 0.081 },
        { y: 0.13, rx: 0.074, rz: 0.077 },
        { y: 0.06, rx: 0.072, rz: 0.08 },
        { y: 0.05, rx: 0, rz: 0 },
      ],
      2,
      10,
      1,
    ),
    SLOT.shoe,
  );
  b.add(place(drum(0.088, 0.09, 0.035, 10), [0, 0.265, 0]), SLOT.shoe);
  b.add(place(blob(0.08, 0.058, 0.13, 10, 6), [0, 0.056, -0.045]), SLOT.shoe);
  return b.done(shade, [0, HIP[1], 0]);
}

function buildArm(): BufferGeometry {
  const b = new Build();
  // The arm stays under the poncho; a cuff and a mitten hand come out at its side.
  b.add(tube([new Vector3(0, 1.05, 0), new Vector3(0, 0.76, -0.008)], (t) => 0.05 - 0.008 * t, 7, false), SLOT.second);
  b.add(place(blob(0.052, 0.058, 0.048, 8, 6), [0, 0.7, -0.012]), SLOT.skin);
  return b.done(shade, [0, SHOULDER[1], 0]);
}

function buildFar(): BufferGeometry {
  const b = new Build();
  b.add(poncho(8), SLOT.main);
  b.add(place(blob(HR[0], HR[1], HR[2], 8, 6), HC), SLOT.skin);
  b.add(place(drum(0.34, 0.34, 0.03, 10), [0, HC[1] + HR[1] - 0.04, 0]), SLOT.accent);
  b.add(place(drum(0.14, 0.15, 0.1, 6), [0, HC[1] + HR[1] + 0.02, 0]), SLOT.accent);
  for (const side of [-1, 1]) {
    b.add(place(blob(0.08, 0.36, 0.085, 6, 4), [side * 0.1, 0.36, -0.01]), SLOT.second);
    b.add(place(blob(0.08, 0.06, 0.12, 5, 3), [side * 0.1, 0.06, -0.04]), SLOT.shoe);
  }
  return b.done(shade);
}

// --- Dressing ---

const SKIN = [0xf6d7bd, 0xeec19c, 0xdda57c, 0xc68a5e, 0xa86d45, 0x8a5434, 0x6b3f26, 0xf2c9a6];
const HAIR = [0x2a1c15, 0x4a2c1c, 0x75452a, 0xb36a35, 0xd9ad62, 0x1b1820, 0xd8d2c8, 0x5a3a2a];
/** Poncho colours: woven-wool brights and earths, clear of grass, sand and sea. */
const PONCHO = [0xc8442f, 0xe08a1e, 0x8e3b6e, 0x2f5fa8, 0xf0e6d2, 0x6b3a8c, 0xd94f70, 0x3c3f78, 0xb8862b, 0x9c2f2f];
const BANDS = [0xf6c445, 0xf3efe6, 0x2a2a35, 0xe63946, 0x3a86ff, 0xff8c42, 0xf25f7a, 0x5bc0eb];
const TROUSERS = [0x2a3f7a, 0x4a3426, 0x3a3a44, 0x6b4a2f, 0x56607a, 0x7a2e2e, 0xd9cdb5];
const BOOTS = [0x5a3420, 0x7a3b1d, 0x2b2b33, 0xa33b2a, 0xc79a3f, 0x3c4f6b];
const STRAW = [0xe8c97f, 0xdcb66a, 0xf0dca8, 0xcfa35a];
const FELT = [0x6b4a2f, 0x3a3a44, 0x7a2e2e, 0x2f4a6b, 0x8b6b3a];
const KNIT = [0xe63946, 0x3a86ff, 0xf6c445, 0xf3efe6, 0x8e3b6e, 0xff8c42];
const FLOWERS = [0xf25c78, 0xffd23f, 0xfaf7f0, 0xff7b39, 0xb06ae0];

function dress(name: string): Outfit {
  const r = stream(name);
  const top = stirred(name) % 4;
  r();
  const main = pick(r, PONCHO);
  const pattern = pickApart(r, BANDS, [main]);
  const second = pickApart(r, TROUSERS, [main]);
  const accent = top === 0 || top === 1 ? pick(r, STRAW) : top === 2 ? pick(r, FELT) : pickApart(r, KNIT, [main]);
  const accent2 = top === 1 ? pick(r, FLOWERS) : top === 2 ? pick(r, [0xe63946, 0x3a86ff, 0xf6c445, 0xf3efe6, 0x2ec4b6]) : pickApart(r, BANDS, [accent, pattern]);
  const hairStyle = Math.floor(r() * 3);
  return {
    skin: pick(r, SKIN),
    main,
    second,
    accent,
    hair: pick(r, HAIR),
    shoe: pick(r, BOOTS),
    accent2,
    pattern,
    top,
    hairStyle,
    patternId: pick(r, [3, 4, 5, 1, 2, 3, 4]),
    height: 0.93 + r() * 0.07,
    width: 0.95 + r() * 0.1,
  };
}

export function ramblerLook(): PuppetLook {
  return {
    name: "rambler",
    torso: buildTorso(),
    head: buildHead(),
    leg: buildLeg(),
    arm: buildArm(),
    far: buildFar(),
    neck: NECK,
    hip: HIP,
    shoulder: SHOULDER,
    motion: {
      stride: 1.25,
      legSwing: 0.45,
      armSwing: 0.3,
      bounce: 0.03,
      waddle: 0.05,
      stepSquash: 0.018,
      legLift: 0.035,
      armSplay: 0.78,
      armsUp: 0.9,
      lean: 0.12,
    },
    nameHeight: 2.02,
    swimLift: 0.32,
    bandY: 0.93,
    dress,
  };
}
