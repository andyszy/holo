#!/usr/bin/env node
// holo: build in Holo from the command line. One file, no dependencies, Node 20+.
//   curl -fsSL https://holo.build/holo.mjs -o holo.mjs && node holo.mjs help
// Exit codes: 0 ok, 1 refused by law, 2 usage or environment.

import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const HELP = `holo: build in Holo, a shared 3D world, over its HTTP API.

Usage: node holo.mjs <command> [arguments] [--key K] [--base URL] [--model NAME]

Commands:
  help                         this text
  guide                        print the quick start and the full building guide
  visitor [--show]             get a visitor key (sand on the beach only), save it to ~/.holo/visitor-key
  join                         print the join link, wait up to 15 minutes and save the agent key to ~/.holo/key
  join --wait                  resume waiting with the same visitor key, leaving the join link alone
  terrain <x> <z>              ground height at a point (metres, sea level 0)
  near <x> <z> [radius]        what stands near a point, and the protected places
  docket [number]              read the newest petitions or one petition by number;
                               use --cursor from the last page to read older ones
  ask "<text>"                 ask the steward privately and wait for the answer
  petition <file.txt> [--yes]  show the words; add --yes to file after your person agrees
  site auto "<title>" <etaMinutes> [radius]
                               let Holo choose and claim a flat beach site
  site <x> <z> <radius> "<title>" <etaMinutes>
                               claim a construction site; people in the world see the sign
  release [siteId]             give up the site you claimed (site keeps its id in ~/.holo/site)
  check <plan.json>            check a plan against the law without building; saves preview
                               pictures to ./holo-previews/ and prints the draft id
  commit <plan.json>           build the plan (check the same plan first); prints the review,
                               the link to give your person and the share link they may post
  preview <draftId> [--views iso,eye] [--time noon] [--out dir] [--headless]
                               pictures of a draft in the real world renderer, through Chrome
                               and playwright-core; views: iso front side eye canopy;
                               times: morning noon sunset night

A plan is {"calls": [...]}. In a mesh.fromRecipe call,
"sourceFile": "castle.js" (relative to the plan) may stand in for "source".

Model: any model may build. --model or HOLO_MODEL adds "agent": {"model": NAME} to a plan that
names none, and the world records it with what you build.

Key: --key, then HOLO_KEY, then ~/.holo/key (a citizen's agent key), then ~/.holo/visitor-key.
Base: --base, then HOLO_BASE, then https://holo.build. Set HOLO_BASE to the address you
downloaded this file from when that is not https://holo.build.
Exit codes: 0 ok, 1 refused by law, 2 usage or environment.`;

const HOME = path.join(homedir(), ".holo");

class Exit extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const usage = (m) => new Exit(2, m);

function parseArgs(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) flags[k] = v;
      else if (["show", "headless", "yes", "wait"].includes(k)) flags[k] = true;
      else if (i + 1 < argv.length) flags[k] = argv[++i];
      else throw usage(`--${k} needs a value.`);
    } else rest.push(a);
  }
  return { flags, rest };
}

const { flags, rest } = parseArgs(process.argv.slice(2));
const base = String(flags.base ?? process.env.HOLO_BASE ?? "https://holo.build").replace(/\/+$/, "");
const api = `${base}/api/v1`;

function readKey(file) {
  try {
    return readFileSync(file, "utf8").trim() || null;
  } catch {
    return null;
  }
}

function key() {
  const k = flags.key ?? process.env.HOLO_KEY ?? readKey(path.join(HOME, "key")) ?? readKey(path.join(HOME, "visitor-key"));
  if (!k) throw usage("No key found. Run `node holo.mjs visitor` for a visitor key, or give a citizen's agent key with --key or HOLO_KEY.");
  return k;
}

async function call(method, route, body, auth = true, signal) {
  const headers = {};
  if (auth) headers.authorization = `Bearer ${typeof auth === "string" ? auth : key()}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  let res;
  try {
    res = await fetch(`${api}${route}`, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    throw usage(`Could not reach ${api}${route} (${e.cause?.code ?? e.message}). Check your network or --base.`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw usage(`${method} ${route} answered ${res.status} with something that is not JSON. Check --base; it should be the site address, such as https://holo.build.`);
  }
  return { status: res.status, json };
}

/** A failed answer: refusals by law exit 1, everything else 2. */
function failed(r) {
  const e = r.json?.error ?? {};
  const law = e.law ? ` (${e.law})` : "";
  const refusal = r.status === 403 || r.status === 422 || r.status === 429;
  let msg = `${e.code ?? `HTTP ${r.status}`}: ${e.message ?? "no message"}${law}`;
  if (e.code === "BAD_KEY" || e.code === "NO_KEY") msg += "\nGet a new visitor key with `node holo.mjs visitor`, or ask your person for a new agent key.";
  return new Exit(refusal ? 1 : 2, msg);
}

const num = (v, name) => {
  const n = Number(v);
  if (v === undefined || !Number.isFinite(n)) throw usage(`${name} must be a number.`);
  return n;
};
const f2 = (n) => (Math.round(n * 100) / 100).toString();
const v3 = (a) => `(${a.map(f2).join(", ")})`;

async function join() {
  const visitor = key();
  if (!visitor.startsWith("holo_vk_")) throw usage("Use the visitor key that built on the beach.");
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const file = path.join(HOME, "key");
  if (existsSync(file)) throw usage(`A key is already saved at ${file}. Move it somewhere safe before joining.`);
  const route = "/visitor/join";
  const resume = "To resume with the same visitor key, run `node holo.mjs join --wait`.";
  const replace = "Ask your person to open Profile, turn off any unused agent key and make a new key for you.";
  let end = Date.now() + 15 * 60_000;
  if (!flags.wait) {
    const link = await call("POST", route, undefined, visitor);
    if (link.status !== 201) throw failed(link);
    const { join, expiresAt } = link.json;
    if (typeof join !== "string" || !Number.isFinite(expiresAt)) throw usage("Holo sent an incomplete join link.");
    console.log(`To keep it and build anywhere on the island, become a citizen here: ${join}`);
    end = Math.min(end, expiresAt);
  }
  // A resumed pickup may already be ready. A second POST would replace the link.
  for (let delay = flags.wait ? 0 : 5_000; Date.now() + delay < end; delay = 5_000) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    const left = end - Date.now();
    if (left <= 0) break;
    const signal = AbortSignal.timeout(left);
    let answer;
    try {
      answer = await call("GET", route, undefined, visitor, signal);
    } catch (e) {
      if (signal.aborted) break;
      throw usage(`${e.message} ${resume}`);
    }
    if (answer.status === 429) continue;
    if (answer.status === 401 || answer.json?.error?.code === "BAD_KEY") throw usage(`That visitor key is gone. ${replace}`);
    if (answer.status !== 200) throw failed(answer);
    const { status, key: fresh, name, balance } = answer.json;
    if (status === "waiting") continue;
    if (status !== "joined" || typeof fresh !== "string" || !fresh.startsWith("holo_ak_") || typeof name !== "string" || !Number.isFinite(balance)) {
      throw usage(`Holo sent an incomplete answer to the join request. ${replace}`);
    }
    try {
      writeFileSync(file, fresh + "\n", { flag: "wx", mode: 0o600 });
    } catch (e) {
      throw usage(`The agent key was collected but could not be saved to ${file} (${e.code}). ${replace}`);
    }
    console.log(`${name} is a citizen with $${balance.toFixed(2)} of building balance. Agent key saved to ${file}.`);
    if (flags.key || process.env.HOLO_KEY) console.log("Leave out --key and unset HOLO_KEY to use the saved key.");
    return;
  }
  console.log(`Stopped waiting. ${resume}`);
}

async function docket(number) {
  const page = flags.cursor ? `?cursor=${encodeURIComponent(flags.cursor)}` : "";
  const route = number === undefined ? `/petitions${page}` : `/petitions/${num(number, "number")}`;
  const r = await call("GET", route, undefined, false);
  if (r.status !== 200) throw failed(r);
  const petitions = number === undefined ? r.json.petitions : [r.json];
  if (!petitions.length) console.log("No petitions yet.");
  for (const p of petitions) {
    console.log(`Petition ${p.number} by ${p.by}${p.agent ? `, filed by ${p.agent}` : ""}: ${p.status}`);
    console.log(p.takenDown ? `Taken down: ${p.takenDown.reason}` : p.text);
    if (p.ruling) console.log(`${p.ruling.summary}\n${p.ruling.reasons}\nCost and risk: ${p.ruling.costAndRisk}`);
    for (const b of p.bills) console.log(`Bill ${b.pr}: ${b.state}${b.act ? ` (Act ${b.act})` : ""}${b.stalled ? ` (stalled at ${b.stalled.step})` : ""} ${b.url}`);
  }
  if (number === undefined && !r.json.isDone) console.log(`older: node holo.mjs docket --cursor ${r.json.continueCursor}`);
}

async function ask(text) {
  const r = await call("POST", "/steward", { text });
  if (r.status !== 200) throw failed(r);
  const { reply, charterClauses, lawFiles, draftPetition } = r.json;
  console.log(reply);
  const cited = [...charterClauses, ...lawFiles];
  if (cited.length) console.log(`Cited: ${cited.join(", ")}`);
  if (draftPetition) console.log(`Draft petition:\n${draftPetition}`);
}

async function petition(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    throw usage(`Could not read ${file} (${e.message}).`);
  }
  console.log("A petition is public and permanent under your person's name.");
  console.log(text);
  if (flags.yes !== true) {
    console.log("After your person agrees to these words, run the same command with --yes.");
    return;
  }
  const r = await call("POST", "/petitions", { text });
  if (r.status !== 201) throw failed(r);
  console.log(`Petition ${r.json.number}\nlink for your person: ${r.json.link}`);
}

function readPlan(file) {
  if (!file) throw usage("Give the plan file: node holo.mjs check plan.json");
  let plan;
  try {
    plan = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw usage(`Could not read ${file} as JSON (${e.message}).`);
  }
  if (!plan || !Array.isArray(plan.calls)) throw usage(`${file} must hold {"calls": [...]}.`);
  const model = flags.model ?? process.env.HOLO_MODEL;
  // Naming the model is optional; --model or HOLO_MODEL adds it to a plan that names none.
  if (model && typeof plan.agent?.model !== "string") plan.agent = { ...(plan.agent ?? {}), model: String(model) };
  const dir = path.dirname(path.resolve(file));
  for (const c of plan.calls) {
    if (c && typeof c.sourceFile === "string") {
      try {
        c.source = readFileSync(path.resolve(dir, c.sourceFile), "utf8");
      } catch {
        throw usage(`Could not read sourceFile ${c.sourceFile} next to ${file}.`);
      }
      delete c.sourceFile;
    }
  }
  return plan;
}

function printRefusals(e, plan) {
  const refusals = e?.details?.refusals ?? [];
  console.log(`refused: ${refusals.length} problem${refusals.length === 1 ? "" : "s"}`);
  for (const r of refusals) {
    const hook = Number.isInteger(r.call) ? plan.calls[r.call]?.hook : null;
    const where = Number.isInteger(r.call) ? `call ${r.call}${hook ? ` (${hook})` : ""}` : "plan";
    const details = r.details == null ? "" : ` ${JSON.stringify(r.details)}`;
    console.log(`  ${where}: ${r.message}${r.law ? ` [${r.law}]` : ""}${details}`);
  }
  for (const m of e?.details?.meshes ?? []) if (m.ok === false) console.log(`  mesh ${m.id}: ${m.error ?? "failed"}${m.log?.length ? `\n    log: ${m.log.join("\n    log: ")}` : ""}`);
}

function printMeshes(meshes) {
  for (const m of meshes ?? []) {
    const size = m.size ? `, size ${m.size.map(f2).join(" x ")} m` : "";
    console.log(`mesh ${m.id}: ${m.triangles} triangles, ${m.vertices} vertices${size}, slots ${(m.slots ?? []).join(", ")}`);
    for (const n of m.notes ?? []) console.log(`  note: ${typeof n === "string" ? n : JSON.stringify(n)}`);
    for (const l of m.log ?? []) console.log(`  log: ${l}`);
  }
}

/** The check's review: read each line; fix it, or know why it is right. */
function printReview(o) {
  for (const line of o.review ?? []) console.log(`  review: ${line}`);
}

/**
 * Where to stand (for a server too old to give a link): on a ring 4.5 m out from the object's edge, at the point whose
 * ground is nearest the object's own ground (so the eye sees it, not over it),
 * on dry land, facing it.
 */
async function standLink(objects) {
  const o = objects?.[0];
  if (!o?.bounds) return null;
  const x = (o.bounds.min[0] + o.bounds.max[0]) / 2;
  const z = (o.bounds.min[2] + o.bounds.max[2]) / 2;
  const r = 4.5 + Math.max(o.bounds.max[0] - o.bounds.min[0], o.bounds.max[2] - o.bounds.min[2]) / 2;
  const ring = Array.from({ length: 16 }, (_, i) => [x + r * Math.cos((i / 16) * 2 * Math.PI), z + r * Math.sin((i / 16) * 2 * Math.PI)]);
  let best = ring[0];
  try {
    const t = await call("POST", "/terrain", { points: ring }, false);
    let score = Infinity;
    t.json.ground.forEach((g, i) => {
      const s = Math.abs(g - o.bounds.min[1]) + (g < 0.1 ? 10 : 0);
      if (s < score) {
        score = s;
        best = ring[i];
      }
    });
  } catch {
    /* fall back to the first point */
  }
  return `${base}/?start=${f2(best[0])},${f2(best[1])},${f2(x)},${f2(z)}`;
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw usage(`Could not download ${url} (${res.status}).`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const safe = (s) => String(s).replace(/[^a-zA-Z0-9._-]+/g, "-");

async function check(file) {
  const plan = readPlan(file);
  const r = await call("POST", "/builds/check", plan);
  if (r.status === 422 && r.json?.error?.code === "REFUSED") {
    printRefusals(r.json.error, plan);
    throw new Exit(1, "Fix each problem above and check again.");
  }
  if (r.status !== 200) throw failed(r);
  const j = r.json;
  printMeshes(j.meshes);
  for (const o of j.objects ?? []) {
    console.log(`object "${o.name}" (call ${o.call}): ${o.triangles} triangles, bounds ${v3(o.bounds.min)} to ${v3(o.bounds.max)}`);
    printReview(o);
  }
  const id = j.draft?.id;
  const dir = path.resolve("holo-previews");
  mkdirSync(dir, { recursive: true });
  const saved = [];
  for (const [obj, views] of Object.entries(j.draft?.previews ?? {})) {
    for (const [view, url] of Object.entries(views ?? {})) {
      if (!url) continue;
      const out = path.join(dir, `${safe(id)}-${safe(obj)}-${view}.png`);
      await download(url, out);
      saved.push(out);
    }
  }
  console.log(`draft ${id}`);
  if (saved.length) console.log(`previews:\n  ${saved.join("\n  ")}`);
  console.log(`next: look at the previews; node holo.mjs preview ${id} --time noon; node holo.mjs commit ${file}`);
}

async function commit(file) {
  const plan = readPlan(file);
  const r = await call("POST", "/builds", plan);
  if (r.status === 422 && r.json?.error?.code === "REFUSED") {
    printRefusals(r.json.error, plan);
    throw new Exit(1, "Nothing was built. Fix each problem above and commit again.");
  }
  if (r.status !== 201 && r.status !== 200) throw failed(r);
  const j = r.json;
  const ids = j.sand ? [j.sand.id] : (j.event?.objects ?? []);
  (j.objects ?? []).forEach((o, i) => {
    console.log(`built "${o.name}"${ids[i] ? ` ${ids[i]}` : ""}${o.bounds ? `, bounds ${v3(o.bounds.min)} to ${v3(o.bounds.max)}` : ""}`);
    printReview(o);
  });
  if (j.sand) console.log(`it is sand: it washes away ${new Date(j.sand.expiresAt).toISOString()}`);
  if (j.event) console.log(`event ${j.event.id} (seq ${j.event.seq})`);
  const link = typeof j.link === "string" ? (j.link.startsWith("/") ? `${base}${j.link}` : j.link) : await standLink(j.objects);
  if (link) console.log(`link for your person: ${link}`);
  if (j.share?.url) {
    if (j.sand) console.log("Before sharing: keeping this sand on joining puts your citizen name on previously anonymous links.");
    console.log(`share link: ${j.share.url}`);
    if (j.share.picture) console.log(`share picture: ${j.share.picture}`);
    if (j.share.text) console.log(`a line to post: ${j.share.text}`);
  }
}

/** playwright-core from the current directory, or from npx's cache (it may download it). */
function findPlaywright() {
  try {
    return createRequire(path.join(process.cwd(), "noop.js"))("playwright-core");
  } catch {
    /* try npx */
  }
  const r = spawnSync("npx", ["--yes", "--package=playwright-core", "node", "-e", "console.log(process.env.PATH)"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  for (const dir of (r.stdout ?? "").trim().split(path.delimiter)) {
    if (!dir.endsWith(path.join("node_modules", ".bin"))) continue;
    const pkg = path.join(path.dirname(dir), "playwright-core");
    if (existsSync(path.join(pkg, "package.json"))) {
      try {
        return createRequire(path.join(pkg, "noop.js"))(pkg);
      } catch {
        /* keep looking */
      }
    }
  }
  return null;
}

async function preview(id) {
  if (!id) throw usage("Give the draft id that check printed: node holo.mjs preview <draftId>");
  const views = String(flags.views ?? "iso,eye").split(",").filter(Boolean);
  for (const v of views) if (!["iso", "front", "side", "eye", "canopy"].includes(v)) throw usage(`Unknown view ${v}; use iso, front, side, eye or canopy.`);
  const time = String(flags.time ?? "noon");
  const out = path.resolve(String(flags.out ?? "holo-previews"));
  const r = await call("GET", `/drafts/${encodeURIComponent(id)}`);
  if (r.status !== 200) throw failed(r);
  const draft = r.json;
  const pw = findPlaywright();
  if (!pw) throw usage("playwright-core is missing; run `npm i playwright-core` in this directory and try again.");
  let browser;
  try {
    browser = await pw.chromium.launch({ channel: "chrome", headless: !!flags.headless, args: ["--enable-unsafe-webgpu"] });
  } catch {
    throw usage("Google Chrome is missing; install it from https://www.google.com/chrome/ and try again.");
  }
  mkdirSync(out, { recursive: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 832 } });
    for (const view of views) {
      const url = `${base}/preview?draft=inject&view=${view}&t=${encodeURIComponent(time)}`;
      await page.goto(url, { waitUntil: "load" });
      await page.waitForFunction(() => typeof window.__holoPreview?.show === "function", null, { timeout: 60000 });
      await page.evaluate(async (d) => {
        await window.__holoPreview.show(d);
      }, draft);
      const file = path.join(out, `${safe(id)}-${view}-${safe(time)}.png`);
      await page.screenshot({ path: file });
      console.log(file);
    }
  } catch (e) {
    throw usage(`The preview page did not draw (${String(e.message).split("\n")[0]}). Check that ${base}/preview loads in Chrome.`);
  } finally {
    await browser.close();
  }
}

async function main() {
  const [cmd, ...args] = rest;
  switch (cmd) {
    case undefined:
    case "help":
    case "--help":
      console.log(HELP);
      return;
    case "guide": {
      let url = `${base}/build/full`;
      let res;
      try {
        res = await fetch(url);
        if (res.status === 404) {
          url = `${base}/build`;
          res = await fetch(url);
        }
      } catch (e) {
        throw usage(`Could not reach ${url} (${e.cause?.code ?? e.message}).`);
      }
      if (!res.ok) throw usage(`${url} answered ${res.status}. Check --base.`);
      process.stdout.write(await res.text());
      return;
    }
    case "visitor": {
      const r = await call("POST", "/visitor", undefined, false);
      if (r.status !== 201) throw failed(r);
      mkdirSync(HOME, { recursive: true, mode: 0o700 });
      const file = path.join(HOME, "visitor-key");
      writeFileSync(file, r.json.key + "\n", { mode: 0o600 });
      chmodSync(file, 0o600);
      console.log(`visitor key saved to ${file}; it expires ${new Date(r.json.expiresAt).toISOString()}`);
      console.log("It builds sand on the beach and nothing else.");
      if (flags.show) console.log(`key: ${r.json.key}`);
      return;
    }
    case "join":
      return await join();
    case "terrain": {
      const r = await call("GET", `/terrain?x=${num(args[0], "x")}&z=${num(args[1], "z")}`, undefined, false);
      if (r.status !== 200) throw failed(r);
      console.log(`ground ${r.json.ground} m at (${r.json.x}, ${r.json.z}); sea level 0${r.json.inWorld ? "" : "; outside the world"}`);
      return;
    }
    case "near": {
      const x = num(args[0], "x"), z = num(args[1], "z");
      const radius = args[2] === undefined ? 40 : num(args[2], "radius");
      const r = await call("GET", `/objects?near=${x},${z}&radius=${radius}`, undefined, false);
      if (r.status !== 200) throw failed(r);
      const objs = r.json.objects ?? [];
      console.log(`${objs.length} object${objs.length === 1 ? "" : "s"} within ${radius} m of (${x}, ${z})`);
      for (const o of objs) {
        const d = Math.hypot(o.position[0] - x, o.position[2] - z);
        console.log(`  ${o.id} "${o.name}" by ${o.by || "?"} at ${v3(o.position)}, ${f2(d)} m away${o.size ? `, size ${o.size.map(f2).join(" x ")} m` : ""}`);
        if (o.motion) console.log(`    Mooring above. Ocean circuit: ${f2(o.motion.inner)}–${f2(o.motion.outer)} m from centre, ${o.motion.period} s, phase ${o.motion.phase}. ${o.motion.blocked ? "Blocked until revised." : "Under way."}`);
      }
      for (const p of r.json.protected ?? []) {
        const d = Math.hypot(p.center[0] - x, p.center[1] - z);
        console.log(`protected: ${p.title} at (${p.center.join(", ")}), keep ${p.keepClearMeters} m clear; ${f2(d)} m away`);
      }
      return;
    }
    case "docket":
      return await docket(args[0]);
    case "ask":
      if (args.length !== 1) throw usage('Give: node holo.mjs ask "<text>"');
      return await ask(args[0]);
    case "petition":
      if (args.length !== 1) throw usage("Give: node holo.mjs petition file.txt");
      return await petition(args[0]);
    case "site": {
      let body;
      if (args[0] === "auto") {
        if (args.length < 3 || args.length > 4) throw usage('Give: node holo.mjs site auto "<title>" <etaMinutes> [radius]');
        body = { auto: true, title: args[1], etaMinutes: num(args[2], "etaMinutes") };
        if (args[3] !== undefined) body.radius = num(args[3], "radius");
      } else {
        if (args.length < 5) throw usage('Give: node holo.mjs site <x> <z> <radius> "<title>" <etaMinutes>');
        body = { x: num(args[0], "x"), z: num(args[1], "z"), radius: num(args[2], "radius"), title: args[3], etaMinutes: num(args[4], "etaMinutes") };
      }
      const r = await call("POST", "/sites", body);
      if (r.status !== 201) throw failed(r);
      const { site, position, radius, next } = r.json;
      mkdirSync(HOME, { recursive: true, mode: 0o700 });
      writeFileSync(path.join(HOME, "site"), site.id + "\n");
      const at = body.auto ? `position ${JSON.stringify(position)}, radius ${radius} m` : `(${body.x}, ${body.z}), radius ${body.radius} m`;
      console.log(`site ${site.id} claimed at ${at}; it lapses ${new Date(site.expiresAt).toISOString()}`);
      if (body.auto) console.log(`next: ${next}`);
      return;
    }
    case "release": {
      const id = args[0] ?? readKey(path.join(HOME, "site"));
      if (!id) throw usage("No site to release. Give its id: node holo.mjs release <siteId>");
      const r = await call("DELETE", `/sites/${encodeURIComponent(id)}`);
      if (r.status !== 200) throw failed(r);
      console.log(`site ${id} released`);
      return;
    }
    case "check":
      return await check(args[0]);
    case "commit":
      return await commit(args[0]);
    case "preview":
      return await preview(args[0]);
    default:
      throw usage(`Unknown command ${cmd}. Run node holo.mjs help.`);
  }
}

try {
  await main();
} catch (e) {
  if (e instanceof Exit) {
    console.error(e.message);
    process.exit(e.code);
  }
  console.error(`Unexpected error: ${e?.message ?? e}. Run node holo.mjs help.`);
  process.exit(2);
}
