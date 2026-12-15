/**
 * Clear liquid glass for the interface's chrome, drawn by the renderer.
 *
 * Every element with `data-glass` (round buttons, pills, the composer bar)
 * gets a pane here: the world behind it, bent near the rim like the edge of a
 * lens, with a thin bright rim, a faint inner shade and a soft shadow just
 * outside. Nothing is blurred. The DOM keeps the text and icons on top.
 *
 * The panes are two instanced quads drawn in the renderer's output pass, right
 * after the full-screen quad that tone maps the finished frame onto the canvas
 * (see Glass.attach). The bodies read that same finished frame and put it
 * through the same output transform, so the middle of a pane is the world
 * behind it, pixel for pixel, and nothing is copied. The shadows multiply what
 * is already on the canvas. Positions are given straight in clip space, so the
 * camera never moves them.
 *
 * Over a bright scene the pane darkens a little so white text stays readable;
 * over a dark one it stays clear.
 */
import {
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  NoBlending,
  OneFactor,
  SrcColorFactor,
  Vector2,
  ZeroFactor,
  type Object3D,
  type RenderTarget,
  type Texture,
  type ToneMapping,
} from "three";
import {
  Discard,
  Fn,
  If,
  abs,
  dot,
  float,
  instancedDynamicBufferAttribute,
  length,
  max,
  min,
  normalize,
  positionGeometry,
  renderOutput,
  screenUV,
  select,
  sign,
  smoothstep,
  texture,
  toneMappingExposure,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshBasicNodeMaterial, type Node, type WebGPURenderer } from "three/webgpu";

/** The most panes drawn at once; any more are left to the CSS stand-in's absence. */
export const MAX_PANES = 24;
/** How far past the pane its shadow reaches, in CSS pixels. */
const SHADOW_REACH = 16;
/** The shadow falls this far below the pane, in CSS pixels. */
const SHADOW_DROP = 3;

/** A pane in the canvas's UV space (0..1 across, 0..1 down), with its corner radius in CSS pixels. */
export interface GlassPane {
  /** Centre, as a fraction of the canvas's width and height from its top left. */
  u: number;
  v: number;
  /** Half the width and half the height, as fractions of the canvas's width and height. */
  hu: number;
  hv: number;
  /** Corner radius in CSS pixels, already no more than half the shorter side. */
  radius: number;
  /** 0 (gone) to 1; the glass fades with its element. */
  opacity: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** An element's box (CSS pixels, page coordinates) as a pane over a canvas whose box is `canvas`. */
export function paneFromBox(box: Box, canvas: Box, radius: number, opacity: number): GlassPane {
  const w = Math.max(canvas.width, 1);
  const h = Math.max(canvas.height, 1);
  return {
    u: (box.left - canvas.left + box.width / 2) / w,
    v: (box.top - canvas.top + box.height / 2) / h,
    hu: box.width / 2 / w,
    hv: box.height / 2 / h,
    radius: Math.max(0, Math.min(radius, box.width / 2, box.height / 2)),
    opacity: Math.min(1, Math.max(0, opacity)),
  };
}

/** True when any of a pane lies over the canvas. */
export function paneOnCanvas(p: GlassPane): boolean {
  return p.u + p.hu > 0 && p.u - p.hu < 1 && p.v + p.hv > 0 && p.v - p.hv < 1;
}

/**
 * Signed distance from (px, py) to the edge of a rounded rectangle centred on
 * the origin with half size (hx, hy) and corner radius r: negative inside.
 * The shader computes the same thing.
 */
export function roundedRectDistance(px: number, py: number, hx: number, hy: number, r: number): number {
  const qx = Math.abs(px) - hx + r;
  const qy = Math.abs(py) - hy + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - r;
}

/** A CSS border radius ("20px", "50%", "20px 10px") in pixels for a box of this size. */
export function radiusPixels(css: string, width: number, height: number): number {
  const m = /^\s*(-?[\d.]+)(px|%)?/.exec(css);
  if (!m) return 0;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return m[2] === "%" ? (n / 100) * Math.min(width, height) : n;
}

/** Whether an element with this size and computed style gets a pane. */
export function countsAsGlass(width: number, height: number, visibility: string, opacity: number): boolean {
  return width >= 1 && height >= 1 && visibility !== "hidden" && visibility !== "collapse" && opacity > 0.01;
}

/** The element's opacity times that of every element it sits in. */
function effectiveOpacity(el: Element): number {
  let o = 1;
  for (let e: Element | null = el; e && o > 0.01; e = e.parentElement) o *= Number(getComputedStyle(e).opacity) || 0;
  return o;
}

/**
 * Every visible `[data-glass]` element as a pane over `canvas`. Reads layout,
 * so call it once a frame, ideally when layout is already clean.
 */
export function readPanes(canvas: HTMLElement, out: GlassPane[]): GlassPane[] {
  out.length = 0;
  const c = canvas.getBoundingClientRect();
  for (const el of document.querySelectorAll("[data-glass]")) {
    if (out.length >= MAX_PANES) break;
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.visibility === "collapse") continue;
    const opacity = effectiveOpacity(el);
    if (!countsAsGlass(box.width, box.height, style.visibility, opacity)) continue;
    const pane = paneFromBox(box, c, radiusPixels(style.borderTopLeftRadius, box.width, box.height), opacity);
    if (paneOnCanvas(pane)) out.push(pane);
  }
  return out;
}

/**
 * Bench only: the panes a citizen's page draws on a computer with the
 * composer open, laid out for a window of this size: three round buttons and
 * the Build and Legislate pills at the bottom right, the name and balance
 * pills at the bottom left, the drawer's pill at the top left and the
 * composer bar low in the middle. Notices and site labels are not glass.
 */
export function benchPanes(width: number, height: number): GlassPane[] {
  const canvas = { left: 0, top: 0, width, height };
  const boxes: [number, number, number, number, number][] = [];
  const edge = 20;
  const gap = 10;
  const low = height - edge - 40;
  let x = width - edge;
  for (let i = 0; i < 3; i++) {
    x -= 40;
    boxes.push([x, low, 40, 40, 20]);
    x -= gap;
  }
  for (const w of [116, 90]) {
    x -= w;
    boxes.push([x, low, w, 40, 20]);
    x -= gap;
  }
  boxes.push([edge, low, 100, 40, 20]);
  boxes.push([edge + 100 + gap, low, 80, 40, 20]);
  boxes.push([edge, edge, 206, 40, 20]);
  boxes.push([width / 2 - 260, low - 52 - 8, 520, 48, 24]);
  return boxes.map(([left, top, w, h, r]) => paneFromBox({ left, top, width: w, height: h }, canvas, r, 1));
}

type V2 = Node<"vec2">;
type F = Node<"float">;

/** The rounded rectangle's signed distance in TSL (see roundedRectDistance). */
function sdf(p: V2, half: V2, r: F): F {
  const q = abs(p).sub(half).add(r);
  return length(max(q, vec2(0))).add(min(max(q.x, q.y), 0)).sub(r);
}

/** The parts of three's WebGPURenderer (0.187) the glass hangs on; see Glass.attach. */
interface RendererOutput {
  toneMapping: ToneMapping;
  currentColorSpace: string;
  _canvasTarget?: object;
  _outputRenderTarget?: object | null;
  _frameBufferTargets?: Map<object, RenderTarget>;
  _quadCache?: Map<RenderTarget, { quad: Object3D }>;
}

export class Glass {
  readonly object = new Group();
  private readonly geometry = new InstancedBufferGeometry();
  private readonly rects = new InstancedBufferAttribute(new Float32Array(MAX_PANES * 4), 4);
  private readonly looks = new InstancedBufferAttribute(new Float32Array(MAX_PANES * 4), 4);
  private readonly view = uniform(new Vector2(1, 1));
  /** 1: darken over bright scenes (the normal look); 0: never (for proving the centre matches). */
  readonly tint = uniform(1);
  private readonly bodies: Mesh;
  private readonly shadows: Mesh;
  private readonly bodyMaterial = new MeshBasicNodeMaterial();
  private readonly body: ReturnType<Glass["quad"]>;
  private enabled = false;
  private count = 0;
  /** The output pass the panes hang on, the frame it reads, and its tone mapping and colour space. */
  private host: Object3D | null = null;
  private frame: RenderTarget | null = null;
  private outputKey = "";

  constructor() {
    this.rects.setUsage(DynamicDrawUsage);
    this.looks.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute("position", new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.geometry.instanceCount = 0;

    this.body = this.quad(1.5, "Body");
    this.bodyMaterial.vertexNode = this.body.vertex;
    this.bodyMaterial.transparent = true;
    this.bodyMaterial.blending = NoBlending;
    this.bodyMaterial.depthTest = false;
    this.bodyMaterial.depthWrite = false;
    this.bodyMaterial.fog = false;

    // Shadows: multiply what the output pass has drawn by a soft dark falloff
    // just outside each pane (in display terms, after tone mapping).
    const shadow = this.quad(SHADOW_REACH + SHADOW_DROP, "Shadow");
    const shadowMaterial = new MeshBasicNodeMaterial();
    shadowMaterial.vertexNode = shadow.vertex;
    shadowMaterial.fragmentNode = Fn(() => {
      const p = shadow.local;
      const half = shadow.half;
      const r = min(shadow.look.x, min(half.x, half.y));
      const own = sdf(p, half, r);
      const cast = sdf(p.sub(vec2(0, SHADOW_DROP)), half, r.add(2));
      const fall = float(1).sub(smoothstep(-3, SHADOW_REACH, cast));
      const amount = fall.mul(fall).mul(0.26).mul(smoothstep(0, 1, own)).mul(shadow.look.y);
      If(amount.lessThan(1 / 512), () => {
        Discard();
      });
      return vec4(vec3(float(1).sub(amount)), 1);
    })();
    shadowMaterial.transparent = true;
    shadowMaterial.blending = CustomBlending;
    shadowMaterial.blendSrc = ZeroFactor;
    shadowMaterial.blendDst = SrcColorFactor;
    shadowMaterial.blendSrcAlpha = ZeroFactor;
    shadowMaterial.blendDstAlpha = OneFactor;
    shadowMaterial.depthTest = false;
    shadowMaterial.depthWrite = false;
    shadowMaterial.fog = false;

    this.bodies = new Mesh(this.geometry, this.bodyMaterial);
    this.shadows = new Mesh(this.geometry, shadowMaterial);
    // After the output quad: bodies first, then the shadows on the world around them.
    this.bodies.renderOrder = 1e6;
    this.shadows.renderOrder = 1e6 + 1;
    for (const m of [this.bodies, this.shadows]) {
      m.frustumCulled = false;
      m.visible = false;
      this.object.add(m);
    }
  }

  /**
   * A quad around each pane, `margin` CSS pixels larger, placed in clip space.
   * `local` is the fragment's offset from the pane's centre in CSS pixels, y down.
   */
  private quad(margin: number, name: string) {
    // Per pane: centre and half size in UV; corner radius (px) and opacity.
    const rect = instancedDynamicBufferAttribute(this.rects, "vec4") as unknown as Node<"vec4">;
    const look = instancedDynamicBufferAttribute(this.looks, "vec4") as unknown as Node<"vec4">;
    const view = this.view;
    const half = rect.zw.mul(view);
    const local = positionGeometry.xy.mul(half.add(margin)).mul(vec2(1, -1));
    const at = rect.xy.mul(view).add(local).div(view);
    return {
      vertex: vec4(at.x.mul(2).sub(1), float(1).sub(at.y.mul(2)), 0, 1),
      local: varying(local, `vGlassLocal${name}`) as unknown as V2,
      half: varying(half, `vGlassHalf${name}`) as unknown as V2,
      look: varying(look, `vGlassLook${name}`) as unknown as Node<"vec4">,
    };
  }

  /**
   * The bodies' colour: the frame behind, bent near the rim, with rim light
   * and shade, then the renderer's own output transform (tone mapping and
   * colour space), exactly as its output pass applies it to every other pixel.
   */
  private bodyColour(frameTexture: Texture, toneMapping: ToneMapping, colorSpace: string): Node<"vec4"> {
    const body = this.body;
    const view = this.view;
    const exposure = toneMappingExposure as unknown as F;
    return Fn(() => {
      const p = body.local;
      const half = body.half;
      const r = min(body.look.x, min(half.x, half.y));
      const opacity = body.look.y;
      const d = sdf(p, half, r);
      If(d.greaterThan(1), () => {
        Discard();
      });
      // Outward normal of the rounded rectangle at this point.
      const q = abs(p).sub(half).add(r);
      const corner = max(q, vec2(0));
      const flat = select(q.x.greaterThan(q.y), vec2(1, 0), vec2(0, 1));
      const n = sign(p).mul(select(length(corner).greaterThan(1e-3), normalize(corner), flat));

      // Within `band` pixels of the rim the view bends: samples come from
      // further in, so the edge magnifies what is just inside it. Deeper in,
      // the offset is exactly zero and the pane is the world behind it.
      const band = min(min(half.x, half.y).mul(0.6), 14);
      const t = smoothstep(band.negate(), 0, d);
      const bend = n.mul(t.mul(t).mul(band).mul(-0.55));
      const toUV = vec2(1).div(view);
      const behind = texture(frameTexture, screenUV);
      const bent = texture(frameTexture, screenUV.add(bend.mul(toUV)));

      // Brightness of the scene behind the whole pane, from five taps, as the
      // eye sees it after exposure. Over a bright scene the pane darkens a
      // little so white text stays readable; over a dark scene it stays clear.
      const centre = p.negate().mul(toUV).add(screenUV);
      const spread = half.mul(0.5).mul(toUV);
      const luma = vec3(0.2126, 0.7152, 0.0722);
      const sum = dot(texture(frameTexture, centre).rgb, luma)
        .add(dot(texture(frameTexture, centre.add(spread)).rgb, luma))
        .add(dot(texture(frameTexture, centre.sub(spread)).rgb, luma))
        .add(dot(texture(frameTexture, centre.add(spread.mul(vec2(1, -1)))).rgb, luma))
        .add(dot(texture(frameTexture, centre.add(spread.mul(vec2(-1, 1)))).rgb, luma));
      const seen = sum.mul(0.2).mul(exposure);
      const darken = smoothstep(0.18, 1.1, seen).mul(0.3).mul(this.tint);

      // Faint shade inside the rim, and the rim itself: a thin bright line,
      // brightest where it faces up, sized in display terms (divided by the
      // exposure) so it reads the same by day and by night.
      const shade = smoothstep(-7, 0, d).mul(0.1);
      const rimLine = float(1).sub(smoothstep(0, 1.1, abs(d.add(0.7))));
      const facing = max(dot(n, vec2(-0.34, -0.94)), 0);
      const rim = rimLine.mul(facing.mul(0.55).add(0.22)).div(max(exposure, 0.05));

      const glass = bent.rgb.mul(float(1).sub(darken)).mul(float(1).sub(shade)).add(rim);
      // Coverage at the outer edge, then the element's own opacity. Written as
      // a + (b - a) k so that where the glass equals the world the result is
      // the world exactly.
      const k = float(1).sub(smoothstep(-0.5, 0.5, d)).mul(opacity);
      return renderOutput(vec4(behind.rgb.add(glass.sub(behind.rgb).mul(k)), behind.a), toneMapping, colorSpace);
    })() as unknown as Node<"vec4">;
  }

  /**
   * Hang the panes on the renderer's output pass, the full-screen quad with
   * which three's WebGPURenderer tone maps its internal frame onto the canvas.
   * Drawn there, after that quad, the panes read the finished frame (before
   * tone mapping) as an ordinary texture: no copy of the frame, no break in
   * the scene's render pass. Call before each render; it is cheap when
   * nothing changed. Returns false, and draws nothing, when the renderer has
   * no such pass yet (before its first frame) or at all.
   *
   * This reaches into three's private fields (r187): `_frameBufferTargets`
   * and `_quadCache`. If they change, this returns false and the glass stays
   * off rather than drawing wrong.
   */
  attach(renderer: WebGPURenderer): boolean {
    const r = renderer as unknown as RendererOutput;
    const target = r._outputRenderTarget ?? r._canvasTarget;
    const frame = target ? r._frameBufferTargets?.get(target) : undefined;
    const host = frame ? r._quadCache?.get(frame)?.quad : undefined;
    if (!frame || !host || !frame.texture) {
      this.detach();
      return false;
    }
    const key = `${r.toneMapping},${r.currentColorSpace}`;
    if (frame !== this.frame || key !== this.outputKey) {
      this.bodyMaterial.fragmentNode = this.bodyColour(frame.texture, r.toneMapping, r.currentColorSpace);
      this.bodyMaterial.needsUpdate = true;
      this.frame = frame;
      this.outputKey = key;
    }
    if (host !== this.host) {
      host.add(this.object);
      this.host = host;
    }
    return true;
  }

  private detach(): void {
    this.object.removeFromParent();
    this.host = null;
  }

  /** On: draw the panes last set. Off: draw nothing (and cost nothing). */
  setEnabled(on: boolean): void {
    this.enabled = on;
    this.refreshVisible();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  /** True while the panes are on and hung on an output pass, so the next frame draws them. */
  get drawing(): boolean {
    return this.enabled && this.host !== null;
  }

  /** The panes to draw this frame, over a canvas `width` by `height` CSS pixels. */
  setPanes(panes: readonly GlassPane[], width: number, height: number): void {
    const n = Math.min(panes.length, MAX_PANES);
    const rects = this.rects.array as Float32Array;
    const looks = this.looks.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const p = panes[i]!;
      rects.set([p.u, p.v, p.hu, p.hv], i * 4);
      looks.set([p.radius, p.opacity, 0, 0], i * 4);
    }
    if (n > 0) {
      this.rects.clearUpdateRanges();
      this.rects.addUpdateRange(0, n * 4);
      this.rects.needsUpdate = true;
      this.looks.clearUpdateRanges();
      this.looks.addUpdateRange(0, n * 4);
      this.looks.needsUpdate = true;
    }
    this.view.value.set(Math.max(width, 1), Math.max(height, 1));
    this.count = n;
    this.geometry.instanceCount = n;
    this.refreshVisible();
  }

  private refreshVisible(): void {
    const show = this.enabled && this.count > 0;
    this.bodies.visible = show;
    this.shadows.visible = show;
  }

  dispose(): void {
    this.detach();
    this.geometry.dispose();
    this.bodyMaterial.dispose();
    (this.shadows.material as MeshBasicNodeMaterial).dispose();
  }
}
