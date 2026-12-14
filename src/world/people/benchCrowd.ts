/**
 * Bench only: a made-up crowd, so the bench can time the world with people in
 * it (?bench=1&people=20). Nobody here is real and nothing goes to a server.
 * They walk loops, stroll, run, stand about and swim around a gathering
 * place, each on a fixed path, and report themselves the way the server
 * would: a row every MOVING_INTERVAL_MS while moving.
 */
import type { PersonRow } from "./People";

const NAMES = [
  "kai", "leilani", "mo", "noe", "ikaika", "pua", "keoni", "malia", "ana", "koa",
  "lani", "nalu", "hoku", "makana", "kalani", "mele", "kekoa", "iolana", "palila", "akoni",
  "ula", "kona", "lehua", "manu", "ola", "wai", "alana", "kea", "nohea", "pono",
];

interface Walker {
  id: string;
  name: string;
  cx: number;
  cz: number;
  r: number;
  /** Radians per second around the loop; 0 stands still. */
  w: number;
  start: number;
}

/** Twenty-ish people around (cx, cz), deterministic by index. */
export function benchCrowd(count: number, cx: number, cz: number, groundHeight: (x: number, z: number) => number) {
  const walkers: Walker[] = [];
  for (let i = 0; i < count; i++) {
    const kind = i % 5; // 0 stand, 1-2 walk, 3 stroll slowly, 4 run
    const r = 3 + ((i * 37) % 17);
    const speed = [0, 1.4, 1.6, 0.8, 4.6][kind]!;
    const a = (i * 2.399) % (Math.PI * 2);
    walkers.push({
      id: `bench-${i}`,
      name: NAMES[i % NAMES.length]! + (i >= NAMES.length ? `-${i}` : ""),
      cx: cx + Math.cos(a) * (kind === 0 ? r : 2),
      cz: cz + Math.sin(a) * (kind === 0 ? r : 2),
      r: kind === 0 ? 0 : r,
      w: kind === 0 ? 0 : (speed / r) * (i % 2 ? 1 : -1),
      start: a,
    });
  }
  return {
    /** Each person's row at server time `nowMs`. */
    rows(nowMs: number): PersonRow[] {
      const t = nowMs / 1000;
      return walkers.map((p) => {
        const a = p.start + p.w * t;
        const x = p.cx + Math.cos(a) * p.r;
        const z = p.cz + Math.sin(a) * p.r;
        const g = groundHeight(x, z);
        // Facing along the loop; a stander faces the middle.
        const heading = p.w === 0 ? Math.atan2(x - cx, z - cz) : Math.atan2(Math.sin(a) * Math.sign(p.w), -Math.cos(a) * Math.sign(p.w));
        const y = g < -1.3 ? 0.14 - 1.65 : g;
        return { citizen: p.id, name: p.name, position: { x, y, z }, heading, at: nowMs };
      });
    },
  };
}
