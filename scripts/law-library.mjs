#!/usr/bin/env node
/**
 * Writes src/law/library.json: the charter's text, and for the charter and
 * every law file the commits that changed it, newest first. The drawer's "Holo
 * code of laws" shows each change with a link to its commit, so anyone can
 * check that the law in the world is the law in the record.
 *
 *   node scripts/law-library.mjs           write the file
 *   node scripts/law-library.mjs --check   exit 1 if the charter's text in it is stale
 *
 * Run it after committing a change to a law (a commit cannot name itself), and
 * commit the result. It needs the git history, so it is not part of the build.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const OUT = path.join(root, "src", "law", "library.json");

function lawFiles(dir = path.join(root, "LAWS")) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...lawFiles(full));
    else if (entry.name.endsWith(".md")) out.push(path.relative(root, full).split(path.sep).join("/"));
  }
  return out.sort();
}

/** Commits that changed `file`, newest first, following renames. */
function history(file) {
  const log = execFileSync("git", ["log", "--follow", "--format=%H%x1f%aI%x1f%s", "--", file], { cwd: root, encoding: "utf8" });
  return log
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [hash, date, subject] = line.split("\x1f");
      return { hash, date, subject };
    });
}

const charter = readFileSync(path.join(root, "CHARTER.md"), "utf8");

if (process.argv.includes("--check")) {
  const have = JSON.parse(readFileSync(OUT, "utf8"));
  if (have.charter !== charter) {
    console.error("src/law/library.json is out of date with CHARTER.md. Run `node scripts/law-library.mjs`.");
    process.exit(1);
  }
  process.exit(0);
}

const histories = {};
for (const file of ["CHARTER.md", ...lawFiles()]) histories[file] = history(file);
writeFileSync(OUT, `${JSON.stringify({ charter, history: histories }, null, 1)}\n`);
console.log(`Wrote ${path.relative(root, OUT)}: ${Object.keys(histories).length} files.`);
