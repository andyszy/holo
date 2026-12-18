import { Color, Group, InstancedMesh, Object3D } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mulberry32 } from "@/world/prng";
import { finish } from "./surfaces";

export function lane(z: number) {
  return z < 6 ? 0 : Math.sin((z - 6) * .43) * .46;
}

const depth = .36;
const start = -8.28;
const count = 86;

// Level across the slope, not along it. Each tread is supported by masonry
// down to the actual island, and the same heights drive the walker's feet.
export function pave(root: Group, ground: (x: number, z: number) => number) {
  const slabs = new InstancedMesh(new RoundedBoxGeometry(1, 1, 1, 1, .033), finish("stone"), 850);
  slabs.receiveShadow = slabs.castShadow = true;
  root.add(slabs);
  const levels: number[] = [];
  const crosses: { x: number; z: number; y: number }[] = [];
  function width(z: number) {
    if (z < -5.9) return 2.15;
    if (Math.abs(z) < 1.22) return 1.75;
    return 1.16;
  }
  function fit() {
    const rand = mulberry32(792);
    const pose = new Object3D();
    slabs.count = 0;
    crosses.length = 0;
    function lay(x: number, y: number, z: number, w: number, d: number) {
      for (const cap of [false, true]) {
        const h = cap ? .18 : 2.65;
        pose.position.set(x, y - h / 2 - (cap ? 0 : .16), z);
        pose.scale.set(w - (cap ? .009 : .048), h, d - (cap ? .007 : .016));
        pose.updateMatrix();
        const shade = new Color(cap ? "#c5b7a3" : "#84786a").multiplyScalar(.72 + rand() * .48);
        slabs.setColorAt(slabs.count, shade);
        slabs.setMatrixAt(slabs.count++, pose.matrix);
      }
    }
    for (let i = 0; i < count; i++) {
      const z = start + i * depth;
      let top = 0;
      for (const u of [-.94, 0, .94]) for (const v of [-.18, .18]) {
        top = Math.max(top, ground(lane(z) + u * width(z), z + v));
      }
      levels[i] = Math.ceil((top + .026) * 12) / 12;
    }
    function landing(lo: number, hi: number) {
      const top = Math.max(...levels.slice(lo, hi));
      levels.fill(top, lo, hi);
    }
    landing(0, 7);
    landing(20, 27);
    // Each cross street meets the whole width of a level landing. Start the
    // side steps from that paving, not the hillside a metre below it.
    for (const z of [-4, 4]) {
      landing(Math.floor((z - .74 - start) / depth), Math.ceil((z + .74 - start) / depth) + 1);
    }
    for (let i = 1; i < count; i++) levels[i] = Math.max(levels[i]!, levels[i - 1]! - .2);
    for (let i = count - 2; i >= 0; i--) levels[i] = Math.max(levels[i]!, levels[i + 1]! - .2);
    for (let i = 0; i < count; i++) {
      const z = start + i * depth;
      const w = width(z), n = w > 1.2 ? 4 : 3;
      let left = lane(z) - w;
      for (let j = 1; j <= n; j++) {
        const right = lane(z) - w + 2 * w * j / n + (j === n ? 0 : rand() * .34 - .17);
        lay((left + right) / 2, levels[i]!, z, right - left, depth);
        left = right;
      }
    }
    for (const s of [-1, 1]) for (const z of [-4, 4]) {
      const heights: number[] = [];
      // End the southeast paving before Tideframe's foundation.
      const treads = s > 0 && z > 0 ? 16 : 18;
      for (let i = 0; i < treads; i++) {
        const x = s * (1.34 + depth * i);
        heights.push(Math.max(ground(x, z - .55), ground(x, z + .55)) + .12);
      }
      if (s < 0 && z < 0) heights.fill(Math.max(...heights.slice(11, 16)), 11, 16);
      heights[0] = Math.max(heights[0]!, levels[Math.round((z - start) / depth)]! - .2);
      for (let i = 1; i < heights.length; i++) heights[i] = Math.max(heights[i]!, heights[i - 1]! - .2);
      for (let i = heights.length - 2; i >= 0; i--) heights[i] = Math.max(heights[i]!, heights[i + 1]! - .2);
      heights.forEach((y, i) => {
        const x = s * (1.34 + depth * i);
        crosses.push({ x, y, z });
        lay(x, y, z, depth, 1.48);
      });
    }
    slabs.instanceMatrix.needsUpdate = true;
    slabs.instanceColor!.needsUpdate = true;
    slabs.computeBoundingSphere();
  }
  function height(x: number, z: number) {
    const i = Math.round((z - start) / depth);
    if (i >= 0 && i < count && Math.abs(x - lane(start + i * depth)) <= width(start + i * depth)) return levels[i];
    if (Math.abs(Math.abs(z) - 4) <= .74) {
      return crosses.find(p => Math.abs(x - p.x) <= depth / 2 && Math.abs(z - p.z) <= .74)?.y;
    }
  }
  fit();
  function walk(x: number, z: number) {
    const y = height(x, z);
    if (y === undefined) return;
    const side = Math.abs(x) > 1.16 && Math.abs(Math.abs(z) - 4) <= .74;
    const offset = side ? depth * Math.sign(x) : depth;
    const other = (d: number) => side ? height(x + d, z) : height(x, z + d);
    const t = side ? (Math.abs(x) - 1.34) / depth : (z - start) / depth;
    const phase = t - Math.round(t);
    const next = other(phase < 0 ? -offset : offset) ?? y;
    return y + (next - y) * Math.abs(phase);
  }
  return { fit, height, walk };
}
