/**
 * Sky, sun, moon and stars.
 *
 * Built on three's WebGPU SkyMesh addon (examples/jsm/objects/SkyMesh.js, r187),
 * a Preetham daylight model with clouds. SkyMesh has no moon or stars, so this
 * adds a moon disc and a seeded star field on top of its output. Its clouds run
 * on TSL `time`, which World binds to the world clock (see shaderTime.ts).
 *
 * @takram/three-atmosphere 0.19.1 was tried first. Its WebGPU entry fails at
 * module load on three r187: it reads `.layout.name` from a `struct()` result,
 * and r187's struct() returns a proxy with no `.layout`. Patching that in only
 * moved the failure to three-geospatial's FnLayout ("Unsupported layout type").
 * Its star data also loads from a remote URL by default.
 */
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Matrix3,
  Matrix4,
  Vector3,
} from "three";
import {
  Fn,
  cameraPosition,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  normalize,
  positionWorld,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, NodeMaterial } from "three/webgpu";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";

import type { StewardSky } from "./beings/stewardSky";

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Sinless 3D hash in [0, 1), the same on every GPU. */
const hash3 = Fn(([p]: [Node<"vec3">]) => {
  const q = fract(p.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
  q.addAssign(dot(q, q.yxz.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
});

export class Sky {
  readonly mesh: SkyMesh;
  readonly sunLight = new DirectionalLight(0xffffff, 3);
  readonly moonLight = new DirectionalLight(0x9fb4ff, 0);
  readonly ambient = new HemisphereLight(0xbfd8ff, 0x6b5a45, 0.6);

  /** 0 by day, 1 at full night. */
  private readonly night = uniform(0);
  /** 1 by day, 0 at night (for reflections on the SkyMesh path). */
  readonly daylightUniform = uniform(1);
  private readonly moonDir = uniform(new Vector3(0, -1, 0));
  /** Turns the star field with the day. */
  private readonly starRotation = uniform(new Matrix3());
  private readonly sunUp = new Color();
  private readonly spin = new Matrix4();
  private readonly pole = new Vector3(0, Math.sin(0.314), -Math.cos(0.314));

  constructor(steward?: StewardSky) {
    this.mesh = new SkyMesh();
    this.mesh.name = "Sky";
    this.mesh.scale.setScalar(20000);
    this.mesh.frustumCulled = false;
    this.mesh.turbidity.value = 3;
    this.mesh.rayleigh.value = 1.6;
    this.mesh.mieCoefficient.value = 0.004;
    this.mesh.mieDirectionalG.value = 0.85;
    this.mesh.cloudCoverage.value = 0.32;
    this.mesh.cloudDensity.value = 0.5;
    this.mesh.cloudElevation.value = 0.55;

    const material = this.mesh.material as NodeMaterial;
    const day = material.colorNode as Node<"vec4">;
    const night = this.night;
    const moonDir = this.moonDir;
    const starRotation = this.starRotation;

    material.colorNode = Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition));
      const color = day.rgb.toVar();

      // A deep blue night base, lighter near the horizon.
      const horizon = smoothstep(0.35, 0.0, max(dir.y, 0.0));
      color.addAssign(mix(vec3(0.0006, 0.0011, 0.0028), vec3(0.002, 0.0032, 0.0062), horizon).mul(night));

      // Stars: one candidate per cell of a grid on the turning celestial sphere.
      const sd = starRotation.mul(dir).mul(260.0);
      const cell = floor(sd);
      const h = hash3(cell);
      const jitter = vec3(hash3(cell.add(17.0)), hash3(cell.add(43.0)), hash3(cell.add(71.0))).mul(0.6).add(0.2);
      const d = length(fract(sd).sub(jitter));
      const bright = smoothstep(0.986, 1.0, h);
      const twinkle = hash3(cell.add(5.0)).mul(0.7).add(0.3);
      const star = smoothstep(0.12, 0.0, d).mul(bright).mul(twinkle).mul(1.2);
      const tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), hash3(cell.add(9.0)));
      const aboveHorizon = smoothstep(0.0, 0.12, dir.y);
      // The steward on the pole hides the stars behind it (src/world/beings/stewardSky.ts).
      const stewardLight = steward ? steward.shade(dir) : vec4(0, 0, 0, 0);
      color.addAssign(tint.mul(star).mul(night).mul(aboveHorizon).mul(float(1).sub(stewardLight.w)));

      // The moon: a lit disc with a soft halo.
      const cosMoon = dot(dir, moonDir);
      const disc = smoothstep(0.99994, 0.99997, cosMoon);
      const halo = max(cosMoon.sub(0.995), 0.0).mul(200.0).pow(3.0).mul(0.004);
      const moonUp = smoothstep(-0.02, 0.05, moonDir.y);
      color.addAssign(vec3(0.85, 0.88, 0.95).mul(disc.mul(0.9).add(halo)).mul(moonUp).mul(float(0.35).add(night.mul(0.65))));

      if (steward) color.mulAssign(float(1).sub(stewardLight.w.mul(steward.block)));
      color.addAssign(stewardLight.xyz);
      return vec4(color, 1.0);
    })();
    material.needsUpdate = true;

    this.sunLight.castShadow = true;
    this.sunLight.name = "Sun";
    this.moonLight.name = "Moon";
  }

  /**
   * Set the sky for given sun and moon directions (world-space unit vectors).
   * `dayPhase` turns the stars.
   */
  update(sun: Vector3, moon: Vector3, dayPhase: number): void {
    this.mesh.sunPosition.value.copy(sun);
    this.moonDir.value.copy(moon);

    const daylight = smooth(-0.12, 0.1, sun.y);
    this.night.value = 1 - daylight;
    this.daylightUniform.value = daylight;
    // The celestial pole sits above the northern horizon at the island's latitude.
    this.starRotation.value.setFromMatrix4(this.spin.makeRotationAxis(this.pole, -2 * Math.PI * dayPhase));

    // Sunlight: warm and weak near the horizon, white and strong high up.
    const sunUp = smooth(-0.02, 0.1, sun.y);
    const warmth = smooth(0.0, 0.4, sun.y);
    this.sunUp.setRGB(1.0, 0.62 + 0.36 * warmth, 0.38 + 0.56 * warmth);
    this.sunLight.color.copy(this.sunUp);
    this.sunLight.intensity = 3.2 * sunUp;

    // Moonlight, brightened from nature so a night reads as dark blue, not black.
    const moonUp = smooth(-0.02, 0.12, moon.y) * (1 - sunUp);
    this.moonLight.intensity = 0.3 * moonUp;

    // Sky fill: blue by day, deep blue by night, golden at the ends of the day.
    const golden = smooth(-0.08, 0.05, sun.y) * (1 - smooth(0.05, 0.35, sun.y));
    this.ambient.color.setRGB(
      0.55 * daylight + 0.05 + 0.3 * golden,
      0.68 * daylight + 0.07 + 0.15 * golden,
      0.9 * daylight + 0.16 + 0.04 * golden,
    );
    this.ambient.groundColor.setRGB(0.34 * daylight + 0.01, 0.28 * daylight + 0.012, 0.22 * daylight + 0.02);
    this.ambient.intensity = 0.12 + 0.33 * daylight;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as NodeMaterial).dispose();
  }
}
