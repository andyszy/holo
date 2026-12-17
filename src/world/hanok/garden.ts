import {
  CanvasTexture, Color, CylinderGeometry, DoubleSide, Group, InstancedMesh,
  MeshStandardMaterial, Object3D, PlaneGeometry, Vector3,
} from "three";
import { mulberry32 } from "@/world/prng";
import { finish } from "./surfaces";

// A spray rather than a billboard of the whole crown: the gaps between
// individual leaves are also cut out of the sun's shadow.
function spray(maple: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(5831);
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.translate(128, 128);
    ctx.rotate(i * 2.4);
    const reach = 55 + rand() * 43;
    ctx.fillStyle = "#746954";
    ctx.fillRect(-1, -reach, 2, reach);
    for (let j = 0; j < 8; j++) {
      ctx.save();
      ctx.translate(0, -reach * (.2 + j * .11));
      ctx.rotate((j % 2 ? 1 : -1) * (.55 + rand() * .87));
      const length = 19 + rand() * 17;
      const tone = Math.round(132 + rand() * 122);
      ctx.fillStyle = `rgb(${tone},${tone},${tone})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      if (maple) {
        for (let k = -4; k <= 4; k++) {
          const a = k * .34;
          const r = length * (k % 2 ? .42 : 1 - Math.abs(k) * .108);
          ctx.lineTo(r * Math.sin(a), -length * .36 - r * Math.cos(a) * .7);
        }
      } else {
        ctx.bezierCurveTo(-13, -8, -8, -length * .78, 0, -length);
        ctx.bezierCurveTo(7, -length * .82, 12, -9, 0, 0);
      }
      ctx.fill();
      ctx.fillStyle = "#c9c190";
      ctx.fillRect(-.52, -length * .79, 1.04, length * .79);
      ctx.restore();
    }
    ctx.restore();
  }
  const map = new CanvasTexture(canvas);
  map.anisotropy = 4;
  return new MeshStandardMaterial({ map, alphaTest: .42, side: DoubleSide, roughness: .96 });
}

export function garden(root: Group, ground: (x: number, z: number) => number, block: (x: number, z: number, w: number, d: number) => void) {
  const rand = mulberry32(945);
  const timber = new InstancedMesh(new CylinderGeometry(.8, 1, 1, 12), finish("bark"), 1800);
  const green = new InstancedMesh(new PlaneGeometry(), spray(false), 10000);
  const red = new InstancedMesh(new PlaneGeometry(), spray(true), 10000);
  for (const mesh of [timber, green, red]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.count = 0;
    root.add(mesh);
  }
  const up = new Vector3(0, 1, 0), pose = new Object3D(), color = new Color();
  function add(mesh: InstancedMesh) {
    pose.updateMatrix();
    mesh.setColorAt(mesh.count, color);
    mesh.setMatrixAt(mesh.count++, pose.matrix);
  }
  function branch(a: Vector3, b: Vector3, radius: number) {
    pose.position.lerpVectors(a, b, .5);
    pose.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
    pose.scale.set(radius, a.distanceTo(b) + radius * .77, radius);
    color.set("#78523b");
    add(timber);
  }
  function foliage(p: Vector3, radius: number, maple: boolean, count: number, leafSize: number) {
    const hue = maple ? .008 + rand() * .074 : .19 + rand() * .075;
    for (let i = 0; i < count; i++) {
      const a = rand() * 6.28, r = Math.sqrt(rand()) * radius;
      const y = rand() * .86 - .33;
      pose.position.set(p.x + Math.cos(a) * r, p.y + y * radius, p.z + Math.sin(a) * r);
      pose.rotation.set(-.45 - rand() * 1.9, rand() * Math.PI, a, "YXZ");
      pose.scale.setScalar(leafSize * (.64 + rand() * .63));
      color.setHSL(hue + rand() * .027, maple ? .85 : .48, (maple ? .39 : .21) + y * .19 + rand() * .16);
      add(maple ? red : green);
    }
  }
  function tree(x: number, z: number, height: number, maple: boolean) {
    block(x, z, .4, .4);
    const base = new Vector3(x, ground(x, z) - .32, z);
    const lean = rand() * 6.28;
    for (let i = 0; i < 6; i++) {
      const u = x + .65 * Math.sin(i), v = z + .65 * Math.cos(i);
      branch(base.clone().addScaledVector(up, .54), new Vector3(u, ground(u, v) - .08, v), .127);
    }
    let trunk = base;
    for (let i = 0; i < 8; i++) {
      const fork = trunk.clone().add(new Vector3(.18 * Math.sin(lean + i), height * .124, .14 * Math.cos(lean + i)));
      branch(trunk, fork, .225 - i * .023);
      trunk = fork;
      if (i < 2) continue;
      for (let j = 0; j < 2; j++) {
        const a = lean + i * 2.4 + j * 3 + rand() * .68;
        const reach = height * (.14 + rand() * .14) * (i === 7 ? .46 : 1);
        const bend = fork.clone().add(new Vector3(Math.cos(a) * reach, .49 + rand() * .48, Math.sin(a) * reach));
        branch(fork, bend, .086 - i * .007);
        for (let k = -1; k <= 1; k++) {
          const b = a + k * .88;
          const tip = bend.clone().add(new Vector3(Math.cos(b) * reach * .74, rand() * .72, Math.sin(b) * reach * .74));
          branch(bend, tip, .036);
          for (let m = 0; m < 3; m++) {
            const c = b + m * 2.4;
            const end = tip.clone().add(new Vector3(.46 * Math.cos(c), rand() * .52, .46 * Math.sin(c)));
            branch(tip, end, .014);
            foliage(end, .52 + rand() * .28, maple, 13, .64);
          }
        }
      }
    }
  }
  tree(-3.5, -.45, 4.55, true);
  tree(4, -2, 5.18, false);
  tree(3.7, 7.6, 4.6, true);
  tree(-4.7, -7.7, 4.2, false);
  tree(4.7, -8.4, 3.74, true);
  tree(-4.2, 10, 5, false);
  tree(-2.8, 16.6, 3.96, true);
  tree(3.6, 19.7, 4.24, false);
  tree(-9.2, -1.86, 3.62, true);
  for (const s of [-1, 1]) for (let i = 0; i < 14; i++) {
    const x = -7.68 + rand() * .46, z = -4 + s * (.9 + rand() * .52);
    foliage(new Vector3(x, ground(x, z) + .31, z), .42, false, 15, .53);
  }
  for (const side of [-1, 1]) for (let i = 0; i < 125; i++) {
    const z = rand() * 28 - 9;
    if (Math.abs(Math.abs(z) - 4) < 1.1) continue;
    const x = side * (z > 10 ? 1.67 + rand() * .42 : 3.45 + rand() * 1.45);
    foliage(new Vector3(x, ground(x, z) + .19, z), .32, false, 12, .45);
  }
}
