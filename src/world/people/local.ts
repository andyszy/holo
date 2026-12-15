/**
 * "Local": a calm, good-looking islander, between islet's toy and a real
 * person. About five heads tall (LOCAL_HEADS), 1.6 to 1.8 m, with a neck, a
 * body that reads under the clothes (broad shoulders or wider hips, by
 * name), hands with a thumb and feet in sandals. The face keeps islet's
 * friendliness (dark eyes that blink, a small smile) and grows up a little:
 * brows, a small nose, ears under the hair and a quiet flush on the cheeks.
 *
 * Limbs have no visible joint. Each upper and lower limb is one smooth
 * tapered shape in one skin colour, and the two meet in a sphere of the same
 * radius centred exactly on the knee or elbow pivot: the upper limb ends in
 * the lower half of that sphere, the lower limb begins with its upper half.
 * However far the knee or elbow bends, the outside of the joint is that one
 * sphere, tangent to both limbs, so it reads as a soft knee or elbow, never
 * a ball, seam or gap. The hand grows out of the forearm and the foot out of
 * the shin in one piece each, and limbs are shaded by height alone so the
 * colour cannot step at a joint.
 *
 * Clothes: an open-collar aloha shirt with a print, a plain tee, a tank or a
 * dress on top; shorts with a hem, a knee-length skirt or a pareo wrap below.
 * About half of people wear one of islet's six hats (the cap and visor with
 * longer, curved bills); the rest show their hair (short, a bob, long, a bun,
 * a ponytail or curls), some with a flower behind the ear.
 *
 * Feet at 0, facing -z.
 */
import { BufferGeometry, Euler, Float32BufferAttribute, Matrix4, Quaternion, Vector3 } from "three";

import type { Ring } from "./figure";
import { addBird, brim, revolve, smooth } from "./islet";
import { Build, HAIR_VARIANT, LOWER_ANY, LOWER_VARIANT, SLOT, TRIM_VARIANT, UPPER_ANY, UPPER_VARIANT, blob, curve, drum, face, lofted, place, tube, type Slot } from "./kit";
import type { Outfit, PuppetLook } from "./puppet";
import { pick, pickApart, stirred, stream } from "./sprout";

/** How many heads tall a person stands: the one number that sets the head against the body. */
export const LOCAL_HEADS = 5.4;
/** Eyes, brows, blush and smile, relative to the head: larger than life so a small head still reads as a face at 20 m. */
export const FACE = 1.2;
const SWIM_LEAN = 0.52;

// --- Measures, in metres, for a person of height 1. ---
const STATURE = 1.69;
const HEAD_H = STATURE / LOCAL_HEADS;
const HY = HEAD_H / 2;
const HX = 0.8 * HY;
const HZ = 0.9 * HY;
/** Middle of the head, and the chin. */
const HCY = STATURE - HY;
const CHIN = STATURE - HEAD_H;
/** Everything below the chin is laid out as fractions of the chin's height. */
const C = CHIN;
const NECK: [number, number, number] = [0, C + 0.02, 0];
const SHOULDER_LINE = C - 0.07;
const SHOULDER_Y = 0.905 * C;
const ELBOW_Y = 0.705 * C;
const WRIST_Y = 0.53 * C;
const TIPS_Y = WRIST_Y - 0.15;
const CHEST_Y = 0.86 * C;
const WAIST_Y = 0.74 * C;
const HIP_Y = 0.615 * C;
const KNEE_Y = 0.345 * C;
/** Joint radii: the sphere both halves of a limb share. */
const KNEE_R = 0.052;
const ELBOW_R = 0.038;
const SHOULDER_R = 0.05;

const H = HAIR_VARIANT;

/** Tops: nothing, a flower behind the ear, then islet's hats (same numbers). */
export const LOCAL_TOPS = ["hair", "ear flower", "", "", "", "sun hat", "cap", "bucket hat", "boater", "woven hat", "visor"] as const;
const SUN = 5;
const CAP = 6;
const BUCKET = 7;
const BOATER = 8;
const WOVEN = 9;
const VISOR = 10;
const TRIM_FLOWER = 1;
const TRIM_BIRD = 2;
const TRIMS: Record<number, number[]> = { [SUN]: [TRIM_FLOWER, TRIM_BIRD], [CAP]: [TRIM_BIRD], [BUCKET]: [TRIM_FLOWER], [BOATER]: [TRIM_FLOWER, TRIM_BIRD] };
export const LOCAL_HAIR = ["short", "bob", "long", "bun", "ponytail", "curls"] as const;
export const LOCAL_UPPER = ["aloha shirt", "tee", "tank", "dress"] as const;
export const LOCAL_LOWER = ["shorts", "skirt", "pareo", ""] as const;
const ALOHA = 0;
const TEE = 1;
const TANK = 2;
const DRESS = 3;
const SHORTS = 0;
const SKIRT = 1;
const PAREO = 2;

/** Two builds: 0 shoulders broader than hips, 1 hips broader than shoulders. */
interface BuildShape {
  shoulder: number;
  chest: [number, number];
  waist: [number, number];
  hip: [number, number];
  shoulderX: number;
  hipX: number;
}
const BUILDS: BuildShape[] = [
  { shoulder: 0.198, chest: [0.17, 0.112], waist: [0.146, 0.102], hip: [0.162, 0.112], shoulderX: 0.168, hipX: 0.088 },
  { shoulder: 0.178, chest: [0.158, 0.12], waist: [0.13, 0.098], hip: [0.178, 0.118], shoulderX: 0.152, hipX: 0.094 },
];

// --- Shading baked into the vertices. ---

function headShade(_x: number, y: number, z: number, ny: number): number {
  const under = 1 - 0.16 * (1 - smooth(CHIN - 0.01, CHIN + 0.08, y)) * smooth(-0.05, 0.1, -z + 0.05);
  return under * (0.88 + 0.12 * (ny * 0.5 + 0.5));
}

function shade(_x: number, y: number, z: number, ny: number): number {
  const ground = 0.74 + 0.26 * smooth(0, 0.5, y);
  const underHead = 1 - 0.18 * smooth(C - 0.12, C - 0.02, y) * smooth(-0.05, 0.1, -z + 0.05);
  return ground * underHead * (0.88 + 0.12 * (ny * 0.5 + 0.5));
}

/** Limbs: by height only, so two halves of a limb cannot differ where they meet. */
function limbShade(_x: number, y: number): number {
  return 0.8 + 0.2 * smooth(0, 0.6, y);
}

// --- Shapes. ---

/** Rings for half a sphere of radius r at height yc: the lower half (pole first) or the upper half (pole last). */
function hemi(yc: number, r: number, upper: boolean, steps = 3): Ring[] {
  const out: Ring[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    const ring = upper ? { y: yc + r * Math.sin(a), rx: r * Math.cos(a), rz: r * Math.cos(a) } : { y: yc - r * Math.cos(a), rx: r * Math.sin(a), rz: r * Math.sin(a) };
    if (i === steps && upper) out.push({ y: yc + r, rx: 0, rz: 0 });
    else if (i === 0 && !upper) out.push({ y: yc - r, rx: 0, rz: 0 });
    else out.push(ring);
  }
  return out;
}

/** A shell around the body rings, `d` out, from y0 to y1, closed at both ends. */
function shell(rings: Ring[], d: number, y0: number, y1: number, seg: number): BufferGeometry {
  const inside = rings.filter((r) => r.y > y0 + 0.005 && r.y < y1 - 0.005);
  const at = (y: number): Ring => {
    for (let i = 0; i < rings.length - 1; i++) {
      const a = rings[i]!;
      const b = rings[i + 1]!;
      if (y >= a.y && y <= b.y) {
        const t = (y - a.y) / (b.y - a.y);
        return { y, rx: a.rx + (b.rx - a.rx) * t, rz: a.rz + (b.rz - a.rz) * t, cz: (a.cz ?? 0) + ((b.cz ?? 0) - (a.cz ?? 0)) * t };
      }
    }
    return { ...rings[y < rings[0]!.y ? 0 : rings.length - 1]!, y };
  };
  const grow = (r: Ring, k = d): Ring => ({ y: r.y, rx: r.rx + k, rz: r.rz + k, cz: r.cz });
  const lo = at(y0);
  const hi = at(y1);
  return lofted(
    [
      { y: y0 + 0.004, rx: 0, rz: 0, cz: lo.cz },
      { ...grow(lo, d - 0.008), y: y0 + 0.002 },
      grow(lo, d + 0.002),
      ...inside.map((r) => grow(r)),
      grow(hi),
      { y: y1 + 0.004, rx: 0, rz: 0, cz: hi.cz },
    ],
    2,
    seg,
    1,
  );
}

/** The body's rings for a build, neck base to crotch. */
function bodyRings(b: number): Ring[] {
  const B = BUILDS[b]!;
  return [
    { y: HIP_Y - 0.075, rx: B.hip[0] * 0.8, rz: B.hip[1] * 0.8, cz: 0.005 },
    { y: HIP_Y, rx: B.hip[0], rz: B.hip[1], cz: 0.008 },
    { y: (HIP_Y + WAIST_Y) / 2, rx: (B.hip[0] + B.waist[0]) / 2 + 0.004, rz: (B.hip[1] + B.waist[1]) / 2, cz: 0.004 },
    { y: WAIST_Y, rx: B.waist[0], rz: B.waist[1], cz: 0 },
    { y: (WAIST_Y + CHEST_Y) / 2, rx: (B.waist[0] + B.chest[0]) / 2, rz: (B.waist[1] + B.chest[1]) / 2, cz: -0.004 },
    { y: CHEST_Y, rx: B.chest[0], rz: B.chest[1], cz: -0.008 },
    { y: SHOULDER_LINE - 0.04, rx: B.shoulder, rz: 0.1, cz: -0.002 },
    { y: SHOULDER_LINE, rx: B.shoulder * 0.78, rz: 0.088, cz: 0 },
    { y: SHOULDER_LINE + 0.03, rx: 0.075, rz: 0.062, cz: 0.004 },
  ];
}

/** Lean a shape's lower rim: points below `from` move down by `slope * x` (a pareo's slanting hem). */
function slant(g: BufferGeometry, from: number, slope: number): BufferGeometry {
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < from) p.setY(i, y - slope * p.getX(i) * smooth(from, from - 0.12, y));
  }
  g.computeVertexNormals();
  return g;
}

/** The flat eyes: where each sits on the head (centre x, centre y, and the unit the shapes are drawn in), absolute metres. */
const EYE_X = 0.43 * HX;
const EYE_Y = HCY - 0.08 * HY;
const EYE_R = 0.235 * HY;

/** A small grid laid on the head's surface over one eye, out past every shape the shader can cut from it. */
function eyePatch(side: number): BufferGeometry {
  const n = 6;
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const u = -1.3 + (2.6 * i) / n;
      const v = -1.3 + (2.6 * j) / n;
      const h = onHead(side * EYE_X + u * EYE_R, EYE_Y + v * EYE_R, 0.0025);
      pos.push(h.at.x, h.at.y, h.at.z);
      nrm.push(h.n.x, h.n.y, h.n.z);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      // Wound to face out, toward -z.
      idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}

/** Points over the body's shoulder at x, from y0 in front, over the top and down to y0 behind, `lift` off the skin. */
function overShoulder(rings: Ring[], x: number, y0: number, lift: number): Vector3[] {
  const front: Vector3[] = [];
  const back: Vector3[] = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i]!;
    const b = rings[i + 1]!;
    for (let s = 0; s < 4; s++) {
      const t = s / 4;
      const y = a.y + (b.y - a.y) * t;
      if (y < y0) continue;
      const rx = a.rx + (b.rx - a.rx) * t;
      const rz = a.rz + (b.rz - a.rz) * t;
      const cz = (a.cz ?? 0) + ((b.cz ?? 0) - (a.cz ?? 0)) * t;
      if (rx <= x + 0.004) {
        front.push(new Vector3(x, y + lift, cz));
        return [...front, ...back.reverse()];
      }
      const dz = rz * Math.sqrt(1 - (x / rx) ** 2) + lift;
      front.push(new Vector3(x, y, cz - dz));
      back.push(new Vector3(x, y, cz + dz));
    }
  }
  return [...front, ...back.reverse()];
}

// --- The head. ---

/** A five-petalled flower facing out along `dir`, petals in `petal`, heart in sun yellow (lighter than islet's). */
function addFlower(b: Build, at: Vector3, dir: Vector3, size: number, variant: number, petal: Slot): void {
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const g = place(blob(0.03 * size, 0.042 * size, 0.012 * size, 5, 3), [Math.sin(a) * 0.04 * size, Math.cos(a) * 0.04 * size, 0], [0, 0, -a]);
    b.add(face(g, at, dir), petal, { variant });
  }
  b.add(face(place(blob(0.022 * size, 0.022 * size, 0.016 * size, 5, 3), [0, 0, -0.008 * size]), at, dir), SLOT.sun, { variant });
}

/** Head width and depth at height y, and how far its middle sits back (+z). */
function headRing(y: number): { rx: number; rz: number; cz: number } {
  const t = Math.max(-1, Math.min(1, (y - HCY) / HY));
  const k = Math.sqrt(Math.max(0, 1 - t * t));
  const jaw = 1 - 0.17 * smooth(-0.15, -0.95, t);
  return { rx: HX * k * jaw, rz: HZ * k * (1 - 0.06 * smooth(-0.3, -0.95, t)), cz: 0.012 * smooth(-0.2, 0.7, t) - 0.006 * smooth(-0.5, -0.95, t) };
}

/** The point on the face at (x, y) and its outward normal. */
function onHead(x: number, y: number, lift = 0): { at: Vector3; n: Vector3 } {
  const p = (px: number, py: number) => {
    const r = headRing(py);
    const u = Math.min(0.999, Math.abs(px) / Math.max(1e-4, r.rx));
    return new Vector3(px, py, r.cz - r.rz * Math.sqrt(1 - u * u));
  };
  const at = p(x, y);
  const e = 0.002;
  const dx = p(x + e, y).sub(p(x - e, y));
  const dy = p(x, y + e).sub(p(x, y - e));
  const n = dy.cross(dx).normalize();
  if (n.z > 0) n.negate();
  at.add(n.clone().multiplyScalar(lift));
  return { at, n };
}

/** The hair over the head, from a hairline high on the forehead, above the ears, low at the nape; thinning to the skin at its edge. */
function hairCap(seg: number, rows: number): BufferGeometry {
  const reach = (az: number) => {
    const f = (1 - Math.cos(az)) / 2;
    return 0.98 + 0.45 * f + 0.68 * f * f;
  };
  const rings: Vector3[][] = [];
  for (let j = 0; j <= rows; j++) {
    const s = j / rows;
    const k = 1.06 - 0.055 * smooth(0.5, 1, s);
    const row: Vector3[] = [];
    for (let i = 0; i < seg; i++) {
      const az = (i / seg) * Math.PI * 2;
      const th = reach(az) * s;
      const y = HCY + Math.cos(th) * HY * k;
      const r = headRing(Math.min(HCY + HY, Math.max(CHIN, HCY + Math.cos(th) * HY)));
      const ry = Math.sin(th);
      row.push(new Vector3(Math.sin(az) * ry * HX * k, y, r.cz - Math.cos(az) * ry * HZ * k));
    }
    rings.push(row);
  }
  const pos: number[] = [];
  for (const row of rings) for (const v of row) pos.push(v.x, v.y, v.z);
  const index: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * seg + i;
      const b = j * seg + ((i + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      if (j > 0) index.push(a, c, b);
      index.push(b, c, d);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  // Outside faces out.
  const n = g.getAttribute("normal");
  const p = g.getAttribute("position");
  const i = seg * Math.floor(rows / 2) + seg / 2;
  if ((p.getZ(i) - 0) * n.getZ(i) + (p.getY(i) - HCY) * n.getY(i) < 0) {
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

/** Hats are drawn at islet's size about their seat, then fitted to this head. */
const HAT_K = HY / 0.285;
const HAT_FIT = new Matrix4().compose(
  new Vector3(0, HCY + 0.6 * HY, 0.008),
  new Quaternion().setFromEuler(new Euler(0.12, 0, 0)),
  new Vector3(HAT_K * 0.84, HAT_K, HAT_K * 0.93),
);
const HAT_TURN = new Quaternion().setFromEuler(new Euler(0.12, 0, 0));

function seat(parts: BufferGeometry[]): void {
  for (const p of parts) p.applyMatrix4(HAT_FIT);
}
function seatPoint(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, y, z).applyMatrix4(HAT_FIT);
}
function seatDir(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, y, z).applyQuaternion(HAT_TURN).normalize();
}

/** A curved bill for a cap or visor: an oval half-disc reaching `reach` forward, its sides bent down. */
function bill(reach: number, half: number, thick: number): BufferGeometry {
  const g = place(blob(half, thick, reach * 0.62, 12, 4), [0, 0, -0.2]);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    // Only the part in front of the crown shows; pull the back edge in so it tucks under.
    p.setZ(i, z > -0.2 ? -0.2 + (z + 0.2) * 0.4 : z);
    p.setY(i, p.getY(i) - 1.1 * x * x - 0.25 * Math.max(0, -z - 0.2) ** 2);
  }
  g.computeVertexNormals();
  return place(g, [0, -0.03, -0.05], [-0.08, 0, 0]);
}

function trims(b: Build, hat: number, bandR: number, bandY: number, crownTop: number): void {
  const list = TRIMS[hat] ?? [];
  if (list.includes(TRIM_FLOWER)) {
    const a = -0.75;
    const at = seatPoint(Math.sin(a) * (bandR + 0.012), bandY, -Math.cos(a) * (bandR + 0.012));
    addFlower(b, at, seatDir(Math.sin(a), 0.15, -Math.cos(a)), 1.25 * HAT_K, TRIM_VARIANT + hat * 4 + TRIM_FLOWER, SLOT.accent3);
  }
  if (list.includes(TRIM_BIRD)) {
    const at = seatPoint(0.06, crownTop - 0.012, 0.02);
    addBird(b, [at.x, at.y, at.z], 0.8, 0.9 * HAT_K, TRIM_VARIANT + hat * 4 + TRIM_BIRD, SLOT.accent3, 0);
  }
}

function buildHats(b: Build): void {
  // A wide sun hat with a coloured band.
  {
    const crown = revolve([[0.288, -0.02], [0.284, 0.06], [0.25, 0.135], [0.17, 0.18], [0, 0.196]], 14);
    const band = revolve([[0.292, 0.0], [0.294, 0.055]], 14);
    const rim = brim(0.27, 0.56, 0.08, 0.018, 14);
    seat([crown, band, rim]);
    b.add(crown, SLOT.accent, { variant: SUN });
    b.add(band, SLOT.accent2, { variant: SUN });
    b.add(rim, SLOT.accent, { variant: SUN });
    trims(b, SUN, 0.294, 0.03, 0.196);
  }
  // A cap: a soft crown, a button, and a long bill curved down at the sides.
  {
    const crown = revolve([[0.296, -0.035], [0.294, 0.03], [0.262, 0.11], [0.17, 0.168], [0, 0.186]], 14);
    const button = place(blob(0.03, 0.018, 0.03, 5, 3), [0, 0.186, 0]);
    const peak = bill(0.36, 0.24, 0.02);
    seat([crown, button, peak]);
    b.add(crown, SLOT.accent, { variant: CAP });
    b.add(button, SLOT.accent2, { variant: CAP });
    b.add(peak, SLOT.accent2, { variant: CAP });
    trims(b, CAP, 0.29, 0.03, 0.186);
  }
  // A bucket hat.
  {
    const crown = revolve([[0.29, -0.02], [0.282, 0.08], [0.255, 0.15], [0.2, 0.168], [0, 0.172]], 14);
    const band = revolve([[0.292, -0.012], [0.288, 0.03]], 14);
    const rim = revolve([[0.282, -0.03], [0.37, -0.09], [0.42, -0.11], [0.425, -0.1], [0.41, -0.094], [0.36, -0.072], [0.282, -0.012]], 14);
    seat([crown, band, rim]);
    b.add(crown, SLOT.accent, { variant: BUCKET });
    b.add(band, SLOT.accent2, { variant: BUCKET });
    b.add(rim, SLOT.accent, { variant: BUCKET });
    trims(b, BUCKET, 0.292, 0.01, 0.172);
  }
  // A straw boater.
  {
    const crown = revolve([[0.29, -0.015], [0.29, 0.12], [0.278, 0.138], [0, 0.142]], 14);
    const band = revolve([[0.296, 0.0], [0.296, 0.06]], 14);
    const rim = brim(0.27, 0.5, 0.0, 0.018, 14);
    seat([crown, band, rim]);
    b.add(crown, SLOT.weave, { variant: BOATER });
    b.add(band, SLOT.accent2, { variant: BOATER });
    b.add(rim, SLOT.weave, { variant: BOATER });
    trims(b, BOATER, 0.296, 0.03, 0.142);
  }
  // A wide woven hat with a flower on its band.
  {
    const crown = revolve([[0.29, -0.015], [0.27, 0.07], [0.19, 0.15], [0.08, 0.19], [0, 0.2]], 14);
    const band = revolve([[0.293, 0.0], [0.278, 0.05]], 14);
    const rim = brim(0.27, 0.6, 0.07, 0.016, 14);
    seat([crown, band, rim]);
    b.add(crown, SLOT.weave, { variant: WOVEN });
    b.add(band, SLOT.accent2, { variant: WOVEN });
    b.add(rim, SLOT.weave, { variant: WOVEN });
    const a = -0.75;
    addFlower(b, seatPoint(Math.sin(a) * 0.3, 0.03, -Math.cos(a) * 0.3), seatDir(Math.sin(a), 0.2, -Math.cos(a)), 1.4 * HAT_K, WOVEN, SLOT.accent3);
  }
  // A visor: a deep band in two colours and a long curved bill.
  {
    const R = 0.272;
    const band = revolve(
      [
        [R + 0.012, -0.05],
        [R + 0.02, 0.0],
        [R + 0.012, 0.045],
        [R - 0.006, 0.045],
        [R - 0.006, -0.05],
      ],
      16,
    );
    const stripe = revolve([[R + 0.021, -0.008], [R + 0.021, 0.012]], 16);
    const peak = bill(0.4, 0.26, 0.02);
    seat([band, stripe, peak]);
    b.add(band, SLOT.accent, { variant: VISOR });
    b.add(stripe, SLOT.accent2, { variant: VISOR });
    b.add(peak, SLOT.accent, { variant: VISOR });
  }
}

function buildHead(): BufferGeometry {
  const b = new Build();
  // The head: rounder above, a softer jaw below.
  const rings: Ring[] = [];
  const n = 10;
  for (let i = 0; i <= n; i++) {
    const t = -Math.cos((i / n) * Math.PI);
    const y = HCY + t * HY;
    const r = headRing(y);
    rings.push(i === 0 || i === n ? { y, rx: 0, rz: 0, cz: r.cz } : { y, rx: r.rx, rz: r.rz, cz: r.cz });
  }
  b.add(lofted(rings, 2, 12, 1), SLOT.skin);

  // Flat eyes, a nose, cheeks, ears and a short smile. At five and a half heads the head is small,
  // so the blush and smile are drawn FACE times their islet-like size to read from 20 m.
  const F = FACE * HY;
  for (const side of [-1, 1]) {
    // The flat eye: a patch on the head where the shader cuts the shape (resting, glad, blink, effort).
    b.add(eyePatch(side), SLOT.eyeShape, { eye: 3 });
    const k = onHead(side * 0.55 * HX, HCY - 0.33 * HY, 0.001);
    b.add(face(blob(0.17 * F, 0.1 * F, 0.03 * HY, 6, 3), k.at, k.n), SLOT.blush);
    const er = headRing(HCY - 0.1 * HY);
    b.add(place(blob(0.07 * HY, 0.21 * HY, 0.15 * HY, 6, 4), [side * (er.rx - 0.01 * HY), HCY - 0.12 * HY, er.cz + 0.08 * HY], [0, side * 0.35, 0]), SLOT.skin);
  }
  const nose = onHead(0, HCY - 0.3 * HY, -0.01 * HY);
  b.add(face(blob(0.075 * HY, 0.085 * HY, 0.1 * HY, 6, 4), nose.at, nose.n.clone().add(new Vector3(0, -0.3, 0))), SLOT.skin);
  const smile: Vector3[] = [];
  // A short quiet curve.
  const half = 0.11;
  for (let i = 0; i <= 4; i++) {
    const x = (-half + (i / 4) * 2 * half) * F;
    smile.push(onHead(x, HCY - 0.52 * HY + (2.2 * x * x) / F, 0.003).at);
  }
  b.add(tube(smile, (t) => 0.021 * F * (1 - 0.35 * Math.abs(t - 0.5) * 2), 4), SLOT.eye);

  // Hair: a soft cap with a hairline, and a side-swept fringe.
  b.add(hairCap(14, 6), SLOT.hair);
  for (const [x, rot] of [
    [-0.42, 0.5],
    [0.0, 0.35],
    [0.4, 0.15],
  ] as const) {
    const f = onHead(x * HX, HCY + 0.63 * HY - Math.abs(x) * 0.1 * HY, 0.03 * HY);
    b.add(face(place(blob(0.38 * HY, 0.2 * HY, 0.13 * HY, 5, 4), [0, 0, 0], [0, 0, rot]), f.at, f.n), SLOT.hair);
  }
  // Hair styles.
  const backZ = (y: number) => headRing(y).cz + headRing(y).rz;
  // 1: a bob, to the jaw.
  for (const side of [-1, 1]) {
    b.add(place(blob(0.32 * HY, 0.62 * HY, 0.72 * HY, 7, 5), [side * 0.8 * HX, HCY - 0.12 * HY, 0.14 * HZ], [0, 0, side * 0.08]), SLOT.hair, { variant: H + 1 });
  }
  b.add(place(blob(0.92 * HX, 0.6 * HY, 0.45 * HY, 8, 5), [0, HCY - 0.12 * HY, backZ(HCY) - 0.3 * HY]), SLOT.hair, { variant: H + 1 });
  // 2: long, down the back past the shoulders.
  b.add(
    lofted(
      [
        { y: CHIN - 0.2, rx: 0, rz: 0, cz: backZ(HCY) - 0.12 * HY },
        { y: CHIN - 0.185, rx: 0.8 * HX, rz: 0.2 * HY, cz: backZ(HCY) - 0.12 * HY },
        { y: HCY - 0.5 * HY, rx: 0.98 * HX, rz: 0.32 * HY, cz: backZ(HCY) - 0.22 * HY },
        { y: HCY + 0.2 * HY, rx: 1.02 * HX, rz: 0.4 * HY, cz: backZ(HCY) - 0.32 * HY },
        { y: HCY + 0.45 * HY, rx: 0, rz: 0, cz: backZ(HCY) - 0.32 * HY },
      ],
      2,
      10,
      1,
    ),
    SLOT.hair,
    { variant: H + 2 },
  );
  for (const side of [-1, 1]) {
    b.add(place(blob(0.2 * HY, 0.75 * HY, 0.32 * HY, 6, 4), [side * 0.9 * HX, HCY - 0.45 * HY, 0.25 * HZ], [0, 0, side * 0.05]), SLOT.hair, { variant: H + 2 });
  }
  // 3: a bun high at the back.
  b.add(place(blob(0.36 * HY, 0.34 * HY, 0.36 * HY, 7, 5), [0, HCY + 0.78 * HY, 0.5 * HZ]), SLOT.hair, { variant: H + 3 });
  // 4: a ponytail, tied low at the back of the head.
  {
    const tie = new Vector3(0, HCY - 0.05 * HY, backZ(HCY) + 0.02);
    b.add(place(blob(0.15 * HY, 0.15 * HY, 0.12 * HY, 5, 3), [tie.x, tie.y, tie.z]), SLOT.accent2, { variant: H + 4 });
    const tail = curve(tie.clone().add(new Vector3(0, 0.02, 0.02)), new Vector3(0, HCY - 0.4 * HY, tie.z + 0.28 * HY), new Vector3(0, CHIN - 0.12, tie.z + 0.12 * HY), 4);
    b.add(tube(tail, (t) => (0.25 - 0.14 * t) * HY, 6), SLOT.hair, { variant: H + 4 });
  }
  // 5: curls all over.
  {
    const spots: [number, number][] = [
      [0.0, 0.0],
      [0.6, 0.0],
      [1.2, 0.0],
      [1.9, 0.0],
      [2.6, 0.25],
      [-0.6, 0.0],
      [-1.2, 0.0],
      [-1.9, 0.0],
      [-2.6, 0.25],
    ];
    for (const [az, dy] of spots) {
      const th = 0.55 + Math.abs(az) * 0.32;
      const y = HCY + Math.cos(th) * HY * 1.04 - dy * HY;
      const x = Math.sin(az) * Math.sin(th) * HX * 1.08;
      const z = headRing(HCY).cz - Math.cos(az) * Math.sin(th) * HZ * 1.08;
      b.add(place(blob(0.33 * HY, 0.3 * HY, 0.33 * HY, 5, 4), [x, y, z]), SLOT.hair, { variant: H + 5 });
    }
    b.add(place(blob(0.5 * HY, 0.3 * HY, 0.55 * HY, 5, 4), [0, HCY + 0.92 * HY, 0.1 * HZ]), SLOT.hair, { variant: H + 5 });
  }

  // 1: a flower tucked behind the left ear.
  {
    const er = headRing(HCY + 0.05 * HY);
    addFlower(b, new Vector3(er.rx + 0.01, HCY + 0.1 * HY, er.cz + 0.15 * HY), new Vector3(-1, 0.25, 0.25).normalize().negate(), 1.0, 1, SLOT.accent);
  }

  buildHats(b);
  return b.done(headShade, NECK);
}

// --- The body. ---

function buildTorso(): BufferGeometry {
  const b = new Build();
  const add = (g: BufferGeometry, slot: Slot, variant: number) => b.add(g, slot, { variant });
  // The neck, and the skin of the shoulders and chest (shown by the tank and the dress).
  b.add(place(drum(0.046, 0.05, 0.14, 10), [0, C - 0.015, 0.006]), SLOT.skin);
  for (let k = 0; k < 2; k++) {
    const rings = bodyRings(k);
    // Skin above the chest; clothes cover the rest.
    add(shell(rings, 0, CHEST_Y - 0.03, SHOULDER_LINE + 0.03, 10), SLOT.skin, UPPER_VARIANT + TANK * 2 + k);
    add(shell(rings, 0, CHEST_Y - 0.03, SHOULDER_LINE + 0.03, 10), SLOT.skin, UPPER_VARIANT + DRESS * 2 + k);
    // An aloha shirt: boxy, worn out over the waistband, open at the neck.
    add(shell(rings, 0.024, HIP_Y - 0.02, SHOULDER_LINE + 0.032, 12), SLOT.main, UPPER_VARIANT + ALOHA * 2 + k);
    // A tee.
    add(shell(rings, 0.012, HIP_Y + 0.03, SHOULDER_LINE + 0.032, 12), SLOT.main, UPPER_VARIANT + TEE * 2 + k);
    // A tank, with straps.
    add(shell(rings, 0.012, HIP_Y + 0.03, CHEST_Y + 0.045, 12), SLOT.main, UPPER_VARIANT + TANK * 2 + k);
    // A dress: fitted to the waist, then a skirt flaring to the knee, with a sash.
    const B = BUILDS[k]!;
    add(shell(rings, 0.012, WAIST_Y - 0.01, CHEST_Y + 0.045, 12), SLOT.main, UPPER_VARIANT + DRESS * 2 + k);
    const flare = (d: number): Ring[] => [
      { y: KNEE_Y + 0.045, rx: 0, rz: 0, cz: 0.01 },
      { y: KNEE_Y + 0.05, rx: 0.2 + d - 0.012, rz: 0.235 + d - 0.012, cz: 0.01 },
      { y: KNEE_Y + 0.058, rx: 0.205 + d, rz: 0.24 + d, cz: 0.01 },
      { y: HIP_Y - 0.08, rx: Math.max(B.hip[0] + 0.03, 0.185) + d, rz: 0.185 + d, cz: 0.01 },
      { y: HIP_Y, rx: B.hip[0] + 0.022 + d, rz: B.hip[1] + 0.03 + d, cz: 0.008 },
      { y: WAIST_Y, rx: B.waist[0] + 0.016 + d, rz: B.waist[1] + 0.016 + d, cz: 0 },
      { y: WAIST_Y + 0.004, rx: 0, rz: 0, cz: 0 },
    ];
    add(lofted(flare(0), 2, 12, 1), SLOT.main, LOWER_VARIANT + 3 * 2 + k);
    add(
      lofted(
        [
          { y: WAIST_Y - 0.03, rx: B.waist[0] + 0.024, rz: B.waist[1] + 0.024, cz: 0 },
          { y: WAIST_Y + 0.02, rx: B.waist[0] + 0.021, rz: B.waist[1] + 0.021, cz: -0.002 },
        ],
        2,
        14,
        1,
      ),
      SLOT.accent2,
      UPPER_VARIANT + DRESS * 2 + k,
    );
    // Shorts, the waistband to the crotch (their legs are on the thighs).
    add(shell(rings, 0.018, HIP_Y - 0.085, WAIST_Y - 0.025, 12), SLOT.second, LOWER_VARIANT + SHORTS * 2 + k);
    // A knee-length skirt.
    add(lofted(flare(0.004), 2, 12, 1), SLOT.second, LOWER_VARIANT + SKIRT * 2 + k);
    // A pareo: wrapped, its hem slanting, knotted at the hip.
    add(slant(lofted(flare(-0.006), 2, 12, 1), KNEE_Y + 0.2, 0.35), SLOT.second, LOWER_VARIANT + PAREO * 2 + k);
    add(place(blob(0.045, 0.04, 0.035, 6, 4), [B.hip[0] * 0.75, WAIST_Y - 0.03, -B.hip[1] * 0.75]), SLOT.second, LOWER_VARIANT + PAREO * 2 + k);
    add(place(blob(0.03, 0.08, 0.02, 5, 3), [B.hip[0] * 0.78, WAIST_Y - 0.1, -B.hip[1] * 0.85], [0.1, 0, -0.2]), SLOT.second, LOWER_VARIANT + PAREO * 2 + k);
  }
  // Straps for the tank and the dress, laid over each build's shoulders.
  for (let k = 0; k < 2; k++) {
    for (const side of [-1, 1]) {
      const all = overShoulder(bodyRings(k), 0.1, CHEST_Y + 0.03, 0.009);
      const strap = [0, 1, 2, 3, 4, 5, 6].map((i) => all[Math.round((i / 6) * (all.length - 1))]!.clone().setX(side * 0.1));
      for (const v of [TANK, DRESS]) b.add(tube(strap, () => 0.012, 3, false), SLOT.main, { variant: UPPER_VARIANT + v * 2 + k });
    }
  }
  // The aloha shirt is closed at the neck: two small flat collar points, a shade darker than the shirt, either side of it.
  const point = lofted(
    [
      { y: -0.062, rx: 0, rz: 0 },
      { y: -0.056, rx: 0.004, rz: 0.003 },
      { y: 0, rx: 0.03, rz: 0.004 },
      { y: 0.004, rx: 0, rz: 0 },
    ],
    2,
    4,
    1,
  );
  for (const side of [-1, 1]) {
    b.add(place(point.clone(), [side * 0.058, SHOULDER_LINE + 0.012, -0.112], [-0.35, 0, -side * 0.55]), SLOT.main, { variant: UPPER_ANY + ALOHA, dim: 0.8 });
  }
  for (const y of [CHEST_Y - 0.08, WAIST_Y]) b.add(place(blob(0.008, 0.008, 0.004, 4, 3), [0, y, -0.134]), SLOT.white, { variant: UPPER_ANY + ALOHA });
  // The tee's ribbed neck.
  b.add(place(drum(0.064, 0.072, 0.022, 10), [0, SHOULDER_LINE + 0.024, 0.002]), SLOT.second, { variant: UPPER_ANY + TEE });
  return b.done(shade);
}

function buildThigh(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        ...hemi(KNEE_Y, KNEE_R, false, 3),
        { y: KNEE_Y + 0.06, rx: 0.056, rz: 0.057 },
        { y: KNEE_Y + 0.18, rx: 0.068, rz: 0.072, cz: -0.004 },
        { y: HIP_Y - 0.05, rx: 0.08, rz: 0.083, cz: -0.002 },
        { y: HIP_Y + 0.03, rx: 0.08, rz: 0.08 },
        { y: HIP_Y + 0.05, rx: 0, rz: 0 },
      ],
      2,
      8,
      1,
    ),
    SLOT.skin,
  );
  // Shorts legs, with a turned hem.
  const hem = HIP_Y - 0.21;
  b.add(
    revolve(
      [
        [0, hem + 0.004],
        [0.088, hem],
        [0.102, hem + 0.004],
        [0.102, hem + 0.03],
        [0.098, hem + 0.036],
        [0.098, HIP_Y - 0.04],
        [0.084, HIP_Y + 0.02],
        [0, HIP_Y + 0.06],
      ],
      8,
    ),
    SLOT.second,
    { variant: LOWER_ANY + SHORTS },
  );
  return b.done(limbShade, [0, HIP_Y, 0]);
}

function buildShin(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        { y: 0.05, rx: 0, rz: 0, cz: -0.005 },
        { y: 0.06, rx: 0.028, rz: 0.03, cz: -0.004 },
        { y: 0.11, rx: 0.031, rz: 0.033, cz: 0 },
        { y: 0.22, rx: 0.038, rz: 0.042, cz: 0.004 },
        { y: KNEE_Y - 0.13, rx: 0.048, rz: 0.056, cz: 0.009 },
        { y: KNEE_Y - 0.045, rx: 0.051, rz: 0.052, cz: 0.002 },
        ...hemi(KNEE_Y, KNEE_R, true, 3),
      ],
      2,
      8,
      1,
    ),
    SLOT.skin,
  );
  // A bare foot on a sandal: the sole, and a thong strap.
  b.add(place(blob(0.036, 0.026, 0.1, 7, 4), [0, 0.042, -0.042]), SLOT.skin);
  b.add(place(blob(0.046, 0.018, 0.122, 7, 3), [0, 0.016, -0.04]), SLOT.shoe);
  for (const side of [-1, 1]) {
    b.add(tube([new Vector3(side * 0.036, 0.022, -0.03), new Vector3(side * 0.022, 0.054, -0.07), new Vector3(0, 0.044, -0.11)], () => 0.0065, 3, false), SLOT.shoe);
  }
  return b.done(limbShade, [0, KNEE_Y, 0]);
}

function buildArm(): BufferGeometry {
  const b = new Build();
  b.add(
    lofted(
      [
        ...hemi(ELBOW_Y, ELBOW_R, false, 3),
        { y: ELBOW_Y + 0.05, rx: 0.04, rz: 0.041 },
        { y: ELBOW_Y + 0.15, rx: 0.044, rz: 0.047, cz: -0.003 },
        { y: SHOULDER_Y - 0.03, rx: SHOULDER_R, rz: SHOULDER_R },
        ...hemi(SHOULDER_Y, SHOULDER_R, true, 3).slice(1),
      ],
      2,
      8,
      1,
    ),
    SLOT.skin,
  );
  // Sleeves: wide and short for the aloha shirt, closer for the tee.
  const sleeve = (r: number, len: number, v: number) =>
    b.add(
      revolve(
        [
          [0, SHOULDER_Y - len + 0.004],
          [r - 0.012, SHOULDER_Y - len],
          [r, SHOULDER_Y - len + 0.006],
          [r - 0.002, SHOULDER_Y - 0.01],
          [r * 0.8, SHOULDER_Y + 0.045],
          [0, SHOULDER_Y + 0.068],
        ],
        8,
      ),
      SLOT.main,
      { variant: UPPER_ANY + v },
    );
  sleeve(0.072, 0.16, ALOHA);
  sleeve(0.06, 0.12, TEE);
  return b.done(limbShade, [0, SHOULDER_Y, 0]);
}

function buildForearm(): BufferGeometry {
  const b = new Build();
  const W = WRIST_Y;
  b.add(
    lofted(
      [
        // A rounded mitt, wider than the wrist.
        { y: TIPS_Y, rx: 0, rz: 0, cz: -0.01 },
        { y: TIPS_Y + 0.008, rx: 0.016, rz: 0.032, cz: -0.01 },
        { y: TIPS_Y + 0.03, rx: 0.023, rz: 0.05, cz: -0.009 },
        { y: W - 0.04, rx: 0.024, rz: 0.052, cz: -0.006 },
        { y: W - 0.005, rx: 0.02, rz: 0.032, cz: 0 },
        { y: W + 0.06, rx: 0.026, rz: 0.031 },
        { y: ELBOW_Y - 0.08, rx: 0.039, rz: 0.04 },
        { y: ELBOW_Y - 0.03, rx: ELBOW_R, rz: ELBOW_R },
        ...hemi(ELBOW_Y, ELBOW_R, true, 3),
      ],
      2,
      8,
      1,
    ),
    SLOT.skin,
  );
  // The thumb, on the front of the hand.
  b.add(tube([new Vector3(0, W - 0.025, -0.04), new Vector3(0, W - 0.06, -0.058), new Vector3(0, W - 0.09, -0.06)], (t) => 0.014 - 0.003 * t, 4), SLOT.skin);
  return b.done(limbShade, [0, ELBOW_Y, 0]);
}

function buildFar(): BufferGeometry {
  const b = new Build();
  const B = BUILDS[0]!;
  b.add(
    lofted(
      [
        { y: HIP_Y - 0.1, rx: 0, rz: 0 },
        { y: HIP_Y - 0.08, rx: B.hip[0] + 0.02, rz: B.hip[1] + 0.02 },
        { y: WAIST_Y, rx: B.waist[0] + 0.02, rz: B.waist[1] + 0.02 },
        { y: SHOULDER_LINE - 0.04, rx: B.shoulder, rz: 0.11 },
        { y: SHOULDER_LINE + 0.02, rx: 0, rz: 0 },
      ],
      2,
      8,
      1,
    ),
    SLOT.main,
  );
  b.add(place(drum(0.045, 0.045, 0.12, 6), [0, C - 0.01, 0]), SLOT.skin);
  b.add(place(blob(HX, HY, HZ, 8, 6), [0, HCY, 0.004]), SLOT.skin);
  b.add(place(blob(HX * 1.06, HY * 0.72, HZ * 1.06, 8, 4), [0, HCY + 0.32 * HY, 0.015]), SLOT.hair);
  // Two eye marks that still read at 20 m.
  for (const side of [-1, 1]) {
    const x = side * EYE_X;
    const z = -HZ * Math.sqrt(Math.max(0, 1 - (x / HX) ** 2 - ((EYE_Y - HCY) / HY) ** 2)) + 0.002;
    b.add(place(blob(0.5 * EYE_R * 2, 0.4 * EYE_R * 2, 0.012, 5, 3), [x, EYE_Y - 0.3 * EYE_R, z]), SLOT.eyeShape, { eye: 4 });
  }
  const crown = HCY + 0.6 * HY;
  for (let t = SUN; t <= VISOR; t++) {
    const r = t === CAP || t === VISOR ? 0.26 * HAT_K : t === WOVEN ? 0.6 * HAT_K : t === BUCKET ? 0.42 * HAT_K : t === SUN ? 0.56 * HAT_K : 0.5 * HAT_K;
    b.add(place(drum(t === VISOR ? r * 0.6 : 0.12 * HAT_K, r, t === VISOR ? 0.02 : 0.15 * HAT_K, 8), [0, crown + (t === VISOR ? 0 : 0.06 * HAT_K), t === CAP || t === VISOR ? -0.07 : 0]), SLOT.accent, { variant: t });
  }
  for (const side of [-1, 1]) {
    b.add(place(blob(0.07, HIP_Y / 2 + 0.02, 0.07, 5, 3), [side * 0.09, HIP_Y / 2, -0.005]), SLOT.skin);
    b.add(place(blob(0.04, (SHOULDER_Y - TIPS_Y) / 2, 0.04, 5, 3), [side * 0.215, (SHOULDER_Y + TIPS_Y) / 2, 0]), SLOT.skin);
  }
  return b.done(shade);
}

// --- Dressing. ---

/** Skin, pale to deep. The pale ones lean warm and a little rosy: under a blue sky a cool pale tone turns grey. */
export const LOCAL_SKIN = [0xf1c3a0, 0xe7b088, 0xd99a6c, 0xc58252, 0xa96a3f, 0x8c5230, 0x6e3e22, 0x55301b, 0xecba92];
const SKIN = LOCAL_SKIN;
const HAIR = [0x1e1612, 0x2a1c15, 0x3d2619, 0x5a3622, 0x7d4a2a, 0xa8743f, 0xc9a064, 0x1b1820, 0x2a1c15];
const CLOTH = [0xe4572e, 0xf2a541, 0x2e78c7, 0x6a4fa8, 0xe8607a, 0x23406e, 0xf6d04d, 0xf3efe6, 0xb8235a, 0xff8c42, 0x9b86cf, 0x4fb3df, 0x26a69a, 0x3f8f5a];
const BOTTOMS = [0x23406e, 0x3b5f8f, 0x8b5a3c, 0x3a3a44, 0xefe9dc, 0xd9a441, 0xa9452f, 0x5e4a85, 0x2e7d6b, 0xc8b79a];
const SHOES = [0x6b3a1f, 0x8b5a2b, 0x2b2b33, 0xd7263d, 0x2e78c7, 0xf3efe6, 0xe9a03b];
const PETAL = [0xf25c78, 0xffd23f, 0xfaf7f0, 0xff7b39, 0xb06ae0, 0xe63946];
const STRAW = [0xe8c97f, 0xdcb66a, 0xf0dca8];
/** Fallbacks when a straw or a hair colour sits too close: straw darkens to a tan weave, hair runs to black or grey. */
const STRAW_ALL = [...STRAW, 0xa8834a, 0x7a5a32, 0xf7f1e3, 0x4a3524];
const HAIR_ALL = [...HAIR, 0xc9c2b8, 0x111014];
const BIRD = [0xe63946, 0x3a86ff, 0xffd23f, 0xf3efe6, 0x2ec4b6];
const HATS = [0xe4572e, 0x2e78c7, 0xf6d04d, 0xf3efe6, 0x26a69a, 0xe8607a, 0x23406e, 0xff8c42, 0x6a4fa8, 0xe9d8b4, 0x4fb3df];
/** Twelve ways the hash can fall: six hats, four of hair alone, two with a flower behind the ear. */
const TOP_BY_SLOT = [SUN, CAP, BUCKET, BOATER, WOVEN, VISOR, 0, 0, 1, 0, 0, 1];

/** A colour in OKLab (L from 0 to 1), so distances follow what the eye sees. */
export function oklab(c: number): [number, number, number] {
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const r = lin((c >> 16) & 255);
  const g = lin((c >> 8) & 255);
  const b = lin(c & 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** How far apart two colours look, in OKLab. */
export function seen(a: number, b: number): number {
  const [l1, a1, b1] = oklab(a);
  const [l2, a2, b2] = oklab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/**
 * The least OKLab distance between anything a person wears (or their hair) and their skin, and between a hat and the hair under it.
 * 0.14 fails the pairs that read wrong on the beach (brown shorts on brown skin 0.098, sandy hair on pale skin 0.123)
 * and passes the ones that read clearly (black hair on the deepest skin 0.150, navy on deep skin 0.147).
 */
export const LOCAL_APART = 0.14;

/** `c`, or the next entry of `list` after it that stands clear of every colour in `from`; the clearest entry if none does. */
function clearOf(c: number, list: readonly number[], from: number[], fixed: { n: number }): number {
  const ok = (x: number) => from.every((f) => seen(x, f) >= LOCAL_APART);
  if (ok(c)) return c;
  fixed.n++;
  const at = Math.max(0, list.indexOf(c));
  for (let k = 1; k <= list.length; k++) {
    const x = list[(at + k) % list.length]!;
    if (ok(x)) return x;
  }
  let best = c;
  let far = -1;
  for (const x of list) {
    const d = Math.min(...from.map((f) => seen(x, f)));
    if (d > far) [best, far] = [x, d];
  }
  return best;
}

function dress(name: string): Outfit {
  return dressAndCount(name).outfit;
}

/** The outfit, and how many of its colours had to move off the skin or hair. */
export function dressAndCount(name: string): { outfit: Outfit; redraws: number } {
  const fixed = { n: 0 };
  const r = stream(name);
  const top = TOP_BY_SLOT[stirred(name) % TOP_BY_SLOT.length]!;
  r();
  const hat = top >= SUN;
  const upper = pick(r, [ALOHA, ALOHA, TEE, TEE, TANK, DRESS]);
  const lower = upper === DRESS ? 3 : pick(r, [SHORTS, SHORTS, SHORTS, SKIRT, PAREO]);
  const build = r() < 0.5 ? 0 : 1;
  // Skin is drawn from its own stream, so the colours worn can be kept clear of it.
  const skin = pick(stream(name + "~skin"), SKIN);
  const main = clearOf(pick(r, CLOTH), CLOTH, [skin], fixed);
  const second = clearOf(pickApart(r, BOTTOMS, [main]), BOTTOMS, [skin], fixed);
  const hair = clearOf(r() < 0.08 ? 0xc9c2b8 : pick(r, HAIR), HAIR_ALL, [skin], fixed);
  const straw = top === BOATER || top === WOVEN;
  const accent =
    top === 1 ? pick(r, PETAL) : straw ? clearOf(pick(r, STRAW), STRAW_ALL, [skin, hair], fixed) : hat ? clearOf(pickApart(r, HATS, [main]), HATS, [skin, hair], fixed) : hair;
  const accent2 = top === 1 ? 0xffc93c : pickApart(r, CLOTH, [main, accent]);
  const trimRoll = r();
  const can = TRIMS[top] ?? [];
  // A flower on a hat for some; a bird for a few.
  const extra = can.length && trimRoll < 0.3 ? (can.includes(TRIM_FLOWER) && (trimRoll < 0.22 || !can.includes(TRIM_BIRD)) ? TRIM_FLOWER : TRIM_BIRD) : 0;
  const accent3 = extra === TRIM_BIRD ? pick(r, BIRD) : pickApart(r, PETAL, [accent2]);
  const patternId = upper === ALOHA ? 7 : upper === TEE ? pick(r, [0, 0, 1]) : upper === TANK ? pick(r, [0, 1, 0]) : pick(r, [0, 2, 7, 6]);
  const pattern = patternId === 7 ? pickApart(r, [0xfaf7f0, 0xffd23f, 0xf25c78, 0x2ec4b6, 0xff8c42], [main]) : main === 0xf3efe6 ? pick(r, [0x2e78c7, 0xe4572e]) : 0xfaf7f0;
  let hairStyle = pick(r, [0, 0, 1, 1, 2, 2, 3, 4, 4, 5]);
  // A bun or curls would push through a hat's crown: under a hat they become a ponytail or a bob.
  if (hat && hairStyle === 3) hairStyle = 4;
  if (hat && hairStyle === 5) hairStyle = 1;
  const B = BUILDS[build]!;
  const shoe = clearOf(pick(r, SHOES), SHOES, [skin], fixed);
  const outfit: Outfit = {
    skin,
    main,
    second,
    accent,
    hair,
    shoe,
    accent2,
    accent3,
    pattern,
    top,
    hairStyle,
    patternId,
    garment: upper + 4 * lower,
    extra,
    build,
    shoulderX: B.shoulderX,
    hipX: B.hipX,
    height: 0.95 + r() * 0.11,
    width: 0.96 + r() * 0.08,
  };
  return { outfit, redraws: fixed.n };
}

export function localLook(): PuppetLook {
  const legSwing = 0.36;
  const head = buildHead();
  head.computeBoundingBox();
  const nameTop = head.boundingBox!.max.y + NECK[1];
  return {
    name: "local",
    torso: buildTorso(),
    head,
    leg: buildThigh(),
    shin: buildShin(),
    arm: buildArm(),
    forearm: buildForearm(),
    far: buildFar(),
    neck: NECK,
    hip: [BUILDS[0]!.hipX, HIP_Y, 0],
    shoulder: [BUILDS[0]!.shoulderX, SHOULDER_Y, 0],
    knee: [0, KNEE_Y - HIP_Y, 0],
    elbow: [0, ELBOW_Y - SHOULDER_Y, 0],
    motion: {
      // A planted foot travels 2 * leg * sin(swing) a step: two steps a stride.
      stride: 4 * HIP_Y * Math.sin(legSwing),
      legSwing,
      armSwing: 0.3,
      bounce: 0.022,
      waddle: 0.025,
      stepSquash: 0.012,
      legLift: 0.02,
      armSplay: 0.13,
      armsUp: 1.5,
      lean: 0.12,
      kneeBend: 0.8,
      elbowBend: 0.4,
      twist: 0.11,
    },
    nameTop,
    nameHeight: nameTop + 0.14,
    // A swimmer leans 30 degrees into the stroke, and rides with the water at the collarbone:
    // feet at -1.51, collarbone SHOULDER_LINE * cos(lean) above them.
    swimLean: SWIM_LEAN,
    swimLift: 1.51 + 0.02 - SHOULDER_LINE * Math.cos(SWIM_LEAN),
    swimCollar: SHOULDER_LINE * Math.cos(SWIM_LEAN),
    foot: [-0.04, 0.018, 0.122],
    probe: {
      // Along the bottom of the sandal's sole, heel to toe.
      sole: Array.from({ length: 9 }, (_, i): [number, number, number] => {
        const t = Math.PI * (1 + i / 8);
        return [0, 0.016 + 0.018 * Math.sin(t) - KNEE_Y, -0.04 - 0.122 * Math.cos(t)];
      }),
      chin: [0, CHIN - NECK[1], -0.05],
      shoulder: [BUILDS[0]!.shoulderX, SHOULDER_LINE, 0],
    },
    waterFade: true,
    eyes: { x: EYE_X, y: EYE_Y - NECK[1], r: EYE_R },
    skinGlow: 0.1,
    bandY: CHEST_Y,
    dress,
  };
}
