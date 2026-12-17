import { heightAt } from "../../hooks/walkable";
import type { MeshCheck } from "../../hooks/gameplay";

/** North up, east right. Shade ramps by elevation and draw boarding points last. */
export function surfacePlan({ bounds: { min, max }, feature: { faces } }: MeshCheck) {
  const size = 512, stride = size * 3;
  const image = new Uint8Array(size * stride);
  const scale = 480 / Math.max(max[0] - min[0], max[2] - min[2], 0.01);
  const px = (x: number) => 256 + scale * (x - (min[0] + max[0]) / 2);
  const pz = (z: number) => 256 + scale * (z - (min[2] + max[2]) / 2);
  const point = (x: number, z: number, rgb: number) => {
    const i = z * stride + x * 3;
    image[i] = rgb >> 16;
    image[i + 1] = rgb >> 8;
    image[i + 2] = rgb;
  };
  for (let z = Math.ceil(pz(min[2])); z <= pz(max[2]); z++)
    for (let x = Math.ceil(px(min[0])); x <= px(max[0]); x++) point(x, z, 0x243046);
  for (const f of faces) {
    const xs = [f.a, f.b, f.c].map(p => px(p[0])), zs = [f.a, f.b, f.c].map(p => pz(p[2]));
    const right = Math.max(...xs), bottom = Math.max(...zs);
    for (let z = Math.ceil(Math.min(...zs)); z <= bottom; z++) {
      for (let x = Math.ceil(Math.min(...xs)); x <= right; x++) {
        const y = heightAt(f, (x - px(0)) / scale, (z - pz(0)) / scale);
        if (Number.isFinite(y)) point(x, z, 0x20a080 + 0x010100 * Math.round(80 * (y - min[1]) / Math.max(0.01, max[1] - min[1])));
      }
    }
  }
  for (const { a, b, edge } of faces) {
    if (edge === undefined) continue;
    const x = Math.round(px((a[0] + b[0]) / 2)), z = Math.round(pz((a[2] + b[2]) / 2));
    for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) if (i * i + j * j <= 36) point(x + i, z + j, 0xffba36);
  }
  return image;
}
