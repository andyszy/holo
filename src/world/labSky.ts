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
import { BackSide, CanvasTexture, CustomToneMapping, LinearFilter, Mesh, SphereGeometry, Vector3 } from "three";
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
  min,
  mix,
  normalize,
  positionWorld,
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
import { MeshBasicNodeMaterial, type Node, type WebGPURenderer } from "three/webgpu";

import type { SkyLight } from "./cloudSky";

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

export function installFilmToneMapping(renderer: WebGPURenderer): void {
  const film = Fn(([color, exposure]: [V3, Node<"float">]) => {
    const lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
    const scotopic = vec3(0.55, 0.75, 1.15).mul(lum);
    const seen = mix(color, scotopic, nightVision.mul(0.7));
    return sRGBTransferEOTF(filmCurve(seen.mul(exposure)));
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

  /** Sky radiance for a world direction, in scene units (before tone mapping). */
  readonly radiance: (dir: V3) => V3;
  /** Analytic sky only (no clouds), in scene units. */
  readonly clearRadiance: (dir: V3) => V3;

  constructor(canvas: HTMLCanvasElement) {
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

    const sample = Fn(([dirIn]: [V3]) => {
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
      // Stars where the night sky is clear of cloud.
      const clearSky = analytic;
      const lum = (v: V3) => dot(v, vec3(0.2126, 0.7152, 0.0722));
      const rel = abs(lum(col).sub(lum(clearSky))).div(lum(clearSky).add(0.004));
      const open = float(1).sub(smoothstep(0.3, 1.2, rel));
      const ang = this.starSpin;
      const sd = vec3(
        dir.x.mul(cos(ang)).sub(dir.y.mul(sin(ang))),
        dir.x.mul(sin(ang)).add(dir.y.mul(cos(ang))),
        dir.z,
      ).mul(240.0);
      const cell = floor(sd);
      const h = hash3(cell);
      const jitter = vec3(hash3(cell.add(17.0)), hash3(cell.add(43.0)), hash3(cell.add(71.0))).mul(0.6).add(0.2);
      const dd = length(fract(sd).sub(jitter));
      const bright = smoothstep(0.984, 1.0, h);
      const twinkle = hash3(cell.add(5.0)).mul(0.7).add(0.3);
      const star = smoothstep(0.16, 0.0, dd).mul(bright).mul(twinkle).mul(0.7);
      const tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), hash3(cell.add(9.0)));
      const above = smoothstep(0.0, 0.1, dir.y);
      col.addAssign(tint.mul(star).mul(this.night).mul(above).mul(open));
      return col;
    });
    this.radiance = (dir: V3) => sample(dir) as V3;

    const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
    material.name = "CloudLabSky";
    material.colorNode = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition));
      const col = sample(dir);
      return vec4(col, 1.0);
    })();

    this.mesh = new Mesh(new SphereGeometry(20000, 32, 16), material);
    this.mesh.name = "CloudLabSky";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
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
  }
}
