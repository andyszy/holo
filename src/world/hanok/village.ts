import { Group, InstancedMesh, Vector3, type Scene } from "three";
import { dialogueVolume } from "../sound";
import type { Walker } from "@/world/walker";
import { disposeGroup } from "@/world/objects/plaque";
import { MONKEYPOD_SITE } from "@/world/island";
import { pave, lane } from "./path";
import { build } from "./neighborhood";
import { makeDog } from "./dog";
import { pack } from "./pack";
import styles from "./hanok.module.css";

const x = 39, z = 9;

export function covered(a: number, b: number) {
  const u = a - x, v = b - z;
  return Math.abs(u) < 16 && v > -14 && v < 23 && (
    Math.abs(u - lane(v)) < 1.36 ||
    (Math.abs(u) < 8 && (Math.abs(v + 4) < .96 || Math.abs(v - 4) < .95)) ||
    (Math.abs(u) < 4.3 && v < -5) ||
    (Math.abs(u) > 7 && v > -8 && v < 10 && Math.hypot(a - MONKEYPOD_SITE.x, b - MONKEYPOD_SITE.z) > 26) ||
    (u > 2 && u < 10 && v > 10 && v < 18)
  );
}

export function mount(scene: Scene, sample: (x: number, z: number) => number) {
  const root = new Group();
  root.position.set(x, 0, z);
  scene.add(root);
  const ground = (a: number, b: number) => sample(x + a, z + b);
  const blocked = build(root, ground);
  const paths = pave(root, ground);
  const dogs = pack.map(dog => ({ ...makeDog(dog), dog, next: 0 }));
  for (const { body } of dogs) root.add(body);
  function placeDogs() {
    for (const { body, dog } of dogs) body.position.y = paths.height(dog.x, dog.z) ?? ground(dog.x, dog.z);
  }
  placeDogs();
  return {
    standAt(walker: Walker, a: number, b: number, faceX: number, faceZ: number) {
      // An old link may now start inside the relocated four-bay house or its steps.
      if (a >= 48 && b >= 10.9 && b <= 19.9 && blocked(a - x, b - z)) {
        walker.standAt(45.74, 13, faceX, faceZ);
      } else {
        walker.standAt(a, b, faceX, faceZ);
      }
    },
    fit() {
      paths.fit();
      placeDogs();
    },
    height: (a: number, b: number) => Math.abs(a - x) < 8 ? paths.walk(a - x, b - z) : undefined,
    blocked: (a: number, b: number) => Math.abs(a - x) < 16 && Math.abs(b - z) < 23 &&
      (blocked(a - x, b - z) || dogs.some(({ dog }) => Math.hypot(a - x - dog.x, b - z - dog.z) < .86)),
    listen: (container: HTMLElement) => listen(container, dogs, blocked),
    dispose() {
      root.removeFromParent();
      root.traverse(o => {
        if (o instanceof InstancedMesh) o.dispose();
      });
      disposeGroup(root);
    },
  };
}

type Friend = ReturnType<typeof makeDog> & { dog: typeof pack[number]; next: number };

function listen(container: HTMLElement, dogs: Friend[], blocked: (x: number, z: number) => boolean) {
  const met = new Set<string>();
  const hud = document.createElement("div");
  hud.className = styles.hud!;
  hud.hidden = true;
  const guide = document.createElement("div");
  guide.className = styles.guide!;
  const button = document.createElement("button");
  button.className = styles.speak!;
  button.setAttribute("aria-live", "polite");
  button.hidden = true;
  const line = document.createElement("b");
  line.lang = "ko";
  const translation = document.createElement("span");
  const action = document.createElement("small");
  button.append(line, translation, action);
  hud.append(guide, button);
  container.append(hud);
  let near: typeof dogs[number] | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  const silent = () => dialogueVolume.muted || dialogueVolume.level === 0;
  function stop() {
    if (!utterance) return;
    utterance = undefined;
    window.speechSynthesis.cancel();
  }
  function talk() {
    if (!near) return;
    stop();
    const { dog } = near;
    const index = near.next;
    near.next = (index + 1) % dog.lines.length;
    met.add(dog.english);
    const [ko, en] = dog.lines[index]!;
    line.textContent = ko;
    translation.textContent = en;
    action.textContent = `${dog.name} · ${dog.english}　/　E · Next　/　${met.size} of 3 met`;
    if (silent()) {
      action.textContent = `${dog.english} · Sound muted · E for next`;
      return;
    }
    const captions = () => { action.textContent = `${dog.english} · Captions only · E for next`; };
    const voices = window.speechSynthesis?.getVoices().filter(v => v.localService && /^ko\b/i.test(v.lang));
    if (!voices?.length) return captions();
    const speech = new SpeechSynthesisUtterance(ko);
    speech.voice = voices.find(v => v.name.startsWith(dog.voice)) ?? voices[dogs.indexOf(near) % voices.length]!;
    speech.lang = "ko-KR";
    speech.rate = dog.rate / 180;
    speech.volume = dialogueVolume.level;
    speech.onend = () => { if (utterance === speech) utterance = undefined; };
    speech.onerror = () => {
      if (utterance !== speech) return;
      utterance = undefined;
      captions();
    };
    utterance = speech;
    window.speechSynthesis.speak(speech);
  }
  button.onclick = talk;
  const key = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("input,textarea,select"))) return;
    if (!e.repeat && e.code === "KeyE" && !e.metaKey && !e.ctrlKey && !e.altKey) talk();
  };
  window.addEventListener("keydown", key);
  const facing = new Vector3();
  function update(walker: Walker, t: number) {
    const px = walker.feet.x - x, pz = walker.feet.z - z;
    const away = walker.inCave || Math.abs(px) > 15 || pz < -16 || pz > 30;
    if (away && hud.hidden) return;
    if (hud.hidden) window.speechSynthesis?.getVoices();
    if (away !== hud.hidden) hud.hidden = away;
    if (away) {
      stop();
      near = undefined;
      guide.hidden = false;
      button.hidden = true;
      return;
    }
    if (silent()) stop();
    walker.camera.getWorldDirection(facing);
    let closest: typeof near;
    let distance = 4.5;
    for (const friend of dogs) {
      const { dog } = friend;
      friend.animate(t + dog.z, friend === near && !!utterance, px, pz);
      const dx = dog.x - px, dz = dog.z - pz;
      const d = Math.hypot(dx, dz);
      if (d < distance && dx * facing.x + dz * facing.z > .65 * d * Math.hypot(facing.x, facing.z)) {
        let acrossWall = false;
        for (let step = .2; step < d; step += .2) {
          if (blocked(px + dx * step / d, pz + dz * step / d)) {
            acrossWall = true;
            break;
          }
        }
        if (acrossWall) continue;
        closest = friend;
        distance = d;
      }
    }
    if (!closest) {
      const bearing = Math.atan2(-px, pz);
      const compass = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][(Math.round(bearing * 4 / Math.PI) + 8) % 8];
      const hint = pz > 6 || Math.abs(px) > 12 || pz < -13
        ? `노을마을 · Noeul Village　${Math.round(Math.hypot(px, pz))} m ${compass}`
        : !met.has("Dubu") ? "Find Dubu through the tiled gate" :
          !met.has("Kongi") ? "Facing the gate, follow the stones left to Kongi" :
          !met.has("Bori") ? "Follow the stones south to Bori" : "All 3 friends met · Follow the path south to the sea";
      if (guide.textContent !== hint) guide.textContent = hint;
    }
    if (closest === near) return;
    stop();
    near = closest;
    guide.hidden = !!near;
    button.hidden = !near;
    if (near) {
      line.textContent = near.dog.name;
      translation.textContent = `Talk to ${near.dog.english}`;
      action.textContent = "E or tap to hear Korean";
    }
  }
  return {
    update,
    dispose() {
      stop();
      window.removeEventListener("keydown", key);
      hud.remove();
    },
  };
}
