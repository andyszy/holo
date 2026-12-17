import { ConeGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry } from "three";
import type { pack } from "./pack";

export function makeDog(dog: typeof pack[number]) {
  const { coat, patch, scarf, english } = dog;
  const dark = "#211916";
  const body = new Group(), head = new Group(), tail = new Group();
  body.position.set(dog.x, 0, dog.z);
  body.add(head, tail);
  head.position.set(0, .76, .31);
  tail.position.set(0, .51, -.32);
  const ball = new SphereGeometry(1, 14, 10);
  const ear = new ConeGeometry(1, 2, 8);
  const colors = new Map<string, MeshStandardMaterial>();
  function part(parent: Group, color: string, x: number, y: number, z: number, w: number, h: number, d: number, geometry: SphereGeometry | ConeGeometry = ball) {
    if (!colors.has(color)) colors.set(color, new MeshStandardMaterial({ color }));
    const mesh = new Mesh(geometry, colors.get(color));
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  const shade = new MeshStandardMaterial({ color: "#291e14", transparent: true, opacity: .52, depthWrite: false });
  const shadow = new Mesh(ball, shade);
  shadow.position.set(0, .007, 0);
  shadow.scale.set(.32, .005, .435);
  body.add(shadow);
  part(body, coat, 0, .45, 0, .25, .27, .48);
  part(body, patch, 0, .46, .29, .205, .24, .197);
  part(body, scarf, 0, .61, .28, .26, .092, .255);
  part(body, "#ffca41", 0, .55, .535, .045, .052, .017);
  part(head, coat, 0, .07, 0, .33, .292, .275);
  const eyes: Mesh[] = [];
  for (const sign of [-1, 1]) {
    for (const z of [-.24, .24]) {
      part(body, coat, sign * .146, .245, z, .09, .21, .098);
      part(body, patch, sign * .146, .089, z + .036, .1, .093, .128);
    }
    if (english === "Kongi") {
      part(head, dark, sign * .304, .095, -.018, .105, .235, .125).rotation.z = sign * .17;
    } else {
      part(head, coat, sign * .205, .332, -.02, .138, .19, .12, ear).rotation.z = -sign * .32;
      part(head, "#c47a63", sign * .211, .348, .041, .078, .115, .065, ear).rotation.z = -sign * .32;
    }
    part(head, patch, sign * .164, .163, .227, .056, .025, .024).rotation.z = -sign * .26;
    const eye = part(head, dark, sign * .135, .075, .249, .043, .054, .032);
    eyes.push(eye);
    const glint = part(head, "#ffffff", sign * .135 + .011, .094, .277, .012, .014, .009);
    eye.attach(glint);
    part(head, patch, sign * .088, -.041, .24, .13, .095, .104);
  }
  part(head, dark, 0, -.018, .346, .063, .042, .037);
  const jaw = part(head, "#4d201b", 0, -.124, .239, .091, .043, .065);
  const tongue = part(head, "#fc8283", 0, -.16, .285, .054, .06, .026);
  for (let i = 0; i < 8; i++) {
    const a = i * .51;
    part(tail, i > 4 ? patch : coat, 0, .18 - Math.cos(a) * .18, -.17 * Math.sin(a), .083, .093, .085);
  }
  body.scale.setScalar(english === "Kongi" ? .84 : english === "Dubu" ? 1.06 : 1);
  return {
    body,
    animate(t: number, talking: boolean, x: number, z: number) {
      body.rotation.y = Math.atan2(x - dog.x, z - dog.z);
      tail.rotation.z = Math.sin(t * (talking ? 17 : 7)) * (talking ? .94 : .47);
      head.rotation.z = Math.sin(t * 1.76) * .092 + (english === "Bori" ? .15 : -.084);
      head.rotation.x = -.21 + Math.sin(t * (talking ? 10 : 2)) * (talking ? .082 : .025);
      head.position.y = .76 + Math.sin(t * 3) * .013;
      for (const eye of eyes) eye.scale.y = t % 4 < .105 ? .007 : .054;
      jaw.scale.y = talking ? .05 + .032 * Math.sin(t * 22) : .035;
      tongue.position.y = -.12 - jaw.scale.y;
    },
  };
}
