import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, SphereGeometry,
  DoubleSide, Float32BufferAttribute, Group, InstancedMesh, Mesh, MeshStandardMaterial,
  Object3D, PlaneGeometry, SRGBColorSpace, Vector3,
} from "three";
import { mulberry32 } from "@/world/prng";
import { shaderDaylight } from "@/world/shaderTime";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { garden } from "./garden";
import { finish } from "./surfaces";

export function build(root: Group, ground: (x: number, z: number) => number) {
  const random = mulberry32(135);
  const stone = ["#a59480", "#938575", "#baaa93", "#897d71", "#b3a597"];
  const tile = ["#394455", "#475162", "#364151", "#4c5560"];
  const wood = "#b86539", beam = "#85452b", plaster = "#fff0d0";
  const pick = (a: string[]) => a[Math.floor(random() * a.length)]!;
  const shapes = {
    box: new BoxGeometry(), post: new CylinderGeometry(1, 1, 1, 10),
    crown: new SphereGeometry(1, 20, 14), glow: new CylinderGeometry(.8, .8, 1, 16),
    paper: new BoxGeometry(), granite: new RoundedBoxGeometry(1, 1, 1, 1, .066),
    plaster: new BoxGeometry(), clay: new CylinderGeometry(.94, 1, 1, 9),
    horizontal: new BoxGeometry(),
  };
  const coords = shapes.horizontal.getAttribute("uv");
  for (let i = 0; i < coords.count; i++) coords.setXY(i, coords.getY(i), coords.getX(i));
  type Kind = keyof typeof shapes;
  const batches = new Map<Kind, { pose: Object3D; color: Color }[]>();
  const obstacles: [number, number, number, number][] = [];
  let ox = 0, oy = 0, oz = 0, yaw = 0;
  function frame(x: number, z: number, angle = 0) {
    ox = x; oz = z; yaw = angle; oy = ground(x, z);
  }
  function point(x: number, y: number, z: number) {
    return new Vector3(ox + x * Math.cos(yaw) + z * Math.sin(yaw), oy + y, oz + z * Math.cos(yaw) - x * Math.sin(yaw));
  }
  function block(x: number, z: number, w: number, d: number) {
    const p = point(x, 0, z);
    const sideways = Math.abs(Math.sin(yaw)) > .5;
    obstacles.push([p.x, p.z, (sideways ? d : w) / 2 + .23, (sideways ? w : d) / 2 + .23]);
  }
  function shape(kind: Kind, color: string, x: number, y: number, z: number, w: number, h: number, d: number) {
    const pose = new Object3D();
    pose.position.copy(point(x, y, z));
    pose.rotation.y = yaw;
    pose.scale.set(w, h, d);
    if (!batches.has(kind)) batches.set(kind, []);
    batches.get(kind)!.push({ pose, color: new Color(color) });
    return pose;
  }
  function box(color: string, x: number, y: number, z: number, w: number, h: number, d: number) {
    return shape(color === plaster ? "plaster" : w > h ? "horizontal" : "box", color, x, y, z, w, h, d);
  }
  const blockStone = shape.bind(null, "granite");
  const post = shape.bind(null, "post");
  const up = new Vector3(0, 1, 0);
  function rod(a: Vector3, b: Vector3, radius: number, color: string) {
    const obj = shape(color === wood ? "post" : "clay", color, 0, 0, 0, radius, a.distanceTo(b) + .025, radius);
    obj.position.lerpVectors(a, b, .5);
    obj.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
  }

  // Four ruled roof faces, with a concave pitch and a stronger lift at the hip ends.
  const faces: number[] = [];
  function roof(w: number, d: number, base: number, rise: number) {
    const ridge = w - d * .78;
    for (const side of [-1, 1]) {
      for (const end of [false, true]) {
        const p = (u: number, v: number) => {
          const x = end ? side * (w + (ridge - w) * v) : u * (w + (ridge - w) * v);
          const z = (end ? u : side) * d * (1 - v);
          const lift = (end ? .32 + .68 * u ** 4 : u ** 4) * (.42 - .25 * v);
          return point(x, base + rise * (.42 * v + .58 * v * v + lift), z);
        };
        const count = Math.ceil((end ? d : w) * 9);
        for (let i = 0; i <= count; i++) {
          const u = 2 * i / count - 1, next = 2 * (i + 1) / count - 1;
          const edge = !i || i === count;
          const color = edge ? "#747981" : pick(tile);
          for (let j = 0; j < 6; j++) {
            const a = p(u, j / 6), b = p(u, (j + 1) / 6);
            if (i < count) {
              const c = p(next, j / 6), e = p(next, (j + 1) / 6);
              for (const t of [a, b, c, c, b, e]) faces.push(t.x, t.y, t.z);
              if (!j) {
                rod(a, c, .092, "#252933");
                a.y -= .14; c.y -= .14;
                rod(a, c, .085, wood);
                a.y += .14;
              }
            }
            if (edge || !end || j < 4) rod(a, b, edge ? .105 : .056, color);
          }
          if (!end && side === 1 && i < count) rod(p(u, 1), p(next, 1), .145, "#626873");
        }
      }
    }
  }
  function lantern(x: number, y: number, z: number) {
    post(beam, x, y + .31, z, .015, .32, .015);
    shape("glow", "#ff7932", x, y, z, .205, .41, .205);
    for (let i = -2; i <= 2; i++) post("#c9521b", x, y + i * .076, z, .17, .009, .17);
    for (let i = 0; i < 6; i++) {
      post("#84341e", x + .165 * Math.cos(i * Math.PI / 3), y, z + .165 * Math.sin(i * Math.PI / 3), .009, .42, .009);
    }
    for (const s of [-1, 1]) post(beam, x, y + s * .22, z, .15, .05, .15);
    post("#be3422", x, y - .32, z, .026, .17, .026);
  }
  function house(x: number, z: number, angle: number, bays: number, height: number) {
    frame(x, z, angle);
    const w = bays * 2;
    for (let a = -w / 2; a <= w / 2; a++) for (const b of [-2.4, 0, 2.4]) {
      const p = point(a, 0, b);
      oy = Math.max(oy, ground(p.x, p.z) - .21);
    }
    block(0, 0, w + .45, 4.85);
    shape("plaster", "#817970", 0, -2.36, 0, w + .54, 5.4, 4.85);
    for (const sign of [-1, 1]) {
      for (let i = 0; i < bays * 3; i++) {
        const u = (i + .5) * 2 / 3 - w / 2;
        const p = point(u, 0, sign * 2.4);
        for (let y = .205; y > ground(p.x, p.z) - oy - .55; y -= .31) {
          blockStone(pick(stone), u, y, sign * 2.4, .66, .304, .21);
        }
      }
    }
    box(wood, 0, .39, 0, w + .45, .12, 4.85);
    box(plaster, 0, 1.58, 0, w, 2.27, 3.55);
    for (const sign of [-1, 1]) {
      for (let i = 0; i <= bays; i++) {
        const u = i * 2 - w / 2;
        post(wood, u, 1.59, 2.21 * sign, .109, 2.45, .109);
        post("#b1a594", u, .53, 2.21 * sign, .15, .18, .15);
        box(beam, u, 2.65, sign * 2.21, .28, .19, 1.24);
        box("#33645d", u, 2.53, sign * 2.21, .36, .1, .65);
        if (i === bays) continue;
        box(beam, u + 1, 1.48, sign * 1.79, 1.88, 2.08, .075);
        for (const half of [.56, 1.44]) {
          shape("paper", "#ffe3ac", u + half, 1.6, sign * 1.84, .807, 1.58, .03);
          for (let j = -2; j <= 2; j++) box(wood, u + half + j * .132, 1.6, sign * 1.87, .023, 1.59, .03);
          for (let j = -4; j <= 4; j++) box(wood, u + half, 1.6 + j * .161, sign * 1.88, .82, .025, .022);
          box(wood, u + half, .64, sign * 1.84, .79, .25, .04);
        }
      }
      box(wood, 0, 2.77, sign * 2.2, w + .72, .21, .22);
      box(beam, sign * w / 2, 1.6, 0, .13, 2.32, .15);
      box(wood, sign * w / 2, .65, 0, .12, .15, 4.4);
      lantern(sign * (w / 2 - .48), 2.2, 2.31);
    }
    if (angle !== 0) {
      for (let i = -2; i <= 2; i++) {
        box(angle < 0 ? "#255b61" : "#b34932", i * .56, 2.25, 2.26, .543, .75, .038);
        box("#ffdda0", i * .56, 1.98, 2.282, .543, .024, .01);
        post("#ffdda0", i * .56, 2.26, 2.282, .105, .015, .105).rotateX(Math.PI / 2);
      }
    }
    box(beam, 0, 2.86, 0, w + .85, .21, 5.05);
    for (let i = -w / 2; i <= w / 2; i += .24) {
      box("#b96d39", i, 2.94 + .33 * (2 * i / w) ** 4, 0, .105, .13, 5.81);
    }
    const foot = point(0, 0, 3.5);
    const steps = Math.min(6, Math.max(1, Math.ceil((oy + .4 - ground(foot.x, foot.z)) / .21)));
    for (let i = 0; i < steps; i++) {
      blockStone("#beb2a1", 0, .15 - i * .21, 2.62 + i * .245, 2.25, .21, .35);
      blockStone("#877869", 0, -1.44 - i * .21, 2.62 + i * .245, 2.18, 3, .29);
    }
    block(0, 2.46 + steps * .12, 2.2, steps * .24);
    roof(w / 2 + 1, 3, 3.06, height);
  }
  function wall(x: number, z: number, angle: number, length: number) {
    if (length > 1.7) {
      for (const s of [-1, 1]) wall(x + Math.cos(angle) * s * length / 4, z - Math.sin(angle) * s * length / 4, angle, length / 2);
      return;
    }
    frame(x, z, angle);
    block(0, 0, length, .37);
    box("#625b55", 0, .19, 0, length, 1.98, .34);
    for (let j = -3; j < 5; j++) {
      for (let u = 0; u < length;) {
        const size = Math.min(length - u, .33 + random() * .48);
        blockStone(pick(stone), u + size / 2 - length / 2, .12 + j * .23, 0, Math.max(.015, size - .01), .225, .37 + random() * .065);
        u += size;
      }
    }
    box(plaster, 0, 1.21, 0, length, .15, .44);
    box(tile[0]!, 0, 1.32, 0, length, .105, .6);
    for (let i = .08; i < length; i += .18) {
      rod(point(i - length / 2, 1.38, -.31), point(i - length / 2, 1.38, .31), .066, pick(tile));
    }
  }
  const turn = Math.PI / 2;
  house(0, -10.8, 0, 4, 1.85);
  // Leave the northern approach to the cave and its hillside planting clear.
  house(-12.9, -5.4, turn, 2, 1.5);
  house(10, -5, -turn, 3, 1.75);
  house(-8, 6.9, turn, 2, 1.42);
  house(10, 6.4, -turn, 4, 1.48);
  house(6.4, 14.3, 0, 3, 1.58);
  for (const s of [-1, 1]) {
    wall(s * 5.1, 8.5, turn, 5.6);
    wall(s * 5.1, -.3, turn, 5.2);
    wall(s * 5.1, -8.6, turn, 6.4);
    wall(s * 3.15, -5.4, 0, 3.9);
    wall(s * 4.25, 5.5, 0, 1.9);
    for (const v of [2.6, 9, 14, 20.7]) {
      const u = s * 1.96;
      frame(u, v);
      block(0, 0, .24, .24);
      blockStone("#95887b", 0, -.15, 0, .41, .86, .41);
      post(beam, 0, 1.15, 0, .076, 1.85, .076);
      box(wood, -s * .21, 1.96, 0, .76, .083, .092);
      box("#265551", 0, 1.88, 0, .21, .08, .2);
      lantern(-s * .446, 1.54, 0);
    }
    frame(0, -5.4);
    oy += .35;
    block(1.18 * s, 0, .24, .28);
    post(wood, s * 1.18, .98, 0, .14, 3.48, .14);
    post("#918377", s * 1.18, -.1, 0, .21, 1.16, .21);
    lantern(s * 1.56, 2.05, .28);
  }
  box(beam, 0, 2.56, 0, 3.86, .23, .64);
  box("#a55c31", 0, 2.48, .341, 1.53, .49, .08);
  const plaque = document.createElement("canvas");
  plaque.width = 768;
  plaque.height = 216;
  const ink = plaque.getContext("2d")!;
  ink.fillStyle = "#1e3737";
  ink.fillRect(0, 0, 768, 216);
  ink.strokeStyle = ink.fillStyle = "#ffda90";
  ink.lineWidth = 4;
  ink.strokeRect(12, 12, 744, 192);
  ink.font = "bold 132px serif";
  ink.textAlign = "center";
  ink.fillText("노 을 마 을", 384, 153);
  const map = new CanvasTexture(plaque);
  map.colorSpace = SRGBColorSpace;
  const sign = new Mesh(new PlaneGeometry(1.46, .415), new MeshStandardMaterial({ map }));
  sign.position.copy(point(0, 2.48, .385));
  root.add(sign);
  roof(2.15, 1.06, 2.76, .92);
  for (const s of [-1, 1]) {
    frame(6.65 * s, .15, 0);
    oy += .22;
    blockStone("#928273", 0, -.63, 0, 1.62, 1.26, 2.45);
    block(0, 0, 1.62, 2.45);
    box(wood, 0, .39, 0, 1.28, .09, .83);
    for (const a of [-1, 1]) {
      for (const b of [-1, 1]) box(beam, a * .51, .19, b * .31, .08, .38, .08);
      box("#194b48", 0, .088, a * .83, .7, .16, .55);
      post("#9bb7a4", a * .33, .49, 0, .081, .11, .081);
      post("#5c381b", a * .33, .546, 0, .067, .005, .067);
    }
    shape("crown", "#488783", 0, .565, 0, .156, .144, .156);
    post("#2b5552", 0, .701, 0, .095, .033, .095);
    rod(point(.08, .56, 0), point(.216, .665, 0), .035, "#488783");
  }
  frame(0, 0);
  garden(root, ground, block);
  frame(-8.45, -3.35, turn);
  block(0, 0, 2.35, .4);
  for (const s of [-1, 1]) {
    post(wood, s * .93, .69, 0, .083, 2.9, .083);
    box(beam, 0, 1.28 + .57 * s, 0, 2.12, .088, .15);
    lantern(s * .86, 1.38, .2);
  }
  for (let i = -6; i <= 6; i++) box(wood, i * .136, 1.28, 0, .033, 1.1, .042);
  roof(1.38, .61, 2.17, .62);
  frame(0, 0);
  for (const s of [-1, 1]) {
    for (const z of [1.45, -6.6, 6.8]) {
      for (let j = 0; j < 3; j++) {
        const x = s * (2.48 + j * .61), r = .22 + random() * .11;
        oy = ground(x, z) + .14;
        blockStone("#908777", x, -.44, z, .63, .88, .69);
        const glaze = pick(["#563222", "#75432b", "#422926"]);
        shape("crown", glaze, x, r * 1.17, z, r, r * 1.3, r);
        post(glaze, x, r * 2.15, z, r * .74, .15, r * .74);
        post("#321e1b", x, r * 2.44, z, r * .84, .072, r * .84);
        block(x, z, r * 1.5, r * 1.5);
      }
    }
  }
  const surface = new BufferGeometry();
  surface.setAttribute("position", new Float32BufferAttribute(faces, 3));
  surface.computeVertexNormals();
  const roofs = new Mesh(surface, new MeshStandardMaterial({ color: "#242733", side: DoubleSide }));
  roofs.castShadow = roofs.receiveShadow = true;
  root.add(roofs);
  const woodFinish = finish("wood");
  for (const [kind, list] of batches) {
    const material = kind === "granite" ? finish("stone") :
      kind === "clay" || kind === "plaster" ? finish(kind) :
      kind === "paper" || kind === "glow" ? new MeshStandardMaterial({
        emissive: kind === "glow" ? "#ff6518" : "#ffb454",
        emissiveIntensity: kind === "glow" ? 2.7 : .48,
      }) : kind === "crown" ? new MeshStandardMaterial({ roughness: .31 }) : woodFinish;
    const mesh = new InstancedMesh(shapes[kind], material, list.length);
    if (kind === "glow" || kind === "paper") {
      const nightIntensity = material.emissiveIntensity;
      mesh.onBeforeRender = () => {
        material.emissiveIntensity = nightIntensity * (1 - shaderDaylight.value);
      };
    }
    list.forEach(({ pose, color }, i) => {
      pose.updateMatrix();
      mesh.setMatrixAt(i, pose.matrix);
      mesh.setColorAt(i, color);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
  return (x: number, z: number) => Math.abs(x) < 16 && z > -15 && z < 22 &&
    obstacles.some(([cx, cz, w, d]) => Math.abs(x - cx) < w && Math.abs(z - cz) < d);
}
