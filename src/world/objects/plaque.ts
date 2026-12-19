/**
 * Plaques and painted boards: text on an object, drawn by the browser.
 *
 * "bronze" is a cast commemorative plaque, the kind screwed to a tree or a
 * bench: raised letters and a raised rim, polished bright by hands and
 * weather, on a darker patinated field with a little verdigris in the
 * recesses. The relief is a height map drawn from the text in a canvas,
 * turned into a normal map on the CPU, so it is crisp and costs one texture
 * fetch.
 *
 * "painted" is a weathered wooden board with cream paint and dark green-black
 * lettering, the paint worn through to the grain at the edges.
 *
 * The scene has no environment map, only a sun and a hemisphere light, and
 * three's hemisphere light feeds diffuse light only. A metal lit that way is
 * black wherever the sun does not glint. SkySpecularLighting reflects the
 * hemisphere's sky and ground light as a soft uniform environment, so polished
 * bronze reads as bright metal in shade too.
 */
import {
  type BufferGeometry,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  Mesh,
  NoColorSpace,
  PlaneGeometry,
  RGBAFormat,
  SRGBColorSpace,
  CanvasTexture,
  type Texture,
  UnsignedByteType,
} from "three";
import {
  float,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  normalMap,
  normalViewGeometry,
  positionGeometry,
  positionView,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node, PhysicalLightingModel } from "three/webgpu";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import type { PlaqueSpec } from "@/world/objects/types";
import { ensureFont, fontFamily, wrapBalanced } from "./text";

// ---------------------------------------------------------------------------
// Shared shading helpers (also used by site.ts)

type Accumulator = { addAssign(value: Node): unknown };

/**
 * Physical lighting plus a soft sky reflection: the hemisphere light's
 * irradiance, taken as a uniform environment of radiance E/pi, also feeds the
 * specular lobe. A white diffuse card and a mirror then come out equally
 * bright in shade, as they do outdoors under an overcast sky.
 */
export class SkySpecularLighting extends PhysicalLightingModel {
  override indirect(...args: Parameters<PhysicalLightingModel["indirect"]>) {
    const [builder] = args;
    const ctx = builder.context as unknown as { radiance: Accumulator; irradiance: Node<"vec3"> };
    ctx.radiance.addAssign(ctx.irradiance.mul(1 / Math.PI));
    super.indirect(...args);
  }
}

/** A standard node material that reflects the sky (see SkySpecularLighting). */
export function skyLitMaterial(name: string): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  m.name = name;
  m.setupLightingModel = () => new SkySpecularLighting();
  return m;
}

/** Surface-gradient bump in view space; `relief` is in metres. Same as island.ts. */
export function bumpNormal(relief: Node<"float">): Node<"vec3"> {
  const dx = positionView.dFdx();
  const dy = positionView.dFdy();
  const n = normalViewGeometry;
  const u = dy.cross(n);
  const v = n.cross(dx);
  const det = dx.dot(u);
  const grad = u.mul(relief.dFdx()).add(v.mul(relief.dFdy())).mul(det.sign());
  return n.mul(det.abs().max(1e-10)).sub(grad).normalize();
}

/**
 * Weathered softwood: long streaks along the grain, a few darker latewood
 * lines, a little greying. `p` is in metres; `along` is the grain direction
 * axis. Returns linear colour and relief (metres) for bumpNormal.
 */
export function woodGrain(
  p: Node<"vec3">,
  along: "x" | "y",
  tone: { light: [number, number, number]; dark: [number, number, number] } = {
    light: [0.4, 0.29, 0.18],
    dark: [0.2, 0.135, 0.075],
  },
): { color: Node<"vec3">; relief: Node<"float"> } {
  const stretch = along === "x" ? vec3(1.2, 55, 70) : vec3(55, 1.2, 70);
  const streak = mx_noise_float(p.mul(stretch));
  const fine = mx_noise_float(p.mul(stretch.mul(5)));
  const blotch = mx_fractal_noise_float(p.mul(2.7), 3, 2, 0.5, 1);
  const lines = streak.mul(7).add(fine.mul(1.2)).add(blotch.mul(2)).sin().mul(0.5).add(0.5);
  const late = smoothstep(0.78, 0.98, lines);
  const base = mix(vec3(...tone.light), vec3(...tone.dark), lines.mul(0.45).add(late.mul(0.4)));
  // Sun-greyed patches.
  const grey = smoothstep(0.1, 0.6, blotch).mul(0.35);
  const color = mix(base, vec3(0.3, 0.28, 0.25), grey).mul(fine.mul(0.08).add(1));
  const relief = late.mul(-0.00035).add(fine.mul(0.00012)).add(streak.mul(0.00018));
  return { color, relief };
}

/**
 * Paint on a weathered board. `map` holds the painted design (sRGB): ground
 * colour and lettering. The paint wears through to the wood near the edges
 * and in scattered flakes. `size` is the face size in metres, so wear and
 * grain keep their real scale on any board.
 */
export function paintedFaceMaterial(map: Texture, size: { w: number; h: number }): MeshStandardNodeMaterial {
  const m = skyLitMaterial("PaintedFace");
  const st = uv();
  const p = vec3(st.x.mul(size.w), st.y.mul(size.h), 0.37);
  const wood = woodGrain(p, "x");
  const paint = texture(map, st).rgb;

  // Wear: stronger toward the edges, ragged, with a few chips in the field.
  const edge = st.x.min(st.x.oneMinus()).mul(size.w).min(st.y.min(st.y.oneMinus()).mul(size.h));
  const edgeWear = smoothstep(0.035, 0.0, edge);
  const flakes = mx_fractal_noise_float(p.mul(vec3(14, 22, 1)), 4, 2, 0.55, 1);
  const chips = mx_noise_float(p.mul(vec3(60, 90, 1)));
  const wear = smoothstep(0.42, 0.5, flakes.mul(0.7).add(edgeWear.mul(0.75)).add(chips.mul(0.08)));

  // Paint over wood still shows the grain faintly; sun chalks it a little.
  const grainShow = wood.relief.mul(220).add(1).clamp(0.85, 1.05);
  const chalk = mx_fractal_noise_float(p.mul(3.1), 2, 2, 0.5, 1).mul(0.06).add(0.97);
  const painted = paint.mul(grainShow).mul(chalk);
  m.colorNode = mix(painted, wood.color, wear);
  m.roughnessNode = mix(float(0.7).add(chips.mul(0.05)), float(0.86), wear);
  m.metalnessNode = float(0);
  // Paint is a film about a tenth of a millimetre thick, so its torn edge catches light.
  m.normalNode = bumpNormal(wood.relief.add(wear.oneMinus().mul(0.00012)));
  return m;
}

/** Plain weathered wood for board edges, backs, posts and stakes. */
export function woodMaterial(name: string, along: "x" | "y" = "x"): MeshStandardNodeMaterial {
  const m = skyLitMaterial(name);
  const wood = woodGrain(positionGeometry, along);
  m.colorNode = wood.color;
  m.roughnessNode = float(0.84);
  m.metalnessNode = float(0);
  m.normalNode = bumpNormal(wood.relief);
  return m;
}

// ---------------------------------------------------------------------------
// Canvas layout

interface Layout {
  heading: string | null;
  body: string[];
}

/** "Holo · founded 12/14/2026 by Andy Szybalski" -> heading "HOLO", body paragraphs. */
function splitText(text: string, bronze: boolean): Layout {
  const parts = text.split(" · ").map((s) => s.trim()).filter((s) => s.length > 0);
  // A dedication reads best with its "by ..." on a line of its own.
  const byLine = (para: string) => para.split(bronze ? / (?=by @)/ : / (?=by )/);
  if (parts.length > 1) return { heading: parts[0]!.toUpperCase(), body: parts.slice(1).flatMap(byLine) };
  const lines = text.split("\n").map((s) => s.trim());
  if (lines.length > 1) return { heading: lines[0]!, body: [lines.slice(1).join("\n")] };
  return { heading: text.trim(), body: [] };
}

interface Placed {
  text: string;
  font: string;
  size: number;
  y: number; // baseline-centred y in px
  spacing: number; // letter spacing, px
}

function setSpacing(ctx: CanvasRenderingContext2D, px: number) {
  const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ("letterSpacing" in c) c.letterSpacing = `${px}px`;
}

/**
 * Place heading and body for a canvas `wPx` wide. Returns the lines (y from
 * the top of the text block) and the block height. `scale` shrinks
 * everything to fit a fixed height.
 */
function layoutText(
  ctx: CanvasRenderingContext2D,
  layout: Layout,
  wPx: number,
  innerW: number,
  scale: number,
  bronze: boolean,
): { lines: Placed[]; height: number } {
  const family = fontFamily();
  const lines: Placed[] = [];
  let y = 0;
  let headingSize = 0;
  if (layout.heading) {
    headingSize = wPx * (bronze && layout.body.length ? 0.125 : 0.16) * scale;
    const spacing = headingSize * 0.08;
    let font = `800 ${headingSize}px ${family}`;
    ctx.font = font;
    setSpacing(ctx, spacing);
    const headings = bronze && !layout.body.length ? wrapBalanced(ctx, layout.heading, innerW) : [layout.heading];
    const width = Math.max(...headings.map((line) => ctx.measureText(line).width));
    if (width > innerW) {
      headingSize *= innerW / width;
      font = `800 ${headingSize}px ${family}`;
    }
    for (const text of headings) {
      y += headingSize * 0.5;
      lines.push({ text, font, size: headingSize, y, spacing: headingSize * 0.08 });
      y += headingSize * 0.5;
    }
  }
  if (layout.body.length > 0) {
    // Large enough to read from 3 m; shrunk (to a floor) so each line fits unbroken.
    let bodySize = wPx * 0.092 * scale;
    const weight = bronze ? 800 : 600;
    if (bronze) setSpacing(ctx, 0);
    ctx.font = `${weight} ${bodySize}px ${family}`;
    const widest = Math.max(...layout.body.map((para) => ctx.measureText(para).width));
    if (widest > innerW * 0.92) bodySize = Math.max(wPx * 0.075 * scale, (bodySize * innerW * 0.92) / widest);
    const font = `${weight} ${bodySize}px ${family}`;
    ctx.font = font;
    setSpacing(ctx, bodySize * 0.02);
    if (layout.heading) y += headingSize * (bronze ? 0.4 : 0.5); // room for the rule
    const bodyLines = layout.body.flatMap((para) => wrapBalanced(ctx, para, innerW * 0.92));
    for (const text of bodyLines) {
      y += bodySize * 0.68;
      lines.push({ text, font, size: bodySize, y, spacing: bodySize * 0.02 });
      y += bodySize * 0.68;
    }
  }
  return { lines, height: y };
}

// ---------------------------------------------------------------------------
// Bronze relief

/** Running-sum box blur in place, rows then columns. */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += src[row + Math.min(w - 1, Math.max(0, i))]!;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * inv;
      acc += src[row + Math.min(w - 1, x + r + 1)]! - src[row + Math.max(0, x - r)]!;
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += tmp[Math.min(h - 1, Math.max(0, i)) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc * inv;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
    }
  }
  return out;
}

function dataTexture(data: Uint8Array, w: number, h: number): DataTexture {
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.colorSpace = NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const PX_PER_M = 1707; // ~1024 px across a 0.6 m plaque
const MAX_PX = 2048;
const BEVEL = 0.004;

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("plaque: no 2D canvas context");
  return { canvas, ctx };
}

/** Size the face, lay out the text, and return a draw function for the canvas. */
function planFace(spec: PlaqueSpec, style: "bronze" | "painted") {
  const faceW = Math.max(0.05, spec.width - 2 * BEVEL);
  const wPx = Math.min(MAX_PX, Math.max(256, Math.round(faceW * PX_PER_M)));
  const pxPerM = wPx / faceW;
  const bronze = style === "bronze";
  const layout = splitText(spec.text, bronze);
  const margin = wPx * (style === "bronze" ? 0.1 : 0.08);
  const innerW = wPx - 2 * margin;
  const measure = makeCanvas(8, 8).ctx;
  const fit = (scale: number) => layoutText(measure, layout, wPx, innerW, scale, bronze);
  let block = fit(1);
  let hPx: number;
  if (spec.height !== undefined) {
    hPx = Math.max(64, Math.round((spec.height - 2 * BEVEL) * pxPerM));
    if (bronze) hPx = Math.min(MAX_PX, hPx);
    const avail = hPx - 2 * (bronze ? Math.min(margin, hPx * 0.16) : margin);
    if (bronze && block.height > avail) {
      // Wrapping changes as type shrinks. Fit the final line count, not the initial one.
      let lo = 0, hi = 1;
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2;
        const candidate = fit(mid);
        if (candidate.height <= avail) lo = mid;
        else hi = mid;
      }
      block = fit(lo);
    } else if (block.height > avail) block = fit(avail / block.height);
  } else {
    hPx = Math.round(block.height + 2 * margin);
  }
  hPx = Math.min(MAX_PX, hPx);
  const top = (hPx - block.height) / 2;
  const faceH = hPx / pxPerM;
  return { wPx, hPx, faceW, faceH, margin, maxWidth: bronze ? innerW : undefined, lines: block.lines, top, hasHeading: layout.heading !== null && layout.body.length > 0 };
}

type Plan = ReturnType<typeof planFace>;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawText(ctx: CanvasRenderingContext2D, plan: Plan, fill: string) {
  ctx.fillStyle = fill;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const line of plan.lines) {
    ctx.font = line.font;
    setSpacing(ctx, line.spacing);
    // letterSpacing adds trailing space after the last glyph; recentre.
    ctx.fillText(line.text, plan.wPx / 2 + line.spacing / 2, plan.top + line.y, plan.maxWidth);
  }
  setSpacing(ctx, 0);
}

/** Red records all relief; green records only the unblurred lettering. */
function drawBronzeHeight(ctx: CanvasRenderingContext2D, plan: Plan) {
  const { wPx, hPx } = plan;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, wPx, hPx);
  // Outer raised border, with a thin bead inside it.
  const trim = Math.min(wPx, hPx * 2);
  const rimW = trim * 0.022;
  const inset = trim * 0.03;
  ctx.strokeStyle = "#f00";
  ctx.lineWidth = rimW;
  roundRect(ctx, inset, inset, wPx - 2 * inset, hPx - 2 * inset, wPx * 0.03);
  ctx.stroke();
  const bead = inset + rimW * 1.6;
  ctx.lineWidth = rimW * 0.28;
  roundRect(ctx, bead, bead, wPx - 2 * bead, hPx - 2 * bead, wPx * 0.018);
  ctx.stroke();
  drawText(ctx, plan, "#fff");
  ctx.fillStyle = "#f00";
  if (plan.hasHeading) {
    const heading = plan.lines[0]!;
    const y = plan.top + heading.y + heading.size * 0.5 + heading.size * 0.22;
    const half = wPx * 0.09;
    ctx.lineWidth = trim * 0.006;
    ctx.beginPath();
    ctx.moveTo(wPx / 2 - half, y);
    ctx.lineTo(wPx / 2 + half, y);
    ctx.stroke();
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(wPx / 2 + s * (half + wPx * 0.016), y, trim * 0.0065, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Normal map and mask (R: relief, G: recess where patina gathers, B: lettering). */
function bronzeMaps(ctx: CanvasRenderingContext2D, plan: Plan): { normal: DataTexture; mask: DataTexture } {
  const { wPx: w, hPx: h } = plan;
  const img = ctx.getImageData(0, 0, w, h).data;
  const raw = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) raw[i] = img[i * 4]! / 255;
  // A cast letter has a slightly rounded shoulder: two small box blurs.
  const r = Math.max(1, Math.round(w / 640));
  const height = boxBlur(boxBlur(raw, w, h, r), w, h, r);
  const wide = boxBlur(boxBlur(raw, w, h, Math.round(w / 90)), w, h, Math.round(w / 90));

  const reliefM = 0.0012; // letters stand 1.2 mm proud
  const pxM = plan.faceW / w;
  const k = reliefM / (2 * pxM);
  const normal = new Uint8Array(w * h * 4);
  const mask = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    // DataTexture row 0 is the bottom of the face (v = 0); canvas row 0 is the top.
    const row = (h - 1 - y) * w;
    const up = Math.max(0, y - 1) * w;
    const down = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const dhdu = (height[y * w + Math.min(w - 1, x + 1)]! - height[y * w + Math.max(0, x - 1)]!) * k;
      const dhdv = (height[up + x]! - height[down + x]!) * k; // v grows upward
      const len = Math.hypot(dhdu, dhdv, 1);
      const o = (row + x) * 4;
      normal[o] = Math.round((-dhdu / len * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round((-dhdv / len * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
      const hv = height[i]!;
      const recess = Math.min(1, Math.max(0, wide[i]! * 2.2)) * (1 - Math.min(1, hv * 2.5));
      mask[o] = Math.round(hv * 255);
      mask[o + 1] = Math.round(recess * 255);
      mask[o + 2] = img[i * 4 + 1]!;
      mask[o + 3] = 255;
    }
  }
  return { normal: dataTexture(normal, w, h), mask: dataTexture(mask, w, h) };
}

function bronzeFaceMaterial(normalTex: Texture, maskTex: Texture, size: { w: number; h: number }) {
  const m = skyLitMaterial("BronzeFace");
  const st = uv();
  const mask = texture(maskTex, st);
  const relief = mask.r;
  const recess = mask.g;
  const p = vec3(st.x.mul(size.w), st.y.mul(size.h), 0.13);
  const cloud = mx_fractal_noise_float(p.mul(9), 3, 2, 0.5, 1); // blotchy patina
  const grain = mx_noise_float(p.mul(vec3(420, 420, 1))); // sand-cast texture

  const letters = mask.b;
  const polished = smoothstep(0.62, 0.92, relief).max(letters);
  // Keep a warm minimum luminance on the strokes, even away from the sun.
  m.emissiveNode = vec3(0.85, 0.57, 0.25).mul(letters);
  const bright = vec3(0.78, 0.53, 0.27).mul(grain.mul(0.04).add(0.97));
  const brown = vec3(0.055, 0.032, 0.017).mul(cloud.mul(0.35).add(1));
  const verdigris = vec3(0.13, 0.2, 0.165);
  const green = recess.mul(cloud.mul(0.6).add(0.75)).add(cloud.mul(0.15)).saturate().mul(polished.oneMinus());
  const field = mix(brown, verdigris, green.mul(0.28));
  m.colorNode = mix(field, bright, polished);
  m.metalnessNode = mix(mix(float(0.35), float(0.05), green), float(1), polished);
  m.roughnessNode = mix(
    float(0.55).add(cloud.mul(0.08)).add(grain.mul(0.05)).add(green.mul(0.2)),
    float(0.3).add(grain.mul(0.025)),
    polished,
  );
  m.normalNode = normalMap(texture(normalTex, st), vec2(1, 1));
  return m;
}

/** The slab's edges and back: weathered cast bronze, brighter on the worn arrises. */
function bronzeBodyMaterial() {
  const m = skyLitMaterial("BronzeBody");
  const p = positionGeometry;
  const cloud = mx_fractal_noise_float(p.mul(9), 3, 2, 0.5, 1);
  m.colorNode = mix(vec3(0.16, 0.095, 0.05), vec3(0.4, 0.26, 0.13), cloud.mul(0.5).add(0.3).saturate());
  m.metalnessNode = float(0.85);
  m.roughnessNode = float(0.42).add(cloud.mul(0.08));
  return m;
}

// ---------------------------------------------------------------------------
// Painted design

function drawPainted(ctx: CanvasRenderingContext2D, plan: Plan) {
  const { wPx, hPx } = plan;
  ctx.fillStyle = "#e6dcc3"; // warm cream
  ctx.fillRect(0, 0, wPx, hPx);
  const ink = "#1d2a22"; // dark green-black
  ctx.strokeStyle = ink;
  ctx.lineWidth = wPx * 0.01;
  const inset = wPx * 0.035;
  roundRect(ctx, inset, inset, wPx - 2 * inset, hPx - 2 * inset, wPx * 0.02);
  ctx.stroke();
  drawText(ctx, plan, ink);
  if (plan.hasHeading) {
    const heading = plan.lines[0]!;
    const y = plan.top + heading.y + heading.size * 0.72;
    ctx.lineWidth = wPx * 0.006;
    ctx.beginPath();
    ctx.moveTo(wPx * 0.4, y);
    ctx.lineTo(wPx * 0.6, y);
    ctx.stroke();
  }
}

/** A canvas texture for painted designs: sRGB, mipmapped, anisotropic. */
export function paintTexture(canvas: HTMLCanvasElement): CanvasTexture {
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = LinearMipmapLinearFilter;
  return t;
}

// ---------------------------------------------------------------------------

/**
 * Build a plaque. The group's origin is the centre of the plaque's back face;
 * it faces +Z. Waits for the product font before drawing.
 */
export async function buildPlaque(spec: PlaqueSpec): Promise<Group> {
  const style = spec.style ?? "bronze";
  await Promise.all([ensureFont(800), ensureFont(600)]);
  const plan = planFace(spec, style);
  const width = plan.faceW + 2 * BEVEL;
  const height = plan.faceH + 2 * BEVEL;
  const thickness = style === "bronze" ? 0.016 : 0.024;

  const group = new Group();
  group.name = "Plaque";

  const slabGeometry: BufferGeometry = new RoundedBoxGeometry(width, height, thickness, 3, BEVEL);
  slabGeometry.translate(0, 0, thickness / 2);
  const faceGeometry = new PlaneGeometry(plan.faceW, plan.faceH);
  faceGeometry.translate(0, 0, thickness + 0.0002);

  const { canvas, ctx } = makeCanvas(plan.wPx, plan.hPx);
  let slabMaterial: Material;
  let faceMaterial: Material;
  if (style === "bronze") {
    drawBronzeHeight(ctx, plan);
    const { normal, mask } = bronzeMaps(ctx, plan);
    slabMaterial = bronzeBodyMaterial();
    faceMaterial = bronzeFaceMaterial(normal, mask, { w: plan.faceW, h: plan.faceH });
  } else {
    drawPainted(ctx, plan);
    slabMaterial = woodMaterial("PaintedBoardWood", "x");
    faceMaterial = paintedFaceMaterial(paintTexture(canvas), { w: plan.faceW, h: plan.faceH });
  }

  const slab = new Mesh(slabGeometry, slabMaterial);
  slab.name = "PlaqueSlab";
  const face = new Mesh(faceGeometry, faceMaterial);
  face.name = "PlaqueFace";
  for (const mesh of [slab, face]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (spec.position) group.position.set(...spec.position);
  if (spec.rotationY !== undefined) group.rotation.y = spec.rotationY;
  return group;
}

/** Dispose every geometry, material and texture under `g`. */
export function disposeGroup(g: Group): void {
  const textures = new Set<Texture>();
  g.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of materials) {
      for (const value of Object.values(mat)) {
        if ((value as Texture | null)?.isTexture) textures.add(value as Texture);
      }
      // Node materials keep their textures inside node graphs.
      collectNodeTextures(mat, textures);
      mat.dispose();
    }
  });
  for (const t of textures) t.dispose();
}

/** Walk a node material's node slots for texture nodes. */
function collectNodeTextures(mat: Material, out: Set<Texture>) {
  const seen = new Set<object>();
  const visit = (node: unknown, depth: number) => {
    if (!node || typeof node !== "object" || seen.has(node) || depth > 64) return;
    seen.add(node);
    const n = node as { isNode?: boolean; isTextureNode?: boolean; value?: unknown };
    if (n.isTextureNode && (n.value as Texture | undefined)?.isTexture) out.add(n.value as Texture);
    if (!n.isNode) return;
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) for (const c of child) visit(c, depth + 1);
      else visit(child, depth + 1);
    }
  };
  for (const [key, value] of Object.entries(mat)) {
    if (key.endsWith("Node")) visit(value, 0);
  }
}
