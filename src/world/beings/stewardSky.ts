/**
 * The steward in the sky: a small ringed world that hangs over the north, on
 * the world's pole, where the stars turn. It is the same for everyone on the
 * island and never sets, because the steward is always there.
 *
 * It is drawn inside the sky's own shader (labSky.ts and sky.ts call `shade`),
 * so it adds no draw call, sits behind the clouds that pass in front of it, and
 * shows in the sea's reflection. Pointing at it is a test of the pointer's ray
 * against its circle (`hit`).
 *
 * What it shows is the steward's public state and nothing else (LAWS/civil/steward.md):
 * in office and at rest, at work on a ruling, or out of office once the month's
 * budget is on the public books. A ruling that lands on the docket sends one
 * slow ripple of light out across the sky.
 *
 * The body is an invented one: banded moonstone, pearl and lilac with an aqua
 * sheen, lit on its sunward side by the real sun, and glowing faintly with its
 * own light at the limb. Two looks share the shader: a bare moon (`ringed` 0)
 * and a small ringed planet (`ringed` 1).
 */
import { Vector3 } from "three";
import {
  Fn,
  abs,
  atan,
  clamp,
  cos,
  dot,
  exp,
  float,
  max,
  mix,
  mx_noise_float,
  sin,
  smoothstep,
  sqrt,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

type V3 = Node<"vec3">;
type F = Node<"float">;

/** Height of the world's pole above the northern horizon: the island's latitude (src/world/clock.ts LATITUDE_DEG). */
export const STEWARD_ALTITUDE_DEG = 18;
/** Angular radius of the body, in degrees (the ordinary moon's is about 0.6). */
export const STEWARD_RADIUS_DEG = 2.1;
/** The ring's inner and outer edge, in body radii. */
const RING_IN = 1.55;
const RING_OUT = 2.25;
/** The steward's own colour: moonstone, a pale aqua with lilac in it. Its twinkles are this colour. sRGB hex. */
export const STEWARD_COLOR = 0xb4f0ee;

/** Unit vector toward the steward, in world space (+X east, +Y up, -Z north). */
export function stewardDirection(out = new Vector3()): Vector3 {
  const a = (STEWARD_ALTITUDE_DEG * Math.PI) / 180;
  return out.set(0, Math.sin(a), -Math.cos(a));
}

/** The state the sky shows, smoothed by `StewardSky.update`. */
export interface StewardLook {
  /** 1 in office, 0 out of office (dim). */
  inOffice: number;
  /** 1 while a ruling is being made, 0 at rest. */
  working: number;
  /** 0 bare moon, 1 ringed planet. */
  ringed: number;
}

export class StewardSky {
  /** Toward the body, and a right-and-up basis across it (world space). */
  readonly dir = uniform(new Vector3());
  readonly right = uniform(new Vector3());
  readonly up = uniform(new Vector3());
  /** The ring's axis and the sun, in the body's view basis (x right, y up, z toward the eye). */
  readonly ringAxis = uniform(new Vector3());
  /** Two directions in the ring's plane, for its turning (view basis). */
  readonly ringU = uniform(new Vector3());
  readonly ringV = uniform(new Vector3());
  readonly sunView = uniform(new Vector3());
  readonly sunWorld = uniform(new Vector3());
  /** tan of the angular radius. */
  readonly tanRadius = uniform(Math.tan((STEWARD_RADIUS_DEG * Math.PI) / 180));
  readonly ringed = uniform(1);
  /** Its own light, 0.12 (out of office) to 1. */
  readonly ownLight = uniform(1);
  /** 0 at rest, 1 at work on a ruling. */
  readonly work = uniform(0);
  /** 0 by day, 1 at night. */
  readonly night = uniform(0);
  /** Radiance scale for the sky it sits in. */
  readonly gain = uniform(1);
  /** Seconds, for slow motion (the ring's turn, the bands' drift). */
  readonly time = uniform(0);
  /** Seconds since a ruling landed, or a large number. */
  readonly sinceRuling = uniform(1000);

  /** The look now, eased toward the wanted one. */
  readonly look: StewardLook = { inOffice: 1, working: 0, ringed: 1 };
  readonly wanted: StewardLook = { inOffice: 1, working: 0, ringed: 1 };
  private readonly v = new Vector3();
  private readonly axisWorld = new Vector3();

  constructor() {
    const d = stewardDirection(this.dir.value);
    // Across the body: right is east as you face north, up is toward the zenith.
    this.right.value.set(1, 0, 0);
    this.up.value.crossVectors(this.right.value, d).negate().normalize();
    if (this.up.value.y < 0) this.up.value.negate();
    // The ring opens 40 degrees from edge-on and leans across the body to the west.
    this.axisWorld.copy(this.up.value).multiplyScalar(Math.cos(0.7)).addScaledVector(d, -Math.sin(0.7)).applyAxisAngle(d, 0.5).normalize();
    this.toView(this.axisWorld, this.ringAxis.value);
    const a = this.ringAxis.value;
    this.ringU.value.set(0, 0, 1).cross(a).normalize();
    this.ringV.value.crossVectors(a, this.ringU.value).normalize();
  }

  private toView(w: Vector3, out: Vector3): Vector3 {
    return out.set(w.dot(this.right.value), w.dot(this.up.value), -w.dot(this.dir.value));
  }

  /**
   * Once a frame (or whenever the sky changes): the sun, how much night it is,
   * a radiance scale for this sky, motion time and the state's easing.
   */
  update(sun: Vector3, night: number, gain: number, time: number, dt: number): void {
    this.sunWorld.value.copy(sun);
    this.toView(sun, this.sunView.value);
    this.night.value = night;
    this.gain.value = gain;
    this.time.value = time;
    const k = Math.min(1, Math.max(0, dt) * 0.6);
    const l = this.look;
    const w = this.wanted;
    l.inOffice += (w.inOffice - l.inOffice) * k;
    l.working += (w.working - l.working) * k;
    l.ringed = w.ringed;
    this.ownLight.value = 0.12 + 0.88 * l.inOffice;
    this.work.value = l.working * l.inOffice;
    this.ringed.value = l.ringed;
  }

  /** Seconds since a ruling landed (large when none has lately). */
  setSinceRuling(seconds: number): void {
    this.sinceRuling.value = seconds;
  }

  /**
   * How far a ray from the eye along `d` (unit, world space) passes from the
   * body's centre, in body radii (ring included up to RING_OUT when ringed).
   * Under 1 is the body itself.
   */
  offset(d: Vector3): number {
    const c = d.dot(this.dir.value);
    if (c <= 0) return Infinity;
    const x = d.dot(this.right.value) / c / this.tanRadius.value;
    const y = d.dot(this.up.value) / c / this.tanRadius.value;
    return Math.hypot(x, y);
  }

  /** True when the ray along `d` points at the steward (its body, or its ring when it has one). */
  hit(d: Vector3): boolean {
    const r = this.offset(this.v.copy(d).normalize());
    return r < (this.look.ringed > 0.5 ? RING_OUT * 0.8 : 1.25);
  }

  /**
   * The steward's light for a sky direction, in scene radiance before `gain`:
   * rgb to add over the atmosphere, and in w how much of what lies behind it
   * (stars, the Milky Way) it hides. `cheap` is the sea's reflection: body and
   * glow only.
   */
  shade(d: V3, cheap = false): Node<"vec4"> {
    return this.shadeFn(cheap)(d) as Node<"vec4">;
  }

  private fns = new Map<boolean, (d: V3) => unknown>();

  private shadeFn(cheap: boolean): (d: V3) => unknown {
    const have = this.fns.get(cheap);
    if (have) return have;
    const fn = Fn(([dIn]: [V3]) => {
      const c = max(dot(dIn, this.dir), 0.0001);
      // Coordinates across the body, in body radii (the body is small, so this is a flat projection).
      const x = dot(dIn, this.right).div(c).div(this.tanRadius);
      const y = dot(dIn, this.up).div(c).div(this.tanRadius);
      const r2 = x.mul(x).add(y.mul(y));
      const r = sqrt(r2);
      const ahead = smoothstep(0.0, 0.2, dot(dIn, this.dir));
      const edge = float(cheap ? 0.08 : 0.035);
      const disc = smoothstep(float(1).add(edge), float(1).sub(edge), r).mul(ahead);
      const z = sqrt(max(float(1).sub(r2), 0));
      const n = vec3(x, y, z);
      const sunV = this.sunView;
      const night = this.night;
      const own = this.ownLight;
      const work = this.work;
      const t = this.time;

      // Its own light: a pearl's glow, strongest at the limb.
      const limb = float(1).sub(z);
      const glowCol = vec3(0.62, 0.95, 0.98);
      const lilac = vec3(0.74, 0.62, 1.0);
      const breath = sin(t.mul(0.9)).mul(0.5).add(0.5);
      const pulse = work.mul(breath.mul(0.6).add(0.4));

      // Sunlight on its sunward side, wrapped a little so the edge of the light is soft.
      const sunlit = smoothstep(-0.12, 0.55, dot(n, sunV));

      // Surface: soft bands of moonstone that drift, warped by one slow noise.
      let surface: V3;
      // Moonstone's floating light: a blue-aqua sheen that drifts slowly across the face.
      let sheen: F = float(0);
      if (cheap) {
        surface = vec3(0.82, 0.9, 0.95);
      } else {
        const sd = vec3(sin(t.mul(0.05)).mul(0.55), cos(t.mul(0.037)).mul(0.35).add(0.15), 0.75).normalize();
        const sh = max(dot(n, sd), 0);
        sheen = sh.mul(sh).mul(sh).mul(sh).mul(sh).mul(sh) as F;
        const lat = dot(n, this.ringAxis);
        const warp = mx_noise_float(vec3(n.x.mul(2.2).add(t.mul(0.004)), n.y.mul(2.2), n.z.mul(2.2).add(3.1)));
        const bands = sin(lat.mul(11).add(warp.mul(2.6))).mul(0.5).add(0.5);
        const fine = sin(lat.mul(31).add(warp.mul(5))).mul(0.5).add(0.5);
        const pearl = vec3(0.84, 0.9, 0.97);
        const aqua = vec3(0.3, 0.82, 0.86);
        surface = mix(mix(pearl, lilac.mul(0.8), bands.mul(0.7)), aqua, fine.mul(bands).mul(0.45)) as V3;
      }

      // The ring: a plane through the centre; where the eye's ray crosses it, and how far out.
      const A = this.ringAxis;
      const zr = x.mul(A.x).add(y.mul(A.y)).negate().div(A.z);
      const rho = sqrt(r2.add(zr.mul(zr)));
      const inBand = smoothstep(RING_IN, RING_IN + 0.06, rho).mul(smoothstep(RING_OUT, RING_OUT - 0.08, rho));
      // Grooves and a gap, and a few brighter knots that ride round as the ring turns.
      const grooves = sin(rho.mul(38)).mul(0.18).add(0.82).mul(smoothstep(0.03, 0.09, abs(rho.sub(1.86))));
      const P = vec3(x, y, zr);
      const ang = atan(dot(P, this.ringV), dot(P, this.ringU));
      const turn = t.mul(float(0.04).add(work.mul(0.22)));
      const knots = sin(ang.mul(3).sub(turn.mul(3))).mul(0.5).add(0.5);
      const knotLight = knots.mul(knots).mul(knots).mul(knots).mul(float(0.25).add(work.mul(1.6)));
      // The planet's shadow falls across the ring behind it.
      const ps = dot(P, sunV);
      const inShadow = ps.lessThan(0).select(smoothstep(0.92, 1.0, sqrt(max(dot(P, P).sub(ps.mul(ps)), 0))), float(1));
      const ringFront = zr.greaterThan(z).or(r.greaterThan(1));
      const ringA = inBand.mul(grooves).mul(this.ringed).mul(ringFront.select(float(1), float(0))).mul(ahead).mul(0.8);

      // The ring's shadow on the planet.
      const ts = dot(n, A).negate().div(dot(sunV, A));
      const Q = n.add(sunV.mul(ts));
      const rq = sqrt(dot(Q, Q));
      const ringShade = ts.greaterThan(0).select(smoothstep(RING_IN, RING_IN + 0.08, rq).mul(smoothstep(RING_OUT, RING_OUT - 0.1, rq)).mul(this.ringed).mul(0.55), float(0));

      const lit = surface.mul(sunlit.mul(float(1).sub(ringShade))).mul(float(1).sub(night.mul(0.35)));
      const selfLight = mix(glowCol, lilac, limb.mul(0.4)).mul(
        limb.mul(limb).mul(0.9).add(0.12).mul(own).mul(night.mul(0.75).add(0.25)).mul(float(1).add(pulse.mul(1.4))),
      );
      const sheenLight = vec3(0.4, 0.8, 1.0).mul(sheen.mul(0.55).mul(own).mul(float(1).add(pulse)));
      const body = lit.add(selfLight).add(sheenLight).mul(disc);

      // The ring's own colour: sunlit pearl by day, faint aqua light at night.
      const ringLit = mix(vec3(0.86, 0.85, 0.82), vec3(0.75, 0.95, 1.0), night)
        .mul(inShadow.mul(float(1).sub(night.mul(0.8))).add(own.mul(night).mul(0.28)))
        .add(glowCol.mul(knotLight).mul(own));
      const ring = ringLit.mul(ringA);

      // A soft halo, and while it works a faint aurora that wavers round the limb.
      const outside = max(r.sub(1), 0);
      const halo = glowCol.mul(exp(outside.mul(-4.5)).mul(0.16).add(exp(outside.mul(-1.2)).mul(0.035)))
        .mul(own).mul(night.mul(0.8).add(0.2)).mul(float(1).add(pulse)).mul(float(1).sub(disc));
      let aurora: V3 = vec3(0);
      if (!cheap) {
        const around = atan(y, x);
        const flick = mx_noise_float(vec3(around.mul(2.5), t.mul(0.35), 7.0)).mul(0.5).add(0.5);
        const band = exp(r.sub(1.3).mul(r.sub(1.3)).mul(-14));
        aurora = mix(vec3(0.45, 1.0, 0.8), lilac, flick).mul(band.mul(flick).mul(work).mul(own).mul(0.35))
          .mul(float(1).sub(this.ringed.mul(0.4))) as V3;
      }

      // A ruling lands: one ripple of light goes out from the body over six seconds.
      const s = this.sinceRuling;
      const front = float(1.1).add(s.mul(1.5));
      const ripple = exp(r.sub(front).mul(r.sub(front)).mul(-2.2)).mul(clamp(float(1).sub(s.div(6)), 0, 1).pow(2)).mul(0.22);
      const flash = exp(s.mul(-0.8)).mul(0.6).mul(disc);
      const rippleCol = glowCol.mul(ripple.add(flash)).mul(own);

      const add = body.add(ring).add(halo).add(aurora).add(rippleCol).mul(this.gain);
      const cover = max(disc, ringA);
      // Turned so it never lights the sky below the horizon or behind the eye.
      return vec4(add.mul(ahead), cover);
    });
    const call = (d: V3) => fn(d);
    this.fns.set(cheap, call);
    return call;
  }
}
