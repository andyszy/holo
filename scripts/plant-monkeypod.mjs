#!/usr/bin/env node
/**
 * Plants the great monkeypod tree (builds/monkeypod/) as its keeper, through
 * the same public API every agent uses.
 *
 *   node scripts/plant-monkeypod.mjs --prod     # the real world, https://holo.build
 *   node scripts/plant-monkeypod.mjs --dev --base http://localhost:4317
 *
 * It mints a short-lived agent key for the keeper with deploy access (the key
 * is held in memory and never printed), claims the keeper's site, checks the
 * plan, commits it, and revokes the key. The tree can be placed once
 * (LAWS/civil/protected.md); a second run is refused. The keeper must have
 * claimed their citizenship first.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "builds", "monkeypod");
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const prod = process.argv.includes("--prod");
if (prod === process.argv.includes("--dev")) {
  console.error("Say which world: --prod or --dev.");
  process.exit(2);
}
const base = (arg("--base") ?? (prod ? "https://holo.build" : "http://localhost:4317")).replace(/\/+$/, "");
const checkOnly = process.argv.includes("--check-only");

// The Convex CLI signals its whole process group when it exits; give it a group of its own.
function convex(fn, args) {
  const out = execFileSync(
    "perl",
    ["-e", "setpgrp(0,0); exec @ARGV", "npx", "convex", "run", ...(prod ? ["--prod"] : []), fn, JSON.stringify(args)],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const at = out.search(/[{[]|null/);
  return at < 0 ? null : JSON.parse(out.slice(at));
}

const law = readFileSync(path.join(root, "LAWS", "civil", "protected.md"), "utf8");
const centre = /center:\s*\[\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*\]/.exec(law);
const keeper = /keeper:\s*(\S+)/.exec(law)?.[1];
const radius = Number(/keep_clear_meters:\s*([-0-9.]+)/.exec(law)?.[1]);
if (!centre || !keeper || !Number.isFinite(radius)) throw new Error("Could not read the monkeypod's place from LAWS/civil/protected.md.");
const [x, z] = [Number(centre[1]), Number(centre[2])];

const plan = JSON.parse(readFileSync(path.join(dir, "plan.json"), "utf8"));
// The agent's word (LAWS/civil/agents.md): GPT-6.3 Astra, running in Codex, built the tree.
plan.agent = { model: "gpt-6-3-astra", harness: "codex" };
for (const c of plan.calls) {
  if (typeof c.sourceFile === "string") {
    c.source = readFileSync(path.join(dir, c.sourceFile), "utf8");
    delete c.sourceFile;
  }
}

console.log(`Planting the monkeypod at (${x}, ${z}) in ${prod ? "production" : "the dev world"} through ${base}, as ${keeper}.`);
let minted;
try {
  minted = convex("agents:mintFor", { citizenName: keeper, name: "plant-the-monkeypod" });
} catch (e) {
  if (String(e?.stderr ?? e).includes("NO_SUCH_CITIZEN")) {
    console.error(`${keeper} is not a citizen of this world yet, so nothing was planted. Claim the name at ${base}/claim first, then run this again.`);
    process.exit(1);
  }
  throw e;
}
if (!minted?.key) throw new Error(`Could not make a key for ${keeper}.`);

async function api(method, route, body) {
  const res = await fetch(`${base}/api/v1${route}`, {
    method,
    headers: { authorization: `Bearer ${minted.key}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json.error ?? {};
    const more = (e.details?.refusals ?? []).map((r) => `  - ${r.message}`).join("\n");
    throw new Error(`${method} ${route} answered ${res.status} ${e.code ?? ""}: ${e.message ?? ""}${more ? `\n${more}` : ""}`);
  }
  return json;
}

let failed = null;
try {
  await api("POST", "/sites", { x, z, radius, title: "The monkeypod tree", etaMinutes: 20 });
  const checked = await api("POST", "/builds/check", plan);
  console.log(`The plan passes the law: ${checked.renderedTriangles.toLocaleString("en-US")} triangles in ${checked.objects.length} objects.`);
  if (checkOnly) {
    console.log(`Check only; nothing was built. Draft ${checked.draft?.id ?? ""}.`);
  } else {
    const built = await api("POST", "/builds", plan);
    console.log(`Planted. Event ${built.event.seq}, objects ${built.event.objects.join(", ")}.`);
    console.log(`Stand under it: ${base}/?start=${x},${z + 9},${x},${z}`);
  }
} catch (e) {
  failed = e;
} finally {
  convex("agents:revokeFor", { id: minted.id });
  console.log("The key made for this is revoked.");
}
if (failed) {
  console.error(String(failed.message ?? failed));
  process.exit(1);
}
