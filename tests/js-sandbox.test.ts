// @vitest-environment node
/**
 * The "js" mesh-recipe sandbox: the worked example in js-kit.md builds a real
 * mesh, and recipes cannot run forever, eat memory, reach the outside world,
 * exceed the triangle limit or behave differently from run to run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { runJsRecipe, type JsRecipeLimits } from "../src/server/jsRecipe";
import { meshStats } from "../src/hooks/mesh";

const LIMITS: JsRecipeLimits = {
  timeMs: 4000,
  memoryBytes: 64 * 1024 * 1024,
  maxTriangles: 60_000,
  maxVertices: 60_000,
};

const TINY = `lathe("clay", [[0, 0], [0.2, 0.1], [0, 0.3]], { segments: 6 });`;

function workedExample(): string {
  const doc = readFileSync(join(__dirname, "../LAWS/natural/harness/js-kit.md"), "utf8");
  const match = /```js\n([\s\S]*?)```/.exec(doc);
  if (!match?.[1]) throw new Error("js-kit.md has no ```js block");
  return match[1];
}

describe("js recipe sandbox", () => {
  test("the worked example in js-kit.md builds a rich mesh with sane bounds", async () => {
    const result = await runJsRecipe(workedExample(), { ...LIMITS, timeMs: 10_000 });
    if (!result.ok) throw new Error(result.error);
    const stats = meshStats(result.mesh);
    expect(stats.triangles).toBeGreaterThan(500);
    expect(stats.triangles).toBeLessThanOrEqual(LIMITS.maxTriangles);
    expect(stats.min[1]).toBeGreaterThanOrEqual(-0.01);
    expect(stats.max[1]).toBeGreaterThan(0.5);
    expect(stats.max[1]).toBeLessThan(2);
    expect(Math.max(stats.size[0], stats.size[2])).toBeLessThan(1);
    expect(result.mesh.groups.map((g) => g.slot)).toEqual(["clay", "rope"]);
    expect(result.mesh.colors).not.toBeNull();
    expect(result.mesh.uvs).not.toBeNull();
    for (const v of result.mesh.normals) expect(Number.isFinite(v)).toBe(true);
  }, 20_000);

  test("a recipe may declare names the kit already has", async () => {
    const source = `const TAU = Math.PI * 2;
function lerp(a, b, t) { return a + (b - a) * t; }
let skin = 1;
lathe("clay", [[0, 0], [lerp(0.1, 0.3, 0.5), 0.1], [0, TAU / 20]], { segments: 6 });`;
    const result = await runJsRecipe(source, LIMITS);
    if (!result.ok) throw new Error(result.error);
    expect(meshStats(result.mesh).triangles).toBeGreaterThan(0);
  });

  test("an error on a recipe's first line keeps its line and column", async () => {
    const result = await runJsRecipe("lathe(\"clay\", null);", LIMITS);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/line 1\b/);
  });

  test("an endless loop is stopped by the time limit", async () => {
    const started = Date.now();
    const result = await runJsRecipe("while (true) {}", { ...LIMITS, timeMs: 300 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("stopped: the recipe ran longer than 300 ms");
    expect(Date.now() - started).toBeLessThan(3000);
  });

  test("catching the stop does not let a recipe run on", async () => {
    const result = await runJsRecipe("for (;;) { try { while (true) {} } catch (e) {} }", { ...LIMITS, timeMs: 300 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/ran longer than 300 ms/);
  });

  test("unbounded allocation is stopped by the memory limit", async () => {
    const result = await runJsRecipe("const a = []; while (true) a.push(new Array(1e5).fill(1));", {
      ...LIMITS,
      memoryBytes: 16 * 1024 * 1024,
      timeMs: 10_000,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("stopped: the recipe used more than 16 MB");
  }, 20_000);

  test("deep recursion fails cleanly and the sandbox still works afterwards", async () => {
    const result = await runJsRecipe("function f(n) { return f(n + 1) + 1; } f(0);", LIMITS);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/too deeply/);
    const after = await runJsRecipe(TINY, LIMITS);
    expect(after.ok).toBe(true);
  });

  test("the sandbox has no timers, network, process, modules or clock", async () => {
    const result = await runJsRecipe(
      `log([typeof fetch, typeof setTimeout, typeof setInterval, typeof process, typeof require,
            typeof XMLHttpRequest, typeof WebSocket, typeof Date, typeof std, typeof os].join(","));
       import("fs").then(() => log("import loaded"), (e) => log("import failed: " + e.message));
       ${TINY}`,
      LIMITS,
    );
    expect(result.log[0]).toBe(Array(10).fill("undefined").join(","));
    expect(result.log[1]).toMatch(/^import failed/);
    expect(result.ok).toBe(true);
  });

  test("a static import is refused", async () => {
    const result = await runJsRecipe(`import fs from "fs";\n${TINY}`, LIMITS);
    expect(result.ok).toBe(false);
  });

  test("going over the triangle limit is refused inside the sandbox", async () => {
    const result = await runJsRecipe(`sphere("clay", 1, { segments: 200, rings: 200 });`, { ...LIMITS, maxTriangles: 1000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/more than 1000 triangles.*triangle limit in the building law/);
  });

  test("a syntax error comes back as a readable message with a line number", async () => {
    const result = await runJsRecipe(`const a = 1;\nconst b = ;\n`, LIMITS);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/SyntaxError/);
      expect(result.error).toMatch(/line 2/);
    }
  });

  test("a kit misuse names the problem and the recipe line", async () => {
    const result = await runJsRecipe(`\nconst m = part("Bad Name");`, LIMITS);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/slot names must be lowercase.*line 2/);
  });

  test("a recipe with no triangles is refused", async () => {
    const result = await runJsRecipe(`log("nothing")`, LIMITS);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/no triangles/);
    expect(result.log).toEqual(["nothing"]);
  });

  test("Math.random gives the same numbers on every run", async () => {
    const source = `log(Math.random(), Math.random(), Math.random()); ${TINY}`;
    const a = await runJsRecipe(source, LIMITS);
    const b = await runJsRecipe(source, LIMITS);
    expect(a.log).toHaveLength(1);
    expect(a.log).toEqual(b.log);
  });

  test("builders face outward and groups cover the triangles in slot order", async () => {
    const result = await runJsRecipe(
      `sphere("stone", 0.5, { center: [0, 0.5, 0] });
       extrudePolygon("wood", [[-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]], { height: 0.1, bottom: 1 });
       sweep("stone", [[0, 1.1, 0], [0, 1.5, 0]], { radius: 0.05 });`,
      LIMITS,
    );
    if (!result.ok) throw new Error(result.error);
    const { positions: p, normals: n, groups, indices } = result.mesh;
    expect(groups.map((g) => g.slot)).toEqual(["stone", "wood"]);
    expect(groups[0]!.start).toBe(0);
    expect(groups[1]!.start).toBe(groups[0]!.count);
    expect(groups[1]!.start + groups[1]!.count).toBe(indices.length);
    // On the sphere (the first 25 * 13 vertices), every normal points away from its centre.
    for (let v = 0; v < 25 * 13; v++) {
      const d = n[v * 3]! * p[v * 3]! + n[v * 3 + 1]! * (p[v * 3 + 1]! - 0.5) + n[v * 3 + 2]! * p[v * 3 + 2]!;
      expect(d).toBeGreaterThan(0);
    }
  });
});
