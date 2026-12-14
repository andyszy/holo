import {
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  MathUtils,
  Object3D,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mx_noise_float, positionGeometry, positionWorld, vec3 } from "three/tsl";
import { MeshStandardNodeMaterial } from "three/webgpu";

import type { TierName } from "@/law/types";
import { type IslandShape, MONKEYPOD_SITE, TERRAIN_HALF_SIZE } from "./island";
import { mulberry32, Noise2D } from "./prng";
import { TIERS } from "./quality";

/** Sample the same heightAt grid and b-c diagonal as island.buildGeometry.
 * The analytic surface can differ from the rendered one by an entire pebble. */
export class Ground {
  private segments = 0;
  private cell = 0;
  private heights = new Float32Array();
  private creases = new Float32Array();
  readonly normal = new Vector3();
  crease = 0;

  constructor(source: BufferGeometry | IslandShape) {
    if ("getAttribute" in source) {
      this.setGeometry(source);
      return;
    }
    // Starting on a lower tier still needs the same planting grid. Rebuild
    // only heights and crease inside the planting area plus a 3-cell margin.
    this.segments = TIERS.high.islandSegments;
    this.cell = (2 * TERRAIN_HALF_SIZE) / this.segments;
    const stride = this.segments + 1;
    const h = new Float32Array(stride * stride);
    const edge = Math.floor((TERRAIN_HALF_SIZE - 88) / this.cell) - 3;
    for (let j = edge; j <= this.segments - edge; j++) {
      for (let i = edge; i <= this.segments - edge; i++) {
        h[j * stride + i] = source.heightAt(i * this.cell - TERRAIN_HALF_SIZE, j * this.cell - TERRAIN_HALF_SIZE);
      }
    }
    this.heights = h;
    this.creases = new Float32Array(h.length);
    for (let k = 3 * stride; k < h.length - 3 * stride; k++) {
      const lap = (h[k - 3]! + h[k + 3]! + h[k - 3 * stride]! + h[k + 3 * stride]!) / 4 - h[k]!;
      this.creases[k] = MathUtils.clamp(lap / (0.35 * 3 * this.cell), -1, 1);
    }
  }

  setGeometry(geometry: BufferGeometry) {
    const positions = geometry.getAttribute("position");
    this.segments = Math.sqrt(positions.count) - 1;
    this.cell = (2 * TERRAIN_HALF_SIZE) / this.segments;
    this.heights = new Float32Array(positions.count);
    this.creases = new Float32Array(geometry.getAttribute("crease").array);
    for (let i = 0; i < positions.count; i++) this.heights[i] = positions.getY(i);
  }

  sample(x: number, z: number) {
    const u = (x + TERRAIN_HALF_SIZE) / this.cell;
    const v = (z + TERRAIN_HALF_SIZE) / this.cell;
    const i = Math.floor(u),
      j = Math.floor(v);
    const s = this.segments + 1;
    const k = j * s + i;
    const h = this.heights;
    const a = h[k]!,
      b = h[k + 1]!,
      c = h[k + s]!,
      d = h[k + s + 1]!;
    const first = u - i + v - j <= 1;
    const dx = first ? b - a : d - c;
    const dz = first ? c - a : d - b;
    this.normal.set(-dx, this.cell, -dz).normalize();
    const y = first ? a + dx * (u - i) + dz * (v - j) : d + dx * (u - i - 1) + dz * (v - j - 1);
    const crease = this.creases;
    const top = MathUtils.lerp(crease[k]!, crease[k + 1]!, u - i);
    const bottom = MathUtils.lerp(crease[k + s]!, crease[k + s + 1]!, u - i);
    this.crease = MathUtils.lerp(top, bottom, v - j);
    return y;
  }
}

function basalt(seed: number, detail: number) {
  const geometry = new IcosahedronGeometry(1, detail);
  const noise = new Noise2D(seed);
  const p = geometry.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    // Displace coincident corners identically so the faceted stone stays closed.
    const scale = 1 + 0.23 * noise.fbm(1.7 * x + y, 2 * z - y, 3) + 0.11 * noise.sample(5 * y, 4 * x + z);
    p.setXYZ(i, x * scale + 0.13 * y, MathUtils.clamp(y * scale, -0.44, 0.83 + 0.17 * x), z * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function driftwood() {
  const trunk = new CylinderGeometry(0.064, 0.108, 2, 10, 6);
  const p = trunk.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i);
    p.setX(i, p.getX(i) + 0.09 * t * t);
    p.setZ(i, p.getZ(i) + 0.024 * Math.sin(4 * t));
  }
  trunk.rotateZ(-Math.PI / 2);
  const stub = new CylinderGeometry(0.026, 0.058, 0.34, 7).rotateZ(-0.72).translate(-0.31, 0.12, 0);
  const log = mergeGeometries([trunk, stub]);
  log.computeVertexNormals();
  trunk.dispose();
  stub.dispose();
  return log;
}

type Spot = { x: number; z: number; yaw: number; scale: Vector3; color: Color; lift: number };

export class Scatter {
  readonly group = new Group();
  private readonly batches: { mesh: InstancedMesh; spots: Spot[]; counts: Record<TierName, number> }[] = [];
  private readonly stone = new MeshStandardNodeMaterial({ roughness: 0.89 });
  private readonly wood = new MeshStandardNodeMaterial({ roughness: 0.96 });

  constructor(
    seed: number,
    shape: IslandShape,
    private readonly ground: Ground,
    tier: TierName,
  ) {
    const rand = mulberry32(seed ^ 0xb45a17);
    const field = new Noise2D(seed ^ 0x51e11);
    const p = positionWorld;
    this.stone.colorNode = vec3(
      mx_noise_float(p.mul(4))
        .mul(0.38)
        .add(mx_noise_float(p.mul(48)).mul(0.26))
        .add(1),
    );
    this.wood.colorNode = vec3(
      mx_noise_float(positionGeometry.mul(vec3(3, 60, 60)))
        .mul(0.36)
        .add(mx_noise_float(p.mul(3)).mul(0.32))
        .add(1),
    );

    const occupied: Spot[] = [];
    for (const kind of ["boulder", "log", "rock", "beach"] as const) {
      const counts = {
        boulder: { high: 7, medium: 7, low: 7 },
        log: { high: 6, medium: 6, low: 6 },
        rock: { high: 64, medium: 44, low: 22 },
        beach: { high: 480, medium: 300, low: 120 },
      }[kind];
      const geometry =
        kind === "log" ? driftwood() : basalt(seed + counts.high, kind === "boulder" ? 5 : kind === "rock" ? 2 : 0);
      geometry.computeBoundingSphere();
      const sphere = geometry.boundingSphere!;
      const extent = sphere.center.length() + sphere.radius;
      const spots: Spot[] = [];
      for (let trial = 0; trial < 40000 && spots.length < counts.high; trial++) {
        const x = (rand() - 0.5) * 166,
          z = (rand() - 0.5) * 166;
        const h = shape.heightAt(x, z);
        if (kind === "log" && (h < 0.44 || h > 1.13)) continue;
        if (kind === "beach" && (h < -0.18 || h > 1.23 || field.sample(x * 0.46, z * 0.46) < rand() - 0.62)) continue;
        if (kind === "boulder" && (spots.length < 3 ? h < 0.88 || h > 1.65 : h < 2.5 || h > 10)) continue;
        if (kind === "rock" && h < 1.5) continue;
        const dx = shape.heightAt(x + 0.5, z) - shape.heightAt(x - 0.5, z);
        const dz = shape.heightAt(x, z + 0.5) - shape.heightAt(x, z - 0.5);
        if (kind === "rock" && h < 10.6 && Math.hypot(dx, dz) < 0.62) continue;
        if (occupied.some((s) => Math.hypot(s.x - x, s.z - z) < (kind === "beach" ? 1.3 : 5))) continue;
        const log = kind === "log";
        const shell = kind === "beach" && rand() < 0.36;
        const r =
          kind === "boulder"
            ? 0.78 + rand() * 0.85
            : kind === "rock"
              ? 0.16 + rand() * 0.36
              : shell
                ? 0.018 + rand() * 0.022
                : 0.024 + rand() ** 2 * 0.083;
        const spot = {
          x,
          z,
          yaw: log ? Math.atan2(dx, dz) + (rand() - 0.5) * 0.65 : rand() * Math.PI * 2,
          scale: log
            ? new Vector3(0.64 + rand() * 0.75, 0.7 + rand() * 0.5, 1)
            : new Vector3(r, r * (shell ? 0.24 : 0.48 + rand() * 0.45), r * (0.56 + rand() * 0.43)),
          color: new Color(log ? 0xc3a885 : shell ? 0xffe6cd : 0x39383a).lerp(
            new Color(log ? 0xeee0c9 : shell ? 0xdb9674 : 0x807063),
            rand() ** 2,
          ),
          lift: log ? 0.052 : kind === "beach" ? 0 : -0.09 * r,
        };
        // Include the entire tilted object, even after a change of terrain tier.
        const clearance = kind === "boulder" ? 6 : 2.5;
        const { scale } = spot;
        const radius = extent * Math.max(scale.x, scale.y, scale.z);
        if (Math.hypot(x - MONKEYPOD_SITE.x, z - MONKEYPOD_SITE.z) < clearance + radius) continue;
        spots.push(spot);
        if (log || kind === "boulder") occupied.push(spot);
      }
      const mesh = new InstancedMesh(geometry, kind === "log" ? this.wood : this.stone, spots.length);
      mesh.name = kind;
      mesh.castShadow = kind === "boulder";
      mesh.receiveShadow = true;
      spots.forEach((spot, i) => mesh.setColorAt(i, spot.color));
      this.group.add(mesh);
      this.batches.push({ mesh, spots, counts });
    }
    this.setTier(tier);
  }

  setTier(name: TierName) {
    const { ground } = this;
    const up = new Vector3(0, 1, 0);
    const pose = new Object3D();
    for (const { mesh, spots, counts } of this.batches) {
      mesh.count = Math.min(counts[name], spots.length);
      for (let i = 0; i < mesh.count; i++) {
        const { x, z, yaw, scale, lift } = spots[i]!;
        pose.position.set(x, ground.sample(x, z) + lift, z);
        pose.quaternion.setFromUnitVectors(up, ground.normal);
        pose.rotateY(yaw);
        pose.scale.copy(scale);
        pose.updateMatrix();
        mesh.setMatrixAt(i, pose.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  dispose() {
    for (const { mesh } of this.batches) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.stone.dispose();
    this.wood.dispose();
  }
}
