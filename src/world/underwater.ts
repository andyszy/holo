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
import { Fn, If, fog, positionView, positionWorld, smoothstep, time, uniform, vec3 } from "three/tsl";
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
      const t = time.mod(32).mul(Math.PI / 16);
      const warp = p.x.mul(4.2).add(p.z.mul(5.7)).add(t.mul(5)).sin();
      const x = p.x.mul(15).add(warp.mul(2)).sub(t.mul(7)).sin();
      const z = p.z.mul(12).sub(warp).add(t.mul(4)).sin();
      const light = smoothstep(0, 0.13, x.add(z).abs()).oneMinus()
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
