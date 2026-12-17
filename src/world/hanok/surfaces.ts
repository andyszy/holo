import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RepeatWrapping,
} from "three";
import { mulberry32, Noise2D } from "@/world/prng";

type Finish = "wood" | "stone" | "clay" | "plaster" | "earth" | "bark";

// A tileable height field doubles as the weathering in the diffuse colour.
export function finish(kind: Finish) {
  const size = 256;
  const pixels = new Uint8ClampedArray(size * size * 4);
  const noise = new Noise2D(604), random = mulberry32(271);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const u = i / size, v = j / size;
    const patch = noise.fbm(u * 4, v * 4, 4, 4);
    const pits = noise.fbm(u * 22, v * 22, 3, 22);
    const grit = random() - .5;
    let value: number;
    if (kind === "wood" || kind === "bark") {
      const warp = u + .024 * patch + .007 * pits;
      const grain = noise.sample(warp * 56, v * 4, 4);
      const ring = Math.sin(2 * Math.PI * (warp * 21 + grain * .22));
      value = kind === "wood" ? 174 + 69 * grain + 29 * ring + 71 * patch + 34 * grit
        : 140 + 93 * grain + 46 * ring + 79 * patch + 64 * grit;
    } else if (kind === "clay") {
      value = 185 + 65 * patch + 59 * pits + 35 * grit - (v < .06 ? 48 : 0);
    } else if (kind === "plaster") {
      value = 211 + 32 * patch + 37 * pits + 40 * grit;
    } else {
      const seam = Math.abs(noise.sample(u * 5, v * 5 + patch * .42, 5));
      value = 175 + 89 * patch + 82 * pits + (kind === "stone" ? 61 : 108) * grit;
      if (kind === "stone" && seam < .036) value -= 42 * (1 - seam / .036);
    }
    const offset = (j * size + i) * 4;
    pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = value;
    pixels[offset + 3] = 255;
  }
  const map = new DataTexture(new Uint8Array(pixels.buffer), size, size);
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return new MeshStandardMaterial({
    map, bumpMap: map, bumpScale: kind === "stone" ? .037 : kind === "wood" ? .012 : .019,
    roughness: kind === "clay" ? .51 : kind === "wood" ? .67 : .93,
  });
}
