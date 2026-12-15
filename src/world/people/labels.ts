/**
 * Names above heads, drawn in the scene: one instanced sprite (one draw call)
 * over a canvas atlas that holds each name once, in the product font. A name
 * is drawn into the atlas when its person first appears, never per frame.
 * Each frame the people layer hands over where each name goes and how sure it
 * is; this file sizes them, fades them with distance, and fades out a name
 * that would cover a nearer one, so a crowd never becomes a wall of text.
 *
 * Text is white with a soft dark halo, as the owner wrote it (handles are
 * lowercase). It is unlit, so it reads by day and by night, and it is dimmed a
 * little at night so it never glows.
 */
import { CanvasTexture, SRGBColorSpace, Sprite, Vector3, type PerspectiveCamera, type Scene } from "three";
import { float, instancedDynamicBufferAttribute, texture, uniform, uv, vec2, vec4 } from "three/tsl";
import { InstancedBufferAttribute, SpriteNodeMaterial } from "three/webgpu";

import type { CaptionLayout } from "@/world/captionLayout";
import { ensureFont, fontFamily } from "@/world/objects/text";

/** Names this far away (metres) and nearer are fully shown; they fade out by FADE_END. */
export const LABEL_FULL = 22;
export const LABEL_FADE_END = 32;

const SLOT_W = 512;
const SLOT_H = 72;
const COLS = 2;
const ROWS = 14;
export const LABEL_SLOTS = COLS * ROWS;
const FONT_PX = 40;

/** Height of the name's box in metres at `distance`, so it stays about the same size on screen, within bounds. */
export function labelHeight(distance: number): number {
  return Math.min(0.8, Math.max(0.12, distance * 0.026));
}

/** How visible a name is by distance alone. */
export function distanceFade(distance: number): number {
  if (distance <= LABEL_FULL) return 1;
  if (distance >= LABEL_FADE_END) return 0;
  const t = (distance - LABEL_FULL) / (LABEL_FADE_END - LABEL_FULL);
  return 1 - t * t * (3 - 2 * t);
}

/**
 * Which names may show. `order` lists label indices nearest first; each has a
 * screen box centred at (x, y) with half-size (hw, hh), in any consistent
 * units. A box that overlaps a box already shown is hidden. `visible[i]` gets
 * 1 or 0. Labels with `candidate[i]` 0 take no room. No allocation.
 */
export function declutter(
  count: number,
  order: Int32Array,
  candidate: Float32Array,
  x: Float32Array,
  y: Float32Array,
  hw: Float32Array,
  hh: Float32Array,
  visible: Float32Array,
  shown: Int32Array,
): void {
  let n = 0;
  for (let k = 0; k < count; k++) {
    const i = order[k]!;
    visible[i] = 0;
    if (candidate[i]! <= 0) continue;
    let clear = true;
    for (let m = 0; m < n; m++) {
      const j = shown[m]!;
      if (Math.abs(x[i]! - x[j]!) < hw[i]! + hw[j]! && Math.abs(y[i]! - y[j]!) < hh[i]! + hh[j]!) {
        clear = false;
        break;
      }
    }
    if (clear) {
      visible[i] = 1;
      shown[n++] = i;
    }
  }
}

interface Slot {
  name: string;
  /** Text width as a fraction of the slot's width. */
  fill: number;
  lastUsed: number;
}

export class NameLabels {
  readonly sprite: Sprite;
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  private readonly atlas: CanvasTexture;
  private readonly material: SpriteNodeMaterial;
  private readonly offsets: InstancedBufferAttribute;
  private readonly scales: InstancedBufferAttribute;
  private readonly rects: InstancedBufferAttribute;
  private readonly alphas: InstancedBufferAttribute;
  private readonly slots: (Slot | null)[] = Array.from({ length: LABEL_SLOTS }, () => null);
  private readonly brightness = uniform(1);
  private clock = 0;
  // Per-frame scratch, sized for every slot.
  private readonly order = new Int32Array(LABEL_SLOTS);
  private readonly dist = new Float32Array(LABEL_SLOTS);
  private readonly sx = new Float32Array(LABEL_SLOTS);
  private readonly sy = new Float32Array(LABEL_SLOTS);
  private readonly hw = new Float32Array(LABEL_SLOTS);
  private readonly hh = new Float32Array(LABEL_SLOTS);
  private readonly want = new Float32Array(LABEL_SLOTS);
  private readonly vis = new Float32Array(LABEL_SLOTS);
  private readonly shownScratch = new Int32Array(LABEL_SLOTS);
  /** Smoothed declutter visibility per slot. */
  private readonly shown = new Float32Array(LABEL_SLOTS);
  private readonly slotOf = new Int32Array(LABEL_SLOTS);
  private readonly px = new Float32Array(LABEL_SLOTS);
  private readonly py = new Float32Array(LABEL_SLOTS);
  private readonly pz = new Float32Array(LABEL_SLOTS);
  private readonly pa = new Float32Array(LABEL_SLOTS);
  private pending = 0;
  private readonly v = new Vector3();

  /** `captions`: the shared pass that keeps every caption over the world apart; a shown name takes part and is lifted by it. */
  constructor(scene: Scene, layer: number, private readonly captions?: CaptionLayout) {
    const w = SLOT_W * COLS;
    const h = SLOT_H * ROWS;
    this.canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
    const ctx = this.canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error("names: no 2D canvas");
    this.ctx = ctx;
    this.atlas = new CanvasTexture(this.canvas as HTMLCanvasElement);
    this.atlas.colorSpace = SRGBColorSpace;
    this.atlas.generateMipmaps = true;

    this.offsets = new InstancedBufferAttribute(new Float32Array(LABEL_SLOTS * 3), 3);
    this.scales = new InstancedBufferAttribute(new Float32Array(LABEL_SLOTS * 2), 2);
    this.rects = new InstancedBufferAttribute(new Float32Array(LABEL_SLOTS * 4), 4);
    this.alphas = new InstancedBufferAttribute(new Float32Array(LABEL_SLOTS), 1);
    for (const a of [this.offsets, this.scales, this.rects, this.alphas]) a.setUsage(35048); // DynamicDrawUsage

    const m = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    m.positionNode = instancedDynamicBufferAttribute(this.offsets);
    m.scaleNode = instancedDynamicBufferAttribute(this.scales);
    const rect = instancedDynamicBufferAttribute<"vec4">(this.rects, "vec4");
    const st = vec2(rect.x, rect.y).add(uv().mul(vec2(rect.z, rect.w)));
    const texel = texture(this.atlas, st);
    const alpha = instancedDynamicBufferAttribute<"float">(this.alphas, "float");
    m.colorNode = vec4(texel.rgb.mul(this.brightness), float(1));
    m.opacityNode = texel.a.mul(alpha);
    m.alphaTest = 0.01;
    m.toneMapped = false;
    m.fog = false;
    this.material = m;

    this.sprite = new Sprite(m);
    this.sprite.center.set(0.5, 0);
    this.sprite.count = 0;
    this.sprite.frustumCulled = false;
    this.sprite.renderOrder = 10;
    this.sprite.layers.set(layer);
    scene.add(this.sprite);
    void ensureFont(600).then(() => {
      // Names drawn before the font arrived are drawn again in it.
      for (let i = 0; i < LABEL_SLOTS; i++) {
        const s = this.slots[i];
        if (s) this.draw(i, s.name);
      }
    });
  }

  /** Night dims the names a little: 0 night, 1 day. */
  setDaylight(daylight: number): void {
    this.brightness.value = 0.78 + 0.2 * daylight;
  }

  /** Begin a frame's names. */
  begin(): void {
    this.pending = 0;
    this.clock++;
  }

  /** Put `name` at (x, y, z) (the bottom middle of the name) at visibility `alpha` (0 to 1). */
  add(name: string, x: number, y: number, z: number, alpha: number): void {
    if (this.pending >= LABEL_SLOTS || alpha <= 0.002) return;
    const slot = this.slotFor(name);
    if (slot < 0) return;
    const i = this.pending++;
    this.slotOf[i] = slot;
    this.px[i] = x;
    this.py[i] = y;
    this.pz[i] = z;
    this.pa[i] = alpha;
  }

  /** Size, declutter and upload this frame's names. `dt` in seconds. */
  end(camera: PerspectiveCamera, viewHeightPx: number, dt: number): void {
    const n = this.pending;
    const cam = camera.position;
    const pxPerMetreAt1 = viewHeightPx / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(this.px[i]! - cam.x, this.py[i]! - cam.y, this.pz[i]! - cam.z);
      this.dist[i] = d;
      const h = labelHeight(d);
      const fill = this.slots[this.slotOf[i]!]!.fill;
      const w = h * (SLOT_W / SLOT_H) * fill;
      // Screen box in pixels, from the projected centre and the size at that distance.
      this.v.set(this.px[i]!, this.py[i]! + h * 0.5, this.pz[i]!).project(camera);
      const behind = this.v.z > 1 || this.v.z < -1;
      const scale = pxPerMetreAt1 / Math.max(d, 0.1);
      this.sx[i] = this.v.x * 0.5 * viewHeightPx * camera.aspect;
      this.sy[i] = this.v.y * 0.5 * viewHeightPx;
      this.hw[i] = w * 0.5 * scale * 0.9;
      this.hh[i] = h * 0.5 * scale * 0.62;
      this.want[i] = behind ? 0 : this.pa[i]! * distanceFade(d);
      // Nearest first (insertion sort: a few dozen at most).
      let k = i;
      while (k > 0 && this.dist[this.order[k - 1]!]! > d) {
        this.order[k] = this.order[k - 1]!;
        k--;
      }
      this.order[k] = i;
    }
    declutter(n, this.order, this.want, this.sx, this.sy, this.hw, this.hh, this.vis, this.shownScratch);
    const rate = Math.min(1, dt * 7);
    const off = this.offsets.array as Float32Array;
    const sc = this.scales.array as Float32Array;
    const re = this.rects.array as Float32Array;
    const al = this.alphas.array as Float32Array;
    const halfW = viewHeightPx * camera.aspect * 0.5;
    const halfH = viewHeightPx * 0.5;
    for (let i = 0; i < n; i++) {
      const slot = this.slotOf[i]!;
      // A shown name takes part in the shared caption layout, and is drawn as high as it lifts it.
      let liftMetres = 0;
      if (this.captions && this.vis[i]! > 0 && this.want[i]! > 0.05) {
        const name = this.slots[slot]!.name;
        const id = `name:${name}`;
        this.captions.put({ id, x: halfW + this.sx[i]!, bottom: halfH - this.sy[i]! + this.hh[i]!, w: this.hw[i]! * 2, h: this.hh[i]! * 2, depth: this.dist[i]! });
        liftMetres = (this.captions.lift(id) * Math.max(this.dist[i]!, 0.1)) / pxPerMetreAt1;
      }
      // Smooth by slot (a name keeps its slot while it is shown), so fades survive reordering.
      this.shown[slot] = this.shown[slot]! + (this.vis[i]! - this.shown[slot]!) * rate;
      const h = labelHeight(this.dist[i]!);
      const s = this.slots[slot]!;
      off[i * 3] = this.px[i]!;
      off[i * 3 + 1] = this.py[i]! + liftMetres;
      off[i * 3 + 2] = this.pz[i]!;
      sc[i * 2] = h * (SLOT_W / SLOT_H) * s.fill;
      sc[i * 2 + 1] = h;
      const col = slot % COLS;
      const row = Math.floor(slot / COLS);
      // The canvas is uploaded flipped: v runs up from the canvas's bottom row.
      re[i * 4] = (col * SLOT_W + (SLOT_W * (1 - s.fill)) / 2) / (SLOT_W * COLS);
      re[i * 4 + 1] = 1 - ((row + 1) * SLOT_H) / (SLOT_H * ROWS);
      re[i * 4 + 2] = (SLOT_W * s.fill) / (SLOT_W * COLS);
      re[i * 4 + 3] = SLOT_H / (SLOT_H * ROWS);
      al[i] = this.want[i]! * this.shown[slot]!;
    }
    this.sprite.count = n;
    if (n > 0) {
      for (const a of [this.offsets, this.scales, this.rects, this.alphas]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
    }
  }

  private slotFor(name: string): number {
    let free = -1;
    let oldest = -1;
    for (let i = 0; i < LABEL_SLOTS; i++) {
      const s = this.slots[i];
      if (s && s.name === name) {
        s.lastUsed = this.clock;
        return i;
      }
      if (!s && free < 0) free = i;
      if (s && s.lastUsed < this.clock - 1 && (oldest < 0 || s.lastUsed < this.slots[oldest]!.lastUsed)) oldest = i;
    }
    const i = free >= 0 ? free : oldest;
    if (i < 0) return -1;
    this.shown[i] = 0;
    this.draw(i, name);
    return i;
  }

  private draw(i: number, name: string): void {
    const ctx = this.ctx;
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const x0 = col * SLOT_W;
    const y0 = row * SLOT_H;
    ctx.clearRect(x0, y0, SLOT_W, SLOT_H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, SLOT_W, SLOT_H);
    ctx.clip();
    ctx.font = `600 ${FONT_PX}px ${fontFamily()}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const pad = 14;
    const width = Math.min(SLOT_W - pad * 2, ctx.measureText(name).width);
    // A soft dark halo so white text reads against bright sky and sand.
    ctx.shadowColor = "rgba(10, 14, 20, 0.55)";
    ctx.shadowBlur = 9;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(name, x0 + SLOT_W / 2, y0 + SLOT_H / 2 + 1, SLOT_W - pad * 2);
    ctx.restore();
    const prev = this.slots[i];
    this.slots[i] = { name, fill: Math.min(1, (width + pad * 2) / SLOT_W), lastUsed: prev?.name === name ? prev.lastUsed : this.clock };
    this.atlas.needsUpdate = true;
  }

  dispose(): void {
    this.sprite.removeFromParent();
    this.material.dispose();
    this.atlas.dispose();
  }
}
