import {
  AdditiveBlending, type BufferGeometry, Color, DataTexture, Group, LinearFilter,
  Mesh, MeshBasicMaterial, PlaneGeometry, Sprite, SpriteMaterial, Vector3,
} from "three";
import type { MaterialGraph, Ref } from "@/hooks/materials";

// Estimate only the steady component. View-dependent highlights stay on the
// actual surface, and a time or daylight multiplier never leaves a ghost light.
export function steadyEmission(graph: MaterialGraph, geometry: BufferGeometry) {
  const cache = new Map<string, Vector3 | undefined>();
  function sample(ref?: Ref): Vector3 | undefined {
    if (typeof ref === "number") return new Vector3().setScalar(ref);
    if (Array.isArray(ref)) return new Vector3(...ref);
    if (!ref) return;
    if (cache.has(ref)) return cache.get(ref);
    const node = graph.nodes[ref]!;
    let value: Vector3 | undefined;
    if (node.op === "vertexColor") {
      const colors = geometry.attributes.color;
      value = new Vector3(1, 1, 1);
      if (colors) {
        const count = geometry.index?.count ?? colors.count;
        const rgb = new Vector3();
        value.setScalar(0);
        for (let i = 0; i < count; i++)
          value.add(rgb.fromBufferAttribute(colors, geometry.index?.getX(i) ?? i));
        value.divideScalar(count);
      }
    } else if (node.op === "add" || node.op === "multiply") {
      const a = sample(node.in?.a), b = sample(node.in?.b);
      if (node.op === "multiply") value = a && b && a.clone().multiply(b);
      else value = a && b ? a.clone().add(b) : a ?? b;
    }
    cache.set(ref, value);
    return value;
  }
  const rgb = sample(graph.out.emissive)?.clampScalar(0, 1);
  if (rgb && rgb.lengthSq() > 0) return new Color(rgb.x, rgb.y, rgb.z);
}

export function glowMap() {
  const data = new Uint8Array(64 * 64 * 4).fill(255);
  for (let i = 0; i < 64 * 64; i++) {
    const radius = Math.hypot(i % 64 - 31.5, Math.floor(i / 64) - 31.5) / 32;
    data[i * 4 + 3] = Math.round(255 * Math.max(0, 1 - radius) ** 2);
  }
  const map = new DataTexture(data, 64, 64);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function caveGlow(map: DataTexture, color: Color, center: Vector3, radius: number, floor: number) {
  const group = new Group();
  group.position.copy(center);
  const options = { map, color, blending: AdditiveBlending, depthWrite: false, transparent: true };
  const halo = new Sprite(new SpriteMaterial(options));
  halo.scale.setScalar(Math.min(4, radius * 3));
  group.add(halo);
  const spread = Math.min(5, radius * 4);
  const spill = new Mesh(new PlaneGeometry(spread, spread), new MeshBasicMaterial(options));
  spill.rotation.x = -Math.PI / 2;
  spill.position.y = floor + 0.005 - center.y;
  group.add(spill);
  return {
    group,
    update(fade: number) {
      group.visible = fade > 0;
      halo.material.opacity = 0.1 * fade;
      spill.material.opacity = 0.045 * fade;
    },
    dispose() {
      group.removeFromParent();
      halo.material.dispose();
      spill.material.dispose();
      spill.geometry.dispose();
    },
  };
}
