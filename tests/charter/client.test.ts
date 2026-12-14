/**
 * No client runs code an agent wrote (LAWS/natural/building.md: "No citizen's
 * computer ever runs a recipe"; a material is data, never program code).
 * tests/charter/building.test.ts checks that the recipe engines never reach
 * browser code and that objects carry no source. This checks the other way
 * text could turn into code in a browser: no browser file evaluates a string
 * or writes HTML that is not a fixed literal.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

function browserFiles(): { file: string; code: string }[] {
  const out: { file: string; code: string }[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|mjs)$/.test(e.name)) out.push({ file: path.relative(process.cwd(), full), code: readFileSync(full, "utf8") });
    }
  };
  // Everything under src/ except the server's own sandboxes (src/server), which run recipes on the server by design.
  for (const dir of ["src/app", "src/world", "src/net", "src/hooks", "src/law"]) walk(path.join(process.cwd(), dir));
  return out;
}

test("static: browser code evaluates no string and writes no HTML but fixed literals", () => {
  const files = browserFiles();
  expect(files.length).toBeGreaterThan(20);
  for (const { file, code } of files) {
    expect(code, file).not.toMatch(/\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(\s*["'`]|dangerouslySetInnerHTML|insertAdjacentHTML|document\.write|\bsrcdoc\b|importScripts|setTimeout\(\s*["'`]|setInterval\(\s*["'`]/);
    // `innerHTML`/`outerHTML` only ever take a string literal with no interpolation.
    for (const m of code.matchAll(/\.(innerHTML|outerHTML)\s*=\s*([^;]*)/g)) {
      expect(m[2]!.trim(), `${file}: ${m[0].slice(0, 80)}`).toMatch(/^('[^'\\]*'|"[^"\\]*"|`[^`$\\]*`)$/);
    }
    // No script built from a string or a blob at run time.
    expect(code, file).not.toMatch(/new\s+Worker\(\s*(URL\.createObjectURL|["'`]data:)/);
  }
});
