import { poseAt, type Motion } from "../../hooks/motion";
import { rgbPng } from "../caveSection";

export function lapPreview(motion: Motion): Uint8Array {
  const width = 900, stride = 1 + width * 3;
  const image = Buffer.alloc(stride * width);
  const dot = (x: number, z: number, color: number) =>
    image.writeUIntBE(color, stride * Math.round(450 + z) + 1 + 3 * Math.round(450 + x), 3);
  for (let z = -450; z < 450; z++) for (let x = -450; x < 450; x++) {
    const d = Math.hypot(x, z);
    dot(x, z, d > 400 ? 0x101921 : d >= motion.inner && d <= motion.outer ? 0x288b90 :
      Math.max(Math.abs(x), Math.abs(z)) <= 140 ? 0x41594e : 0x173450);
  }
  for (let i = 0; i < 12; i++) {
    const p = poseAt(motion, (i / 12) * motion.period);
    const c = p.z / motion.radius, s = p.x / motion.radius;
    for (let u = -9; u <= 12; u++) for (let v = -5; v <= 5; v++) {
      if (u + 2 * Math.abs(v) <= 12)
        dot(p.x + c * u + s * v, p.z - s * u + c * v, i ? 0xe7ffff : 0xffb535);
    }
  }
  return rgbPng(width, width, image);
}
