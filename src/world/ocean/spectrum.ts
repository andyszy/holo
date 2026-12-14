import { mulberry32 } from "../prng";

const tau = 2 * Math.PI;
const g = 9.81;
const wind = 7;
const fetchMetres = 80000;
const peak = 22 * Math.cbrt(g * g / (wind * fetchMetres));
const alpha = 0.076 * (wind * wind / (g * fetchMetres)) ** 0.22;
export const PERIOD = 512;

function jonswap(w: number, wp: number, scale: number, gamma: number) {
  const width = w < wp ? 0.07 : 0.09;
  const d = (w - wp) / (width * wp);
  return scale * g * g * w ** -5 * Math.exp(-1.25 * (wp / w) ** 4) *
    gamma ** Math.exp(-0.5 * d * d);
}

/**
 * One travelling complex amplitude per bin, plus the integer harmonic
 * and inverse wave number. The GPU pairs each bin with its opposite.
 * Coefficients include the bin area for an unnormalised inverse transform.
 */
export function spectrum(seed: number, n: number, patch: number, fine: boolean) {
  const rand = mulberry32(seed);
  const data = new Float32Array(n * n * 4);
  const dk = tau / patch;
  const split = tau / 5;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i < n / 2 ? i : i - n) * dk;
      const z = (j < n / 2 ? j : j - n) * dk;
      const k = Math.hypot(x, z);
      if (!k || k >= dk * n * 0.49 || (k >= split) !== fine) continue;
      const w = Math.sqrt(g * k);
      // +X east, -Z north. Normalised cosine lobes around WSW and west.
      const along = (-0.92388 * x + 0.38268 * z) / k;
      const sea = jonswap(w, peak, alpha, 3.3) * (1 + along) ** 4 / (8.75 * Math.PI);
      const swell = jonswap(w, 0.83, 0.00029, 5) * ((1 - x / k) / 2) ** 20 * 1.27;
      // Convert dω dθ to dkx dkz with (dω/dk)/k.
      const density = (sea + swell) * g / (2 * w * k) * Math.exp(-((0.055 * k) ** 2));
      const r = 0.5 * dk * Math.sqrt(-2 * Math.log(1 - rand()) * density);
      const phase = tau * rand();
      data.set([r * Math.cos(phase), r * Math.sin(phase), Math.round(w * PERIOD / tau), 1 / k],
        4 * (j * n + i));
    }
  }
  return data;
}
