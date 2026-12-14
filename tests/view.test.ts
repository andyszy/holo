import { PerspectiveCamera, Raycaster, Vector2, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import type { MovementLaw } from "@/law/types";
import { createPresenceSender } from "@/world/people/sender";
import {
  DEFAULT_PITCH,
  MIN_DISTANCE,
  PITCH_MAX,
  PITCH_MIN,
  backDirection,
  clampPitch,
  clearDistance,
  followWeight,
  frameDistance,
  headingOf,
  pitchOverFloor,
  wrapAngle,
} from "@/world/view/orbit";
import { ViewRig } from "@/world/view/thirdPerson";
import { VIEW_KEY, loadView, saveView, visitorLook } from "@/world/view/viewChoice";
import { Walker } from "@/world/walker";

const law: MovementLaw = {
  walkSpeedMetersPerSecond: 1.6,
  runSpeedMetersPerSecond: 5,
  swimSpeedMetersPerSecond: 1.2,
  jumpHeightMeters: 0.6,
  gravityMetersPerSecondSquared: 9.8,
  eyeHeightMeters: 1.65,
  bodyHeightMeters: 1.75,
  swimDepthMeters: 1.3,
  flying: false,
  worldRadiusMeters: 400,
  deepestDiveMeters: 20,
  highestReachMeters: 150,
} as MovementLaw;

function memoryStore(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  };
}

describe("orbit limits", () => {
  it("keeps pitch between steep-from-above and low-behind, never overhead or under", () => {
    expect(clampPitch(-3)).toBe(PITCH_MIN);
    expect(clampPitch(3)).toBe(PITCH_MAX);
    expect(clampPitch(DEFAULT_PITCH)).toBe(DEFAULT_PITCH);
    expect(PITCH_MIN).toBeGreaterThan(-Math.PI / 2 + 0.2);
    expect(PITCH_MAX).toBeLessThan(Math.PI / 4);
  });

  it("puts the camera behind a person: facing -z means the camera is at +z", () => {
    const b = backDirection(0, 0, { x: 0, y: 0, z: 0 });
    expect(b.z).toBeCloseTo(1);
    expect(b.x).toBeCloseTo(0);
    // Looking down from above: the camera is higher than the head.
    expect(backDirection(0, -0.5, { x: 0, y: 0, z: 0 }).y).toBeGreaterThan(0);
  });

  it("frames a 1.75 m person at about a third of the screen", () => {
    const d = frameDistance(55);
    const visible = 2 * d * Math.tan((55 * Math.PI) / 360);
    expect(1.75 / visible).toBeGreaterThan(0.3);
    expect(1.75 / visible).toBeLessThan(0.42);
    // A tall phone's wider view brings the camera in.
    expect(frameDistance(80)).toBeLessThan(d);
  });

  it("wraps angles and faces along a movement", () => {
    expect(Math.abs(wrapAngle(3 * Math.PI))).toBeCloseTo(Math.PI);
    expect(wrapAngle(-0.5)).toBeCloseTo(-0.5);
    expect(headingOf(0, -1)).toBeCloseTo(0); // walking toward -z faces heading 0
    expect(headingOf(-1, 0)).toBeCloseTo(Math.PI / 2);
  });

  it("swings the camera behind only when walking away from it", () => {
    expect(followWeight(0, 0)).toBeCloseTo(1);
    expect(followWeight(0, Math.PI / 2)).toBeCloseTo(0);
    expect(followWeight(0, Math.PI)).toBe(0);
  });
});

describe("pull-in", () => {
  const flat = () => 0;
  it("leaves the camera where it wants to be over open ground", () => {
    expect(clearDistance(0, 1.5, 0, 0, 0.1, 0.995, 4.6, flat)).toBe(4.6);
  });

  it("pulls in in front of a steep slope behind the person", () => {
    // Ground rises 1 m for every metre behind (+z).
    const slope = (_x: number, z: number) => Math.max(0, z) * 1;
    const b = backDirection(0, -0.12, { x: 0, y: 0, z: 0 });
    const d = clearDistance(0, 1.5, 0, b.x, b.y, b.z, 4.6, slope);
    expect(d).toBeLessThan(4.6);
    expect(d).toBeGreaterThanOrEqual(MIN_DISTANCE);
    // The camera it gives is above the ground by the clearance.
    const camY = 1.5 + b.y * d;
    expect(camY).toBeGreaterThanOrEqual(slope(0, b.z * d) + 0.29);
  });

  it("never comes closer than the minimum, even against a wall", () => {
    const wall = (_x: number, z: number) => (z > 0.1 ? 100 : 0);
    expect(clearDistance(0, 1.5, 0, 0, 0, 1, 4.6, wall)).toBe(MIN_DISTANCE);
  });

  it("rises over the sea instead of dropping under it", () => {
    // A swimmer's head at 0.4 m, camera asked to look up from below.
    const p = pitchOverFloor(0.4, 0.4, 3, 0.45);
    const camY = 0.4 - Math.sin(p) * 3;
    expect(camY).toBeGreaterThanOrEqual(0.45 - 1e-9);
    // Looking down from above is left alone.
    expect(pitchOverFloor(-0.3, 1.5, 3, 0.45)).toBe(-0.3);
  });
});

describe("the view rig", () => {
  const flat = () => 0;
  const make = (mode: "first" | "third") => {
    const camera = new PerspectiveCamera(55, 1.6, 0.5, 30000);
    const walker = new Walker(camera, law, flat);
    walker.standAt(0, 0, 0, -10);
    const rig = new ViewRig(camera, walker, flat, mode);
    rig.update(1 / 60);
    return { camera, walker, rig };
  };

  it("in first person sends the way you look, and draws no body", () => {
    const { walker, rig } = make("first");
    walker.lookBy(0.7, 0);
    rig.update(1 / 60);
    expect(rig.heading).toBeCloseTo(walker.yaw);
    expect(rig.own.visible).toBe(0);
  });

  it("in third person puts the camera behind and above, and shows your body", () => {
    const { camera, rig } = make("third");
    for (let i = 0; i < 60; i++) rig.update(1 / 60);
    expect(camera.position.z).toBeGreaterThan(3); // behind someone facing -z
    expect(camera.position.y).toBeGreaterThan(1.6);
    expect(rig.own.visible).toBeGreaterThan(0.9);
  });

  it("standing still and orbiting does not turn the figure, so others see no spin", () => {
    const { walker, rig } = make("third");
    const before = rig.heading;
    const sent: number[] = [];
    const sender = createPresenceSender({ send: async (_p, h) => void sent.push(h), leave: async () => {} });
    sender.setCitizen(true);
    let now = 0;
    for (let i = 0; i < 240; i++) {
      walker.lookBy(0.02, 0.003); // a slow drag all the way round
      rig.noteLook();
      walker.update(1 / 60);
      rig.update(1 / 60);
      now += 1000 / 60;
      sender.tick(now, walker.feet, rig.heading);
    }
    expect(rig.heading).toBe(before);
    expect(walker.yaw).not.toBeCloseTo(before);
    for (const h of sent) expect(h).toBe(before);
  });

  it("walking turns the figure to face the way it goes", () => {
    const { walker, rig } = make("third");
    // Swing the camera round to see the face (yaw + pi), then walk forward: away from the camera.
    walker.lookBy(Math.PI, 0);
    rig.update(1 / 60);
    walker.setPad(0.8, 0);
    for (let i = 0; i < 90; i++) {
      walker.update(1 / 60);
      rig.update(1 / 60);
    }
    walker.setPad(0, 0);
    expect(Math.abs(wrapAngle(rig.heading - walker.yaw))).toBeLessThan(0.05);
    expect(Math.abs(wrapAngle(rig.heading - Math.PI))).toBeLessThan(0.05);
  });

  it("picks along the third-person camera's own ray, also right after a drag", () => {
    const { camera, walker, rig } = make("third");
    for (let i = 0; i < 60; i++) rig.update(1 / 60);
    walker.lookBy(0.8, 0); // a tap's wobble turns the walker between frames
    rig.place();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(0, 0), camera);
    // The middle of the screen looks at the head (a little above it), from behind it.
    const head = new Vector3(walker.feet.x, walker.feet.y + 1.5, walker.feet.z);
    expect(ray.ray.distanceToPoint(head)).toBeLessThan(0.4);
    expect(camera.position.distanceTo(head)).toBeGreaterThan(2);
  });

  it("keeps the camera above the ground behind a steep slope", () => {
    const slope = (_x: number, z: number) => Math.max(0, z) * 1.5;
    const camera = new PerspectiveCamera(55, 1.6, 0.5, 30000);
    const walker = new Walker(camera, law, slope);
    walker.standAt(0, 0, 0, -10);
    const rig = new ViewRig(camera, walker, slope, "third");
    for (let i = 0; i < 120; i++) {
      walker.update(1 / 60);
      rig.update(1 / 60);
      expect(camera.position.y).toBeGreaterThan(slope(camera.position.x, camera.position.z));
    }
    expect(rig.distance).toBeLessThan(frameDistance(55));
  });
});

describe("the remembered choice", () => {
  it("starts in first person, and comes back to the last choice", () => {
    const store = memoryStore();
    expect(loadView(store)).toBe("first");
    saveView(store, "third");
    expect(store.getItem(VIEW_KEY)).toBe("third");
    expect(loadView(store)).toBe("third");
    saveView(store, "first");
    expect(loadView(store)).toBe("first");
  });

  it("falls back to first person when storage is missing or refuses", () => {
    expect(loadView(null)).toBe("first");
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(loadView(broken)).toBe("first");
    expect(() => saveView(broken, "third")).not.toThrow();
  });

  it("gives a visitor the same look for the whole session", () => {
    const session = memoryStore();
    const a = visitorLook(session, () => 0.25);
    const b = visitorLook(session, () => 0.75);
    expect(a).toBe(b);
    expect(visitorLook(memoryStore(), () => 0.75)).not.toBe(a);
  });
});
