import { type Surface, SOLE, underfoot } from "../hooks/walkable";
import { moveVertex, poseAt, type Location, type Motion } from "../hooks/motion";
import type { Vec3 } from "../hooks/plan";
import { inSite } from "../hooks/portals";
import type { Point } from "../hooks/flight";
import type { Drawable, Site } from "./objects/types";

type Floor = Surface & { id: string };
const cell = (m: number) => Math.floor(m / 4);
const key = (i: number, j: number) => i * 65536 + j;
const empty: Floor[] = [];
interface Deck {
  home: Vec3;
  motion: Motion;
  revision?: string | null;
  source: Surface[];
  floors: Floor[];
  pose?: ReturnType<typeof poseAt>;
  drawn?: number;
}

/** Rebuilt only on object updates. No mesh traversal or allocations per footstep. */
export class Surfaces {
  readonly links = new Map<string, { center: Point; destination: string; arrival: Point }>();

  link(objects: Drawable[], sites: Site[]) {
    this.links.clear();
    const pairs = new Map<string, { id: string; center: Point }[]>();
    for (const { id, portal, position: [x, y, z] } of objects) {
      if (!portal) continue;
      const pair = pairs.get(portal) ?? [];
      pair.push({ id, center: { x, y, z } });
      pairs.set(portal, pair);
    }
    for (const pair of pairs.values()) {
      if (pair.length !== 2 || pair.some(p => sites.some(s =>
        inSite(p.center, { x: s.position[0], z: s.position[2], radius: s.radius })))) continue;
      const a = pair[0]!, b = pair[1]!;
      this.links.set(a.id, { center: a.center, destination: b.id, arrival: b.center });
      this.links.set(b.id, { center: b.center, destination: a.id, arrival: a.center });
    }
  }

  private cells = new Map<number, Floor[]>();
  private decks = new Map<string, Deck>();
  private time = 0;

  set(objects: { id: string; walkable?: Surface[]; motion?: Motion; revision?: string | null; position?: Vec3 }[]) {
    this.cells.clear();
    const previous = this.decks;
    this.decks = new Map();
    for (const { id, walkable, motion, position, revision } of objects) {
      if (!walkable) continue;
      if (motion && !motion.blocked && position) {
        const old = previous.get(id);
        this.decks.set(id, {
          home: position, motion, revision, source: walkable,
          pose: old?.revision === revision ? old?.pose : undefined,
          floors: walkable.map(f => ({ ...f, id, a: [...f.a], b: [...f.b], c: [...f.c] })),
        });
        continue;
      }
      for (const face of walkable) {
        const floor = { ...face, id };
        const { a, b, c } = face;
        const right = cell(Math.max(a[0], b[0], c[0]) + SOLE), bottom = cell(Math.max(a[2], b[2], c[2]) + SOLE);
        for (let i = cell(Math.min(a[0], b[0], c[0]) - SOLE); i <= right; i++) {
          for (let j = cell(Math.min(a[2], b[2], c[2]) - SOLE); j <= bottom; j++) {
            const k = key(i, j);
            const list = this.cells.get(k);
            if (list) list.push(floor);
            else this.cells.set(k, [floor]);
          }
        }
      }
    }
  }

  advance(seconds: number, feet: Location, support?: string) {
    this.time = seconds;
    for (const [id, deck] of this.decks) {
      const old = deck.pose;
      const p = deck.pose = poseAt(deck.motion, seconds);
      if (support !== id || !old) continue;
      // Every point of this circular voyage turns about the world origin.
      const delta = p.yaw - old.yaw;
      const c = Math.cos(delta), s = Math.sin(delta);
      const { x, z } = feet;
      feet.x = c * x + s * z;
      feet.z = c * z - s * x;
    }
  }

  sample(support?: string) {
    return support && this.decks.has(support) ? this.time : undefined;
  }

  ride(id: string, revision: string, point: Location) {
    const deck = this.decks.get(id);
    if (!deck?.pose || deck.revision !== revision) return false;
    const p = deck.pose;
    const dx = point.x - deck.home[0], dz = point.z - deck.home[2];
    point.x = p.x + p.c * dx + p.s * dz;
    point.z = p.z + p.c * dz - p.s * dx;
    return true;
  }

  at(x: number, z: number) {
    const fixed = this.cells.get(key(cell(x), cell(z))) ?? empty;
    if (!this.decks.size) return fixed;
    const radius = Math.hypot(x, z);
    let result = fixed;
    for (const deck of this.decks.values()) {
      if (!deck.pose || radius < deck.motion.inner - SOLE || radius > deck.motion.outer + SOLE) continue;
      if (deck.drawn !== this.time) {
        for (let i = 0; i < deck.floors.length; i++) {
          const f = deck.floors[i]!, original = deck.source[i]!;
          moveVertex(f.a, original.a, deck.home, deck.pose);
          moveVertex(f.b, original.b, deck.home, deck.pose);
          moveVertex(f.c, original.c, deck.home, deck.pose);
        }
        deck.drawn = this.time;
      }
      result = result.length ? result.concat(deck.floors) : deck.floors;
    }
    return result;
  }

  supports(x: number, y: number, z: number) {
    return underfoot(this.at(x, z), x, y, z);
  }
}
