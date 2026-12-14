import { PlaneGeometry } from "three";
import type { Node } from "three/webgpu";
import {
  cameraPosition, cos, dot, float, length, modelPosition, positionGeometry, sin,
  smoothstep, texture, uniform, varying, vec2, vec3, vec4,
} from "three/tsl";
import { mulberry32 } from "../prng";
import { cascade } from "./fft";

export type Tier = "high" | "medium" | "low";

export function oceanGrid(tier: Tier) {
  const cells = { high: 316, medium: 224, low: 142 }[tier];
  const step = 84 / cells;
  const geometry = new PlaneGeometry(2, 2, cells, cells).rotateX(-Math.PI / 2);
  const p = geometry.getAttribute("position");
  // A single continuous grid, nearly uniform in the centre, with most of
  // the expansion reserved for the last few rows near the horizon.
  const stretch = (x: number) => 42 * x + 250 * x ** 3 + 5708 * x ** 13;
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, stretch(p.getX(i)), 0, stretch(p.getZ(i)));
  }
  return { geometry, step };
}

export const rest = positionGeometry.xz.add(modelPosition.xz);
export const restUV = varying(rest);
const range = length(cameraPosition.xz.sub(rest));
const fade = (end: number) => smoothstep(end * 0.35, end, range).oneMinus();

export function fftSurface(seed: number, tier: Tier) {
  const n = tier === "high" ? 256 : 128;
  const long = cascade(seed, n, 240, false);
  const short = cascade(seed ^ 0x61bd5, n, 32, true);
  const uv = (patch: number) => restUV.div(patch).add(0.5 / n);
  const sample = (c: typeof long) => texture(c.displacement, rest.div(c.patch).add(0.5 / n)).level(float(0)).xyz;
  const displacement = sample(long).mul(fade(460)).add(sample(short).mul(fade(48)));
  const far = texture(long.derivatives, uv(long.patch));
  const near = texture(short.derivatives, uv(short.patch));
  const detail = varying(fade(175));
  const slope = far.xy.mul(varying(fade(1350))).add(near.xy.mul(detail));
  // Require a compressed swell crest first. Short chop can intensify
  // a breaker, but never seed isolated flecks in the troughs.
  const compression = (sample: Node<"vec4">) => smoothstep(0.56, 0.75, sample.z).oneMinus()
    .mul(smoothstep(0, 0.22, sample.w));
  // Sample upwind to extend a faint tail downwind of the breaking crest.
  const upwind = texture(long.derivatives, uv(long.patch).add(vec2(1.1, -0.46).div(long.patch)));
  const jacobian = far.z.mul(near.z.sub(1).mul(detail).add(1));
  const breaker = compression(far).mul(smoothstep(0.48, 0.68, jacobian).oneMinus());
  const foam = breaker.add(compression(upwind).mul(0.24)).mul(varying(fade(400)));
  return {
    displacement, slope, foam,
    passes: [...long.passes, ...short.passes],
    seek(t: number) { long.seek(t); short.seek(t); },
    dispose() { long.dispose(); short.dispose(); },
  };
}

export function gerstnerSurface(seed: number) {
  const rand = mulberry32(seed);
  const tau = 2 * Math.PI;
  const waves = [
    [88, 0.14], [49, 0.115], [32, 0.135], [23, 0.105], [16, 0.08],
    [10, 0.055], [6.5, 0.043], [4, 0.026], [2.6, 0.019], [1.4, 0.012],
  ] as const;
  let displacement: Node<"vec3"> = vec3(0);
  let derivatives: Node<"vec4"> = vec4(0);
  const phases = waves.map(([wavelength, amplitude], i) => {
    const angle = Math.PI - 0.39 + (rand() - 0.5) * (i === 0 ? 0.35 : 1.85);
    const dir = vec2(Math.cos(angle), Math.sin(angle));
    const k = tau / wavelength;
    const start = rand() * tau;
    const phase = uniform(start);
    const theta = dot(rest, dir).mul(k).add(phase);
    const amp = fade(wavelength * 13).mul(amplitude);
    const h = cos(theta).mul(amp);
    const lateral = dir.mul(sin(theta)).mul(amp).negate();
    displacement = displacement.add(vec3(lateral.x.mul(1.45), h, lateral.y.mul(1.45)));
    derivatives = derivatives.add(vec4(lateral.mul(k), h.mul(k * 1.45), float(0)));
    return { start, phase, omega: Math.sqrt(9.81 * k) };
  });
  const d = varying(derivatives);
  return {
    displacement, slope: d.xy, foam: smoothstep(0.26, 0.39, d.z),
    passes: [],
    seek(t: number) {
      for (const { start, phase, omega } of phases) phase.value = start - (t * omega) % tau;
    },
    dispose() {},
  };
}
