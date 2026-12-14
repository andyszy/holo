#!/usr/bin/env node
/**
 * Holo frame-time bench. Expects `pnpm dev` or `pnpm start` already serving on
 * port 4317; starts nothing itself.
 *
 * For each backend (WebGPU, then WebGL2 via ?webgl=1) it launches headed system
 * Chrome at 1280x832 CSS px, device scale 2 (2560x1664, an M3 MacBook Air 13"
 * panel), then:
 *   a) saves screenshots at five world times to bench-out/
 *   b) renders frames along a fixed camera path, timing each one
 *   c) prints JSON with p50, p95, max, draw calls, triangles, backend and tier
 *   d) exits non-zero when p95 exceeds the limit in scripts/bench.config.json,
 *      or when the page logs errors.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(path.join(root, "scripts/bench.config.json"), "utf8"));
const outDir = path.join(root, "bench-out");
mkdirSync(outDir, { recursive: true });

function frontMatter(file) {
  const text = readFileSync(path.join(root, file), "utf8");
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return yaml.load(m[1]);
}
const dayLength = frontMatter("LAWS/natural/time.md").day_length_seconds;

// Day phases (0 = midnight); must match HOURS in src/world/clock.ts.
const SHOTS = [
  ["dawn", 0.258],
  ["mid-morning", 0.375],
  ["noon", 0.5],
  ["dusk", 0.742],
  ["midnight", 0.0],
];
// One aerial establishing shot per time of day.
const SHOT_CAMERA = [-78, 20, 100, 0, 3, 0];
// Eye-height views (eyes 1.65 m above the ground), placed from the island's own
// ground height in the page: [label, day phase, spec]. Judge these hardest.
const EYE_SHOTS = [
  ["eye-beach", 0.42, { kind: "beach" }],
  ["eye-summit", 0.55, { kind: "summit" }],
  ["eye-wading", 0.62, { kind: "wading" }],
  ["eye-sunset", 0.738, { kind: "sunset" }],
  ["eye-night", 0.06, { kind: "night" }],
];
// BENCH_TIERS=1 also times the medium and low tiers on WebGPU (no screenshots).
const TIER_RUNS = process.env.BENCH_TIERS === "1";

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1) + 0.5))];
const round = (v) => Math.round(v * 1000) / 1000;

async function checkServer() {
  try {
    const r = await fetch(config.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  } catch (e) {
    console.error(`No server at ${config.url} (${e.message}). Run "pnpm dev" or "pnpm build && pnpm start" first.`);
    process.exit(2);
  }
}

async function runBackend(name, query, withShots = true) {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--enable-unsafe-webgpu", "--enable-features=WebGPUDeveloperFeatures"],
  });
  const consoleLines = [];
  try {
    const context = await browser.newContext({
      viewport: { width: config.viewport.width, height: config.viewport.height },
      deviceScaleFactor: config.viewport.deviceScaleFactor,
    });
    const page = await context.newPage();
    page.on("console", (msg) => consoleLines.push({ type: msg.type(), text: msg.text() }));
    page.on("pageerror", (err) => consoleLines.push({ type: "pageerror", text: String(err) }));

    await page.goto(`${config.url}?bench=1${query}`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__holo !== undefined, null, { timeout: 60_000 });
    const info = await page.evaluate(() => window.__holo.ready);

    // a) screenshots
    const shots = [];
    const shotList = withShots ? [...SHOTS.map(([l, p]) => [l, p, SHOT_CAMERA]), ...EYE_SHOTS] : [];
    for (const [label, phase, cam] of shotList) {
      const t = phase * dayLength;
      await page.evaluate(
        async ({ t, cam }) => {
          const h = window.__holo;
          const EYE = 1.65;
          const g = (x, z) => h.ground(x, z);
          // First point along a bearing (radians, from +X toward +Z) where the
          // ground drops below `level`.
          const along = (a, level) => {
            for (let d = 0; d < 200; d += 0.25) {
              const x = Math.cos(a) * d, z = Math.sin(a) * d;
              if (g(x, z) < level) return [x, z, d];
            }
            return [0, 0, 0];
          };
          let c = cam;
          if (!Array.isArray(cam)) {
            const deg = Math.PI / 180;
            if (cam.kind === "beach" || cam.kind === "night") {
              const [x, z] = along(100 * deg, 0.35);
              const [tx, tz] = along(55 * deg, 0);
              c = [x, g(x, z) + EYE, z, tx, 0.8, tz];
              if (cam.kind === "night") c = [x, g(x, z) + EYE, z, x - 300, 25, z + 400];
            } else if (cam.kind === "summit") {
              let best = [0, 0, -1e9];
              for (let x = -40; x <= 40; x += 1) for (let z = -40; z <= 40; z += 1) {
                const y = g(x, z);
                if (y > best[2]) best = [x, z, y];
              }
              c = [best[0], best[2] + EYE, best[1], best[0] - 300, 0, best[1] + 260];
            } else if (cam.kind === "wading") {
              const [x, z] = along(120 * deg, -1.0);
              c = [x, -1.0 + EYE, z, 0, 5, 0];
            } else if (cam.kind === "sunset") {
              const [x, z] = along(185 * deg, 0.35);
              c = [x, g(x, z) + EYE, z, x - 1000, 12, z - 60];
            }
          }
          h.camera(...c);
          window.__holo.seek(t);
          // Frames so per-frame passes (stars, reflections, cloud history) settle.
          for (let i = 0; i < 12; i++) await window.__holo.frame();
        },
        { t, cam },
      );
      const file = path.join(outDir, `${name}-${label}.png`);
      await page.screenshot({ path: file });
      shots.push(path.relative(root, file));
    }

    // b) frames along a fixed path: one low orbit of the island at mid-morning.
    const samples = await page.evaluate(
      async ({ frames, warmup, t0 }) => {
        const h = window.__holo;
        const at = (i) => {
          const a = (i / frames) * Math.PI * 2;
          const r = 105 + 25 * Math.sin(a * 3);
          h.camera(Math.cos(a) * r, 12 + 6 * Math.sin(a * 2), Math.sin(a) * r, 0, 4, 0);
          h.seek(t0 + i / 30);
        };
        for (let i = 0; i < warmup; i++) {
          at(i);
          await h.frameUncapped();
        }
        const out = [];
        for (let i = 0; i < frames; i++) {
          at(i);
          await h.frameUncapped();
          const s = h.stats();
          out.push({ gpuMs: s.gpuMs, wallMs: s.wallMs, cloudMs: s.cloudMs, drawCalls: s.drawCalls, triangles: s.triangles });
        }
        return { out, last: h.stats() };
      },
      { frames: config.frames, warmup: config.warmupFrames, t0: 0.375 * dayLength },
    );

    const useGpu = samples.out.every((s) => typeof s.gpuMs === "number" && s.gpuMs > 0);
    const times = samples.out.map((s) => (useGpu ? s.gpuMs : s.wallMs)).sort((a, b) => a - b);
    const result = {
      backend: samples.last.backend,
      requested: name,
      tier: samples.last.tier,
      method: useGpu
        ? "gpu: WebGPU timestamp queries, sum of render- and compute-pass durations per frame (renderer.resolveTimestampsAsync), plus the Cloud Lab draw (see clouds), frames back to back"
        : "wall: render() until the GPU reports the work done (1px readPixels on WebGL2), frames back to back with no vsync wait",
      frames: times.length,
      p50Ms: round(percentile(times, 0.5)),
      p95Ms: round(percentile(times, 0.95)),
      maxMs: round(times[times.length - 1]),
      wall: (() => {
        const w = samples.out.map((s) => s.wallMs).sort((a, b) => a - b);
        return {
          method: "render() until the GPU reports the work done (onSubmittedWorkDone / 1px readPixels), frames back to back",
          p50Ms: round(percentile(w, 0.5)),
          p95Ms: round(percentile(w, 0.95)),
          maxMs: round(w[w.length - 1]),
        };
      })(),
      clouds: (() => {
        const c = samples.out.map((s) => s.cloudMs ?? 0).sort((a, b) => a - b);
        return {
          method: "Cloud Lab draw on its own WebGL 2 canvas, timed on the wall clock until a 1px readPixels returns; added into every frame time above",
          p50Ms: round(percentile(c, 0.5)),
          p95Ms: round(percentile(c, 0.95)),
          maxMs: round(c[c.length - 1]),
          settings: samples.last.clouds,
        };
      })(),
      gpuPassesMsLastFrame: samples.last.gpuPassesMs,
      drawCalls: samples.last.drawCalls,
      triangles: samples.last.triangles,
      drawingBuffer: samples.last.drawingBuffer,
      pixelRatio: samples.last.pixelRatio,
      timestampQueries: samples.last.timestampQueries,
      ready: info,
      screenshots: shots,
      console: consoleLines,
    };
    return result;
  } catch (e) {
    console.error(`[${name}] bench failed: ${e.message}`);
    for (const c of consoleLines) console.error(`  console.${c.type}: ${c.text}`);
    throw e;
  } finally {
    await browser.close();
  }
}

await checkServer();
const results = [];
for (const [name, query] of [
  ["webgpu", ""],
  ["webgl", "&webgl=1"],
]) {
  results.push(await runBackend(name, query));
}
if (TIER_RUNS) {
  for (const tier of ["medium", "low"]) {
    const r = await runBackend(`webgpu-${tier}`, `&tier=${tier}`, false);
    results.push(r);
  }
}

const failures = [];
for (const r of results) {
  if (config.gatedBackends.includes(r.requested) && r.p95Ms > config.p95LimitMs) {
    failures.push(`${r.requested}: p95 ${r.p95Ms} ms exceeds limit ${config.p95LimitMs} ms`);
  }
  const errors = r.console.filter((c) => c.type === "error" || c.type === "pageerror");
  if (errors.length > 0) failures.push(`${r.requested}: ${errors.length} console error(s)`);
}
if (results[0] && results[0].backend !== "WebGPU") failures.push(`default run used ${results[0].backend}, not WebGPU`);

const report = { limitMs: config.p95LimitMs, note: config.note, results, failures };
writeFileSync(path.join(outDir, "bench.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(failures.length > 0 ? 1 : 0);
