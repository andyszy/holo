// @vitest-environment node
/**
 * The kit's skin builder: a smooth surface through a grid of points. Triangle
 * counts, outward faces on a tube built in lathe's order, caps facing away
 * along the axis, flip, the hull example in js-kit.md, and plain errors.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { runJsRecipe, type JsRecipeLimits } from "../src/server/jsRecipe";

const LIMITS: JsRecipeLimits = {
  timeMs: 4000,
  memoryBytes: 64 * 1024 * 1024,
  maxTriangles: 60_000,
  maxVertices: 60_000,
};

type Mesh = { positions: Float32Array; normals: Float32Array; indices: Uint32Array };

async function build(source: string): Promise<Mesh> {
  const result = await runJsRecipe(source, LIMITS);
  if (!result.ok) throw new Error(result.error);
  return result.mesh;
}

function at(a: ArrayLike<number>, i: number): [number, number, number] {
  return [a[i * 3] as number, a[i * 3 + 1] as number, a[i * 3 + 2] as number];
}

/** Unnormalised geometric normal of each triangle, with its centroid. */
function faces(mesh: Mesh): { n: [number, number, number]; c: [number, number, number] }[] {
  const out = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = at(mesh.positions, mesh.indices[t] as number);
    const b = at(mesh.positions, mesh.indices[t + 1] as number);
    const c = at(mesh.positions, mesh.indices[t + 2] as number);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    out.push({
      n: [
        (e1[1] as number) * (e2[2] as number) - (e1[2] as number) * (e2[1] as number),
        (e1[2] as number) * (e2[0] as number) - (e1[0] as number) * (e2[2] as number),
        (e1[0] as number) * (e2[1] as number) - (e1[1] as number) * (e2[0] as number),
      ] as [number, number, number],
      c: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3] as [number, number, number],
    });
  }
  return out;
}

/** A tube of radius 0.5 around the Y axis, rows from y = 0 up to y = 1, points in lathe's order. */
function tube(opts: string, rows = 4, cols = 8): string {
  return `
    const rows = [];
    for (let i = 0; i < ${rows}; i++) {
      const row = [];
      for (let j = 0; j < ${cols}; j++) {
        const a = (j / ${cols}) * TAU;
        row.push([0.5 * Math.cos(a), i / ${rows - 1}, 0.5 * Math.sin(a)]);
      }
      rows.push(row);
    }
    skin("hull", rows, ${opts});
  `;
}

describe("skin", () => {
  test("an open grid makes 2 (R - 1) (C - 1) triangles", async () => {
    const mesh = await build(`
      const rows = [];
      for (let i = 0; i < 5; i++) { const row = []; for (let j = 0; j < 7; j++) row.push([j, 0, i]); rows.push(row); }
      skin("sheet", rows);
    `);
    expect(mesh.indices.length / 3).toBe(2 * 4 * 6);
    // Rows run along +x, later rows toward +z: seen from above (+Y) row 0 is at
    // the top of the view and runs left to right, so the front faces up.
    for (const f of faces(mesh)) expect(f.n[1]).toBeGreaterThan(0);
  });

  test("a closed tube joins the last point to the first and adds caps as fans", async () => {
    const open = await build(tube("{}"));
    expect(open.indices.length / 3).toBe(2 * 3 * 7);
    const closed = await build(tube("{ closed: true }"));
    expect(closed.indices.length / 3).toBe(2 * 3 * 8);
    const capped = await build(tube("{ closed: true, capStart: true, capEnd: true }"));
    expect(capped.indices.length / 3).toBe(2 * 3 * 8 + 8 + 8);
    const oneCap = await build(tube("{ closed: true, capEnd: true }"));
    expect(oneCap.indices.length / 3).toBe(2 * 3 * 8 + 8);
  });

  test("a closed tube in lathe's order faces outward, with smooth normals across the seam", async () => {
    const mesh = await build(tube("{ closed: true }", 4, 16));
    for (const f of faces(mesh)) expect(f.n[0] * f.c[0] + f.n[2] * f.c[2]).toBeGreaterThan(0);
    const nv = mesh.positions.length / 3;
    for (let v = 0; v < nv; v++) {
      const p = at(mesh.positions, v);
      const n = at(mesh.normals, v);
      const radial = Math.hypot(p[0], p[2]);
      expect((n[0] * p[0] + n[2] * p[2]) / radial).toBeGreaterThan(0.99);
    }
  });

  test("caps face away from the tube along the axis", async () => {
    const mesh = await build(tube("{ closed: true, capStart: true, capEnd: true }", 4, 16));
    const fs = faces(mesh);
    const caps = fs.slice(2 * 3 * 16);
    expect(caps).toHaveLength(32);
    for (const f of caps.slice(0, 16)) expect(f.n[1]).toBeLessThan(0);
    for (const f of caps.slice(16)) expect(f.n[1]).toBeGreaterThan(0);
    // The cap centres keep a flat normal: they do not blend with the wall.
    const nv = mesh.positions.length / 3;
    for (let v = 0; v < nv; v++) {
      const p = at(mesh.positions, v);
      if (Math.hypot(p[0], p[2]) < 1e-6) expect(Math.abs(at(mesh.normals, v)[1])).toBeGreaterThan(0.99);
    }
  });

  test("flip reverses every face, caps included", async () => {
    const mesh = await build(tube("{ closed: true, capStart: true, capEnd: true, flip: true }", 4, 16));
    const fs = faces(mesh);
    for (const f of fs.slice(0, 2 * 3 * 16)) expect(f.n[0] * f.c[0] + f.n[2] * f.c[2]).toBeLessThan(0);
    for (const f of fs.slice(2 * 3 * 16, 2 * 3 * 16 + 16)) expect(f.n[1]).toBeGreaterThan(0);
    for (const f of fs.slice(2 * 3 * 16 + 16)) expect(f.n[1]).toBeLessThan(0);
    const nv = mesh.positions.length / 3;
    for (let v = 0; v < nv; v++) {
      const p = at(mesh.positions, v);
      const n = at(mesh.normals, v);
      const radial = Math.hypot(p[0], p[2]);
      if (radial > 1e-6 && Math.abs(n[1]) < 0.5) expect(n[0] * p[0] + n[2] * p[2]).toBeLessThan(0);
    }
  });

  test("color gets row, column, u and v; uvs run 0..1 both ways", async () => {
    const result = await runJsRecipe(
      `
      const seen = [];
      const rows = [[[0, 0, 0], [1, 0, 0], [2, 0, 0]], [[0, 1, 0], [1, 1, 0], [2, 1, 0]]];
      skin("s", rows, { closed: true, color: (i, j, u, v) => { seen.push([i, j, u, v].join(" ")); return [u, v, 0]; } });
      log(seen.join(","));
      `,
      LIMITS,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.log[0]).toBe(
      ["0 0 0 0", "0 1 0.3333333333333333 0", "0 2 0.6666666666666666 0", "0 0 1 0", "1 0 0 1", "1 1 0.3333333333333333 1", "1 2 0.6666666666666666 1", "1 0 1 1"].join(","),
    );
    const uvs = result.mesh.uvs;
    expect(uvs).not.toBeNull();
    if (uvs) {
      expect(Math.min(...uvs)).toBe(0);
      expect(Math.max(...uvs)).toBe(1);
    }
  });

  test("the hull example in js-kit.md builds and faces outward", async () => {
    const doc = readFileSync(join(__dirname, "../LAWS/natural/harness/js-kit.md"), "utf8");
    const match = /`skin\(slot[\s\S]*?```javascript\n([\s\S]*?)```/.exec(doc);
    if (!match?.[1]) throw new Error("js-kit.md has no skin example");
    const mesh = await build(match[1]);
    const fs = faces(mesh);
    expect(fs.length).toBeGreaterThan(50);
    let outward = 0;
    let counted = 0;
    for (const f of fs) {
      const len = Math.hypot(f.n[0], f.n[1], f.n[2]);
      if (len < 1e-9 || Math.abs(f.c[2]) < 0.05) continue;
      counted++;
      if (f.n[2] * f.c[2] > 0) outward++;
    }
    expect(counted).toBeGreaterThan(20);
    expect(outward).toBe(counted);
  });

  test("bad input gets a plain error", async () => {
    const ragged = await runJsRecipe(`skin("s", [[[0, 0, 0], [1, 0, 0]], [[0, 1, 0]]]);`, LIMITS);
    expect(ragged.ok).toBe(false);
    if (!ragged.ok) expect(ragged.error).toMatch(/skin rows must all have the same number of points: row 0 has 2 and row 1 has 1/);
    const oneRow = await runJsRecipe(`skin("s", [[[0, 0, 0], [1, 0, 0]]]);`, LIMITS);
    expect(oneRow.ok).toBe(false);
    if (!oneRow.ok) expect(oneRow.error).toMatch(/at least two rows/);
    const badPoint = await runJsRecipe(`skin("s", [[[0, 0, 0], [1, 0]], [[0, 1, 0], [1, 1, 0]]]);`, LIMITS);
    expect(badPoint.ok).toBe(false);
    if (!badPoint.ok) expect(badPoint.error).toMatch(/skin row 0 point 1 must be \[x, y, z\]/);
    const thinRing = await runJsRecipe(`skin("s", [[[0, 0, 0], [1, 0, 0]], [[0, 1, 0], [1, 1, 0]]], { closed: true });`, LIMITS);
    expect(thinRing.ok).toBe(false);
    if (!thinRing.ok) expect(thinRing.error).toMatch(/three points each when closed/);
  });
});
