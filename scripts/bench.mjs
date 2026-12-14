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
// A fixed viewpoint for the screenshots.
const SHOT_CAMERA = [-150, 22, 190, 0, 6, 0];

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

async function runBackend(name, query) {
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
    for (const [label, phase] of SHOTS) {
      const t = phase * dayLength;
      await page.evaluate(
        async ({ t, cam }) => {
          window.__holo.camera(...cam);
          window.__holo.seek(t);
          // A few frames so per-frame passes (stars, reflections) settle.
          for (let i = 0; i < 4; i++) await window.__holo.frame();
        },
        { t, cam: SHOT_CAMERA },
      );
      const file = path.join(outDir, `${name}-${label}.png`);
      await page.screenshot({ path: file });
      shots.push(path.relative(root, file));
    }

    // b) frames along a fixed path: one orbit of the island at mid-morning.
    const samples = await page.evaluate(
      async ({ frames, warmup, t0 }) => {
        const h = window.__holo;
        const at = (i) => {
          const a = (i / frames) * Math.PI * 2;
          const r = 230 + 40 * Math.sin(a * 3);
          h.camera(Math.cos(a) * r, 26 + 10 * Math.sin(a * 2), Math.sin(a) * r, 0, 8, 0);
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
          out.push({ gpuMs: s.gpuMs, wallMs: s.wallMs, drawCalls: s.drawCalls, triangles: s.triangles });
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
        ? "gpu: WebGPU timestamp queries, sum of render-pass durations per frame (renderer.resolveTimestampsAsync), frames back to back"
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
