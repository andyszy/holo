import { DoubleSide } from "three";
import { attribute, color, mix, mx_fractal_noise_float, mx_noise_float, normalWorldGeometry, positionWorld, smoothstep, vec3 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { shaderDaylight } from "./shaderTime";
import { torchLight } from "./flashlight";

/** Continuous world-space basalt, with baked crevice occlusion and diffuse sky bounce. */
export function caveMaterial() {
  const material = new MeshBasicNodeMaterial({ side: DoubleSide });
  const p = positionWorld;
  const stone = attribute("stone", "vec3");
  const [ao, path, sky] = [stone.x, stone.y, stone.z];
  const mass = mx_fractal_noise_float(p.mul(1.25), 4, 2.17, 0.53, 1);
  const grain = mx_noise_float(p.mul(65));
  const grit = mx_noise_float(p.mul(220));
  const beds = p.y.add(p.x.mul(0.09)).add(p.z.mul(0.14)).add(mass.mul(0.19));
  const flow = mx_noise_float(vec3(p.x, beds.mul(6), p.z).mul(1.9));
  const seam = mx_noise_float(p.mul(vec3(1.7, 0.81, 1.7))).add(flow.mul(0.09)).add(grain.mul(0.025)).abs();
  const crack = smoothstep(0.005, 0.042, seam);
  const oxide = smoothstep(0.03, 0.5, mass.add(flow.mul(0.43)));
  const rock = mix(color(0x586477), color(0xbe7c4e), oxide);
  const fleck = smoothstep(0.33, 0.57, grain.add(grit.mul(0.38)));
  const strata = smoothstep(0.86, 1, beds.mul(18).add(flow).sin()).mul(oxide);
  const face = normalWorldGeometry;
  const light = face.dot(vec3(0.4, 0.72, 0.56)).mul(0.42).add(0.84);
  const dust = mix(color(0x80746a), color(0xc8ab82), smoothstep(-0.35, 0.45, mass));
  const moss = mix(color(0x46502b), color(0x98804b), mass.add(0.5).saturate());
  const weathered = mix(rock, moss, smoothstep(0.12, 0.89, path.negate().add(flow.mul(0.26))));
  const base = mix(weathered, dust, path.max(0).mul(ao));
  const pores = grain.mul(0.42).add(grit.mul(0.38)).add(flow.mul(0.44)).add(mass.mul(0.35)).add(1).max(0.2);
  const veins = strata.mul(0.37).add(fleck.mul(0.48)).add(crack.mul(0.66)).add(0.34);
  const ambient = mix(vec3(0.013, 0.024, 0.048), vec3(1.7, 1.48, 1.13),
    sky.pow(1.65).mul(shaderDaylight.mul(0.93).add(0.07)));
  material.colorNode = base.mul(pores).mul(veins).mul(ambient.mul(light).add(torchLight())).mul(ao);
  return material;
}
