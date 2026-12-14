/**
 * A construction site marker: four wooden survey stakes with painted tops, a
 * sagging rope of faded bunting between them, and a small painted sign that
 * says what is being built, by whom, and how long it should take.
 *
 * Draw calls: stakes (instanced), rope, flags, sign wood, sign face. The rope
 * and flags sway in the vertex shader as a pure function of world time and
 * position (wind.ts). When the thing lands, land(t) tips the stakes outward
 * and sinks everything into the ground over about 1.2 s, all from `t`.
 */
import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  CanvasTexture,
  Curve,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  TubeGeometry,
  Vector3,
} from "three";
import {
  attribute,
  float,
  mix,
  modelWorldMatrix,
  mx_noise_float,
  positionGeometry,
  positionLocal,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import type { Site } from "@/world/objects/types";
import { disposeGroup, paintTexture, paintedFaceMaterial, skyLitMaterial, woodGrain, woodMaterial, bumpNormal } from "./plaque";
import { ensureFont, fontFamily, wrapLines } from "./text";
import { WIND_HEADING, flutterAt, gustAt } from "./wind";

const STAKE_H = 1.1; // above ground
const STAKE_HALF = 0.025; // 5 cm square
const STAKE_BURY = 0.3; // below ground, ending in a point
const ROPE_Y = 0.93; // tied just under the painted band
const ROPE_R = 0.006;
const FLAG_W = 0.2;
const FLAG_H = 0.24;
const FLAG_PITCH = 0.3;
const FLAG_ROWS = 4;
const POST_H = 1.3;
const POST_HALF = 0.035;
const POST_BURY = 0.4;
const BOARD_W = 0.6;
const BOARD_H = 0.4;
const BOARD_T = 0.022;
const BOARD_BEVEL = 0.004;
const LAND_SECONDS = 1.2;

/** Faded, sun-bleached bunting colours, linear. */
const FLAG_COLORS: [number, number, number][] = [
  [0.6, 0.12, 0.08], // coral red
  [0.7, 0.47, 0.09], // mustard
  [0.05, 0.3, 0.29], // teal
  [0.17, 0.33, 0.56], // sky blue
  [0.74, 0.67, 0.5], // cream
  [0.72, 0.25, 0.07], // orange
];

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeIn = (x: number) => x * x * x;

/** FNV-1a, for small deterministic variations per site. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
const unit = (h: number, k: number) => (Math.imul(h ^ (k * 0x9e3779b1), 0x85ebca6b) >>> 0) / 4294967296;

/** Normalised catenary dip: 0 at the ends, 1 in the middle. */
const COSH_K = Math.cosh(1.3);
const dip = (s: number) => (COSH_K - Math.cosh(1.3 * (2 * s - 1))) / (COSH_K - 1);

// ---------------------------------------------------------------------------
// Geometry

/** A 5 cm square stake with a sharpened foot and a lightly chamfered top. */
function stakeGeometry(): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const ys: number[] = [];
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const tri = (a: Vector3, b: Vector3, c: Vector3) => {
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
    for (const p of [a, b, c]) {
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      ys.push(p.y);
    }
  };
  const quad = (a: Vector3, b: Vector3, c: Vector3, d: Vector3) => {
    tri(a, b, c);
    tri(a, c, d);
  };
  const h = STAKE_HALF;
  const ring = (y: number, r: number) => [v(-r, y, r), v(r, y, r), v(r, y, -r), v(-r, y, -r)];
  const foot = v(0, -STAKE_BURY, 0);
  const low = ring(-STAKE_BURY + 0.14, h);
  const high = ring(STAKE_H - 0.008, h);
  const top = ring(STAKE_H, h - 0.007);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    tri(foot, low[j]!, low[i]!);
    quad(low[i]!, low[j]!, high[j]!, high[i]!);
    quad(high[i]!, high[j]!, top[j]!, top[i]!);
  }
  quad(top[0]!, top[1]!, top[2]!, top[3]!);
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute("stakeY", new BufferAttribute(new Float32Array(ys), 1));
  return g;
}

interface Span {
  a: Vector3; // rope ends, group space
  b: Vector3;
  sag: number;
  dir: [number, number]; // horizontal unit direction a -> b
}

const ropePoint = (span: Span, s: number, out = new Vector3()) =>
  out.lerpVectors(span.a, span.b, s).setY(span.a.y + (span.b.y - span.a.y) * s - span.sag * dip(s));

class RopeCurve extends Curve<Vector3> {
  constructor(private readonly span: Span) {
    super();
  }
  override getPoint(t: number, target = new Vector3()): Vector3 {
    return ropePoint(this.span, t, target);
  }
}

function ropeGeometry(spans: Span[]): BufferGeometry {
  const parts = spans.map((span) => {
    const segments = Math.max(16, Math.min(48, Math.round(span.a.distanceTo(span.b) * 8)));
    const g = new TubeGeometry(new RopeCurve(span), segments, ROPE_R, 6, false);
    const uvs = g.getAttribute("uv");
    const n = uvs.count;
    const sAttr = new Float32Array(n);
    const sag = new Float32Array(n);
    const dir = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const s = uvs.getX(i);
      sAttr[i] = s;
      sag[i] = span.sag * dip(s);
      dir[i * 2] = span.dir[0];
      dir[i * 2 + 1] = span.dir[1];
    }
    g.setAttribute("span", new BufferAttribute(sAttr, 1));
    g.setAttribute("sag", new BufferAttribute(sag, 1));
    g.setAttribute("spanDir", new BufferAttribute(dir, 2));
    return g;
  });
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error("site: rope merge failed");
  return merged;
}

/** Triangular pennants sewn along each span, each a small grid so it can flex. */
function flagGeometry(spans: Span[], seed: number): BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const span01: number[] = [];
  const sag: number[] = [];
  const dir: number[] = [];
  const hang: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const p = new Vector3();
  let colorIndex = Math.floor(unit(seed, 7) * FLAG_COLORS.length);
  for (const span of spans) {
    const length = span.a.distanceTo(span.b);
    const count = Math.min(48, Math.floor((length - 0.3) / FLAG_PITCH) + 1);
    if (count < 1) continue;
    const used = (count - 1) * FLAG_PITCH;
    const nx = -span.dir[1];
    const nz = span.dir[0];
    for (let f = 0; f < count; f++) {
      const centre = (length / 2 - used / 2 + f * FLAG_PITCH) / length;
      const half = FLAG_W / 2 / length;
      const s0 = centre - half;
      const s1 = centre + half;
      const c = FLAG_COLORS[colorIndex++ % FLAG_COLORS.length]!;
      // Each pennant is cut a little differently.
      const k = f * 31 + Math.round(span.dir[0] * 97);
      const shade = 0.92 + unit(seed, k) * 0.12;
      const depth = FLAG_H * (0.94 + unit(seed, k + 1) * 0.1);
      const rowStart: number[] = [];
      for (let r = 0; r <= FLAG_ROWS; r++) {
        rowStart.push(pos.length / 3);
        const v = r / FLAG_ROWS;
        for (let col_ = 0; col_ <= FLAG_ROWS - r; col_++) {
          const u = v / 2 + col_ / FLAG_ROWS;
          const s = s0 + (s1 - s0) * u;
          ropePoint(span, s, p);
          const d = v * depth;
          pos.push(p.x, p.y - ROPE_R - d, p.z);
          nor.push(nx, 0, nz);
          span01.push(s);
          sag.push(span.sag * dip(s));
          dir.push(span.dir[0], span.dir[1]);
          hang.push(d);
          col.push(c[0] * shade, c[1] * shade, c[2] * shade);
        }
      }
      for (let r = 0; r < FLAG_ROWS; r++) {
        const n = FLAG_ROWS - r + 1;
        const a0 = rowStart[r]!;
        const b0 = rowStart[r + 1]!;
        for (let c2 = 0; c2 < n - 1; c2++) index.push(a0 + c2, b0 + c2, a0 + c2 + 1);
        for (let c2 = 0; c2 < n - 2; c2++) index.push(a0 + c2 + 1, b0 + c2, b0 + c2 + 1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute("span", new BufferAttribute(new Float32Array(span01), 1));
  g.setAttribute("sag", new BufferAttribute(new Float32Array(sag), 1));
  g.setAttribute("spanDir", new BufferAttribute(new Float32Array(dir), 2));
  g.setAttribute("hang", new BufferAttribute(new Float32Array(hang), 1));
  g.setAttribute("flagColor", new BufferAttribute(new Float32Array(col), 3));
  g.setIndex(index);
  return g;
}

/** Post and board, one geometry. The board hangs on the post's +Z face. */
function signWoodGeometry(): BufferGeometry {
  const post = new BoxGeometry(POST_HALF * 2, POST_H + POST_BURY, POST_HALF * 2);
  post.translate(0, (POST_H - POST_BURY) / 2, 0);
  const board = new RoundedBoxGeometry(BOARD_W, BOARD_H, BOARD_T, 2, BOARD_BEVEL);
  board.translate(0, POST_H - 0.05 - BOARD_H / 2, POST_HALF + BOARD_T / 2);
  const merged = mergeGeometries([post.toNonIndexed(), board.toNonIndexed()]);
  post.dispose();
  board.dispose();
  if (!merged) throw new Error("site: sign merge failed");
  return merged;
}

// ---------------------------------------------------------------------------
// Materials

const floatUniform = (v: number) => uniform(v);
type FloatUniform = ReturnType<typeof floatUniform>;

interface Fall {
  out: FloatUniform; // how far the rope ends have moved outward, m
  drop: FloatUniform; // how far they have dropped, m
  slack: FloatUniform; // extra sag as the rope goes slack, m
}

/**
 * Where a rope point (or a flag's attachment) moves: swung downwind about the
 * chord between the stakes, like a pendulum, plus the fall when the site lands.
 * `half` is the half side of the stake square.
 */
function ropeOffset(fall: Fall, half: number) {
  const world = modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz as Node<"vec3">;
  const s = attribute<"float">("span", "float");
  const sag = attribute<"float">("sag", "float");
  const d = attribute<"vec2">("spanDir", "vec2");
  const normal = vec2(d.y.negate(), d.x);
  const across = normal.dot(vec2(WIND_HEADING[0], WIND_HEADING[1]));
  const gust = gustAt(world);
  const angle = across.mul(gust).mul(0.32).add(flutterAt(world, 0.3).mul(0.04));
  const swing = vec3(normal.x.mul(angle.sin()), angle.cos().oneMinus(), normal.y.mul(angle.sin())).mul(sag);
  // Corners move out along the diagonal; points between them in proportion.
  const radial = positionLocal.xz.div(half).mul(Math.SQRT1_2).mul(fall.out);
  const profile = s.mul(s.oneMinus()).mul(4);
  const landing = vec3(radial.x, fall.drop.add(fall.slack.mul(profile)).negate(), radial.y);
  return { offset: swing.add(landing), world, across, gust, normal };
}

function stakeMaterial() {
  const m = skyLitMaterial("SiteStake");
  const y = attribute<"float">("stakeY", "float");
  const wood = woodGrain(positionGeometry, "y", { light: [0.5, 0.36, 0.21], dark: [0.27, 0.17, 0.09] });
  // Survey paint: orange, white, orange over the top 12 cm, a little ragged where the brush stopped.
  const ragged = mx_noise_float(positionGeometry.mul(vec3(90, 4, 90))).mul(0.006);
  const band = smoothstep(0.977, 0.981, y.add(ragged));
  const white = smoothstep(1.018, 1.021, y).mul(smoothstep(1.061, 1.058, y));
  const chips = smoothstep(0.55, 0.62, mx_noise_float(positionGeometry.mul(vec3(70, 30, 70))));
  const paint = mix(vec3(0.78, 0.2, 0.03), vec3(0.8, 0.78, 0.72), white);
  const painted = band.mul(chips.oneMinus());
  // The buried foot is darker with damp soil.
  const soil = smoothstep(0.02, -0.12, y);
  const bare = wood.color.mul(soil.mul(0.55).oneMinus());
  m.colorNode = mix(bare, paint, painted);
  m.roughnessNode = mix(float(0.84).add(soil.mul(0.1)), float(0.55), painted);
  m.metalnessNode = float(0);
  m.normalNode = bumpNormal(wood.relief.add(painted.mul(0.0001)));
  return m;
}

function ropeMaterial(fall: Fall, half: number) {
  const m = skyLitMaterial("SiteRope");
  const { offset } = ropeOffset(fall, half);
  m.positionNode = positionLocal.add(offset);
  // Three-strand manila: a twist that winds along the rope.
  const metres = positionGeometry.xz.dot(attribute<"vec2">("spanDir", "vec2"));
  const st = attribute<"vec2">("uv", "vec2");
  const strands = metres.mul(250).add(st.y.mul(Math.PI * 2 * 3)).sin();
  const fibres = mx_noise_float(positionGeometry.mul(vec3(400, 400, 400)));
  m.colorNode = vec3(0.4, 0.3, 0.17).mul(strands.mul(0.16).add(0.88)).mul(fibres.mul(0.1).add(1));
  m.roughnessNode = float(0.92);
  m.metalnessNode = float(0);
  return m;
}

function flagMaterial(fall: Fall, half: number) {
  const m = skyLitMaterial("SiteBunting");
  m.side = DoubleSide;
  const rope = ropeOffset(fall, half);
  const hang = attribute<"float">("hang", "float");
  const v = hang.div(FLAG_H);
  // Pennants stream away from the wind and flap, more at the tip than at the hem.
  const flap = flutterAt(rope.world, 0.85).mul(v.mul(0.3).add(0.1));
  const phi = rope.across.mul(rope.gust).mul(0.7).add(flap);
  const lift = vec3(rope.normal.x.mul(phi.sin()), phi.cos().oneMinus(), rope.normal.y.mul(phi.sin())).mul(hang);
  m.positionNode = positionLocal.add(rope.offset).add(lift);
  const colour = attribute<"vec3">("flagColor", "vec3");
  // Plain-weave cotton, faded most at the tip where the sun works longest.
  const weave = mx_noise_float(positionGeometry.mul(vec3(900, 900, 900))).mul(0.05).add(1);
  m.colorNode = mix(colour, vec3(0.7, 0.66, 0.58), v.mul(0.12)).mul(weave);
  m.roughnessNode = float(0.88);
  m.metalnessNode = float(0);
  return m;
}

// ---------------------------------------------------------------------------
// Sign canvas

const SIGN_PX_W = 768;
const SIGN_PX_H = 512;
const INK = "#1d2a22";

function etaLine(site: Site, t: number): string {
  const remaining = site.startedAt + site.etaMinutes * 60 - t;
  if (remaining <= 0) return "any moment now";
  return `about ${Math.max(1, Math.ceil(remaining / 60))} min`;
}

function drawSign(ctx: CanvasRenderingContext2D, site: Site, eta: string) {
  const w = SIGN_PX_W;
  const h = SIGN_PX_H;
  const family = fontFamily();
  ctx.fillStyle = "#e6dcc3";
  ctx.fillRect(0, 0, w, h);
  // A strip of construction stripes across the top.
  const stripe = h * 0.085;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, stripe);
  ctx.clip();
  ctx.fillStyle = "#d1652c";
  ctx.fillRect(0, 0, w, stripe);
  ctx.fillStyle = "#ece3cc";
  for (let x = -stripe; x < w + stripe; x += stripe * 1.6) {
    ctx.beginPath();
    ctx.moveTo(x, stripe);
    ctx.lineTo(x + stripe * 0.8, stripe);
    ctx.lineTo(x + stripe * 1.8, 0);
    ctx.lineTo(x + stripe, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = INK;
  ctx.fillRect(0, stripe, w, h * 0.008);

  const innerW = w * 0.86;
  // Title: bold, at most two lines, shrunk to fit.
  let titleSize = 84;
  let titleLines: string[] = [];
  for (; titleSize >= 34; titleSize -= 4) {
    ctx.font = `800 ${titleSize}px ${family}`;
    titleLines = wrapLines(ctx, site.title, innerW);
    if (titleLines.length <= 2 && titleLines.every((l) => ctx.measureText(l).width <= innerW)) break;
  }
  if (titleLines.length > 2) titleLines = [titleLines[0]!, `${titleLines[1]!.replace(/\s+\S*$/, "")}…`];
  const bySize = Math.min(46, titleSize * 0.6);
  const etaSize = bySize * 0.92;
  const gap = bySize * 0.55;
  const block = titleLines.length * titleSize * 1.04 + gap + bySize * 1.25 + etaSize * 1.2;
  let y = stripe + (h - stripe - block) / 2;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = INK;
  ctx.font = `800 ${titleSize}px ${family}`;
  for (const line of titleLines) {
    ctx.fillText(line, w / 2, y + titleSize * 0.52);
    y += titleSize * 1.04;
  }
  y += gap;
  let byFont = `600 ${bySize}px ${family}`;
  ctx.font = byFont;
  const by = `by ${site.builderName}`;
  const byWidth = ctx.measureText(by).width;
  if (byWidth > innerW) {
    byFont = `600 ${(bySize * innerW) / byWidth}px ${family}`;
    ctx.font = byFont;
  }
  ctx.fillText(by, w / 2, y + bySize * 0.6);
  y += bySize * 1.25;
  ctx.font = `italic 500 ${etaSize}px ${family}`;
  ctx.fillStyle = "#6a3a1c";
  ctx.fillText(eta, w / 2, y + etaSize * 0.6);
}

// ---------------------------------------------------------------------------

export class SiteMarker {
  readonly group: Group;
  private readonly site: Site;
  private readonly stakes: InstancedMesh;
  private readonly sign: Group;
  private readonly corners: { x: number; y: number; z: number; yaw: number; dx: number; dz: number }[];
  private readonly signBase: Vector3;
  private readonly fall: Fall;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private drawn = "";
  private landAt: number | null = null;
  private done = false;
  private disposed = false;

  constructor(site: Site, ground: (x: number, z: number) => number) {
    this.site = site;
    const seed = hash(site.id);
    const [cx, , cz] = site.position;
    const half = Math.max(0.6, site.radius / Math.SQRT2);
    this.group = new Group();
    this.group.name = `Site:${site.id}`;
    this.group.position.set(cx, 0, cz);

    this.fall = { out: floatUniform(0), drop: floatUniform(0), slack: floatUniform(0) };

    // Stakes at the corners of the square inscribed in the plot, following the ground.
    const signs = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    this.corners = signs.map(([sx, sz], i) => {
      const x = sx * half;
      const z = sz * half;
      return { x, z, y: ground(cx + x, cz + z), yaw: (unit(seed, i) - 0.5) * 0.6, dx: sx * Math.SQRT1_2, dz: sz * Math.SQRT1_2 };
    });
    this.stakes = new InstancedMesh(stakeGeometry(), stakeMaterial(), 4);
    this.stakes.name = "SiteStakes";
    this.placeStakes(0, 0, 0);

    // Rope, slung from stake to stake round the square.
    const spans: Span[] = this.corners.map((c, i) => {
      const n = this.corners[(i + 1) % 4]!;
      const a = new Vector3(c.x, c.y + ROPE_Y, c.z);
      const b = new Vector3(n.x, n.y + ROPE_Y, n.z);
      const length = a.distanceTo(b);
      const dx = (b.x - a.x) / length;
      const dz = (b.z - a.z) / length;
      return { a, b, sag: Math.min(0.32, Math.max(0.05, length * 0.035)), dir: [dx, dz] };
    });
    const rope = new Mesh(ropeGeometry(spans), ropeMaterial(this.fall, half));
    rope.name = "SiteRope";
    const flags = new Mesh(flagGeometry(spans, seed), flagMaterial(this.fall, half));
    flags.name = "SiteBunting";
    // The vertex shader moves them about; keep them from being culled early.
    for (const mesh of [rope, flags]) {
      mesh.geometry.computeBoundingSphere();
      const sphere = mesh.geometry.boundingSphere;
      if (sphere) sphere.radius += 1.6;
    }

    // The sign, just outside the front rope, facing +Z.
    const signZ = half + 0.35;
    this.signBase = new Vector3(0, ground(cx, cz + signZ), signZ);
    this.sign = new Group();
    this.sign.name = "SiteSign";
    this.sign.position.copy(this.signBase);
    this.sign.rotation.y = (unit(seed, 11) - 0.5) * 0.08;
    const wood = new Mesh(signWoodGeometry(), woodMaterial("SiteSignWood", "y"));
    const canvas = document.createElement("canvas");
    canvas.width = SIGN_PX_W;
    canvas.height = SIGN_PX_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("site: no 2D canvas context");
    this.ctx = ctx;
    this.texture = paintTexture(canvas);
    const faceW = BOARD_W - 2 * BOARD_BEVEL;
    const faceH = BOARD_H - 2 * BOARD_BEVEL;
    const faceGeometry = new PlaneGeometry(faceW, faceH);
    faceGeometry.translate(0, POST_H - 0.05 - BOARD_H / 2, POST_HALF + BOARD_T + 0.0002);
    const face = new Mesh(faceGeometry, paintedFaceMaterial(this.texture, { w: faceW, h: faceH }));
    face.name = "SiteSignFace";
    this.sign.add(wood, face);

    for (const mesh of [this.stakes, rope, flags, wood, face]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    this.group.add(this.stakes, rope, flags, this.sign);
    this.redraw(site.startedAt);

    // Redraw once the product font is in, in case the first draw used the fallback.
    void Promise.all([ensureFont(800), ensureFont(600), ensureFont(500)]).then(() => {
      if (!this.disposed) this.drawn = "";
    });
  }

  /** True once the fall-away after land() is over and the marker is hidden. */
  get finished(): boolean {
    return this.done;
  }

  /** Call every frame with world time (seconds). */
  update(t: number): void {
    if (this.disposed || this.done) return;
    if (this.landAt === null) {
      this.redraw(t);
      return;
    }
    const p = clamp01((t - this.landAt) / LAND_SECONDS);
    // A small hop as the ground lets go, then the stakes tip outward and sink.
    const hop = Math.sin(Math.PI * clamp01(p / 0.18)) * 0.03;
    const tip = easeInOut(clamp01(p / 0.8)) * 1.05;
    const sink = easeIn(p) * (STAKE_H + 0.15);
    this.placeStakes(tip, sink, hop);
    this.fall.out.value = ROPE_Y * Math.sin(tip);
    this.fall.drop.value = ROPE_Y * (1 - Math.cos(tip)) + sink - hop;
    this.fall.slack.value = easeInOut(p) * 0.25;
    // The sign leans back into the site and goes down after the stakes.
    const lean = easeInOut(clamp01((p - 0.08) / 0.85)) * 0.6;
    this.sign.rotation.x = -lean;
    this.sign.position.set(this.signBase.x, this.signBase.y + hop - easeIn(p) * (POST_H + 0.25), this.signBase.z);
    if (p >= 1) {
      this.group.visible = false;
      this.done = true;
    }
  }

  /** The thing has landed: fall away from world time `t`. */
  land(t: number): void {
    if (this.landAt === null) this.landAt = t;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    disposeGroup(this.group);
    this.texture.dispose();
  }

  private redraw(t: number) {
    const eta = etaLine(this.site, t);
    if (eta === this.drawn) return;
    this.drawn = eta;
    drawSign(this.ctx, this.site, eta);
    this.texture.needsUpdate = true;
  }

  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly qYaw = new Quaternion();
  private readonly axis = new Vector3();
  private readonly at = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private static readonly UP = new Vector3(0, 1, 0);

  /** Stakes tipped outward by `tip` radians about their base, sunk by `sink`, lifted by `hop`. */
  private placeStakes(tip: number, sink: number, hop: number) {
    this.corners.forEach((c, i) => {
      this.qYaw.setFromAxisAngle(SiteMarker.UP, c.yaw);
      // Tip about up x radial, so the top moves outward.
      this.axis.set(c.dz, 0, -c.dx);
      this.q.setFromAxisAngle(this.axis, tip).multiply(this.qYaw);
      this.at.set(c.x, c.y - sink + hop, c.z);
      this.m.compose(this.at, this.q, this.one);
      this.stakes.setMatrixAt(i, this.m);
    });
    this.stakes.instanceMatrix.needsUpdate = true;
    this.stakes.computeBoundingSphere();
  }
}
