/**
 * The three.js side of the Cloud Lab sky (see cloudSky.ts).
 *
 * Cloud Lab's picture is display-referred: it ran its own film curve. Holo
 * undoes that curve when it samples the picture, so the sky enters the scene as
 * radiance, and then tone maps the whole frame with the same curve
 * (`installFilmToneMapping`). A sky pixel therefore comes out as Cloud Lab drew
 * it, while the sea and the island are lit and graded in the same units, and the
 * water reflects radiance, not a picture of a picture.
 *
 * The picture covers only the camera's view. Directions outside it (the water's
 * reflections of the high sky, mostly) fall back to Cloud Lab's own analytic sky
 * gradient for the same rig, blended at the edges.
 */
import { BackSide, CanvasTexture, CustomToneMapping, HalfFloatType, LinearFilter, Matrix4, Mesh, SphereGeometry, Vector2, Vector3, type PerspectiveCamera } from "three";
import {
  Fn,
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  mx_fractal_noise_float,
  mx_noise_float,
  mx_worley_noise_float,
  min,
  mix,
  normalize,
  positionWorld,
  screenUV,
  uv,
  pow,
  sin,
  smoothstep,
  sqrt,
  sRGBTransferEOTF,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshBasicNodeMaterial, NoBlending, QuadMesh, RenderTarget, type Node, type WebGPURenderer } from "three/webgpu";

import type { SkyLight } from "./cloudSky";
import type { StewardSky } from "./beings/stewardSky";
import { LATITUDE_DEG } from "./clock";

type V3 = Node<"vec3">;

/** Cloud Lab's film curve (trace.glsl `film`), without its exposure. */
function filmCurve(x: V3): V3 {
  const v = x.mul(x.mul(1.32).add(0.159)).div(x.mul(x.mul(1.32).add(0.95)).add(0.224));
  return pow(max(v, vec3(0)), vec3(0.48));
}

/** Inverse of the film curve: display value in [0, 1) back to radiance. */
function inverseFilm(c: V3): V3 {
  const v = min(pow(max(c, vec3(0)), vec3(1 / 0.48)), vec3(0.985));
  // 1.32 (v-1) x^2 + (0.95 v - 0.159) x + 0.224 v = 0, the positive root.
  const a = v.sub(1).mul(1.32);
  const b = v.mul(0.95).sub(0.159);
  const c0 = v.mul(0.224);
  const disc = sqrt(max(b.mul(b).sub(a.mul(c0).mul(4)), vec3(0)));
  return b.negate().sub(disc).div(a.mul(2));
}

/**
 * Make Cloud Lab's film curve the renderer's tone mapping, so the scene and the
 * clouds share one grade. Exposure comes from renderer.toneMappingExposure.
 */
/** 0 by day, 1 at night: the eye loses colour in the dark (scotopic shift). */
export const nightVision = uniform(0);

/**
 * How much a pixel at night is a light the eye sees in colour (a window, a
 * lantern) rather than the moonlit world: bright in scene radiance, before
 * exposure, strongly coloured, and with red or green above blue. Moonlit
 * ground, sea, clouds and sky are blue-most, and the moon's disc and the
 * stars are nearly grey, so they score 0 and keep the night grade exactly. A
 * blue light scores 0 too, and the grade's blue shift leaves it blue. Every
 * edge is eased, so a light fading in has no rim.
 */
function lightAtNight(color: V3, lum: Node<"float">): Node<"float"> {
  const peak = max(max(color.x, color.y), max(color.z, 1e-6));
  const chroma = peak.sub(min(min(color.x, color.y), color.z)).div(peak);
  const warm = max(color.x, color.y).sub(color.z).div(peak);
  return smoothstep(0.12, 0.35, lum).mul(smoothstep(0.35, 0.55, chroma)).mul(smoothstep(0.05, 0.2, warm));
}

/**
 * The film curve for a light: the curve on its brightest channel with the
 * others kept in proportion, so amber stays amber instead of flattening to
 * white channel by channel. Very strong lights (more than about 12 after
 * exposure) go over to the plain curve and whiten as before.
 */
function filmHoldingHue(x: V3): V3 {
  const peak = max(max(x.x, x.y), max(x.z, 1e-6));
  const held = filmCurve(vec3(peak, peak, peak)).mul(pow(max(x.div(peak), vec3(1e-6)), vec3(0.7)));
  return mix(held, filmCurve(x), smoothstep(12, 60, peak));
}

export function installFilmToneMapping(renderer: WebGPURenderer): void {
  const film = Fn(([color, exposure]: [V3, Node<"float">]) => {
    const lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
    const scotopic = vec3(0.55, 0.75, 1.15).mul(lum);
    // Lights keep their colour at night; everything else takes the night grade.
    const light = lightAtNight(color, lum).mul(nightVision);
    const seen = mix(color, scotopic, nightVision.mul(0.7).mul(float(1).sub(light)));
    const x = seen.mul(exposure);
    return sRGBTransferEOTF(mix(filmCurve(x), filmHoldingHue(x), light));
  });
  (renderer.library as unknown as { addToneMapping(fn: unknown, id: number): void }).addToneMapping(
    film,
    CustomToneMapping,
  );
  renderer.toneMapping = CustomToneMapping;
}

/** Sinless 3D hash in [0, 1). */
const hash3 = Fn(([p]: [V3]) => {
  const q = fract(p.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
  q.addAssign(dot(q, q.yxz.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
});

export class LabSky {
  readonly texture: CanvasTexture;
  readonly mesh: Mesh;

  /** Cloud Lab camera: yaw (Cloud Lab convention), pitch, tan(fov/2), aspect. */
  readonly camYaw = uniform(0);
  readonly camPitch = uniform(0);
  readonly camTanHalf = uniform(0.5);
  readonly camAspect = uniform(1.5);
  /** Exposure scale Cloud Lab applied (2^stops); divided out on sampling. */
  readonly exposureScale = uniform(1);
  /** 1 once Cloud Lab has drawn a picture. */
  readonly hasPicture = uniform(0);

  readonly zenith = uniform(new Vector3());
  readonly horizon = uniform(new Vector3());
  readonly below = uniform(new Vector3());
  readonly direct = uniform(new Vector3());
  readonly halo = uniform(0);
  /** Unit vector toward the light Cloud Lab shades with (Holo world space). */
  readonly lightDir = uniform(new Vector3(0, 1, 0));
  /** 0 by day, 1 at full night: stars. */
  readonly night = uniform(0);
  private readonly starSpin = uniform(0);

  private readonly deckTarget = new RenderTarget(16, 16, { type: HalfFloatType, depthBuffer: false });
  private readonly deckQuad: QuadMesh;
  private readonly deckInvProj = uniform(new Matrix4());
  private readonly deckCamWorld = uniform(new Matrix4());

  /** Weather (weather.ts): low deck cover, cirrus, cumulus build, and drift in metres. */
  readonly cover = uniform(0.3);
  readonly cirrus = uniform(0.3);
  readonly build = uniform(0);
  readonly drift = uniform(new Vector2());
  /** Slow re-forming of the clouds: noise time coordinate, one unit per ten minutes. */
  readonly evolve = uniform(0);

  /** Sky radiance for a world direction, in scene units (before tone mapping). */
  readonly radiance: (dir: V3) => V3;
  /** The same sky, cheaper (one-octave cloud deck, no Milky Way), for the sea's reflections. */
  readonly reflectedRadiance: (dir: V3) => V3;
  /** Analytic sky only (no clouds), in scene units. */
  readonly clearRadiance: (dir: V3) => V3;

  constructor(canvas: HTMLCanvasElement, steward?: StewardSky) {
    this.texture = new CanvasTexture(canvas);
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;

    const clear = (d: V3): V3 => {
      const y = d.y.add(0.047);
      const fall = sqrt(y.mul(y).add(0.0009));
      const high = mix(this.zenith, this.horizon, exp(fall.mul(-9.1)));
      const low = mix(this.below, this.horizon, exp(fall.mul(-6.5)));
      const col = mix(low, high, smoothstep(-0.09, 0.06, y)).toVar();
      const mu = clamp(dot(d, this.lightDir), -1, 1);
      const a = max(float(1).sub(mu), 0);
      const halo = this.direct.mul(this.halo);
      col.addAssign(halo.mul(exp(a.mul(-4.9)).mul(0.028).add(exp(a.mul(-30)).mul(0.152))));
      return col;
    };
    this.clearRadiance = clear;

    const build = (cheap: boolean) => Fn(([dirIn]: [V3]) => {
      const d = vec3(dirIn.x, dirIn.y, dirIn.z.negate());
      const cy = this.camYaw;
      const cp = this.camPitch;
      const front = vec3(sin(cy), 0, cos(cy));
      const right = vec3(front.z, 0, front.x.negate());
      const up = vec3(0, cos(cp), 0).sub(front.mul(sin(cp)));
      const fwd = front.mul(cos(cp)).add(vec3(0, sin(cp), 0));
      const z = dot(d, fwd);
      const zs = max(z, 0.0001).mul(this.camTanHalf);
      const uv = vec2(dot(d, right).div(zs), dot(d, up).div(zs));
      const tuv = vec2(uv.x.div(this.camAspect).mul(0.5).add(0.5), uv.y.mul(0.5).add(0.5));
      const edge = min(min(tuv.x, tuv.y), min(float(1).sub(tuv.x), float(1).sub(tuv.y)));
      // Outside the picture (reflections of the high sky), keep the nearest edge
      // of the picture, blended part way toward the clear-sky gradient.
      const inside = mix(float(0.6), float(1), smoothstep(-0.25, 0.0, edge))
        .mul(smoothstep(0.0, 0.2, z))
        .mul(this.hasPicture);
      const st = clamp(tuv, vec2(0.001), vec2(0.999));
      const c = texture(this.texture, vec2(st.x, float(1).sub(st.y))).rgb;
      const e = st.sub(0.5);
      const vignette = float(1).sub(dot(e, e).mul(0.47));
      const lab = inverseFilm(c).div(vignette.mul(this.exposureScale));
      const analytic = clear(dirIn);
      const col = mix(analytic, lab, inside).toVar();
      const dir = dirIn;
      // Where Cloud Lab's own formation is not: open sky for the deck and stars.
      const clearSky = analytic;
      const lum = (v: V3) => dot(v, vec3(0.2126, 0.7152, 0.0722));
      const rel = abs(lum(col).sub(lum(clearSky))).div(lum(clearSky).add(0.004));
      const open = float(1).sub(smoothstep(0.3, 1.2, rel)).toVar();
      const deck = cheap ? this.deck(dir, clearSky, true) : texture(this.deckTarget.texture, screenUV);
      col.assign(mix(col, deck.xyz, deck.w.mul(open)));
      open.mulAssign(float(1).sub(deck.w));
      // The steward hangs on the pole; behind it nothing shows, and clouds pass in front of it.
      const stewardLight = steward ? steward.shade(dir, cheap) : vec4(0, 0, 0, 0);
      const behind = open.mul(float(1).sub(stewardLight.w));
      // The stars turn about the pole, where the steward hangs (src/world/clock.ts LATITUDE_DEG).
      const ang = this.starSpin;
      const pole = vec3(0, Math.sin((LATITUDE_DEG * Math.PI) / 180), -Math.cos((LATITUDE_DEG * Math.PI) / 180));
      const sd = dir.mul(cos(ang)).add(pole.cross(dir).mul(sin(ang))).add(pole.mul(dot(pole, dir)).mul(float(1).sub(cos(ang)))).mul(240.0);
      const cell = floor(sd);
      const h = hash3(cell);
      const jitter = vec3(hash3(cell.add(17.0)), hash3(cell.add(43.0)), hash3(cell.add(71.0))).mul(0.6).add(0.2);
      const dd = length(fract(sd).sub(jitter));
      const bright = smoothstep(0.972, 1.0, h).mul(h.sub(0.972).mul(36).add(0.15));
      const twinkle = hash3(cell.add(5.0)).mul(0.7).add(0.3);
      const star = smoothstep(0.16, 0.0, dd).mul(bright).mul(twinkle).mul(1.3);
      const tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), hash3(cell.add(9.0)));
      const above = smoothstep(0.0, 0.1, dir.y);
      col.addAssign(tint.mul(star).mul(this.night).mul(above).mul(behind));
      if (!cheap) {
        // A faint Milky Way: a band of mottled glow across the star field.
        const band = exp(abs(dot(sd.div(240.0), vec3(0.32, 0.55, -0.77))).mul(-9.0));
        const mottle = mx_fractal_noise_float(sd.mul(1 / 22), 3, 2.0, 0.55, 1).mul(0.5).add(0.5);
        col.addAssign(vec3(0.55, 0.6, 0.8).mul(band.mul(mottle.mul(mottle)).mul(0.018))
          .mul(this.night).mul(above).mul(behind));
      }
      // The moon's disc and its glow, when it is the light.
      const moonMu = dot(dir, this.lightDir);
      const disc = smoothstep(0.99993, 0.99996, moonMu);
      const glow = exp(float(1).sub(moonMu).mul(-900)).mul(0.25);
      col.addAssign(vec3(1.0, 0.97, 0.9).mul(disc.mul(6).add(glow)).mul(this.night).mul(above.mul(0.8).add(0.2)));
      // By day the disc hides some of the blue behind it, so its colour holds.
      if (steward) col.mulAssign(float(1).sub(stewardLight.w.mul(steward.block).mul(open)));
      col.addAssign(stewardLight.xyz.mul(open));
      return col;
    });
    const sample = build(false);
    const cheapSample = build(true);
    this.radiance = (dir: V3) => sample(dir) as V3;
    this.reflectedRadiance = (dir: V3) => cheapSample(dir) as V3;

    const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
    material.name = "CloudLabSky";
    material.colorNode = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition));
      const col = sample(dir);
      return vec4(col, 1.0);
    })();

    // Transparent with no blending: the quad writes its coverage into alpha as is.
    const deckMaterial = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, transparent: true, blending: NoBlending });
    deckMaterial.name = "CloudDeck";
    deckMaterial.colorNode = Fn(() => {
      const ndc = uv().mul(2).sub(1);
      const v = this.deckInvProj.mul(vec4(ndc.x, ndc.y.negate(), 1, 1));
      const dir = normalize(this.deckCamWorld.mul(vec4(normalize(v.xyz), 0)).xyz);
      return this.deck(dir, clear(dir));
    })();
    this.deckQuad = new QuadMesh(deckMaterial);

    this.mesh = new Mesh(new SphereGeometry(20000, 32, 16), material);
    this.mesh.name = "CloudLabSky";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }

  /**
   * The rest of the sky's clouds: a deck of fair-weather trade cumulus at
   * 1.6 km and thin cirrus at 9 km, drawn as a 2.5D layer. The deck's density
   * field doubles as a height field (thick middles stand tall, edges are thin),
   * and two samples taken toward the sun give each puff a lit side and a
   * shaded side. Seen from below, thick middles are grey-blue bases and thin
   * edges glow where the light comes through; toward the horizon the clouds
   * shrink, flatten and sink into the haze. Lit by the rig's direct beam (warm
   * at dawn and dusk, warming the bases as the sun drops) and its skylight;
   * drifts and slowly re-forms with the trade wind. Returns colour and coverage.
   */
  private deck(d: V3, clearSky: V3, cheap = false): Node<"vec4"> {
    const y = max(d.y, 0.004);
    const lowH = float(1600);
    const dist = lowH.div(y);
    // Beyond a few kilometres, compress distance along the line of sight: far
    // clouds stand taller and fewer instead of crowding into slivers.
    const radial = dist.sub(max(dist.sub(3000), 0).mul(0.78));
    const p = d.xz.div(max(d.xz.length(), 0.0001)).mul(radial).sub(this.drift);
    // Fine detail fades with distance before it can alias into speckle.
    const near = smoothstep(14000, 3000, dist);
    const mid = smoothstep(30000, 9000, dist);
    const ev = this.evolve;
    const thr = float(0.5).sub(this.cover.mul(0.38)).sub(smoothstep(5000, 30000, dist).mul(0.1));
    // Coverage of the sky (km scale) and the cauliflower puffs inside it.
    // Coverage of the sky (km scale) and the cauliflower puffs inside it.
    const maskAt = (q: Node<"vec2">) =>
      mx_fractal_noise_float(vec3(q.mul(1 / 4200), ev), 2, 2.0, 0.5, 1).mul(0.5).add(0.5);
    const puffsAt = (q: Node<"vec2">) =>
      mx_worley_noise_float(q.mul(1 / 1150).add(vec2(ev.mul(0.31), ev.mul(-0.17)))).oneMinus();
    // The coverage barely changes over a few hundred metres, so offset samples
    // (lighting, line-of-sight slope) reuse this point's and look up only the puffs.
    const field = (q: Node<"vec2">, detail: boolean, mask: Node<"float"> = maskAt(q)): Node<"float"> => {
      let f: Node<"float"> = mask.mul(0.62).add(puffsAt(q).mul(0.55)).sub(0.24);
      if (detail) {
        const small = mx_noise_float(vec3(q.mul(1 / 330), ev.mul(1.3)));
        f = f.add(small.mul(0.13).mul(mid));
      }
      return f;
    };
    if (cheap) {
      // Reflections: coverage only, no puffs (this runs for every sea pixel).
      const f = mx_fractal_noise_float(vec3(p.mul(1 / 4200), ev), 2, 2.0, 0.5, 1).mul(0.5).add(0.5).mul(1.15).sub(0.1);
      const a = smoothstep(thr, thr.add(0.22), f).mul(smoothstep(0.0, 0.06, d.y)).mul(0.85);
      const sky = this.zenith.mul(0.5).add(this.horizon.mul(0.6));
      const c = mix(sky.mul(0.85).add(this.direct.mul(0.12)), clearSky, float(1).sub(exp(dist.mul(-1 / 22000))).mul(0.85));
      return vec4(mix(c, clearSky.mul(0.6), this.night.mul(0.7)), a);
    }
    // One layer, shaded as if it had depth. The field doubles as a height field:
    // thick middles stand tall, edges are thin. Toward the horizon a cloud's
    // near edge is the bottom of it on screen and its far edge the top, so the
    // field's slope along the line of sight separates flat grey bases from
    // sunlit domes; a sample toward the sun gives each puff a lit and a shaded side.
    const hdir = d.xz.div(max(d.xz.length(), 0.0001));
    const mask0 = maskAt(p).toVar();
    const f = field(p, true, mask0).toVar();
    const wisp = mx_noise_float(vec3(p.mul(1 / 110), ev.mul(2.0)));
    const edgeZone = smoothstep(thr.sub(0.12), thr.add(0.1), f).mul(smoothstep(thr.add(0.3), thr.add(0.05), f));
    f.addAssign(wisp.mul(0.12).mul(edgeZone).mul(near));
    const soft = float(0.16).add(float(0.2).mul(smoothstep(6000, 40000, dist)));
    const density = smoothstep(thr, thr.add(soft), f);
    const thick = smoothstep(thr.add(0.02), thr.add(0.28), f);
    const sunXZ = this.lightDir.xz.div(max(this.lightDir.xz.length(), 0.001));
    const lowSun = smoothstep(0.45, 0.05, this.lightDir.y);
    const reach = mix(float(200), float(560), lowSun);
    const fSun = field(p.add(sunXZ.mul(reach)), false, mask0);
    const lit = exp(max(fSun.sub(thr), 0).mul(-4.0)).mul(0.72).add(0.28);
    // Line-of-sight slope: more cloud beyond this point means we see its base.
    const span = clamp(dist.mul(0.05), 120, 900);
    const fFar = field(p.add(hdir.mul(span)), false, mask0);
    const fNear = f;
    const side = smoothstep(2500, 14000, dist);
    const baseness = mix(thick, smoothstep(-0.04, 0.08, fFar.sub(fNear)).mul(0.8).add(thick.mul(0.35)), side);

    const sky = this.zenith.mul(0.45).add(this.horizon.mul(0.6));
    const mu = clamp(dot(d, this.lightDir), -1, 1);
    // Forward scattering: thin cloud near the sun glows (silver lining).
    const forward = exp(float(1).sub(mu).mul(-6)).mul(2.4);
    const moonEdge = exp(float(1).sub(mu).mul(-14)).mul(1.4);
    const top = this.direct.mul(lit.mul(0.62).add(0.08).add(forward.mul(float(1).sub(thick)).mul(0.35))).add(sky.mul(0.74));
    // Bases: skylight from above, bounce from the sea, and the low sun's warm
    // light reaching underneath at dawn and dusk.
    const base = sky.mul(vec3(0.5, 0.56, 0.68)).add(this.direct.mul(lowSun.mul(0.3).add(0.03)).mul(lit.mul(0.5).add(0.5)));
    const lowCol = mix(top, base, clamp(baseness.mul(this.build.mul(0.15).add(0.85)), 0, 1)).toVar();
    // At night the clouds are dark shapes on the moonlit sky, edged with
    // moonlight only where they pass near the moon.
    const nightCol = clearSky.mul(float(0.76).add(moonEdge.mul(float(1).sub(thick)).mul(0.5)))
      .add(this.direct.mul(moonEdge.mul(0.08)));
    lowCol.assign(mix(lowCol, nightCol, this.night));
    // Aerial perspective: far clouds sink into the horizon haze, no hard line.
    const haze = float(1).sub(exp(dist.mul(-1 / 21000)));
    lowCol.assign(mix(lowCol, clearSky, haze.mul(0.72)));
    const fade = smoothstep(0.0, 0.07, d.y);
    const lowA = density.mul(fade).mul(float(1).sub(haze.mul(0.35))).mul(float(1).sub(this.night.mul(0.2)));

    // Cirrus: long fibres stretched along the wind, combed by a second layer.
    const hiH = float(9000);
    const q = d.xz.div(max(d.y, 0.02)).mul(hiH).sub(this.drift.mul(2.2));
    const along = vec2(q.x.mul(-0.924).add(q.y.mul(0.383)), q.x.mul(0.383).add(q.y.mul(0.924)));
    const fib = mx_fractal_noise_float(vec3(along.x.mul(1 / 11000), along.y.mul(1 / 700), ev.mul(0.5).add(3.0)), 2, 2.0, 0.55, 1);
    const comb = mx_noise_float(vec3(along.x.mul(1 / 2600), along.y.mul(1 / 240), 7.0)).mul(0.35).add(0.75);
    const patchy = mx_noise_float(vec3(q.mul(1 / 32000), ev.mul(0.3))).mul(0.5).add(0.5);
    const hiA = smoothstep(0.08, 0.55, fib.mul(comb).mul(patchy.mul(1.5))).mul(this.cirrus).mul(0.36)
      .mul(smoothstep(0.02, 0.15, d.y));
    const hiCol = mix(
      this.direct.mul(forward.mul(0.1).add(0.22)).add(sky.mul(1.05)),
      clearSky.mul(float(0.55).add(moonEdge.mul(0.5))),
      this.night,
    );
    const a = lowA.add(hiA.mul(float(1).sub(lowA)));
    const c = mix(hiCol, lowCol, lowA.div(max(a, 0.0001)));
    return vec4(c, a);
  }

  /**
   * Draw the cloud deck for this camera into a reduced-resolution target; the
   * sky sphere reads it back per screen pixel. The deck is soft, so a third of
   * the resolution costs a ninth of the work and looks the same.
   */
  renderDeck(renderer: WebGPURenderer, camera: PerspectiveCamera, width: number, height: number, scale: number): void {
    const w = Math.max(16, Math.round(width * scale));
    const h = Math.max(16, Math.round(height * scale));
    if (this.deckTarget.width !== w || this.deckTarget.height !== h) this.deckTarget.setSize(w, h);
    this.deckInvProj.value.copy(camera.projectionMatrixInverse);
    this.deckCamWorld.value.copy(camera.matrixWorld);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.deckTarget);
    this.deckQuad.render(renderer);
    renderer.setRenderTarget(prev);
  }

  /** Copy the weather into the uniforms. */
  setWeather(cover: number, cirrus: number, build: number, driftX: number, driftZ: number): void {
    this.cover.value = cover;
    this.cirrus.value = cirrus;
    this.build.value = build;
    this.drift.value.set(driftX, driftZ);
    this.evolve.value = Math.hypot(driftX, driftZ) / 5400;
  }

  /** Copy the blended rig and the camera into the uniforms. */
  update(light: SkyLight, lightDir: Vector3, yaw: number, pitch: number, fovDeg: number, aspect: number, dayPhase: number): void {
    const r = light.rig;
    this.zenith.value.set(...r.zenith);
    this.horizon.value.set(...r.horizon);
    this.below.value.set(...r.below);
    this.direct.value.set(...r.direct);
    this.halo.value = r.halo;
    this.lightDir.value.copy(lightDir);
    this.exposureScale.value = Math.pow(2, light.exposure);
    this.camYaw.value = -yaw;
    this.camPitch.value = pitch;
    this.camTanHalf.value = Math.tan((fovDeg * Math.PI) / 360);
    this.camAspect.value = aspect;
    this.starSpin.value = 2 * Math.PI * dayPhase;
  }

  /** Tell three the canvas holds a new picture. */
  pictureUpdated(): void {
    this.texture.needsUpdate = true;
    this.hasPicture.value = 1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicNodeMaterial).dispose();
    this.texture.dispose();
    this.deckTarget.dispose();
    (this.deckQuad.material as MeshBasicNodeMaterial).dispose();
  }
}
