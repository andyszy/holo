/**
 * Small modelling kit for the painted figures (sprout.ts, rambler.ts): soft
 * primitives, tubes swept along a path, and a builder that tags every vertex
 * with what it is painted as, so one instanced mesh can carry a whole
 * outfit in a person's own colours (puppet.ts reads the tags).
 *
 * Every vertex carries `tag` (vec4):
 *   x  slot: which of the person's colours it takes (SLOT below)
 *   y  variant: -1 always shown; 0..15 shown only for that "top" choice
 *      (the thing on the head); 16..31 only for that hair choice; 32..47
 *      only for that garment; 48 + top * 4 + n only for that top wearing
 *      trim n (a flower or bird on a hat)
 *   z  1 an open eye, 2 a closed one (shown while blinking), 0 neither
 *   w  baked soft shading, 0..1
 */
import { BufferAttribute, BufferGeometry, Euler, Matrix4, Quaternion, SphereGeometry, CylinderGeometry, Vector3 } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { loft, smoothRings, type Ring } from "./figure";

/** What a vertex is painted as. puppet.ts maps these to a person's colours. */
export const SLOT = {
  skin: 0,
  main: 1, // patterned cloth
  second: 2,
  accent: 3,
  hair: 4,
  shoe: 5,
  eye: 6,
  white: 7,
  cheek: 8,
  accent2: 9,
  weave: 10, // accent colour, woven
  sun: 11, // a fixed warm yellow
  accent3: 12,
  blush: 13, // a quiet flush of the skin
  eyeShape: 14, // a flat eye, its shape and colour cut in the shader
} as const;
export type Slot = (typeof SLOT)[keyof typeof SLOT];

export const HAIR_VARIANT = 16;
export const GARMENT_VARIANT = 32;
export const TRIM_VARIANT = 48;
/**
 * Clothes in halves, for looks whose garment is upper + 4 * lower and whose
 * clothes follow a body build (0 or 1): UPPER_VARIANT + upper * 2 + build,
 * LOWER_VARIANT + lower * 2 + build, and the same halves for any build.
 */
export const UPPER_VARIANT = 128;
export const LOWER_VARIANT = 144;
export const UPPER_ANY = 176;
export const LOWER_ANY = 184;

/** Strip everything but position and normal, so parts merge. */
function clean(g: BufferGeometry): BufferGeometry {
  for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
  if (!g.index) {
    const n = g.getAttribute("position").count;
    const idx = new Array<number>(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(idx);
  }
  return g;
}

/** An ellipsoid of half sizes rx, ry, rz at the origin. */
export function blob(rx: number, ry: number, rz: number, w = 14, h = 10): BufferGeometry {
  return clean(new SphereGeometry(1, w, h).scale(rx, ry, rz));
}

/** Part of a sphere shell (three's angles), scaled to half sizes. */
export function shell(rx: number, ry: number, rz: number, phiStart: number, phiLength: number, thetaStart: number, thetaLength: number, w = 16, h = 8): BufferGeometry {
  return clean(new SphereGeometry(1, w, h, phiStart, phiLength, thetaStart, thetaLength).scale(rx, ry, rz));
}

/** A closed cylinder (or cone) along y, centred on the origin. */
export function drum(rTop: number, rBottom: number, height: number, seg = 16): BufferGeometry {
  return clean(new CylinderGeometry(rTop, rBottom, height, seg, 1, false));
}

/** A lofted solid through rings (figure.ts), smoothed; `per` 1 keeps the rings as they are, ends flat. */
export function lofted(keys: Ring[], power = 2, segments = 16, per = 3): BufferGeometry {
  return clean(loft(per <= 1 ? keys : smoothRings(keys, per), power, segments));
}

/**
 * A tube swept along `path`, radius `radius(t)` for t 0..1, with rounded
 * ends. Frames are carried along the path so it never twists.
 */
export function tube(path: Vector3[], radius: (t: number) => number, radial = 8, caps = true): BufferGeometry {
  const n = path.length;
  const tangents: Vector3[] = path.map((_, i) => {
    const a = path[Math.max(0, i - 1)]!;
    const b = path[Math.min(n - 1, i + 1)]!;
    return b.clone().sub(a).normalize();
  });
  const t0 = tangents[0]!;
  let normal = Math.abs(t0.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  normal = normal.sub(t0.clone().multiplyScalar(normal.dot(t0))).normalize();
  const positions: number[] = [];
  const index: number[] = [];
  const ring = (c: Vector3, t: Vector3, nrm: Vector3, r: number) => {
    const b = t.clone().cross(nrm).normalize();
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const d = nrm.clone().multiplyScalar(Math.cos(a)).add(b.clone().multiplyScalar(Math.sin(a)));
      positions.push(c.x + d.x * r, c.y + d.y * r, c.z + d.z * r);
    }
  };
  const rings: { pole: boolean }[] = [];
  const addPole = (p: Vector3) => {
    positions.push(p.x, p.y, p.z);
    rings.push({ pole: true });
  };
  const frames: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const t = tangents[i]!;
      normal = normal.sub(t.clone().multiplyScalar(normal.dot(t))).normalize();
    }
    frames.push(normal.clone());
  }
  const capRings = (end: boolean) => {
    const i = end ? n - 1 : 0;
    const t = tangents[i]!.clone().multiplyScalar(end ? 1 : -1);
    const r = radius(end ? 1 : 0);
    const steps = [0.87, 0.5];
    const order = end ? steps : [...steps].reverse();
    if (!end) addPole(path[i]!.clone().add(t.clone().multiplyScalar(r)));
    for (const s of order) {
      const off = Math.sqrt(1 - s * s);
      ring(path[i]!.clone().add(t.clone().multiplyScalar(r * off)), tangents[i]!, frames[i]!, r * s);
      rings.push({ pole: false });
    }
    if (end) addPole(path[i]!.clone().add(t.clone().multiplyScalar(r)));
  };
  if (caps) capRings(false);
  for (let i = 0; i < n; i++) {
    ring(path[i]!, tangents[i]!, frames[i]!, radius(i / (n - 1)));
    rings.push({ pole: false });
  }
  if (caps) capRings(true);
  // Index: walk rings in order, tracking start offsets.
  const starts: number[] = [];
  let at = 0;
  for (const r of rings) {
    starts.push(at);
    at += r.pole ? 1 : radial;
  }
  for (let k = 0; k < rings.length - 1; k++) {
    const lo = rings[k]!;
    const hi = rings[k + 1]!;
    for (let i = 0; i < radial; i++) {
      const j = (i + 1) % radial;
      const a = lo.pole ? starts[k]! : starts[k]! + i;
      const b = lo.pole ? starts[k]! : starts[k]! + j;
      const c = hi.pole ? starts[k + 1]! : starts[k + 1]! + i;
      const d = hi.pole ? starts[k + 1]! : starts[k + 1]! + j;
      if (!lo.pole) index.push(a, b, c);
      if (!hi.pole) index.push(b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Points along a quadratic Bezier. */
export function curve(a: Vector3, c: Vector3, b: Vector3, steps = 6): Vector3[] {
  const out: Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push(new Vector3(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z));
  }
  return out;
}

const scratch = new Matrix4();
const qs = new Quaternion();

/** Move a part: rotate (Euler XYZ, radians), then translate. */
export function place(g: BufferGeometry, at: [number, number, number], rot: [number, number, number] = [0, 0, 0]): BufferGeometry {
  qs.setFromEuler(new Euler(rot[0], rot[1], rot[2]));
  scratch.compose(new Vector3(...at), qs, new Vector3(1, 1, 1));
  return g.applyMatrix4(scratch);
}

/** Turn a part so its -z axis points along `dir`, then put it at `at`. */
export function face(g: BufferGeometry, at: Vector3, dir: Vector3): BufferGeometry {
  qs.setFromUnitVectors(new Vector3(0, 0, -1), dir.clone().normalize());
  scratch.compose(at, qs, new Vector3(1, 1, 1));
  return g.applyMatrix4(scratch);
}

interface Piece {
  g: BufferGeometry;
  slot: Slot;
  variant: number;
  eye: number;
  /** A multiplier on the baked shade: below 1 for a darker piece of the same colour. */
  dim: number;
}

/** Gathers tagged parts and merges them into one geometry. */
export class Build {
  private readonly pieces: Piece[] = [];

  add(g: BufferGeometry, slot: Slot, opts: { variant?: number; eye?: number; dim?: number } = {}): this {
    this.pieces.push({ g, slot, variant: opts.variant ?? -1, eye: opts.eye ?? 0, dim: opts.dim ?? 1 });
    return this;
  }

  /**
   * Merge, moving everything by -origin (the part's pivot) and baking
   * `shade(x, y, z, ny)` (figure space, before the move) into tag.w.
   */
  done(shade: (x: number, y: number, z: number, ny: number) => number, origin: [number, number, number] = [0, 0, 0]): BufferGeometry {
    for (const p of this.pieces) {
      const pos = p.g.getAttribute("position");
      const nrm = p.g.getAttribute("normal");
      const tag = new Float32Array(pos.count * 4);
      for (let i = 0; i < pos.count; i++) {
        tag[i * 4] = p.slot;
        tag[i * 4 + 1] = p.variant;
        tag[i * 4 + 2] = p.eye;
        tag[i * 4 + 3] = shade(pos.getX(i), pos.getY(i), pos.getZ(i), nrm.getY(i)) * p.dim;
      }
      p.g.setAttribute("tag", new BufferAttribute(tag, 4));
    }
    const merged = mergeGeometries(
      this.pieces.map((p) => p.g),
      false,
    );
    if (!merged) throw new Error("kit: parts did not merge");
    for (const p of this.pieces) p.g.dispose();
    merged.translate(-origin[0], -origin[1], -origin[2]);
    return merged;
  }
}

/** The point on an ellipsoid's front (-z) at (x, y), and its outward normal. */
export function onEllipsoid(c: [number, number, number], r: [number, number, number], x: number, y: number, lift = 0): { at: Vector3; n: Vector3 } {
  const dx = (x - c[0]) / r[0];
  const dy = (y - c[1]) / r[1];
  const dz = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));
  const at = new Vector3(x, y, c[2] - dz * r[2]);
  const n = new Vector3(dx / r[0], dy / r[1], -dz / r[2]).normalize();
  at.add(n.clone().multiplyScalar(lift));
  return { at, n };
}

/** Triangles in a geometry. */
export function triangles(g: BufferGeometry): number {
  return g.index ? g.index.count / 3 : g.getAttribute("position").count / 3;
}

/** Triangles of the parts always shown, plus the largest choice of each kind: what one person costs on screen at most. */
export function shownTriangles(g: BufferGeometry): number {
  const tag = g.getAttribute("tag");
  const idx = g.index!;
  const byVariant = new Map<number, number>();
  for (let i = 0; i < idx.count; i += 3) {
    const v = tag.getY(idx.getX(i));
    byVariant.set(v, (byVariant.get(v) ?? 0) + 1);
  }
  const always = byVariant.get(-1) ?? 0;
  const tops = new Map<number, number>();
  let hair = 0;
  let garment = 0;
  // Clothes in halves: per upper (or lower) choice, its largest build plus its any-build parts.
  const half = [new Map<number, number>(), new Map<number, number>()];
  const anyHalf = [new Map<number, number>(), new Map<number, number>()];
  for (const [v, n] of byVariant) {
    if (v >= UPPER_VARIANT) {
      if (v >= UPPER_ANY) {
        const lower = v >= LOWER_ANY ? 1 : 0;
        anyHalf[lower]!.set(v - (lower ? LOWER_ANY : UPPER_ANY), n);
      } else {
        const lower = v >= LOWER_VARIANT ? 1 : 0;
        const k = (v - (lower ? LOWER_VARIANT : UPPER_VARIANT)) >> 1;
        half[lower]!.set(k, Math.max(half[lower]!.get(k) ?? 0, n));
      }
    } else if (v >= TRIM_VARIANT) {
      const t = Math.floor((v - TRIM_VARIANT) / 4);
      tops.set(t, Math.max(tops.get(t) ?? 0, 0));
    } else if (v >= GARMENT_VARIANT) garment = Math.max(garment, n);
    else if (v >= HAIR_VARIANT) hair = Math.max(hair, n);
    else if (v >= 0) tops.set(v, n);
  }
  // A top with its largest trim.
  let top = 0;
  for (const [t, n] of tops) {
    let trim = 0;
    for (let e = 1; e < 4; e++) trim = Math.max(trim, byVariant.get(TRIM_VARIANT + t * 4 + e) ?? 0);
    top = Math.max(top, n + trim);
  }
  let halves = 0;
  for (const h of [0, 1]) {
    let most = 0;
    for (let k = 0; k < 8; k++) most = Math.max(most, (half[h]!.get(k) ?? 0) + (anyHalf[h]!.get(k) ?? 0));
    halves += most;
  }
  return always + top + hair + garment + halves;
}
