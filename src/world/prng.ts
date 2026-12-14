/**
 * Seeded randomness. Scene code takes every random number from here so that the
 * same seed always builds the same world.
 */

/** mulberry32: a small, fast 32-bit PRNG. Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded 2D gradient (Perlin-style) noise in roughly [-1, 1]. */
export class Noise2D {
  private readonly perm: Uint8Array;
  private readonly gradX: Float32Array;
  private readonly gradY: Float32Array;

  constructor(seed: number) {
    const rand = mulberry32(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = p[i]!;
      p[i] = p[j]!;
      p[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]!;
    this.gradX = new Float32Array(256);
    this.gradY = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const a = rand() * Math.PI * 2;
      this.gradX[i] = Math.cos(a);
      this.gradY[i] = Math.sin(a);
    }
  }

  private dot(hash: number, x: number, y: number): number {
    return this.gradX[hash]! * x + this.gradY[hash]! * y;
  }

  /** Noise at (x, y). `period` makes it tile every `period` units when set. */
  sample(x: number, y: number, period = 0): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const wrap = (v: number) => (period > 0 ? ((v % period) + period) % period : v) & 255;
    const x0 = wrap(xi);
    const x1 = wrap(xi + 1);
    const y0 = wrap(yi);
    const y1 = wrap(yi + 1);
    const perm = this.perm;
    const h00 = perm[perm[x0]! + y0]!;
    const h10 = perm[perm[x1]! + y0]!;
    const h01 = perm[perm[x0]! + y1]!;
    const h11 = perm[perm[x1]! + y1]!;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const n00 = this.dot(h00, xf, yf);
    const n10 = this.dot(h10, xf - 1, yf);
    const n01 = this.dot(h01, xf, yf - 1);
    const n11 = this.dot(h11, xf - 1, yf - 1);
    const nx0 = n00 + (n10 - n00) * u;
    const nx1 = n01 + (n11 - n01) * u;
    return (nx0 + (nx1 - nx0) * v) * 1.41421356;
  }

  /** Fractal Brownian motion: several octaves of noise summed. */
  fbm(x: number, y: number, octaves: number, period = 0): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.sample(x * freq, y * freq, period > 0 ? period * freq : 0);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }
}
