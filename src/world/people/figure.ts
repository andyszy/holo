/**
 * The shape of a person: a calm, softly modelled figure at true scale
 * (LAWS/natural/movement.md: 1.75 m tall). No face and no features: a head,
 * a neck, shoulders and a body, built as smooth lofted surfaces so it reads
 * as a person at 60 m and stays soft up close.
 *
 * A look is a set of parts. The body (head, neck, torso) is one piece; legs
 * and arms, when a look has them, are separate pieces that swing about the
 * hip and the shoulder while walking (People.ts poses them on the CPU, one
 * instance each). Every part faces -Z, the way the camera looks at yaw 0, with
 * the feet at y = 0. A vertex colour carries a little baked shading (darker
 * toward the feet and under the chin) that the instance colour multiplies.
 */
import { BufferAttribute, BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** A horizontal cross-section: a superellipse of half-widths rx (sideways) and rz (front to back). */
export interface Ring {
  y: number;
  rx: number;
  rz: number;
  /** Centre offset, forward is -z. */
  cz?: number;
}

export interface FigureLook {
  name: string;
  body: BufferGeometry;
  /** One leg, its hip at the origin, hanging down -y. Null when the look has no legs. */
  leg: BufferGeometry | null;
  /** One arm, its shoulder at the origin, hanging down -y. Null when the look has no arms. */
  arm: BufferGeometry | null;
  /** Hip pivot of the right leg (the left mirrors x). */
  hip: [number, number, number];
  /** Shoulder pivot of the right arm (the left mirrors x), and how far the arm leans out, radians. */
  shoulder: [number, number, number];
  armSplay: number;
  /** Swing at a full walk, radians. */
  legSwing: number;
  armSwing: number;
  /** Rise and fall of the body at a full walk, metres. */
  bob: number;
  /** Where the name sits, above the feet, metres. */
  nameHeight: number;
}

const SEGMENTS = 20;

/**
 * A closed surface through the rings, bottom to top. A ring of zero size is a
 * pole: one vertex, so normals stay smooth there. `power` 2 is an ellipse;
 * higher is squarer.
 */
export function loft(rings: Ring[], power = 2, segments = SEGMENTS): BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  const starts: { start: number; pole: boolean }[] = [];
  const e = 2 / power;
  for (const r of rings) {
    const pole = r.rx <= 0 || r.rz <= 0;
    starts.push({ start: positions.length / 3, pole });
    if (pole) {
      positions.push(0, r.y, r.cz ?? 0);
      continue;
    }
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      positions.push(Math.sign(c) * Math.abs(c) ** e * r.rx, r.y, (r.cz ?? 0) + Math.sign(s) * Math.abs(s) ** e * r.rz);
    }
  }
  for (let k = 0; k < rings.length - 1; k++) {
    const lo = starts[k]!;
    const hi = starts[k + 1]!;
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      const a = lo.pole ? lo.start : lo.start + i;
      const b = lo.pole ? lo.start : lo.start + j;
      const c = hi.pole ? hi.start : hi.start + i;
      const d = hi.pole ? hi.start : hi.start + j;
      // Counter-clockwise seen from outside.
      if (!lo.pole) index.push(a, c, b);
      if (!hi.pole) index.push(b, c, d);
      if (lo.pole && hi.pole) continue;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Rings for an ellipsoid centred at cy. */
export function ellipsoid(cy: number, ry: number, rx: number, rz: number, steps = 12, cz = 0): Ring[] {
  const out: Ring[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = -Math.PI / 2 + (i / steps) * Math.PI;
    const k = Math.cos(t);
    out.push({ y: cy + ry * Math.sin(t), rx: i === 0 || i === steps ? 0 : rx * k, rz: i === 0 || i === steps ? 0 : rz * k, cz });
  }
  return out;
}

/** Catmull-Rom through key rings, `per` rings per span, poles kept as they are. */
export function smoothRings(keys: Ring[], per = 3): Ring[] {
  const out: Ring[] = [];
  const at = (i: number) => keys[Math.max(0, Math.min(keys.length - 1, i))]!;
  const cr = (p0: number, p1: number, p2: number, p3: number, t: number) =>
    0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = at(i - 1);
    const b = at(i);
    const c = at(i + 1);
    const d = at(i + 2);
    const bPole = b.rx <= 0 || b.rz <= 0;
    const cPole = c.rx <= 0 || c.rz <= 0;
    if (bPole || cPole) {
      // A rounded cap: a quarter ellipse from the pole to the ring.
      const ring = bPole ? c : b;
      const pole = bPole ? b : c;
      out.push({ ...b });
      const caps = 5;
      for (let s = 1; s < caps; s++) {
        const t = s / caps; // 0 at b, 1 at c
        const u = bPole ? t : 1 - t; // 0 at the pole, 1 at the ring
        const k = Math.sqrt(1 - (1 - u) * (1 - u));
        out.push({
          y: pole.y + (ring.y - pole.y) * (1 - Math.cos((u * Math.PI) / 2)),
          rx: ring.rx * k,
          rz: ring.rz * k,
          cz: (pole.cz ?? 0) + ((ring.cz ?? 0) - (pole.cz ?? 0)) * u,
        });
      }
      continue;
    }
    for (let s = 0; s < per; s++) {
      const t = s / per;
      if (s === 0) {
        out.push({ ...b });
        continue;
      }
      out.push({
        y: cr(a.y, b.y, c.y, d.y, t),
        rx: Math.max(0.002, cr(a.rx, b.rx, c.rx, d.rx, t)),
        rz: Math.max(0.002, cr(a.rz, b.rz, c.rz, d.rz, t)),
        cz: cr(a.cz ?? 0, b.cz ?? 0, c.cz ?? 0, d.cz ?? 0, t),
      });
    }
  }
  out.push({ ...keys[keys.length - 1]! });
  return out;
}

const smooth01 = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Bake soft shading into a vertex colour: `shade(x, y, z)` gives 0..1 at a
 * point in figure space (feet at 0), with `offset` moving the part there.
 */
function bake(g: BufferGeometry, shade: (x: number, y: number, z: number) => number, offset: [number, number, number] = [0, 0, 0]) {
  const p = g.getAttribute("position");
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const v = shade(p.getX(i) + offset[0], p.getY(i) + offset[1], p.getZ(i) + offset[2]);
    c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = v;
  }
  g.setAttribute("color", new BufferAttribute(c, 3));
  return g;
}

/** Darker toward the ground and in the hollow under the chin, as an overcast sky would light it. */
function bodyShade(_x: number, y: number, z: number): number {
  const ground = 0.62 + 0.38 * smooth01(0.0, 0.75, y);
  const chin = 1 - 0.22 * (1 - smooth01(0, 0.06, Math.abs(y - 1.5))) * smooth01(-0.02, 0.06, -z + 0.02);
  return ground * chin;
}

const merge = (parts: BufferGeometry[]) => {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error("figure: parts did not merge");
  for (const p of parts) p.dispose();
  return g;
};

/** Head, neck: shared by the looks. Head top at 1.75 m. */
function headAndNeck(): BufferGeometry[] {
  const head = loft(ellipsoid(1.627, 0.123, 0.09, 0.106, 14, -0.006));
  const neck = loft(
    smoothRings([
      { y: 1.42, rx: 0, rz: 0 },
      { y: 1.43, rx: 0.07, rz: 0.06 },
      { y: 1.47, rx: 0.056, rz: 0.054 },
      { y: 1.54, rx: 0.052, rz: 0.054, cz: -0.008 },
      { y: 1.57, rx: 0, rz: 0, cz: -0.008 },
    ]),
  );
  return [head, neck];
}

/**
 * "Stroll": torso, two legs and two arms that swing as they walk. The most
 * plainly a person at a distance; the swing says walking from far off.
 */
export function strollLook(): FigureLook {
  const torso = loft(
    smoothRings([
      { y: 0.8, rx: 0, rz: 0 },
      { y: 0.83, rx: 0.12, rz: 0.085 },
      { y: 0.92, rx: 0.16, rz: 0.104 },
      { y: 1.02, rx: 0.152, rz: 0.098 },
      { y: 1.1, rx: 0.142, rz: 0.094 },
      { y: 1.22, rx: 0.158, rz: 0.104 },
      { y: 1.31, rx: 0.17, rz: 0.106 },
      { y: 1.37, rx: 0.172, rz: 0.1 },
      { y: 1.415, rx: 0.145, rz: 0.084 },
      { y: 1.45, rx: 0.08, rz: 0.06 },
      { y: 1.46, rx: 0, rz: 0 },
    ]),
    2.3,
  );
  const body = merge([bake(torso, bodyShade), ...headAndNeck().map((g) => bake(g, bodyShade))]);
  const hip: [number, number, number] = [0.086, 0.9, 0];
  const leg = bake(
    loft(
      smoothRings([
        { y: 0.06, rx: 0, rz: 0 },
        { y: 0.02, rx: 0.078, rz: 0.084 },
        { y: -0.15, rx: 0.075, rz: 0.08 },
        { y: -0.43, rx: 0.056, rz: 0.06 },
        { y: -0.62, rx: 0.052, rz: 0.06, cz: 0.006 },
        { y: -0.83, rx: 0.038, rz: 0.042 },
        { y: -0.875, rx: 0.042, rz: 0.075, cz: -0.035 },
        { y: -0.9, rx: 0.04, rz: 0.08, cz: -0.04 },
        { y: -0.9, rx: 0, rz: 0, cz: -0.04 },
      ]),
    ),
    bodyShade,
    hip,
  );
  const shoulder: [number, number, number] = [0.155, 1.35, 0];
  const arm = bake(
    loft(
      smoothRings([
        { y: 0.055, rx: 0, rz: 0 },
        { y: 0.025, rx: 0.052, rz: 0.056 },
        { y: -0.1, rx: 0.048, rz: 0.05 },
        { y: -0.3, rx: 0.037, rz: 0.039 },
        { y: -0.5, rx: 0.031, rz: 0.033 },
        { y: -0.57, rx: 0.033, rz: 0.04, cz: -0.004 },
        { y: -0.65, rx: 0.026, rz: 0.034, cz: -0.006 },
        { y: -0.672, rx: 0, rz: 0, cz: -0.006 },
      ]),
    ),
    bodyShade,
    shoulder,
  );
  return {
    name: "stroll",
    body,
    leg,
    arm,
    hip,
    shoulder,
    armSplay: 0.1,
    legSwing: 0.42,
    armSwing: 0.32,
    bob: 0.028,
    nameHeight: 1.8,
  };
}

/**
 * "Pebble": one smooth piece from the feet to the shoulders, like a figure
 * carved from soft stone. The calmest; walking shows only as a gentle bob.
 */
export function pebbleLook(): FigureLook {
  const trunk = loft(
    smoothRings([
      { y: 0, rx: 0, rz: 0 },
      { y: 0.005, rx: 0.1, rz: 0.085 },
      { y: 0.06, rx: 0.115, rz: 0.092 },
      { y: 0.35, rx: 0.128, rz: 0.094 },
      { y: 0.7, rx: 0.152, rz: 0.1 },
      { y: 0.95, rx: 0.17, rz: 0.104 },
      { y: 1.12, rx: 0.168, rz: 0.1 },
      { y: 1.25, rx: 0.188, rz: 0.11 },
      { y: 1.33, rx: 0.2, rz: 0.11 },
      { y: 1.39, rx: 0.188, rz: 0.1 },
      { y: 1.43, rx: 0.14, rz: 0.08 },
      { y: 1.455, rx: 0.075, rz: 0.058 },
      { y: 1.465, rx: 0, rz: 0 },
    ]),
    2.2,
  );
  const body = merge([bake(trunk, bodyShade), ...headAndNeck().map((g) => bake(g, bodyShade))]);
  return {
    name: "pebble",
    body,
    leg: null,
    arm: null,
    hip: [0, 0, 0],
    shoulder: [0, 0, 0],
    armSplay: 0,
    legSwing: 0,
    armSwing: 0,
    bob: 0.022,
    nameHeight: 1.8,
  };
}

/**
 * "Coat": a long coat to the shins over legs that step beneath it, arms
 * at the sides. Between the other two: a person's silhouette with a quieter
 * stride.
 */
export function coatLook(): FigureLook {
  const coat = loft(
    smoothRings([
      { y: 0.34, rx: 0, rz: 0 },
      { y: 0.35, rx: 0.165, rz: 0.115 },
      { y: 0.5, rx: 0.16, rz: 0.11 },
      { y: 0.8, rx: 0.156, rz: 0.104 },
      { y: 1.02, rx: 0.15, rz: 0.098 },
      { y: 1.12, rx: 0.142, rz: 0.092 },
      { y: 1.24, rx: 0.156, rz: 0.099 },
      { y: 1.31, rx: 0.172, rz: 0.106 },
      { y: 1.37, rx: 0.174, rz: 0.1 },
      { y: 1.415, rx: 0.145, rz: 0.084 },
      { y: 1.45, rx: 0.08, rz: 0.06 },
      { y: 1.46, rx: 0, rz: 0 },
    ]),
    2.3,
  );
  const body = merge([bake(coat, bodyShade), ...headAndNeck().map((g) => bake(g, bodyShade))]);
  const stroll = strollLook();
  stroll.body.dispose();
  return { ...stroll, name: "coat", body, legSwing: 0.3, armSwing: 0.22 };
}

export const LOOKS = { stroll: strollLook, pebble: pebbleLook, coat: coatLook } as const;
export type ClassicLookName = keyof typeof LOOKS;

/** Every look: the three plain figures here, and the painted ones (sprout.ts, rambler.ts, islet.ts, drawn by puppet.ts). */
export const LOOK_NAMES = ["stroll", "pebble", "coat", "sprout", "rambler", "islet", "local"] as const;
export type LookName = (typeof LOOK_NAMES)[number];

export function isLookName(v: unknown): v is LookName {
  return typeof v === "string" && (LOOK_NAMES as readonly string[]).includes(v);
}

export function isClassicLook(v: LookName): v is ClassicLookName {
  return v === "stroll" || v === "pebble" || v === "coat";
}
