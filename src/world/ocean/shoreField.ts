import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from "three";

/**
 * Texel centres cover the terrain square, rows run toward +Z.
 * R = depth, G = approximate distance to land, both metres and zero on land.
 * The material substitutes open sea beyond the square.
 */
export function shoreField(heightAt: (x: number, z: number) => number, half: number, n = 256) {
  const step = (2 * half) / n;
  const depth = new Float32Array(n * n);
  const distance = new Float32Array(n * n);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x;
      const h = heightAt((x + 0.5) * step - half, (z + 0.5) * step - half);
      depth[i] = Math.max(0, -h);
      distance[i] = h >= 0 ? 0 : 3 * half;
    }
  }

  // Eight-neighbour chamfer transform. Approximate subpixel crossings
  // by placing the boundary halfway to the first dry cell.
  for (const s of [1, -1]) {
    for (let j = 0; j < n * n; j++) {
      const i = s === 1 ? j : n * n - 1 - j;
      const x = i % n;
      const prev = i - s * n;
      const diagonal = step * Math.SQRT2;
      let d = distance[i]!;
      if (x - s >= 0 && x - s < n) d = Math.min(d, distance[i - s]! + step);
      if (prev >= 0 && prev < n * n) {
        d = Math.min(d, distance[prev]! + step);
        if (x > 0) d = Math.min(d, distance[prev - 1]! + diagonal);
        if (x < n - 1) d = Math.min(d, distance[prev + 1]! + diagonal);
      }
      distance[i] = d;
    }
  }
  const data = new Uint16Array(n * n * 4);
  for (let i = 0; i < depth.length; i++) {
    data[4 * i] = DataUtils.toHalfFloat(depth[i]!);
    data[4 * i + 1] = DataUtils.toHalfFloat(Math.max(0, distance[i]! - step / 2));
  }
  const field = new DataTexture(data, n, n, RGBAFormat, HalfFloatType);
  field.magFilter = field.minFilter = LinearFilter;
  field.needsUpdate = true;
  return field;
}
