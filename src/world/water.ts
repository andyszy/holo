/**
 * Ocean placeholder, adapted from three's WebGPU WaterMesh addon
 * (examples/jsm/objects/WaterMesh.js, r187).
 *
 * Two changes from the addon. First, its ripples run on TSL's `time`, which is
 * the renderer's own wall clock; here they run on world time, passed in through
 * uniforms, so a frame is a pure function of the clock. Second, the normal map is
 * generated from seeded noise instead of loaded from a JPEG.
 */
import {
  Color,
  DataTexture,
  LinearMipmapLinearFilter,
  LinearFilter,
  Mesh,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  Vector3,
} from "three";
import {
  Fn,
  cameraPosition,
  dot,
  float,
  length,
  max,
  mix,
  normalize,
  positionWorld,
  pow,
  reflect,
  reflector,
  texture,
  uniform,
  vec2,
} from "three/tsl";
import { NodeMaterial } from "three/webgpu";

import { Noise2D } from "./prng";

/** A tiling normal map of small waves, built from seeded noise. */
function makeWaveNormals(seed: number, size = 256): DataTexture {
  const noise = new Noise2D(seed);
  const period = 8;
  const height = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = (i / size) * period;
      const v = (j / size) * period;
      height[j * size + i] = noise.fbm(u, v, 4, period);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const strength = 2.2;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const l = height[j * size + ((i - 1 + size) % size)]!;
      const r = height[j * size + ((i + 1) % size)]!;
      const d = height[((j - 1 + size) % size) * size + i]!;
      const u = height[((j + 1) % size) * size + i]!;
      const nx = (l - r) * strength;
      const ny = (d - u) * strength;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const k = (j * size + i) * 4;
      data[k] = Math.round((nx / len) * 127.5 + 127.5);
      data[k + 1] = Math.round((ny / len) * 127.5 + 127.5);
      data[k + 2] = Math.round((nz / len) * 127.5 + 127.5);
      data[k + 3] = 255;
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** Ripple layers: [uv scale divisor, scroll speeds]. Mirrors WaterMesh's four samples. */
const LAYERS: { scale: Vector2; speed: Vector2 }[] = [
  { scale: new Vector2(103, 103), speed: new Vector2(1 / 17, 1 / 29) },
  { scale: new Vector2(107, 107), speed: new Vector2(1 / 19, -1 / 31) },
  { scale: new Vector2(8907, 9803), speed: new Vector2(1 / 101, 1 / 97) },
  { scale: new Vector2(1091, 1027), speed: new Vector2(-1 / 109, 1 / 113) },
];

export class Water {
  readonly mesh: Mesh;
  readonly sunDirection = uniform(new Vector3(0, 1, 0));
  readonly sunColor = uniform(new Color(1, 1, 1));
  readonly waterColor = uniform(new Color(0x0b3a4a));
  /** Per-layer scroll offsets, wrapped to [0, 1) on the CPU in double precision. */
  private readonly offsets = LAYERS.map(() => uniform(new Vector2()));
  private readonly mirror: ReturnType<typeof reflector>;
  private readonly normals: DataTexture;

  constructor(seed: number, resolutionScale: number, radius = 6000) {
    this.normals = makeWaveNormals(seed);
    const normalMap = texture(this.normals);
    const size = float(1.0);
    const distortionScale = float(3.7);

    const material = new NodeMaterial();
    material.name = "Water";
    // Rotate the mesh, not the geometry: the reflector takes its plane from the
    // mesh's orientation (local +Z is the mirror normal).
    this.mesh = new Mesh(new PlaneGeometry(radius * 2, radius * 2), material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.name = "Water";
    this.mesh.receiveShadow = true;

    const uvWorld = positionWorld.xz.mul(size);
    const [s0, s1, s2, s3] = LAYERS.map((layer, i) =>
      normalMap.sample(uvWorld.div(vec2(layer.scale.x, layer.scale.y)).add(this.offsets[i]!)),
    ) as [ReturnType<typeof normalMap.sample>, ReturnType<typeof normalMap.sample>, ReturnType<typeof normalMap.sample>, ReturnType<typeof normalMap.sample>];
    const noise = s0.add(s1).add(s2).add(s3);
    const n = noise.mul(0.5).sub(1);
    const surfaceNormal = normalize(n.xzy.mul(1.5, 1.0, 1.5));

    const worldToEye = cameraPosition.sub(positionWorld);
    const eyeDirection = normalize(worldToEye);
    const reflection = normalize(reflect(this.sunDirection.negate(), surfaceNormal));
    const direction = max(0.0, dot(eyeDirection, reflection));
    const specularLight = pow(direction, 100).mul(this.sunColor).mul(2.0);
    const diffuseLight = max(dot(this.sunDirection, surfaceNormal), 0.0).mul(this.sunColor).mul(0.5);
    const distance = length(worldToEye);
    const distortion = surfaceNormal.xz
      .mul(float(0.001).add(float(1.0).div(distance)))
      .mul(distortionScale);

    this.mirror = reflector({ resolutionScale });
    this.mesh.add(this.mirror.target);

    material.colorNode = Fn(() => {
      const mirror = this.mirror;
      mirror.uvNode = mirror.uvNode!.add(distortion) as never;
      const theta = max(dot(eyeDirection, surfaceNormal), 0.0);
      const rf0 = float(0.02);
      const reflectance = pow(float(1.0).sub(theta), 5.0).mul(float(1.0).sub(rf0)).add(rf0);
      const scatter = max(0.0, dot(surfaceNormal, eyeDirection)).mul(this.waterColor);
      return mix(
        diffuseLight.mul(this.sunColor).mul(0.3).add(scatter),
        mirror.rgb.add(specularLight),
        reflectance,
      );
    })();
  }

  set resolutionScale(v: number) {
    this.mirror.reflector.resolutionScale = v;
  }

  /** Move the ripples to world time `t` (seconds). */
  seek(t: number): void {
    LAYERS.forEach((layer, i) => {
      const fx = t * layer.speed.x;
      const fy = t * layer.speed.y;
      this.offsets[i]!.value.set(fx - Math.floor(fx), fy - Math.floor(fy));
    });
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as NodeMaterial).dispose();
    this.normals.dispose();
    this.mirror.reflector.dispose();
  }
}
