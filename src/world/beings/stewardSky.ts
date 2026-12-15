/**
 * The steward in the sky: a small moonstone moon that hangs over the north,
 * on the world's pole, where the stars turn. It is the same for everyone on
 * the island and never sets, because the steward is always there.
 *
 * It is drawn inside the sky's own shader (labSky.ts and sky.ts call `shade`),
 * so it adds no draw call, sits behind the clouds that pass in front of it, and
 * shows in the sea's reflection. Pointing at it is a test of the pointer's ray
 * against its circle (`hit`).
 *
 * What it shows is the steward's public state and nothing else (LAWS/civil/steward.md):
 * in office, at work on a ruling, or out of office once the month's budget is
 * on the public books. In office the whole disc glows softly with its own
 * light at every hour, the sunlit side brighter. Out of office that light goes
 * and only the thin sunlit part is left, pale, like a moon by day. While a
 * ruling is being made a ring of beads turns close round it. When a ruling
 * lands, one small ring goes out and fades, and one mote leaves the moon and
 * drifts down toward the island (the steward's twinkle, hookup.ts, takes it
 * from there).
 *
 * The body is an invented one: banded moonstone, pearl and lilac with an aqua
 * sheen that drifts across its face.
 */
import { Vector3 } from "three";
import { Fn, If, atan, clamp, cos, dot, exp, float, max, mix, mx_noise_float, pow, sin, smoothstep, sqrt, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

type V3 = Node<"vec3">;
type F = Node<"float">;

// Design previews only. The face is chosen when the sky shader is built.
let stewardFace = 0;
let previewOffice: number | null = null;
let previewWork: number | null = null;

export function setStewardFacePreview(n: number): void {
  stewardFace = Number.isInteger(n) && n >= 1 && n <= 4 ? n : 0;
}

export function setStewardStatePreview(inOffice: number | null, working: number | null): void {
  previewOffice = inOffice;
  previewWork = working;
}

interface FaceContext {
  x: F;
  y: F;
  edge: F;
  own: F;
  work: F;
  t: F;
  surface: V3;
  bands: F;
  fine: F;
  pearl: V3;
  aqua: V3;
  lilac: V3;
}

interface Face {
  surface: V3;
  ink: F;
  pigment?: V3;
  glint?: F;
}

function stroke(distance: F, radius: number, edge: F): F {
  return smoothstep(edge.negate(), edge, distance.sub(radius)).oneMinus();
}

/** Distance to a shallow, round-ended curve, measured up from its middle. */
function arc(x: F, y: F, halfWidth: number, bend: F): F {
  return vec2(max(x.abs().sub(halfWidth), 0), y.sub(x.mul(x).mul(bend))).length();
}

/** One 160 ms blink per seven seconds, displaced by up to a second either way. */
function betweenBlinks(t: F): F {
  const cycle = t.div(7);
  const i = cycle.floor();
  const offset = sin(i.mul(2.4)).mul(0.7).add(sin(i.mul(1.7)).mul(0.3));
  return smoothstep(0.018, 0.08, cycle.fract().sub(0.5).mul(7).sub(offset).abs());
}

/** Morph distances, not opacity: the dot folds into a solid lid even halfway through a blink. */
function eye(dx: F, dy: F, radius: number, aspect: number, open: F, work: F): F {
  const dotEye = vec2(dx, dy.mul(aspect)).length().sub(radius);
  const lid = arc(dx, dy.add(0.055), 0.14, mix(2.9, 0.85, work)).sub(0.038);
  return mix(lid, dotEye, open);
}

function blush({ x, y, surface, own }: FaceContext, strength: number): V3 {
  const d = vec2(x.abs().sub(0.64), y.add(0.32).mul(1.55)).length();
  const warmth = smoothstep(0.05, 0.235, d).oneMinus().mul(strength).mul(own);
  return mix(surface, vec3(1, 0.19, 0.26), warmth);
}

function islander(ctx: FaceContext): Face {
  const { x, y, edge, own, work, t } = ctx;
  const open = own.sub(work).mul(betweenBlinks(t));
  const dy = y.add(0.07).add(work.mul(0.055));
  const eyes = eye(x.abs().sub(0.36), dy, 0.115, 0.68, open, work);
  const smile = arc(x, y.add(0.38), 0.135, mix(2.55, 0.65, work)).sub(0.035);
  const catchlight = vec2(x.add(0.036).abs().sub(0.36), dy.sub(0.057)).length();
  return {
    surface: blush(ctx, 0.72),
    ink: stroke(eyes.min(smile), 0, edge),
    glint: stroke(catchlight, 0.039, edge).mul(open),
  };
}

function dreamer(ctx: FaceContext): Face {
  const { x, y, edge, own, work } = ctx;
  const dy = y.add(0.045).add(work.mul(0.115)).add(own.oneMinus().mul(0.08));
  const lids = arc(x.abs().sub(0.41), dy, 0.18, mix(2.65, 0.65, work));
  const smile = arc(x, y.add(0.39), 0.21, mix(1.95, 0.45, work));
  return { surface: blush(ctx, 0.33), ink: stroke(lids.min(smile), 0.038, edge) };
}

function moonstone(ctx: FaceContext): Face {
  const { x, y, edge, own, work, surface, bands, fine, pearl, aqua, lilac } = ctx;
  const dx = x.abs().sub(0.405);
  const dy = y.add(work.mul(0.105)).add(bands.sub(0.5).mul(0.035));
  const hollow = eye(dx, dy, 0.145, 1.08, own.sub(work), work);
  const eyes = stroke(hollow, 0, edge.add(0.025));
  const cheek = vec2(x.abs().sub(0.62), y.add(0.27).mul(1.75)).length();
  const fleck = smoothstep(0.035, 0.24, cheek).oneMinus().mul(fine.mul(0.5).add(0.28)).mul(own);
  const stone = mix(surface, lilac, fleck);
  // A pale seam inside a deeper cut keeps the smile legible even across a pearl band.
  const cut = arc(x, y.add(0.375), 0.235, mix(1.9, 0.62, work));
  const seam = stroke(cut, 0.038, edge);
  const rim = stroke(cut, 0.083, edge).mul(seam.oneMinus());
  return {
    surface: mix(stone, mix(aqua, pearl, fine).mul(1.45), seam),
    ink: eyes.max(rim),
    pigment: lilac.mul(bands.mul(0.15).add(0.13)),
  };
}

function watcher({ x, y, edge, own, work, t, surface }: FaceContext): Face {
  const open = own.sub(work.mul(0.6)).mul(betweenBlinks(t));
  const dx = x.abs().sub(0.325);
  const dy = y.add(0.205).add(work.mul(0.085));
  const eyes = eye(dx, dy, 0.153, 0.88, open, work);
  const glint = vec2(dx.add(0.035), dy.add(0.06)).length();
  return { surface, ink: stroke(eyes, 0, edge), glint: stroke(glint, 0.053, edge).mul(open) };
}

/** Height of the world's pole above the northern horizon: the island's latitude (src/world/clock.ts LATITUDE_DEG). */
export const STEWARD_ALTITUDE_DEG = 18;
/** Angular radius of the body, in degrees (the ordinary moon's is about 0.6). */
export const STEWARD_RADIUS_DEG = 2.1;
/** The steward's own colour: moonstone, a pale aqua with lilac in it. Its twinkles are this colour. sRGB hex. */
export const STEWARD_COLOR = 0xb4f0ee;
/** Seconds the mote takes to drift from the moon to the horizon after a ruling lands. */
export const MOTE_SECONDS = 9;

/** Unit vector toward the steward, in world space (+X east, +Y up, -Z north). */
export function stewardDirection(out = new Vector3()): Vector3 {
  const a = (STEWARD_ALTITUDE_DEG * Math.PI) / 180;
  return out.set(0, Math.sin(a), -Math.cos(a));
}

/** The state the sky shows, smoothed by `StewardSky.update`. */
export interface StewardLook {
  /** 1 in office, 0 out of office. */
  inOffice: number;
  /** 1 while a ruling is being made, 0 at rest. */
  working: number;
}

export class StewardSky {
  /** Toward the body, and a right-and-up basis across it (world space). */
  readonly dir = uniform(new Vector3());
  readonly right = uniform(new Vector3());
  readonly up = uniform(new Vector3());
  /** The bands' pole and the sun, in the body's view basis (x right, y up, z toward the eye). */
  readonly bandAxis = uniform(new Vector3());
  readonly sunView = uniform(new Vector3());
  readonly sunWorld = uniform(new Vector3());
  /** tan of the angular radius. */
  readonly tanRadius = uniform(Math.tan((STEWARD_RADIUS_DEG * Math.PI) / 180));
  /** Its own light, 0 (out of office) to 1. */
  readonly ownLight = uniform(1);
  /** 0 at rest, 1 at work on a ruling. */
  readonly work = uniform(0);
  /** 0 by day, 1 at night. */
  readonly night = uniform(0);
  /** Radiance scale for the sky it sits in. */
  readonly gain = uniform(1);
  /** How much of the sky behind the disc it hides (by day, so its colour holds against blue). */
  readonly block = uniform(0);
  /** Seconds, for slow motion (the beads' turn, the sheen's drift). */
  readonly time = uniform(0);
  /** Seconds since a ruling landed, or a large number. */
  readonly sinceRuling = uniform(1000);

  /** The look now, eased toward the wanted one. */
  readonly look: StewardLook = { inOffice: 1, working: 0 };
  readonly wanted: StewardLook = { inOffice: 1, working: 0 };
  private readonly v = new Vector3();

  constructor() {
    const d = stewardDirection(this.dir.value);
    // Across the body: right is east as you face north, up is toward the zenith.
    this.right.value.set(1, 0, 0);
    this.up.value.crossVectors(this.right.value, d).negate().normalize();
    if (this.up.value.y < 0) this.up.value.negate();
    // The bands run a little aslant.
    this.bandAxis.value.set(0.38, 0.86, 0.34).normalize();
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
    // A still (or a snapped live update) has no motion step to ease through.
    l.inOffice += ((previewOffice ?? w.inOffice) - l.inOffice) * (previewOffice !== null && dt === 0 ? 1 : k);
    l.working += ((previewWork ?? w.working) - l.working) * (previewWork !== null && dt === 0 ? 1 : k);
    this.ownLight.value = l.inOffice;
    this.work.value = l.working * l.inOffice;
    this.block.value = (1 - night) * 0.6 * l.inOffice;
  }

  /** Seconds since a ruling landed (large when none has lately). */
  setSinceRuling(seconds: number): void {
    this.sinceRuling.value = seconds;
  }

  /** How far a ray from the eye along `d` (unit, world space) passes from the body's centre, in body radii. */
  offset(d: Vector3): number {
    const c = d.dot(this.dir.value);
    if (c <= 0) return Infinity;
    const x = d.dot(this.right.value) / c / this.tanRadius.value;
    const y = d.dot(this.up.value) / c / this.tanRadius.value;
    return Math.hypot(x, y);
  }

  /** True when the ray along `d` points at the steward (a little past its edge counts). */
  hit(d: Vector3): boolean {
    return this.offset(this.v.copy(d).normalize()) < 1.35;
  }

  /**
   * The steward's light for a sky direction, in scene radiance before `gain`:
   * rgb to add over the atmosphere, and in w how much of what lies behind it
   * it hides (all the stars; `block` of the day sky). `cheap` is the sea's
   * reflection: body and glow only.
   */
  shade(d: V3, cheap = false): Node<"vec4"> {
    return this.shadeFn(cheap)(d) as Node<"vec4">;
  }

  private fns = new Map<boolean, (d: V3) => unknown>();

  private shadeFn(cheap: boolean): (d: V3) => unknown {
    const have = this.fns.get(cheap);
    if (have) return have;
    let drawFace: ((ctx: FaceContext) => Face) | undefined;
    if (!cheap) {
      switch (stewardFace) {
        case 1: drawFace = islander; break;
        case 2: drawFace = dreamer; break;
        case 3: drawFace = moonstone; break;
        case 4: drawFace = watcher; break;
      }
    }
    const fn = Fn(([dIn]: [V3]) => {
      const c = max(dot(dIn, this.dir), 0.0001);
      // Coordinates across the body, in body radii (a flat projection; the body is small).
      const x = dot(dIn, this.right).div(c).div(this.tanRadius);
      const y = dot(dIn, this.up).div(c).div(this.tanRadius);
      const r2 = x.mul(x).add(y.mul(y));
      const r = sqrt(r2);
      const ahead = smoothstep(0.0, 0.2, dot(dIn, this.dir));
      const edge = float(cheap ? 0.08 : 0.035);
      const disc = smoothstep(float(1).add(edge), float(1).sub(edge), r).mul(ahead);
      const z = sqrt(max(float(1).sub(r2), 0));
      const n = vec3(x, y, z);
      const night = this.night;
      const own = this.ownLight;
      const work = this.work;
      const t = this.time;
      const away = float(1).sub(own);

      const glowCol = vec3(0.55, 0.95, 0.98);
      const lilac = vec3(0.62, 0.46, 1.0);
      const limb = float(1).sub(z);
      const breath = sin(t.mul(0.9)).mul(0.5).add(0.5);
      const pulse = work.mul(breath.mul(0.5).add(0.5));

      // Surface: soft bands of moonstone, warped by one slow noise, and a sheen that drifts.
      let surface: V3;
      let sheen: F = float(0);
      let pale: V3 = vec3(0.86, 0.88, 0.9);
      let catchlight: F | undefined;
      if (cheap) {
        surface = vec3(0.7, 0.86, 0.95);
      } else {
        const sd = vec3(sin(t.mul(0.05)).mul(0.55), cos(t.mul(0.037)).mul(0.35).add(0.15), 0.75).normalize();
        const sh = max(dot(n, sd), 0);
        sheen = pow(sh, 6) as F;
        const lat = dot(n, this.bandAxis);
        const warp = mx_noise_float(vec3(n.x.mul(2.2).add(t.mul(0.004)), n.y.mul(2.2), n.z.mul(2.2).add(3.1)));
        const bands = sin(lat.mul(9).add(warp.mul(2.6))).mul(0.5).add(0.5);
        const fine = sin(lat.mul(27).add(warp.mul(5))).mul(0.5).add(0.5);
        const pearl = vec3(0.66, 0.86, 0.98);
        const aqua = vec3(0.12, 0.8, 0.8);
        surface = mix(mix(pearl, lilac.mul(0.85), bands.mul(0.75)), aqua, fine.mul(bands).mul(0.55)) as V3;
        if (drawFace) {
          // Take the pixel footprint before branching; only shade features inside the disc.
          const feather = clamp(x.fwidth().mul(0.7), 0.005, 0.04).toVar();
          const painted = surface.toVar();
          const ink = float(0).toVar();
          const glint = float(0).toVar();
          If(r2.lessThan(1), () => {
            const wrap = limb.mul(0.4).add(1);
            const face = drawFace({
              x: n.x.mul(wrap), y: n.y.mul(wrap), edge: feather, own, work, t,
              surface: painted, bands, fine, pearl, aqua, lilac,
            });
            painted.assign(mix(face.surface, face.pigment ?? vec3(0.043, 0.021, 0.091), face.ink));
            ink.assign(face.ink);
            if (face.glint) glint.assign(face.glint.mul(face.ink));
          });
          surface = painted;
          sheen = sheen.mul(ink.oneMinus());
          pale = pale.mul(ink.mul(0.83).oneMinus());
          catchlight = glint;
        }
      }
      // Out of office the colour drains toward a pale grey, as a moon by day.
      const skin = mix(surface, pale, away.mul(0.7));

      // Sunlight: wrapped a little in office; out of office only a thin, sharp part is lit.
      const mu = dot(n, this.sunView);
      let sunlit = mix(smoothstep(0.35, 0.8, mu), smoothstep(-0.12, 0.55, mu), own);
      // The pole is side-lit. A little reflected skylight reveals sleeping lids in the unlit middle.
      if (drawFace) sunlit = max(sunlit, away.mul(mix(0.24, 0.08, night)));
      const lit = skin.mul(sunlit).mul(float(1).sub(night.mul(0.35))).mul(float(0.65).add(own.mul(0.35)));
      // Its own light fills the whole disc to about half, brighter toward the limb, more so while it works.
      const fill = mix(surface, glowCol, limb.mul(0.45)).mul(float(0.48).add(limb.mul(limb).mul(0.5))).mul(own).mul(float(1).add(pulse.mul(0.6)));
      const sheenLight = vec3(0.35, 0.8, 1.0).mul(sheen.mul(0.5).mul(own));
      // Its colours pushed a little apart, so the aqua and lilac survive a bright day sky.
      let raw = lit.add(fill).add(sheenLight);
      if (catchlight) raw = raw.add(vec3(0.92, 1, 1).mul(catchlight).mul(own).mul(sunlit.mul(0.45).add(0.8)));
      const luma = dot(raw, vec3(0.2126, 0.7152, 0.0722));
      const body = mix(vec3(luma), raw, own.mul(0.45).add(1)).max(0).mul(disc);

      // A soft halo while it is in office.
      const outside = max(r.sub(1), 0);
      const halo = glowCol.mul(exp(outside.mul(-5)).mul(0.14).add(exp(outside.mul(-1.4)).mul(0.03)))
        .mul(own).mul(night.mul(0.6).add(0.4)).mul(float(1).add(pulse)).mul(float(1).sub(disc));

      // At work on a ruling: a thin ring of beads close round the body, turning slowly.
      let beads: V3 = vec3(0);
      if (!cheap) {
        const around = atan(y, x);
        const bead = pow(cos(around.mul(14).sub(t.mul(0.5))).mul(0.5).add(0.5), 14);
        const thread = exp(r.sub(1.24).mul(r.sub(1.24)).mul(-700));
        const glint = exp(r.sub(1.24).mul(r.sub(1.24)).mul(-120)).mul(0.25);
        beads = mix(glowCol, lilac, breath.mul(0.35)).mul(thread.mul(bead.mul(2.4).add(0.25)).add(glint.mul(bead)))
          .mul(work).mul(float(1.6).sub(night.mul(0.7))) as V3;
      }

      // A ruling lands: one small ring goes out to two radii and fades in two seconds,
      // and one mote leaves the lower limb and drifts down toward the horizon.
      const s = this.sinceRuling;
      const front = float(1.05).add(s.mul(0.5));
      const fadeRing = clamp(float(1).sub(s.div(2)), 0, 1);
      const ring = exp(r.sub(front).mul(r.sub(front)).mul(-90)).mul(fadeRing.mul(fadeRing)).mul(0.9).mul(float(1).sub(night.mul(0.4)));
      let mote: F = float(0);
      if (!cheap) {
        const u = clamp(s.div(MOTE_SECONDS), 0, 1);
        const my = float(-0.95).sub(u.mul(7.5));
        const mx = sin(s.mul(0.8)).mul(0.35).mul(u);
        const dx = x.sub(mx);
        const dy = y.sub(my);
        const dm = dx.mul(dx).add(dy.mul(dy));
        const life = smoothstep(0, 0.4, s).mul(smoothstep(MOTE_SECONDS, MOTE_SECONDS - 2.5, s));
        mote = exp(dm.mul(-90)).mul(2.2).add(exp(dm.mul(-9)).mul(0.22)).mul(life) as F;
      }
      const landed = glowCol.mul(ring.add(mote)).mul(own.mul(0.8).add(0.2));

      const add = body.add(halo).add(beads).add(landed).mul(this.gain);
      // Turned so it never lights the sky below the horizon or behind the eye.
      return vec4(add.mul(ahead), disc);
    });
    const call = (d: V3) => fn(d);
    this.fns.set(cheap, call);
    return call;
  }
}
