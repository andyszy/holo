/** The island's ambience: how loud each layer is for where the listener stands (src/world/sound.ts). */
import { expect, test } from "vitest";

import {
  breakShape,
  emptyLevels,
  groundAt,
  gustAt,
  IslandSound,
  layerLevels,
  type Levels,
  type SoundFrame,
  strideFor,
  swashPhase,
} from "@/world/sound";
import { RUSH, swashPhase as swashPhaseOfWater } from "@/world/ocean/swash";

const EYE = 1.65;

function frame(over: Partial<SoundFrame> = {}): SoundFrame {
  const ground = over.ground ?? 0.2;
  return {
    time: 1000,
    dayPhase: 0.5,
    x: 8,
    y: ground + EYE,
    z: 68,
    yaw: 0,
    ground,
    swimming: false,
    grounded: true,
    underwater: 0,
    ...over,
  };
}

const levels = (f: SoundFrame, shore: number, gust = 0.8): Levels => layerLevels(f, shore, gust, emptyLevels());

const beach = () => levels(frame({ ground: 0.15 }), 1);
const summit = () => levels(frame({ x: -5, z: 6, ground: 13.6 }), 50);

test("surf is louder at the waterline than at the summit", () => {
  expect(beach().surfBreak).toBeGreaterThan(summit().surfBreak * 2);
  expect(beach().surfBed).toBeGreaterThan(summit().surfBed);
  expect(beach().surfBright).toBeGreaterThan(summit().surfBright);
});

test("wind is louder at the summit than on the beach", () => {
  expect(summit().windRush).toBeGreaterThan(beach().windRush * 2);
  expect(summit().windHiss).toBeGreaterThan(beach().windHiss);
});

test("under water the bright layers fall silent and the roar comes in", () => {
  const under = levels(frame({ x: 8.5, z: 39, ground: 4.7, dayPhase: 0, underwater: 1 }), 1);
  expect(under.windHiss).toBe(0);
  expect(under.leaves).toBe(0);
  expect(under.crickets).toBe(0);
  expect(under.surfBright).toBe(0);
  expect(under.air).toBe(0);
  expect(under.roar).toBe(1);
  expect(beach().roar).toBe(0);
});

test("leaves are heard only under the monkeypod", () => {
  expect(levels(frame({ x: 8.5, z: 39, ground: 4.7 }), 20).leaves).toBeGreaterThan(0.2);
  expect(levels(frame({ x: 8 + 22, z: 37, ground: 4.7 }), 20).leaves).toBeGreaterThan(0);
  expect(levels(frame({ x: 8 + 27, z: 37, ground: 4.7 }), 20).leaves).toBe(0);
  expect(beach().leaves).toBe(0);
});

test("crickets sing only at night and inland", () => {
  const inland = { x: -21, z: 23, ground: 6.1 };
  expect(levels(frame({ ...inland, dayPhase: 0.02 }), 30).crickets).toBeGreaterThan(0.9);
  expect(levels(frame({ ...inland, dayPhase: 0.5 }), 30).crickets).toBe(0);
  expect(levels(frame({ ground: 0.3, dayPhase: 0.02 }), 3).crickets).toBe(0);
  expect(levels(frame({ ground: -8, y: 0.14, swimming: true, grounded: false, dayPhase: 0.02 }), 20).crickets).toBe(0);
});

test("every level stays within 0..1", () => {
  for (const ground of [-16, -2, 0, 0.5, 2, 5, 10, 14, 20]) {
    for (const shore of [0, 1, 5, 20, 80, 200]) {
      for (const gust of [0.35, 0.8, 1.25]) {
        for (const dayPhase of [0, 0.25, 0.5, 0.8]) {
          for (const underwater of [0, 0.5, 1]) {
            const L = levels(frame({ ground, dayPhase, underwater, swimming: ground < -1 }), shore, gust);
            for (const v of Object.values(L)) {
              expect(v).toBeGreaterThanOrEqual(0);
              expect(v).toBeLessThanOrEqual(1);
            }
          }
        }
      }
    }
  }
});

test("breaks follow the renderer's eight-second swash", () => {
  const shape = { crash: 0, rush: 0, draw: 0 };
  for (const t of [0, 3.3, 7.9]) expect(swashPhase(8, 68, t)).toBeCloseTo(swashPhase(8, 68, t + 8), 6);
  // The sound hears the water's own phase: the edge rushes up (pi..2pi) for under a third of the cycle.
  let rushing = 0;
  for (let t = 0; t < 8; t += 0.01) if (Math.sin(swashPhase(8, 68, t)) < 0) rushing++;
  expect(rushing / 800).toBeCloseTo(RUSH, 2);
  expect(swashPhase(8, 68, 2)).toBe(swashPhaseOfWater(8, 68, 2));
  // The crash belongs to the trough, the run-up to the rising edge, the backwash to the falling one.
  expect(breakShape(Math.PI + 0.35, shape).crash).toBeCloseTo(1, 6);
  expect(breakShape(0.2, shape).crash).toBe(0);
  expect(breakShape(1.5 * Math.PI, shape).rush).toBeCloseTo(1, 6);
  expect(breakShape(Math.PI / 2, shape).draw).toBeGreaterThan(0.5);
  for (let p = 0; p < 2 * Math.PI; p += 0.1) {
    const b = breakShape(p, shape);
    for (const v of [b.crash, b.rush, b.draw]) expect(v >= 0 && v <= 1).toBe(true);
  }
});

test("gusts match the foliage's formula and range", () => {
  for (let t = 0; t < 60; t += 0.7) {
    const g = gustAt(12, -30, t);
    expect(g).toBeGreaterThanOrEqual(0.35 - 1e-9);
    expect(g).toBeLessThanOrEqual(1.25 + 1e-9);
  }
  // A gust front travels downwind: a point 11 m downwind hears it two seconds later.
  expect(gustAt(-0.924 * 11, 0.383 * 11, 102)).toBeCloseTo(gustAt(0, 0, 100), 1);
});

test("footsteps know the ground and keep a stride", () => {
  expect(groundAt(-0.2, false)).toBe("wet");
  expect(groundAt(0.6, false)).toBe("sand");
  expect(groundAt(5, false)).toBe("grass");
  expect(groundAt(-3, true)).toBe("swim");
  expect(strideFor(1.6, false)).toBeCloseTo(0.75, 2);
  expect(strideFor(5, false)).toBeGreaterThan(1);
});

test("making the sound touches no audio until started", () => {
  const sound = new IslandSound({ groundHeight: () => 0, seed: 1 });
  expect(sound.running).toBe(false);
  sound.update(frame(), 1 / 60);
  sound.setMuted(true);
  sound.dispose();
});
