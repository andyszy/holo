/**
 * Painted figures ("sprout", "rambler", "islet"): a person built from a few
 * rigid pieces, each one instanced mesh shared by everyone, painted in that
 * person's own colours and moved with a little life.
 *
 * Pieces: the torso, the head (face, hair and the thing on top), two legs,
 * two arms, and past FAR_METRES a single simple shape instead. A look may add
 * shins and forearms, hinged at the knee and elbow. That is five (or seven)
 * draw calls however many people there are. Every vertex is tagged with what
 * it is painted as (kit.ts); each instance carries the person's colours,
 * which head-top and hair to show, a cloth pattern, how far their eyes are
 * open and their fade, so nothing is drawn per person on the CPU but a few
 * matrices and numbers.
 *
 * Motion, all from the walker's sampled path (People.ts):
 *   - standing: breathing, a slow sway, a head that tilts and looks about,
 *     and a blink every few seconds;
 *   - walking and running: a bouncing step with a waddle, swinging arms and
 *     legs that lift as they come forward, a lean into a run;
 *   - in the air: arms up; landing: a squash that springs back;
 *   - swimming: head up, arms paddling, legs kicking.
 */
import { DynamicDrawUsage, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type Material, type Scene } from "three";
import {
  abs,
  atan,
  attribute,
  clamp,
  float,
  floor,
  fract,
  fwidth,
  instancedDynamicBufferAttribute,
  length,
  max,
  mix,
  mod,
  positionGeometry,
  positionLocal,
  sRGBTransferEOTF,
  select,
  sin,
  step,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { InstancedBufferAttribute, type Node } from "three/webgpu";

import { skyLitMaterial } from "@/world/objects/plaque";
import { nameHash } from "./palette";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** How a look moves. Angles in radians, lengths in metres. */
export interface Motion {
  /** Metres covered in one stride cycle (two steps) at a walk. */
  stride: number;
  legSwing: number;
  armSwing: number;
  /** Rise of the body on each step. */
  bounce: number;
  /** Side-to-side roll with each step. */
  waddle: number;
  /** How much the body squashes as each foot lands, fraction of height. */
  stepSquash: number;
  /** How far a foot lifts as the leg swings forward. */
  legLift: number;
  /** Arms out from the sides at rest. */
  armSplay: number;
  /** Extra arm raise in the air. */
  armsUp: number;
  /** Forward lean at a full run. */
  lean: number;
  /** Knee bend as a leg swings through (looks with shins). */
  kneeBend?: number;
  /** Elbow bend at rest and as an arm swings forward (looks with forearms). */
  elbowBend?: number;
  /** Hips turn with the legs and shoulders against them, this far at a walk. */
  twist?: number;
}

/** A person's colours (sRGB hex) and choices, all from their name. */
export interface Outfit {
  skin: number;
  main: number;
  second: number;
  accent: number;
  hair: number;
  shoe: number;
  accent2: number;
  pattern: number;
  /** Which thing on top (0..15), hair style (0..15), cloth pattern. */
  top: number;
  hairStyle: number;
  patternId: number;
  /** Size, about 1. */
  height: number;
  width: number;
  /** Which clothes (0..15), a small thing on a hat (0..3), and a third colour for it. */
  garment?: number;
  extra?: number;
  accent3?: number;
  /** Body build (0..63), for looks whose clothes follow the body; and where the arms and legs hang, if not the look's own. */
  build?: number;
  shoulderX?: number;
  hipX?: number;
}

export interface PuppetLook {
  name: string;
  /** Feet at 0, facing -z. */
  torso: BufferGeometry;
  /** Pivot at `neck`. */
  head: BufferGeometry;
  /** Pivot at the right hip; the left mirrors x. */
  leg: BufferGeometry;
  /** Pivot at the right shoulder. */
  arm: BufferGeometry;
  /** The whole figure, simple, for far away. */
  far: BufferGeometry;
  /** Lower legs and forearms, pivots at the knee and elbow: offsets from the hip and shoulder. */
  shin?: BufferGeometry;
  forearm?: BufferGeometry;
  knee?: [number, number, number];
  elbow?: [number, number, number];
  neck: [number, number, number];
  hip: [number, number, number];
  shoulder: [number, number, number];
  motion: Motion;
  nameHeight: number;
  /** How far a swimmer is lifted, so the head rides above the water. */
  swimLift: number;
  /** Middle height of patterned bands on the cloth. */
  bandY: number;
  /** Skin lit a little from within, so pale skin stays warm under a blue sky (0 none). */
  skinGlow?: number;
  /** Top of the tallest hair or hat at height 1, metres: where a name label can sit above. */
  nameTop?: number;
  dress(name: string): Outfit;
}

/** Past this a person is drawn as the far shape (with a little hysteresis). */
const FAR_METRES = 42;
const NEAR_METRES = 38;

/** Pack an sRGB hex colour into one float: 24 bits fit a float exactly. */
const pack = (hex: number) => hex & 0xffffff;

/** Per-person moving state, kept on the person. */
export class PuppetState {
  readonly outfit: Outfit;
  readonly packed: Float32Array;
  readonly seed: number;
  t = 0;
  blinkIn: number;
  blinkT = 1;
  doubleBlink = false;
  squash = 0;
  squashV = 0;
  air = 0;
  airTime = 0;
  lookYaw = 0;
  lookTarget = 0;
  lookIn = 2;
  far = false;
  private rng: number;

  constructor(look: PuppetLook, name: string) {
    this.outfit = look.dress(name);
    const o = this.outfit;
    this.seed = (nameHash(name) % 1000) / 1000;
    this.rng = nameHash(name + "#") || 1;
    this.packed = new Float32Array([
      pack(o.skin),
      pack(o.main),
      pack(o.second),
      pack(o.accent),
      pack(o.hair),
      pack(o.shoe),
      pack(o.accent2),
      o.top + o.hairStyle * 16 + o.patternId * 256 + (o.garment ?? 0) * 4096 + (o.extra ?? 0) * 65536 + (o.build ?? 0) * 262144,
      pack(o.pattern),
      pack(o.accent3 ?? 0),
    ]);
    this.blinkIn = 1 + this.rand() * 3;
    this.lookIn = 1 + this.rand() * 4;
  }

  /** 0..1, deterministic per person. */
  rand(): number {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return this.rng / 4294967296;
  }
}

/** One piece (torso, head, legs, arms or the far shape) for everyone. */
class Piece {
  readonly mesh: InstancedMesh;
  private readonly dyn: InstancedBufferAttribute;
  private readonly pal0: InstancedBufferAttribute;
  private readonly pal1: InstancedBufferAttribute;

  constructor(geometry: BufferGeometry, capacity: number, bandY: number, skinGlow = 0) {
    const make = () => {
      const a = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(DynamicDrawUsage);
      return a;
    };
    this.dyn = make();
    this.pal0 = make();
    this.pal1 = make();
    this.mesh = new InstancedMesh(geometry, puppetMaterial(this.dyn, this.pal0, this.pal1, bandY, skinGlow), capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
  }

  set(i: number, m: Matrix4, st: PuppetState, fade: number, eyeOpen: number): void {
    this.mesh.setMatrixAt(i, m);
    const k = st.packed;
    const d = this.dyn.array as Float32Array;
    d[i * 4] = fade;
    d[i * 4 + 1] = eyeOpen;
    d[i * 4 + 2] = k[8]!;
    d[i * 4 + 3] = k[9]!;
    const p0 = this.pal0.array as Float32Array;
    p0[i * 4] = k[0]!;
    p0[i * 4 + 1] = k[1]!;
    p0[i * 4 + 2] = k[2]!;
    p0[i * 4 + 3] = k[3]!;
    const p1 = this.pal1.array as Float32Array;
    p1[i * 4] = k[4]!;
    p1[i * 4 + 1] = k[5]!;
    p1[i * 4 + 2] = k[6]!;
    p1[i * 4 + 3] = k[7]!;
  }

  commit(count: number): void {
    this.mesh.count = count;
    if (count === 0) return;
    for (const a of [this.mesh.instanceMatrix, this.dyn, this.pal0, this.pal1]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    (this.mesh.material as Material).dispose();
  }
}

/** sRGB hex packed in a float, to linear colour. */
function unpack(f: F): V3 {
  const r = floor(f.div(65536));
  const g = mod(floor(f.div(256)), 256);
  const b = mod(f, 256);
  return sRGBTransferEOTF(vec3(r, g, b).div(255)) as unknown as V3;
}

/** 1 where a == k (both whole numbers as floats). */
const is = (a: F, k: number): F => step(abs(a.sub(k)), float(0.5)) as unknown as F;

/** Antialiased "inside" for a signed distance d (negative inside), in any units. */
function inside(d: F): F {
  const w = max(fwidth(d), float(1e-4));
  return clamp(float(0.5).sub(d.div(w)), 0, 1) as unknown as F;
}

/**
 * Cloth patterns, by id, on the torso (p in figure space, feet at 0):
 * 1 stripes, 2 dots, 3 zigzag band, 4 diamond band, 5 stripes at the hem,
 * 6 checks, 7 a big flower print. `band` is the middle height of the bands.
 */
function patternMask(id: F, p: V3, band: number): F {
  const u = atan(p.x, p.z.negate()).mul(0.24);
  const v = p.y;
  const stripes = inside(abs(fract(v.mul(11)).sub(0.5)).sub(0.22).mul(1 / 11));
  const row = floor(v.mul(13));
  const cu = fract(u.mul(13).add(mod(row, 2).mul(0.5))).sub(0.5);
  const cv = fract(v.mul(13)).sub(0.5);
  const dots = inside(length(vec2(cu, cv)).sub(0.24).mul(1 / 13));
  const inBand = (h: number) => inside(abs(v.sub(band)).sub(h));
  const tri = abs(fract(u.mul(9)).sub(0.5)).mul(2);
  const zig = inside(abs(v.sub(band).sub(tri.sub(0.5).mul(0.05))).sub(0.011)).mul(inBand(0.06));
  const frame = inside(abs(abs(v.sub(band)).sub(0.075)).sub(0.008));
  const du = abs(fract(u.mul(7)).sub(0.5)).mul(2);
  const dv = abs(v.sub(band)).div(0.065);
  const diamonds = inside(du.add(dv).sub(0.75).mul(0.05)).mul(inBand(0.07)).max(frame);
  const hem = inside(abs(fract(v.sub(band).mul(16)).sub(0.5)).sub(0.2).mul(1 / 16)).mul(inBand(0.09));
  const cx = step(0.5, fract(u.mul(8)));
  const cy = step(0.5, fract(v.mul(8)));
  const checks = abs(cx.sub(cy)).mul(0.6);
  // Flowers of five round petals with a hole at the heart, staggered row to row.
  const fr = floor(v.mul(6));
  const fu = fract(u.mul(5).add(mod(fr, 2).mul(0.5)).add(fr.mul(0.37))).sub(0.5);
  const fv = fract(v.mul(6)).sub(0.5);
  const fa = atan(fv, fu);
  const fd = length(vec2(fu, fv));
  const petal = float(0.3).add(sin(fa.mul(5).add(fr)).mul(0.11));
  const flower = inside(fd.sub(petal).mul(1 / 6)).mul(float(1).sub(inside(fd.sub(0.07).mul(1 / 6))));
  return stripes
    .mul(is(id, 1))
    .add(dots.mul(is(id, 2)))
    .add(zig.max(frame).mul(is(id, 3)))
    .add(diamonds.mul(is(id, 4)))
    .add(hem.mul(is(id, 5)))
    .add(checks.mul(is(id, 6)))
    .add(flower.mul(is(id, 7))) as unknown as F;
}

/** A woven look for straw and knit: strands over and under, fading out when small. */
function weave(p: V3): F {
  const a = sin(p.x.add(p.y.mul(0.7)).mul(170));
  const b = sin(p.z.sub(p.y.mul(0.7)).mul(170));
  const s = a.mul(b);
  const fade = clamp(float(1).sub(fwidth(p.x.mul(170)).mul(0.4)), 0, 1);
  return float(1).sub(s.abs().mul(0.18).mul(fade)).sub(step(0, s).mul(0.07).mul(fade)) as unknown as F;
}

/** The painted figure's material: lit by the world's sun and sky, faded by dithering so figures need no sorting. */
function puppetMaterial(dynA: InstancedBufferAttribute, pal0A: InstancedBufferAttribute, pal1A: InstancedBufferAttribute, bandY: number, skinGlow: number): Material {
  const m = skyLitMaterial("Person");
  const tag = attribute("tag", "vec4") as unknown as V4;
  const dyn = instancedDynamicBufferAttribute(dynA, "vec4") as unknown as V4;
  const pal0 = instancedDynamicBufferAttribute(pal0A, "vec4") as unknown as V4;
  const pal1 = instancedDynamicBufferAttribute(pal1A, "vec4") as unknown as V4;
  const slot = tag.x;

  // Which top, hair, clothes and hat trim to show: the others fold away to a point.
  const flags = pal1.w;
  const top = mod(flags, 16);
  const hair = mod(floor(flags.div(16)), 16);
  const pid = mod(floor(flags.div(256)), 16);
  const garment = mod(floor(flags.div(4096)), 16);
  const extra = mod(floor(flags.div(65536)), 4);
  const build = floor(flags.div(262144));
  // Clothes in two halves: garment = upper + 4 * lower, each also by build (kit.ts).
  const upper = mod(garment, 4);
  const lower = floor(garment.div(4));
  const vid = tag.y;
  const want = select(
    vid.lessThan(15.5),
    top,
    select(
      vid.lessThan(31.5),
      hair.add(16),
      select(
        vid.lessThan(47.5),
        garment.add(32),
        select(
          vid.lessThan(127.5),
          top.mul(4).add(extra).add(48),
          select(
            vid.lessThan(143.5),
            upper.mul(2).add(build).add(128),
            select(vid.lessThan(159.5), lower.mul(2).add(build).add(144), select(vid.lessThan(183.5), upper.add(176), lower.add(184))),
          ),
        ),
      ),
    ),
  );
  const show = select(vid.lessThan(-0.5), float(1), step(abs(vid.sub(want)), float(0.5)));
  // A blink swaps the open eyes for closed ones (tag.z 1 open, 2 closed).
  const shut = step(dyn.y, float(0.5));
  const eyeShow = select(tag.z.lessThan(0.5), float(1), select(tag.z.lessThan(1.5), shut.oneMinus(), shut));
  // positionLocal is already placed by the instance here; a hidden part folds to a point.
  m.positionNode = (positionLocal as unknown as V3).mul(show.mul(eyeShow));

  const skin = unpack(pal0.x as unknown as F);
  const colour = skin
    .mul(is(slot as unknown as F, 0))
    .add(unpack(pal0.y as unknown as F).mul(is(slot as unknown as F, 1)))
    .add(unpack(pal0.z as unknown as F).mul(is(slot as unknown as F, 2)))
    .add(unpack(pal0.w as unknown as F).mul(is(slot as unknown as F, 3).add(is(slot as unknown as F, 10))))
    .add(unpack(pal1.x as unknown as F).mul(is(slot as unknown as F, 4)))
    .add(unpack(pal1.y as unknown as F).mul(is(slot as unknown as F, 5)))
    .add(vec3(0.018, 0.012, 0.01).mul(is(slot as unknown as F, 6)))
    .add(vec3(1, 1, 1).mul(is(slot as unknown as F, 7)))
    .add(mix(skin, vec3(0.86, 0.25, 0.24), 0.5).mul(is(slot as unknown as F, 8)))
    .add(unpack(pal1.z as unknown as F).mul(is(slot as unknown as F, 9)))
    .add(unpack(float(0xffc93c)).mul(is(slot as unknown as F, 11)))
    .add(unpack(dyn.w as unknown as F).mul(is(slot as unknown as F, 12)))
    .add(mix(skin, vec3(0.86, 0.3, 0.28), 0.22).mul(is(slot as unknown as F, 13)));

  const base = varying(colour, "vPuppetBase") as unknown as V3;
  const slotV = varying(slot, "vPuppetSlot") as unknown as F;
  const pidV = varying(pid, "vPuppetPattern") as unknown as F;
  const patC = varying(unpack(dyn.z as unknown as F), "vPuppetPatternColour") as unknown as V3;
  const shade = varying(tag.w, "vPuppetShade") as unknown as F;
  const fade = varying(dyn.x, "vPuppetFade") as unknown as F;

  const p = varying(positionGeometry, "vPuppetLocal") as unknown as V3;
  const onCloth = is(slotV, 1);
  const pat = patternMask(pidV, p, bandY).mul(onCloth);
  const woven = mix(float(1), weave(p), is(slotV, 10));
  m.colorNode = mix(base, patC, clamp(pat, 0, 1)).mul(woven).mul(shade);
  const eye = is(slotV, 6);
  m.roughnessNode = mix(float(0.8), float(0.22), eye);
  m.metalnessNode = float(0);
  // The glint in each eye catches light even in shade.
  const glint = base.mul(is(slotV, 7)).mul(0.5);
  m.emissiveNode = skinGlow > 0 ? glint.add(base.mul(is(slotV, 0).add(is(slotV, 13))).mul(skinGlow)) : glint;
  m.alphaHash = true;
  m.opacityNode = fade;
  return m;
}

/** Everything one frame needs about a person, from People.ts. */
export interface FigureFrame {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Feet above the ground, metres. */
  air: number;
  /** Stride phase, radians. */
  phase: number;
  gait: number;
  running: number;
  swim: number;
  visible: number;
  /** Distance from the camera, metres. */
  far: number;
  dt: number;
  now: number;
}

export class PuppetDrawer {
  readonly nameHeight: number;
  readonly swimLift: number;
  readonly stride: number;
  private torso!: Piece;
  private head!: Piece;
  private legs!: Piece;
  private arms!: Piece;
  private shins: Piece | null = null;
  private forearms: Piece | null = null;
  private farPiece!: Piece;
  private capacity = 0;
  private n = 0;
  private nf = 0;
  private readonly root = new Matrix4();
  private readonly chest = new Matrix4();
  private readonly m = new Matrix4();
  private readonly r = new Matrix4();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();
  private readonly s = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  constructor(
    private readonly scene: Scene,
    readonly look: PuppetLook,
  ) {
    this.nameHeight = look.nameHeight;
    this.swimLift = look.swimLift;
    this.stride = look.motion.stride;
  }

  ensure(capacity: number): void {
    if (capacity <= this.capacity) return;
    this.disposePieces();
    this.capacity = capacity;
    const L = this.look;
    const piece = (g: BufferGeometry, n: number) => {
      const p = new Piece(g, n, L.bandY, L.skinGlow ?? 0);
      this.scene.add(p.mesh);
      return p;
    };
    this.torso = piece(L.torso, capacity);
    this.head = piece(L.head, capacity);
    this.legs = piece(L.leg, capacity * 2);
    this.arms = piece(L.arm, capacity * 2);
    this.farPiece = piece(L.far, capacity);
    this.shins = L.shin ? piece(L.shin, capacity * 2) : null;
    this.forearms = L.forearm ? piece(L.forearm, capacity * 2) : null;
  }

  state(name: string): PuppetState {
    return new PuppetState(this.look, name);
  }

  begin(): void {
    this.n = 0;
    this.nf = 0;
  }

  draw(st: PuppetState, f: FigureFrame): void {
    const L = this.look;
    const M = L.motion;
    const o = st.outfit;
    const dt = f.dt;
    st.t += dt;
    const t = st.t + st.seed * 17;

    // Blink every few seconds, now and then twice.
    st.blinkIn -= dt;
    if (st.blinkIn <= 0) {
      st.blinkT = 0;
      st.doubleBlink = !st.doubleBlink && st.rand() < 0.2;
      st.blinkIn = st.doubleBlink ? 0.28 : 1.8 + st.rand() * 3.6;
    }
    st.blinkT += dt;
    const bt = st.blinkT;
    const eyeOpen = bt < 0.13 ? 0 : 1;

    // Look about when standing; face ahead when moving.
    st.lookIn -= dt;
    if (st.lookIn <= 0) {
      st.lookIn = 1.6 + st.rand() * 3.5;
      st.lookTarget = st.rand() < 0.35 ? 0 : (st.rand() - 0.5) * 1.1;
    }
    const still = 1 - f.gait;
    st.lookYaw += (st.lookTarget * still - st.lookYaw) * Math.min(1, dt * 3);

    // Air and landing: a squash that springs back.
    const inAir = f.air > 0.08 && f.swim < 0.5;
    if (inAir) st.airTime += dt;
    if (!inAir && st.air > 0.5) st.squashV -= 1.6 + Math.min(1.4, st.airTime * 2);
    if (!inAir) st.airTime = 0;
    st.air += ((inAir ? 1 : 0) - st.air) * Math.min(1, dt * (inAir ? 12 : 20));
    st.squashV += (-190 * st.squash - 11 * st.squashV) * dt;
    st.squash += st.squashV * dt;
    st.squash = Math.max(-0.3, Math.min(0.25, st.squash));

    const gait = f.gait * (1 - f.swim) * (1 - st.air);
    const run = f.running;
    const s = Math.sin(f.phase);
    const c = Math.cos(f.phase);
    // A step: high as the legs pass, low as a foot lands.
    const stepUp = Math.abs(c);
    const bounce = M.bounce * (1 + run) * gait * stepUp;
    const stepSquash = -M.stepSquash * gait * (1 - stepUp) * (1 + run * 0.5);
    const breathe = 1 + 0.014 * Math.sin(t * 1.9) * (1 - gait);
    const swayRoll = 0.022 * Math.sin(t * 0.83) * still * (1 - f.swim);
    const roll = M.waddle * s * gait * (1 - 0.5 * run) + swayRoll;
    const lean = -M.lean * run * f.gait - 0.35 * f.swim;
    const stretch = 0.06 * st.air;
    const sq = st.squash + stepSquash + stretch;
    const swimBob = f.swim * 0.035 * Math.sin(f.now * 0.0021 + f.phase);

    // Root: feet on the ground, facing the heading.
    this.q.setFromAxisAngle(this.up, f.heading);
    this.v.set(f.x, f.y + bounce + swimBob + L.swimLift * f.swim, f.z);
    const w = o.width * (1 - sq * 0.5);
    this.s.set(w, o.height * (1 + sq), w);
    this.root.compose(this.v, this.q, this.s);
    if (roll !== 0) this.root.multiply(this.r.makeRotationZ(roll));
    if (lean !== 0) this.root.multiply(this.r.makeRotationX(lean));

    const fade = f.visible;
    if (st.far ? f.far < NEAR_METRES : f.far > FAR_METRES) st.far = !st.far;
    if (st.far) {
      this.farPiece.set(this.nf++, this.root, st, fade, 1);
      return;
    }
    const n = this.n++;

    // Shoulders turn against the stride, hips with it.
    const twist = (M.twist ?? 0) * gait * s;
    if (twist !== 0) this.chest.copy(this.root).multiply(this.r.makeRotationY(-twist));
    else this.chest.copy(this.root);
    const shoulderX = o.shoulderX ?? L.shoulder[0];
    const hipX = o.hipX ?? L.hip[0];

    // Torso breathes.
    this.m.copy(this.chest).multiply(this.r.makeScale(1, breathe, 1));
    this.torso.set(n, this.m, st, fade, 1);

    // Head: rides the breath, lags the bounce a touch, tilts and looks about.
    const nod = 0.06 * gait * Math.sin(2 * f.phase + 0.6) - 0.06 * run * f.gait + 0.32 * f.swim;
    const tilt = 0.09 * Math.sin(t * 0.47) * still * (1 - f.swim) - roll * 0.6;
    this.m.copy(this.chest).multiply(this.r.makeTranslation(L.neck[0], L.neck[1] * breathe - 0.012 * gait * stepUp, L.neck[2]));
    if (twist !== 0) this.m.multiply(this.r.makeRotationY(twist * 0.8));
    this.m.multiply(this.r.makeRotationY(st.lookYaw));
    this.m.multiply(this.r.makeRotationZ(tilt));
    this.m.multiply(this.r.makeRotationX(nod));
    this.head.set(n, this.m, st, fade, eyeOpen);

    // Legs and arms, in opposition.
    for (let lr = 0; lr < 2; lr++) {
      const sign = lr === 0 ? 1 : -1;
      const legPhase = s * sign;
      let legAngle = M.legSwing * (1 + 0.5 * run) * gait * legPhase;
      legAngle += f.swim * 0.35 * Math.sin(f.now * 0.009 + lr * Math.PI);
      legAngle += st.air * (lr === 0 ? 0.45 : -0.2);
      const lift = M.legLift * (1 + run) * gait * Math.max(0, c * sign);
      this.m.copy(this.root);
      if (twist !== 0) this.m.multiply(this.r.makeRotationY(twist * 0.5));
      this.m.multiply(this.r.makeTranslation(hipX * sign, L.hip[1] + lift, L.hip[2]));
      this.m.multiply(this.r.makeRotationX(legAngle));
      this.legs.set(n * 2 + lr, this.m, st, fade, 1);
      if (this.shins && L.knee) {
        // The knee folds as the leg swings through, tucks in the air, and gives on landing.
        let bend = (M.kneeBend ?? 0) * (1 + 0.6 * run) * gait * Math.max(0, c * sign) + 0.1 * gait;
        bend += st.air * (lr === 0 ? 0.9 : 0.5) + Math.max(0, -st.squash) * 1.6;
        bend += f.swim * (0.35 + 0.3 * Math.sin(f.now * 0.009 + lr * Math.PI + 1));
        this.m.multiply(this.r.makeTranslation(L.knee[0], L.knee[1], L.knee[2]));
        this.m.multiply(this.r.makeRotationX(-bend));
        this.shins.set(n * 2 + lr, this.m, st, fade, 1);
      }

      let armAngle = -M.armSwing * (1 + 0.8 * run) * gait * legPhase;
      armAngle += 0.04 * Math.sin(t * 1.3 + lr) * still;
      // Paddling: arms reach forward and pull round in turn.
      armAngle += f.swim * (1.1 + 0.7 * Math.sin(f.now * 0.006 + lr * Math.PI));
      const splay = M.armSplay + M.armsUp * st.air + 0.25 * run * f.gait + 0.15 * f.swim;
      this.m.copy(this.chest).multiply(this.r.makeTranslation(shoulderX * sign, L.shoulder[1] * breathe, L.shoulder[2]));
      this.m.multiply(this.r.makeRotationZ(splay * sign));
      this.m.multiply(this.r.makeRotationX(armAngle));
      this.arms.set(n * 2 + lr, this.m, st, fade, 1);
      if (this.forearms && L.elbow) {
        const forward = Math.max(0, armAngle) / Math.max(0.01, M.armSwing * (1 + 0.8 * run));
        let bend = (M.elbowBend ?? 0) * (0.45 + 0.6 * gait * Math.min(1, forward));
        bend += 0.9 * run * f.gait + 0.25 * st.air + f.swim * (0.4 + 0.3 * Math.sin(f.now * 0.006 + lr * Math.PI));
        this.m.multiply(this.r.makeTranslation(L.elbow[0], L.elbow[1], L.elbow[2]));
        this.m.multiply(this.r.makeRotationX(bend));
        this.forearms.set(n * 2 + lr, this.m, st, fade, 1);
      }
    }
  }

  end(): void {
    this.torso.commit(this.n);
    this.head.commit(this.n);
    this.legs.commit(this.n * 2);
    this.arms.commit(this.n * 2);
    this.shins?.commit(this.n * 2);
    this.forearms?.commit(this.n * 2);
    this.farPiece.commit(this.nf);
  }

  private disposePieces(): void {
    if (!this.capacity) return;
    for (const p of [this.torso, this.head, this.legs, this.arms, this.farPiece, this.shins, this.forearms]) p?.dispose();
    this.shins = null;
    this.forearms = null;
  }

  dispose(): void {
    this.disposePieces();
    const L = this.look;
    for (const g of [L.torso, L.head, L.leg, L.arm, L.far, L.shin, L.forearm]) g?.dispose();
  }
}
