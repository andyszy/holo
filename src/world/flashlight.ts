import {
  BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, Mesh, SphereGeometry,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { attribute, normalView, positionView, smoothstep, uniform, vec3 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import type { TierName } from "@/law/types";
import type { Walker } from "./walker";

const power = uniform(0);
const detail = uniform(0);

// The emitter is coaxial with the eye. The ordinary depth buffer is therefore
// also its exact occlusion test: no shadow pass, even for displaced surfaces.
export function torchLight() {
  const ray = positionView.normalize();
  const radius = ray.xy.length();
  const spot = smoothstep(0.13, 0.36, radius).oneMinus();
  const spill = smoothstep(0.12, 0.76, radius).oneMinus();
  const incidence = normalView.dot(ray.negate()).abs().mul(0.8).add(0.2);
  const range = positionView.dot(positionView);
  const flux = spot.mul(1.8).add(spill.mul(0.51)).mul(power).mul(incidence)
    .mul(smoothstep(64, 144, range).oneMinus()).div(range.mul(0.16).add(1));
  return vec3(1, 0.88, 0.67).mul(flux).mul(spot.mul(detail).add(1));
}

function housing(segments: number) {
  const parts: BufferGeometry[] = [];
  function paint(g: BufferGeometry, hex: number) {
    const c = new Color(hex);
    const rgb = [];
    for (let i = 0; i < g.getAttribute("position").count; i++) rgb.push(c.r, c.g, c.b);
    g.setAttribute("paint", new Float32BufferAttribute(rgb, 3));
    parts.push(g);
  }
  function band(z: number, length: number, back: number, front: number, hex: number) {
    paint(new CylinderGeometry(front, back, length, segments).rotateX(-Math.PI / 2).translate(0, 0, z), hex);
  }
  function glove(x: number, y: number, z: number, w: number, h: number, d: number, hex: number) {
    paint(new SphereGeometry(1, segments, 8).scale(w, h, d).translate(x, y, z), hex);
  }
  band(0.02, 0.26, 0.036, 0.036, 0x263442);
  band(-0.126, 0.05, 0.036, 0.061, 0xd18331);
  band(-0.18, 0.064, 0.061, 0.061, 0x323e4b);
  band(-0.212, 0.008, 0.063, 0.063, 0xffedb8);
  band(-0.222, 0.013, 0.064, 0.064, 0x151d26);
  for (let i = 0; i < (segments > 12 ? 5 : 2); i++) band(-0.15 - i * 0.011, 0.006, 0.065, 0.065, 0x151b22);
  band(-0.095, 0.009, 0.04, 0.04, 0x8796a0);
  glove(0, 0.034, -0.069, 0.014, 0.007, 0.017, 0x0c151a);
  glove(0, 0.041, -0.069, 0.007, 0.002, 0.009, 0x6fffd6);
  glove(0.045, -0.047, 0.05, 0.071, 0.083, 0.115, 0x202938);
  for (let i = 0; i < 4; i++) glove(-0.025, -0.028, -0.029 + i * 0.037, 0.038, 0.043, 0.023, 0x394452);
  glove(0.036, 0.025, 0.019, 0.032, 0.029, 0.077, 0x485464);
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return geometry;
}

export class Flashlight {
  readonly mesh = new Mesh(housing(28), new MeshBasicNodeMaterial());
  private level = 0;
  private high = true;

  constructor() {
    const m = this.mesh;
    m.name = "Hand torch";
    m.visible = false;
    m.layers.set(1);
    m.material.fog = false;
    const paint = attribute("paint", "vec3");
    const rim = normalView.z.abs().oneMinus().pow(3);
    m.material.colorNode = paint.mul(normalView.dot(vec3(-0.6, 0.78, 0.18)).mul(0.45).add(0.58))
      .add(rim.mul(0.065)).add(paint.mul(smoothstep(0.65, 1, paint.g)).mul(2));
  }

  update({ camera, inCave }: Walker, dt: number, tier: TierName) {
    const m = this.mesh;
    this.level = Math.max(0, Math.min(1, this.level + (inCave ? 1 : -1) * dt * 3.6));
    power.value = this.level ** 2 * (3 - 2 * this.level);
    m.visible = this.level > 0;
    if (!m.visible) return;
    if (this.high !== (tier === "high")) {
      this.high = !this.high;
      m.geometry.dispose();
      m.geometry = housing(this.high ? 28 : 10);
    }
    detail.value = this.high ? 0.25 : 0;
    const h = Math.tan(camera.fov * Math.PI / 360);
    const scale = Math.max(camera.near * 4, 0.27);
    m.scale.setScalar(scale * Math.min(1, camera.aspect));
    m.position.set(h * camera.aspect * 0.56, -h * (0.81 + 0.74 * (1 - power.value)), -1)
      .multiplyScalar(scale).applyQuaternion(camera.quaternion).add(camera.position);
    m.rotation.set(-0.06, 0.19, -0.18);
    m.quaternion.premultiply(camera.quaternion);
  }

  dispose() {
    power.value = 0;
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
