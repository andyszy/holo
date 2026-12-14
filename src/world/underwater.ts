/**
 * World wiring (once per World, then before renderer.render in renderScene):
 *
 *   private readonly immersion = new Underwater();
 *   // In the constructor:
 *   this.scene.fogNode = this.immersion.fogNode;
 *   // After seek, with the actual swimming camera:
 *   const { underwater, fogColor, density } = this.immersion.update(camera, this.water);
 *
 * update drives the persistent fog node too. No scene or material rebuild on
 * crossing the surface. The returned state is reused, so copy it if retained.
 */
import { Color, Vector3, type Camera } from "three";
import type { Node } from "three/webgpu";
import { Fn, If, fog, positionView, positionWorld, smoothstep, time, uniform, vec2, vec3 } from "three/tsl";
import type { Water } from "./water";

export class Underwater {
  private readonly eye = new Vector3();
  private readonly amount = uniform(0);
  private readonly tint = uniform(new Color());
  private readonly extinction = uniform(0.26);
  private readonly state = { underwater: 0, fogColor: this.tint.value, density: 0 };

  // Only evaluate interference below water. Modulate the near veil over
  // shallow submerged geometry, leaving distant fog and the window alone.
  private readonly litTint = Fn(() => {
    const tint = this.tint.rgb.toVar();
    If(this.amount.greaterThan(0), () => {
      const p = positionWorld;
      // Caustics: two nets at unrelated scales and angles drifting different
      // ways, each bent by a slow warp, dimmed patch by patch. The 32 s clock
      // wrap is a whole number of periods of every term, so nothing jumps.
      const t = time.mod(32).mul(Math.PI / 16);
      // (mx_noise does not compile inside the fog node here, so the warps are sums of sines.)
      const warp = vec2(
        p.x.mul(0.43).add(p.z.mul(0.21)).add(t).sin().add(p.z.mul(1.13).sub(p.x.mul(0.71)).sub(t.mul(2)).sin().mul(0.6)),
        p.z.mul(0.37).sub(p.x.mul(0.17)).sub(t).cos().add(p.x.mul(0.97).add(p.z.mul(0.83)).add(t.mul(3)).sin().mul(0.55)),
      ).toVar();
      // A finer warp at the scale of a few cells bends each strand, so the net
      // reads as rounded cells rather than a lattice of straight lines.
      warp.addAssign(vec2(
        p.x.mul(2.3).sub(p.z.mul(1.6)).add(t.mul(2)).sin().add(p.z.mul(3.1).add(p.x.mul(0.9)).sub(t.mul(3)).sin()),
        p.z.mul(2.1).add(p.x.mul(1.4)).sub(t.mul(2)).cos().add(p.x.mul(2.9).sub(p.z.mul(1.2)).add(t).sin()),
      ).mul(0.75));
      // Interference of two wave trains, each bent by its own noise warp so the
      // net is irregular; a second, finer net at another angle drifts across it.
      const layer = (ax: number, az: number, bx: number, bz: number, w: Node<"float">, speed: number) => {
        const x = p.x.mul(ax).add(p.z.mul(az)).add(w.mul(3.6)).sub(t.mul(speed)).sin();
        const z = p.x.mul(bx).add(p.z.mul(bz)).sub(w.mul(2.9)).add(t.mul(Math.round(speed * 0.6))).sin();
        return smoothstep(0, 0.16, x.add(z).abs()).oneMinus();
      };
      const c1 = layer(15, 2.3, -1.7, 12, warp.x, 7);
      const c2 = layer(6.1, -9.8, 10.4, 5.3, warp.y, -5);
      const net = c1.mul(0.75).add(c2.mul(0.5)).add(c1.mul(c2).mul(0.8));
      const patches = p.x.mul(0.09).add(p.z.mul(0.07).sin()).sin().mul(0.4).add(0.7);
      const light = net.mul(patches)
        .mul(smoothstep(-5, -1, p.y)).mul(smoothstep(-0.35, -0.12, p.y).oneMinus())
        .mul(smoothstep(2, 10, positionView.length()).oneMinus());
      tint.addAssign(vec3(0.16, 0.32, 0.28).mul(light).mul(this.tint.g).mul(1.8));
    });
    return tint;
  })();

  // Radial exponential fog, about 99% opaque at 20 m and half by 2.5 m. Retain a close
  // turquoise veil even on objects within arm's reach.
  readonly fogNode = fog(this.litTint, positionView.length().mul(this.extinction).negate().exp()
    .mul(0.9).oneMinus().mul(this.amount));

  update(camera: Camera, water: Water) {
    const eye = camera.getWorldPosition(this.eye);
    // Skip the spectrum evaluation at normal standing eye height.
    const level = Math.abs(eye.y) < 1.5 ? water.surfaceHeight(eye.x, eye.z) : 0;
    const f = Math.min(1, Math.max(0, 0.5 + (level - eye.y) / 0.22));
    const amount = f * f * (3 - 2 * f);
    this.amount.value = this.state.underwater = amount;
    this.state.density = this.extinction.value * Math.sqrt(amount);
    const light = Math.min(1, 0.035 + 9 * water.waterColor.value.g);
    // In scene-linear units, like the sunlit sand it veils: a dim veil over
    // bright sand only greys it, so the water's own colour has to be lit too.
    this.state.fogColor.setRGB(0.02, 0.62, 0.72).multiplyScalar(light);
    return this.state;
  }
}
