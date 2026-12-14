import { HalfFloatType, RepeatWrapping } from "three";
import { StorageBufferAttribute, StorageTexture, type Node } from "three/webgpu";
import {
  Fn, computeKernel, cos, float, invocationLocalIndex, max, sin, storage,
  textureStore, uint, uniform, uvec2, vec2, vec4, workgroupArray, workgroupBarrier, workgroupId,
} from "three/tsl";
import { PERIOD, spectrum } from "./spectrum";

type Index = Node<"uint">;
type Quad = Node<"vec4">;

function output(n: number) {
  const map = new StorageTexture(n, n);
  map.type = HalfFloatType;
  // Distance fades handle undersampling. Avoid four mip chains per frame.
  map.generateMipmaps = false;
  map.wrapS = map.wrapT = RepeatWrapping;
  return map;
}

// Two real transforms in each complex pair: IFFT(A + iB) = a + ib.
function pack(a: Node<"vec2">, b: Node<"vec2">) {
  return vec2(a.x.sub(b.y), a.y.add(b.x));
}

export function cascade(seed: number, n: number, patch: number, fine: boolean) {
  const displacement = output(n);
  const derivatives = output(n);
  const clock = uniform(0);
  const bins = spectrum(seed, n, patch, fine);
  const initial = storage(new StorageBufferAttribute(bins, 4), "vec4", n * n).toReadOnly();
  const rows = storage(new StorageBufferAttribute(n * n * 2, 4), "vec4", n * n * 2);
  const half = n / 2;

  function evolve(x: Index, y: Index) {
    const opposite = (i: Index) => uint(n).sub(i).mod(uint(n));
    const a = initial.element(y.mul(n).add(x)).toVar();
    const b = initial.element(opposite(y).mul(n).add(opposite(x))).toVar();
    const phase = a.z.mul(clock);
    // H(k,t) = h0(k) exp(-iωt) + conj(h0(-k)) exp(iωt).
    const h = vec2(
      a.x.add(b.x).mul(cos(phase)).add(a.y.add(b.y).mul(sin(phase))),
      a.y.sub(b.y).mul(cos(phase)).sub(a.x.sub(b.x).mul(sin(phase))),
    ).toVar();
    const ih = vec2(h.y.negate(), h.x);
    const signed = (i: Index) => float(i.add(half).mod(uint(n))).sub(half);
    const k = vec2(signed(x), signed(y)).mul(2 * Math.PI / patch);
    const chop = a.w.mul(1.38);
    const sx = ih.mul(k.x);
    const sz = ih.mul(k.y);
    const curvature = h.mul(chop.negate());
    return [
      vec4(pack(sx.mul(chop), sz.mul(chop)), pack(h, curvature.mul(k.x).mul(k.y))),
      vec4(pack(sx, sz), pack(curvature.mul(k.x).mul(k.x), curvature.mul(k.y).mul(k.y))),
    ] as const;
  }

  // One workgroup per line. Each lane owns one butterfly per stage.
  // Fuse evolution into row loads and texture writes into column stores.
  function transform(columns: boolean) {
    const kernel = computeKernel(Fn(() => {
      const t = invocationLocalIndex;
      const line = workgroupId.x;
      const lanes = [workgroupArray("vec4", n), workgroupArray("vec4", n)];
      // r187's WorkgroupInfoNode typings erase the element type.
      const at = (channel: number, i: Index) => (lanes[channel] as unknown as { element(index: Index): Quad }).element(i);
      const indices = [t, t.add(half)];
      let reversed: Index = uint(0);
      for (let bit = 1; bit < half; bit *= 2) {
        reversed = reversed.mul(2).add(t.div(uint(bit)).mod(uint(2)));
      }
      indices.forEach((i, j) => {
        const index = i.mul(n).add(line).mul(2);
        const pair = columns ? [rows.element(index), rows.element(index.add(1))] : evolve(i, line);
        const dest = reversed.mul(2).add(j);
        at(0, dest).assign(pair[0]!);
        at(1, dest).assign(pair[1]!);
      });
      workgroupBarrier();
      for (let span = 1; span < n; span *= 2) {
        const offset = t.mod(uint(span));
        const left = t.mul(2).sub(offset).toVar();
        const right = left.add(span).toVar();
        const angle = float(offset).mul(Math.PI / span);
        for (let channel = 0; channel < 2; channel++) {
          const a = at(channel, left).toVar();
          const b = at(channel, right).toVar();
          const rotated = b.mul(cos(angle)).add(b.yxwz.mul(vec4(-1, 1, -1, 1)).mul(sin(angle))).toVar();
          at(channel, left).assign(a.add(rotated));
          at(channel, right).assign(a.sub(rotated));
        }
        workgroupBarrier();
      }
      for (const i of indices) {
        const a = at(0, i).toVar();
        const b = at(1, i).toVar();
        if (columns) {
          const uv = uvec2(line, i);
          const xx = b.z.add(1);
          const zz = b.w.add(1);
          const jacobian = xx.mul(zz).sub(a.w.mul(a.w));
          const slope = b.xy.mul(vec2(zz, xx)).sub(b.yx.mul(a.w)).div(max(jacobian, 0.35));
          textureStore(displacement, uv, vec4(a.xzy, 0));
          textureStore(derivatives, uv, vec4(slope, jacobian, a.z));
        } else {
          const index = line.mul(n).add(i).mul(2);
          rows.element(index).assign(a);
          rows.element(index.add(1)).assign(b);
        }
      }
    })(), [half]);
    // Exact dispatch avoids an implicit per-thread return ahead of barriers.
    kernel.dispatchSize = [n, 1, 1];
    return kernel;
  }
  const passes = [transform(false), transform(true)];
  return {
    patch, n, displacement, derivatives, passes,
    // Single-point inverse transform for the swim camera. Only the long
    // cascade is queried. Conjugate partners double the real component.
    heightAt(x: number, z: number) {
      const k = 2 * Math.PI / patch;
      const limit = Math.min(half - 1, Math.ceil(patch / 5));
      let height = 0;
      for (let j = -limit; j <= limit; j++) {
        const row = ((j + n) % n) * n;
        for (let i = -limit; i <= limit; i++) {
          const idx = 4 * (row + ((i + n) % n));
          if (!bins[idx + 3]) continue;
          const angle = k * (i * x + j * z) - bins[idx + 2]! * clock.value;
          height += bins[idx]! * Math.cos(angle) - bins[idx + 1]! * Math.sin(angle);
        }
      }
      return 2 * height;
    },
    seek(t: number) {
      clock.value = (t % PERIOD) * (2 * Math.PI / PERIOD);
    },
    dispose() {
      for (const pass of passes) pass.dispose();
      displacement.dispose();
      derivatives.dispose();
    },
  };
}
