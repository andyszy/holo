import {
  Box3,
  type Camera,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MathUtils,
  Matrix4,
  Mesh,
  Sphere,
  Vector3,
} from "three";
import { attribute, cameraPosition, mix, positionGeometry, smoothstep, time, uniform, varying, vec2, vec3, vertexIndex } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

import type { TierName } from "@/law/types";
import { gustAt, WIND_HEADING } from "./objects/wind";
import { mulberry32, Noise2D } from "./prng";
import { TIERS } from "./quality";
import { type IslandShape, MONKEYPOD_SITE } from "./island";
import { Ground } from "./scatter";
import type { Sky } from "./sky";

const PATCH = 4;
const PER_METRE = 9;
const STEPS = PATCH * PER_METRE;
const LOD_SPAN = 0.66;
const DETAIL_END = 16;
const FAR_BLADES = 4;
const FAR_VERTICES = FAR_BLADES * 5;
const FAR_INDICES = FAR_BLADES * 9;
const green = new Color(0x245039),
  olive = new Color(0x777b46),
  straw = new Color(0xb39260);

// The first four blades form the distant silhouette. Extra leaves curve
// through two intermediate sections and disappear before we trim the draw.
function tuft(seed: number) {
  const rand = mulberry32(seed ^ 0xd4a7);
  const geometry = new InstancedBufferGeometry();
  const positions: number[] = [],
    profiles: number[] = [],
    indices: number[] = [];
  for (let i = 0; i < 9; i++) {
    const detail = i >= FAR_BLADES;
    const angle = i * 2.4 + rand() * 0.28;
    const spread = ((i * 5) % 9) / 8;
    const height = 1.06 - spread * 0.38 + rand() * 0.15;
    const reach = 0.14 + spread * 0.68;
    const width = 0.005 + rand() * 0.0075;
    const hue = rand() - 0.5;
    const segments = detail ? 3 : 2;
    for (let j = 0; j <= segments; j++) {
      const t = j / segments;
      const k = positions.length / 3;
      const tip = j === segments;
      const vertex = (side: number) => {
        // Height-relative centre line, signed half-width in metres.
        positions.push(0.045 + reach * t * (0.18 + 0.82 * t), height * t - (j === 0 ? 0.085 : 0), side * width * (1 - t * t));
        profiles.push(Math.cos(angle), Math.sin(angle), reach * (0.18 + 1.64 * t) / height, hue);
      };
      vertex(tip ? 0 : -1);
      if (!tip) vertex(1);
      if (j > 0) {
        indices.push(k - 2, k - 1, k);
        if (!tip) indices.push(k, k - 1, k + 1);
      }
    }
  }
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("profile", new Float32BufferAttribute(profiles, 4));
  geometry.setIndex(indices);
  return geometry;
}

type Patch = {
  mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  bounds: Box3;
  canopy: Box3;
  roots: InstancedBufferAttribute;
  sizes: Float32Array;
};

export class Grass {
  readonly group = new Group();
  private readonly patches: Patch[] = [];
  private readonly material = new MeshBasicNodeMaterial({ side: DoubleSide });
  private readonly density = uniform(1);
  private readonly radius = uniform(34);
  private readonly beam = uniform(new Color());
  private readonly fill = uniform(new Color());
  private readonly light = uniform(new Vector3());
  private readonly frustum = new Frustum();
  private readonly projection = new Matrix4();
  private readonly eye = new Vector3();

  constructor(
    seed: number,
    shape: IslandShape,
    private readonly ground: Ground,
    tier: TierName,
  ) {
    const planting = tier === "high" ? this.ground : new Ground(shape);
    const root = attribute<"vec4">("rootSize", "vec4");
    const tint = attribute<"vec4">("tintRank", "vec4");
    const axis = attribute<"vec3">("axis", "vec3");
    const profile = attribute<"vec4">("profile", "vec4");
    const blade = positionGeometry;
    const view = cameraPosition.sub(root.xyz);
    // Each tuft has its own vanishing distance. Shrink into the ground
    // before dropping it from the draw, with no alpha test or sorting.
    const end = tint.w.div(this.density).sqrt().mul(LOD_SPAN).oneMinus().mul(this.radius);
    const distance = view.length();
    const detail = smoothstep(DETAIL_END - 4, DETAIL_END, distance).oneMinus();
    const fade = smoothstep(0, 4, end.sub(distance)).mul(vertexIndex.lessThan(FAR_VERTICES).select(1, detail));
    const size = root.w.mul(fade);
    const wind = vec2(WIND_HEADING[0], WIND_HEADING[1]);
    const along = root.xz.dot(wind);
    // The island's shared wind (0.35 lull .. 1.25 gust) rolls downwind over
    // several seconds: a gust leans the sward over and livens its waving.
    const breeze = gustAt(root.xyz);
    const gust = along.mul(0.69).sub(time.mul(2.85)).add(root.z.mul(0.35).sin()).sin();
    const flutter = along.mul(2.6).sub(time.mul(6.7)).add(axis.x).sin();
    const sway = gust.mul(breeze.mul(0.12).add(0.044)).add(flutter.mul(breeze.mul(0.06)))
      .add(breeze.sub(0.8).mul(0.28)).add(axis.z);
    const radial = axis.xy.mul(profile.x).add(vec2(axis.y.negate(), axis.x).mul(profile.y));
    const across = vec2(radial.y.negate(), radial.x);
    const centre = radial.mul(blade.x).add(wind.mul(sway.mul(blade.y.mul(blade.y))));
    const offset = centre.mul(size).add(across.mul(blade.z.mul(fade)));
    this.material.positionNode = root.xyz.add(vec3(offset.x, blade.y.mul(size), offset.y));

    // Tilt the blade normal with the tangent of the wind-bent centre
    // line. Opposite rolls at the two margins give a rounded cross section.
    const tip = blade.y.saturate();
    const slope = profile.z.add(wind.dot(radial).mul(sway).mul(tip).mul(2));
    const face = vec3(radial.x.negate(), slope, radial.y.negate()).normalize();
    // A slight twist keeps the two margins distinct even in overhead sun.
    const roll = across.mul(blade.z.sign().mul(0.63).add(profile.w.mul(0.7)));
    const normal = face.add(vec3(roll.x, 0, roll.y)).normalize();
    const eye = view.normalize();
    const incidence = normal.dot(this.light);
    const diffuse = incidence.abs().mul(0.76).add(incidence.max(0).mul(0.24)).add(0.12);
    const through = eye.dot(this.light).negate().saturate().pow(4).mul(tip);
    const key = vec3(diffuse).add(vec3(0.85, 0.66, 0.23).mul(through));
    const sky = this.fill.rgb.mul(normal.y.mul(0.32).add(0.76));
    const bisector = eye.add(this.light);
    const half = bisector.div(bisector.length().max(0.0001));
    const sheen = normal.dot(half).abs().pow(12).mul(0.095).mul(tip);
    const hue = profile.w.add(axis.x.mul(0.2));
    const leaf = tint.rgb.mul(vec3(0.34, -0.08, -0.29).mul(hue).add(1));
    const rootColor = leaf.mul(0.24).add(vec3(0.021, 0.023, 0.004));
    const tipColor = leaf.mul(1.32).add(vec3(0.105, 0.14, 0.018));
    const albedo = mix(rootColor, tipColor, tip);
    // Only the interpolated result reaches the fragment shader.
    this.material.colorNode = varying(albedo.mul(this.beam.rgb.mul(key).add(sky)).add(this.beam.rgb.mul(sheen)));
    this.material.lights = false;
    this.material.name = "Trade-wind grass";

    const rand = mulberry32(seed ^ 0x91a55);
    const noise = new Noise2D(seed ^ 0x731a);
    const color = new Color();
    const smooth = MathUtils.smoothstep;
    const cells = Array.from({ length: STEPS * STEPS }, (_, i) => i);
    for (let z0 = -88; z0 < 88; z0 += PATCH) {
      for (let x0 = -88; x0 < 88; x0 += PATCH) {
        const roots: number[] = [],
          axes: number[] = [],
          colors: number[] = [];
        // Shuffle a jittered grid so every prefix samples the whole patch.
        for (let n = cells.length; n > 0; n--) {
          const j = Math.floor(rand() * n);
          const cell = cells[j]!;
          cells[j] = cells[n - 1]!;
          cells[n - 1] = cell;
          const x = x0 + ((cell % STEPS) + rand()) / PER_METRE;
          const z = z0 + (Math.floor(cell / STEPS) + rand()) / PER_METRE;
          const h = planting.sample(x, z);
          if (h < 0.84 || h > 11.6 || planting.normal.y < 0.77) continue;
          const patch = noise.fbm(x * 0.048, z * 0.048, 3);
          const clump = noise.sample(x * 1.67, z * 1.67);
          const crest = smooth(-planting.crease, 0.025, 0.32);
          const gully = smooth(planting.crease, 0.015, 0.38);
          const exposure = 1 - planting.normal.y + crest * 0.115 + patch * 0.065;
          const soil = (1 - smooth(exposure, 0.13, 0.24)) * (1 - smooth(h + patch, 10.25, 11.55));
          const line = 1.48 + patch * 0.65 + noise.sample(x * 0.32, z * 0.32) * 0.36;
          const cover = smooth(h + clump * 0.26 - line, -0.36, 0.44);
          const dune = smooth(clump, 0.22, 0.63) * smooth(h, 0.84, 1.24);
          const site = MONKEYPOD_SITE;
          const d = Math.hypot(x - site.x, z - site.z);
          const shade = 1 - smooth(d, site.canopyRadius, site.canopyRadius + 3);
          const lawn = smooth(d, 2.5, 3.5) * (1 - shade * 0.18);
          // Keep the original dune population on the finer planting grid.
          if (rand() >= soil * lawn * (cover * 0.93 + (1 - cover) * dune * 0.33)) continue;
          const dry =
            0.54 * (1 - smooth(x, -32, 26)) +
            crest * 0.43 +
            smooth(h, 1.5, 11) * 0.36 -
            gully * 0.64 +
            patch * 0.52 +
            clump * 0.28 +
            (1 - cover) * 0.85 +
            (rand() - 0.5) * 0.23;
          color
            .copy(green)
            .lerp(olive, smooth(dry, 0.04, 0.73))
            .lerp(straw, smooth(dry, 0.68, 1.22))
            .lerp(green, shade * 0.73)
            .multiplyScalar(0.83 + rand() * 0.46);
          const height = MathUtils.lerp(0.29 + rand() * 0.45, 0.21 + rand() * 0.17, cover)
            * (1 + clump * 0.3 + gully * 0.22) * (1 - shade * 0.4);
          const lean = 0.2 + rand() * (0.17 + (1 - cover) * 0.38);
          const angle = rand() * Math.PI * 2;
          roots.push(x, h, z, height);
          axes.push(Math.cos(angle), Math.sin(angle), lean);
          colors.push(color.r, color.g, color.b, 0);
        }
        if (!roots.length) continue;
        const count = roots.length / 4;
        for (let i = 0; i < count; i++) colors[i * 4 + 3] = i / count;
        const geometry = tuft(seed ^ (x0 * 101 + z0));
        const positions = new InstancedBufferAttribute(new Float32Array(roots), 4);
        geometry.setAttribute("rootSize", positions);
        geometry.setAttribute("axis", new InstancedBufferAttribute(new Float32Array(axes), 3));
        geometry.setAttribute("tintRank", new InstancedBufferAttribute(new Float32Array(colors), 4));
        const mesh = new Mesh(geometry, this.material);
        this.group.add(mesh);
        const sizes = Float32Array.from({ length: count }, (_, i) => positions.getW(i));
        this.patches.push({ mesh, roots: positions, sizes, bounds: new Box3(), canopy: new Box3() });
      }
    }
    this.setTier(tier);
  }

  setTier(name: TierName) {
    const { ground } = this;
    this.density.value = TIERS[name].grassDensity;
    this.radius.value = TIERS[name].grassRadius;
    for (const { mesh, roots, sizes, bounds, canopy } of this.patches) {
      for (let i = 0; i < roots.count; i++) {
        const y = ground.sample(roots.getX(i), roots.getZ(i));
        roots.setY(i, y);
        roots.setW(i, y < 0.8 || y > 11.6 || ground.normal.y < 0.77 || ground.cut(roots.getX(i), roots.getZ(i)) ? 0 : sizes[i]!);
      }
      roots.needsUpdate = true;
      bounds.setFromBufferAttribute(roots);
      const reach = 2 * Math.max(...sizes) + 0.02;
      canopy.copy(bounds).expandByScalar(reach);
      mesh.geometry.boundingSphere = canopy.getBoundingSphere(new Sphere());
      mesh.frustumCulled = false; // Explicit, tighter box test in update().
    }
  }

  seek(sky: Sky) {
    const key = sky.sunLight.intensity >= sky.moonLight.intensity ? sky.sunLight : sky.moonLight;
    this.light.value.copy(key.position).normalize();
    this.beam.value.copy(key.color).multiplyScalar(key.intensity / Math.PI);
    this.fill.value.copy(sky.ambient.color).multiplyScalar(sky.ambient.intensity / Math.PI);
  }

  update(camera: Camera) {
    camera.getWorldPosition(this.eye);
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection, camera.coordinateSystem, camera.reversedDepth);
    for (const { mesh, bounds, canopy, roots } of this.patches) {
      const distance = bounds.distanceToPoint(this.eye);
      mesh.visible = distance < this.radius.value && this.frustum.intersectsBox(canopy);
      if (!mesh.visible) continue;
      // Inverse of the shader's rank-to-distance curve.
      const t = Math.min(1, (1 - distance / this.radius.value) / LOD_SPAN);
      mesh.geometry.instanceCount = Math.ceil(roots.count * this.density.value * t * t);
      mesh.geometry.setDrawRange(0, distance >= DETAIL_END ? FAR_INDICES : Infinity);
    }
  }

  dispose() {
    for (const { mesh } of this.patches) mesh.geometry.dispose();
    this.material.dispose();
  }
}
