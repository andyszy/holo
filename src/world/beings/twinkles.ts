/**
 * Twinkles: agents at work, drawn as motes of light. All of them, with their
 * short trails, are one instanced sprite, so one draw call. Each frame the
 * caller hands over where each twinkle and each bit of its trail is; this file
 * sizes them (a floor in pixels keeps a far one readable), turns them along
 * their motion so a dart stretches them a little, and uploads the lot. Nothing
 * is allocated per frame.
 *
 * The look, in the shader: a white-hot core tinted by its person's colour, a
 * soft glow around it, and four small points that circle and breathe. By day a
 * faint darker fringe keeps the light readable against bright sand; at night
 * there is none. It is drawn after the world, tested against depth, and never
 * written to it.
 */
import { Color, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, Sprite, Vector3, type PerspectiveCamera, type Scene } from "three";
import { exp, float, instancedDynamicBufferAttribute, sin, smoothstep, uniform, uv, vec2, vec3 } from "three/tsl";
import { InstancedBufferAttribute, SpriteNodeMaterial, type Node } from "three/webgpu";

/** At most this many twinkles at once; more are not drawn. */
export const MAX_TWINKLES = 32;
/** Trail pieces behind each twinkle. */
export const TRAIL = 5;
/** Seconds between trail pieces. */
export const TRAIL_STEP = 0.035;
const SLOTS = MAX_TWINKLES * (TRAIL + 1);
/** The sprite's size in metres, glow included: no more than a head across. */
export const TWINKLE_SIZE = 0.24;
/** The steward's twinkles are a little larger, and wear a ring. */
const STEWARD_SCALE = 1.3;
/** It never draws smaller than this many pixels across, so one 30 m off still reads. */
const MIN_PIXELS = 15;

type F = Node<"float">;

export class TwinkleDrawer {
  readonly sprite: Sprite;
  private readonly material: SpriteNodeMaterial;
  private readonly offsets = new InstancedBufferAttribute(new Float32Array(SLOTS * 3), 3);
  private readonly scales = new InstancedBufferAttribute(new Float32Array(SLOTS * 2), 2);
  private readonly turns = new InstancedBufferAttribute(new Float32Array(SLOTS), 1);
  /** rgb: the twinkle's colour, linear; a: brightness. */
  private readonly looks = new InstancedBufferAttribute(new Float32Array(SLOTS * 4), 4);
  /** x: 1 for the twinkle itself, 0 for a trail piece; y: its seed; z: the flourish's flare. */
  private readonly extras = new InstancedBufferAttribute(new Float32Array(SLOTS * 4), 4);
  private readonly time = uniform(0);
  private readonly day = uniform(1);
  private readonly gain = uniform(1);
  private count = 0;
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private camera: PerspectiveCamera | null = null;
  private pxPerMetre = 800;
  private viewHeight = 800;

  constructor(scene: Scene, layer = 0) {
    for (const a of [this.offsets, this.scales, this.turns, this.looks, this.extras]) a.setUsage(35048); // DynamicDrawUsage
    const m = new SpriteNodeMaterial({ transparent: true, depthWrite: false, depthTest: true });
    m.blending = CustomBlending;
    m.blendSrc = OneFactor;
    m.blendDst = OneMinusSrcAlphaFactor;
    m.blendSrcAlpha = OneFactor;
    m.blendDstAlpha = OneMinusSrcAlphaFactor;
    m.positionNode = instancedDynamicBufferAttribute(this.offsets);
    m.scaleNode = instancedDynamicBufferAttribute(this.scales);
    m.rotationNode = instancedDynamicBufferAttribute<"float">(this.turns, "float");
    const look = instancedDynamicBufferAttribute<"vec4">(this.looks, "vec4");
    const extra = instancedDynamicBufferAttribute<"vec4">(this.extras, "vec4");
    // x: 0 a piece of trail, 1 a twinkle, 2 the steward's twinkle (which wears a ring of its own).
    const head = extra.x.min(1);
    const ringed = smoothstep(1.5, 1.6, extra.x);
    const seed = extra.y;
    const flare = extra.z;
    // The sprite's radius on screen in pixels: points and core stay at least a pixel or two wide.
    const pxR = extra.w.max(1);
    const p = uv().sub(0.5).mul(2);
    // The sprite is stretched along its motion; measure in a round space so the light stays round at rest.
    const r = p.length();
    const r2 = r.mul(r);
    const t = this.time;
    const sharp = (halfWidth: number, minPx: number) => float(-0.69).div(float(halfWidth).max(float(minPx).div(pxR)).pow(2));
    // A crisp core, a small bright middle, and a glow that ends at the sprite's edge (a head across at most).
    const core = exp(r2.mul(sharp(0.07, 1.4))).mul(1.4);
    const inner = exp(r2.mul(-22)).mul(0.5);
    const glow = exp(r2.mul(-5)).mul(0.28).mul(smoothstep(1.0, 0.6, r));
    // Four round points that circle slowly and breathe, each in its own time.
    const pointSharp = sharp(0.055, 1.1);
    let points: F = float(0);
    for (let i = 0; i < 4; i++) {
      const ang = seed.mul(6.283).add(t.mul(0.9)).add(i * Math.PI * 0.5);
      const rad = float(0.5).add(sin(t.mul(2.3).add(i * 1.7).add(seed)).mul(0.05)).add(flare.mul(0.22));
      const at = vec2(ang.cos(), ang.sin()).mul(rad);
      const d = p.sub(at);
      const breathe = sin(t.mul(3.1).add(i * 2.1).add(seed.mul(7))).mul(0.3).add(0.7);
      points = (points as Node<"float">).add(exp(d.dot(d).mul(pointSharp)).mul(breathe));
    }
    // The steward's own: a thin ring just outside its points.
    const ringW = sharp(0.035, 0.9);
    const ring = exp(r.sub(0.8).mul(r.sub(0.8)).mul(ringW)).mul(0.9).mul(ringed);
    const tint = look.rgb;
    const white = vec3(1, 1, 1);
    const coreCol = white.mul(0.7).add(tint.mul(0.3));
    const headLight = coreCol.mul(core)
      .add(tint.mul(inner.add(glow)))
      .add(mix3(tint, white, 0.45).mul((points as Node<"float">).mul(float(1.3).add(flare.mul(1.2)))))
      .add(tint.mul(ring));
    const trailLight = tint.mul(inner.mul(0.9).add(glow.mul(0.6))).add(coreCol.mul(core.mul(0.4)));
    const light = headLight.mul(head).add(trailLight.mul(float(1).sub(head)));
    // By day a darker fringe round the middle keeps it against bright grass and sand; none at night.
    const fringe = smoothstep(0.12, 0.3, r).mul(smoothstep(0.95, 0.45, r)).mul(0.38).mul(this.day).mul(head.mul(0.7).add(0.3));
    m.colorNode = light.mul(look.a).mul(this.gain);
    m.opacityNode = fringe.mul(look.a);
    m.fog = false;
    this.material = m;

    this.sprite = new Sprite(m);
    this.sprite.count = 0;
    this.sprite.frustumCulled = false;
    this.sprite.renderOrder = 9;
    this.sprite.layers.set(layer);
    this.sprite.name = "Twinkles";
    scene.add(this.sprite);
  }

  /** Begin a frame: `time` in seconds drives the points' breathing; `daylight` 0 night to 1 day; `exposure` is the renderer's. */
  begin(camera: PerspectiveCamera, viewHeightPx: number, time: number, daylight: number, exposure: number): void {
    this.count = 0;
    this.camera = camera;
    this.viewHeight = viewHeightPx;
    this.pxPerMetre = viewHeightPx / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.time.value = time % 1000;
    this.day.value = daylight;
    // The same light on screen whatever the exposure: brighter in scene units by day, gentler at night.
    this.gain.value = (0.75 + 1.1 * daylight) / Math.max(0.05, exposure);
  }

  /**
   * One twinkle (head) or one piece of its trail, at `pos`, moving with
   * `vel` (metres a second). `color` is linear. `bright` 0 to 1 fades it.
   */
  add(pos: Vector3, vel: Vector3, color: Color, bright: number, head: boolean, seed: number, flare: number, trailIndex = 0, steward = false): void {
    if (this.count >= SLOTS || bright <= 0.002 || !this.camera) return;
    const cam = this.camera;
    const i = this.count++;
    const d = Math.max(0.1, pos.distanceTo(cam.position));
    const floor = (MIN_PIXELS * d) / this.pxPerMetre;
    let size = Math.max(TWINKLE_SIZE * (steward ? STEWARD_SCALE : 1), floor);
    if (!head) size *= 0.82 - trailIndex * 0.1;
    // Along its motion on screen: a dart stretches it, and it turns to follow.
    this.a.copy(pos).project(cam);
    this.b.copy(pos).addScaledVector(vel, 0.04).project(cam);
    const dx = (this.b.x - this.a.x) * this.viewHeight * cam.aspect * 0.5;
    const dy = (this.b.y - this.a.y) * this.viewHeight * 0.5;
    const px = Math.hypot(dx, dy);
    const stretch = 1 + Math.min(0.65, px * 0.05);
    const off = this.offsets.array as Float32Array;
    off[i * 3] = pos.x;
    off[i * 3 + 1] = pos.y;
    off[i * 3 + 2] = pos.z;
    const sc = this.scales.array as Float32Array;
    sc[i * 2] = size * stretch;
    sc[i * 2 + 1] = size / Math.sqrt(stretch);
    (this.turns.array as Float32Array)[i] = px > 0.01 ? Math.atan2(dy, dx) : 0;
    const lk = this.looks.array as Float32Array;
    lk[i * 4] = color.r;
    lk[i * 4 + 1] = color.g;
    lk[i * 4 + 2] = color.b;
    lk[i * 4 + 3] = bright;
    const ex = this.extras.array as Float32Array;
    ex[i * 4] = head ? (steward ? 2 : 1) : 0;
    ex[i * 4 + 1] = seed;
    ex[i * 4 + 2] = flare;
    ex[i * 4 + 3] = ((size / Math.sqrt(stretch)) * this.pxPerMetre) / d / 2;
  }

  /** Upload this frame's twinkles. */
  end(): void {
    const n = this.count;
    this.sprite.count = n;
    if (n === 0) return;
    for (const a of [this.offsets, this.scales, this.turns, this.looks, this.extras]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  get drawn(): number {
    return this.count;
  }

  dispose(): void {
    this.sprite.removeFromParent();
    this.material.dispose();
  }
}

function mix3(a: Node<"vec3">, b: Node<"vec3">, k: number): Node<"vec3"> {
  return a.mul(1 - k).add(b.mul(k)) as Node<"vec3">;
}
