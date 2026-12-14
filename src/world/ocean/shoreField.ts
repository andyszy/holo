import { BufferAttribute, BufferGeometry, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from "three";

import { Noise2D } from "../prng";

/**
 * Texel centres cover the terrain square, rows run toward +Z.
 * R = signed depth (negative on land), G = signed metres offshore.
 * B = horizontal metres per metre of depth, A = broad surf variation.
 * The material substitutes open sea beyond the square.
 */
export function shoreField(heightAt: (x: number, z: number) => number, half: number, n = 256, seed = 0) {
  const step = (2 * half) / n;
  const depth = new Float32Array(n * n);
  const distance = new Float32Array(n * n);
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const i = z * n + x;
      const h = heightAt((x + 0.5) * step - half, (z + 0.5) * step - half);
      depth[i] = -h;
      distance[i] = 3 * half;
    }
  }

  // Seed both sides of each crossing by interpolating to sea level.
  function crossing(i: number, j: number) {
    const a = depth[i]!;
    const b = depth[j]!;
    if ((a < 0) === (b < 0)) return;
    const d = step * a / (a - b);
    distance[i] = Math.min(distance[i]!, d);
    distance[j] = Math.min(distance[j]!, step - d);
  }
  for (let i = 0; i < depth.length; i++) {
    if (i % n) crossing(i, i - 1);
    if (i >= n) crossing(i, i - n);
  }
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
  const noise = new Noise2D(seed ^ 0x53ea);
  const data = new Uint16Array(n * n * 4);
  for (let i = 0; i < depth.length; i++) {
    data[4 * i] = DataUtils.toHalfFloat(depth[i]!);
    const d = distance[i]!;
    data[4 * i + 1] = DataUtils.toHalfFloat(depth[i]! < 0 ? -d : d);
    if (d > 14) continue;
    const x = i % n;
    const z = Math.floor(i / n);
    // Average across a few texels so small hollows don't balloon the band.
    const dx = depth[i + Math.min(2, n - 1 - x)]! - depth[i - Math.min(2, x)]!;
    const dz = depth[i + Math.min(2, n - 1 - z) * n]! - depth[i - Math.min(2, z) * n]!;
    const slope = Math.hypot(dx, dz) / (4 * step);
    data[4 * i + 2] = DataUtils.toHalfFloat(1 / Math.max(0.032, slope));
    data[4 * i + 3] = DataUtils.toHalfFloat(noise.fbm(x * step / 7, z * step / 7, 3));
  }
  const field = new DataTexture(data, n, n, RGBAFormat, HalfFloatType);
  field.magFilter = field.minFilter = LinearFilter;
  field.needsUpdate = true;
  return field;
}

/**
 * The island mesh's own surface: its height grid of `segments` cells,
 * interpolated across the same two triangles per cell (split from +X,-Z to
 * -X,+Z) that island.ts draws. Sampling this rather than the smooth shape keeps
 * the sea's idea of depth on the drawn sand, so surf lines up with the edge.
 */
export function meshHeight(heightAt: (x: number, z: number) => number, half: number, segments: number) {
  const row = segments + 1;
  const step = 2 * half / segments;
  const heights = new Float32Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) heights[j * row + i] = heightAt(i * step - half, j * step - half);
  }
  return (x: number, z: number) => {
    const fx = Math.min(segments - 1e-6, Math.max(0, (x + half) / step));
    const fz = Math.min(segments - 1e-6, Math.max(0, (z + half) / step));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const a = heights[j * row + i]!;
    const b = heights[j * row + i + 1]!;
    const c = heights[(j + 1) * row + i]!;
    const d = heights[(j + 1) * row + i + 1]!;
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  };
}

/** Match the island's triangles exactly so a transparent film can drain over
 * the sand without hovering, including on the coarsest terrain grid. */
export function wetBeach(heightAt: (x: number, z: number) => number, half: number, segments: number) {
  const vertices: number[] = [];
  const step = 2 * half / segments;
  const row = segments + 1;
  const heights = new Float32Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      heights[j * row + i] = heightAt(i * step - half, j * step - half);
    }
  }
  function triangle(a: number, b: number, c: number) {
    const lo = Math.min(heights[a]!, heights[b]!, heights[c]!);
    const hi = Math.max(heights[a]!, heights[b]!, heights[c]!);
    if (lo > 0.2 || hi < -0.15) return;
    for (const k of [a, b, c]) {
      vertices.push((k % row) * step - half, heights[k]!, Math.floor(k / row) * step - half);
    }
  }
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const k = j * row + i;
      triangle(k, k + row, k + 1);
      triangle(k + 1, k + row, k + row + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices), 3));
  return geometry;
}
