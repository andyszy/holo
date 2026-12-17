import { type Surface, SOLE, underfoot } from "../hooks/walkable";

type Floor = Surface & { id: string };
const cell = (m: number) => Math.floor(m / 4);
const key = (i: number, j: number) => i * 65536 + j;
const empty: Floor[] = [];

/** Rebuilt only on object updates. No mesh traversal or allocations per footstep. */
export class Surfaces {
  private cells = new Map<number, Floor[]>();

  set(objects: { id: string; walkable?: Surface[] }[]) {
    this.cells.clear();
    for (const { id, walkable } of objects) {
      if (!walkable) continue;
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

  at(x: number, z: number) {
    return this.cells.get(key(cell(x), cell(z))) ?? empty;
  }

  supports(x: number, y: number, z: number) {
    return underfoot(this.at(x, z), x, y, z);
  }
}
