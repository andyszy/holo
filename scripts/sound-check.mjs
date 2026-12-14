#!/usr/bin/env node
/**
 * Renders the island's ambience (src/world/sound.ts) without speakers and
 * prints what it measures, so the sound can be checked by numbers as well as
 * by ear.
 *
 * It bundles the sound module and the real island shape with esbuild, opens a
 * blank page in the installed Google Chrome, and renders 12 seconds per scene
 * through an OfflineAudioContext (48 kHz, stereo), calling `update` 30 times a
 * second between render quanta. For each scene it prints RMS and peak in dBFS,
 * the level in four bands, and how far the loudest 20 ms stands above the
 * median (footsteps show up there), and writes a 16-bit WAV to
 * .run/sound/<scene>.wav to listen to.
 *
 *   node scripts/sound-check.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, ".run", "sound");
mkdirSync(out, { recursive: true });

function findEsbuild() {
  const bin = join(root, "node_modules", ".bin", "esbuild");
  if (existsSync(bin)) return bin;
  const pnpm = join(root, "node_modules", ".pnpm");
  for (const d of readdirSync(pnpm).filter((d) => /^esbuild@/.test(d)).sort().reverse()) {
    const p = join(pnpm, d, "node_modules", "esbuild", "bin", "esbuild");
    if (existsSync(p)) return p;
  }
  throw new Error("esbuild not found");
}

// The page-side harness: builds each scene, renders it, and measures it.
const entry = `
import { IslandSound } from ${JSON.stringify(join(root, "src/world/sound.ts"))};
import { IslandShape } from ${JSON.stringify(join(root, "src/world/island.ts"))};

const SEED = 0x401011; // WORLD_SEED in World.ts
const shape = new IslandShape(SEED);
const heightAt = (x, z) => shape.heightAt(x, z);
const RATE = 48000;
const SECONDS = 12;
const FPS = 30;
const EYE = 1.65;

function findPlaces() {
  // The summit: the highest point on a 1 m grid.
  let top = { x: 0, z: 0, h: -1e9 };
  for (let z = -80; z <= 80; z += 1) for (let x = -80; x <= 80; x += 1) {
    const h = heightAt(x, z);
    if (h > top.h) top = { x, z, h };
  }
  // The waterline south of the monkeypod: walk +z from the tree until the ground meets the sea.
  let wl = null;
  for (let z = 37; z < 120; z += 0.05) { if (heightAt(8, z) < 0.12) { wl = { x: 8, z }; break; } }
  // Dry sand a little up the beach from the waterline.
  let sand = null;
  for (let z = wl.z; z > 37; z -= 0.05) { const h = heightAt(8, z); if (h > 0.5) { sand = { x: 8, z }; break; } }
  // Open water well offshore of the waterline.
  const sea = { x: 8, z: wl.z + 30 };
  // Grassy hillside away from the tree: halfway from the tree to the summit, 5 to 10 m up.
  // Grassy hillside away from the tree: the nearest point 6 to 8 m up, 32 m or more from the trunk.
  let grass = null, near = Infinity;
  for (let z = -80; z <= 80; z += 1) for (let x = -80; x <= 80; x += 1) {
    const h = heightAt(x, z), d = Math.hypot(x - 8, z - 37);
    if (h > 6 && h < 8 && d > 32 && d < near) { near = d; grass = { x, z }; }
  }
  return { top, wl, sand, sea, grass };
}

function scenes(p) {
  const stand = (x, z, extra = {}) => (t) => {
    const g = heightAt(x, z);
    return { time: 1000 + t, dayPhase: 0.5, x, y: g + EYE, z, yaw: 0, ground: g, swimming: false, grounded: true, underwater: 0, ...extra };
  };
  const circle = (c, speed, extra = {}) => (t) => {
    const r = 3;
    const a = (speed * t) / r;
    const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
    const g = heightAt(x, z);
    return { time: 1000 + t, dayPhase: 0.5, x, y: g + EYE, z, yaw: -a, ground: g, swimming: false, grounded: true, underwater: 0, ...extra };
  };
  return {
    "beach-waterline": stand(p.wl.x, p.wl.z),
    "monkeypod": stand(8.5, 39),
    "summit": stand(p.top.x, p.top.z),
    "underwater": (t) => ({ time: 1000 + t, dayPhase: 0.5, x: p.sea.x, y: -1.2, z: p.sea.z, yaw: 0, ground: heightAt(p.sea.x, p.sea.z), swimming: true, grounded: false, underwater: 1 }),
    // The same walks with the feet off the ground: the bed without footsteps.
    "bed-sand": circle(p.sand, 1.6, { grounded: false }),
    "walk-sand": circle(p.sand, 1.6),
    "bed-grass": circle(p.grass, 5, { grounded: false }),
    "run-grass": circle(p.grass, 5),
    "night-inland": stand(p.grass.x, p.grass.z, { dayPhase: 0.02 }),
  };
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
      const a = i + k, b = a + len / 2;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}

const db = (v) => (v > 0 ? 10 * Math.log10(v) : -Infinity);

function measure(buffer) {
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  const from = 3 * RATE; // skip the two-second fade-in and the first shore sweep
  let sum = 0, peak = 0;
  for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  for (let i = from; i < L.length; i++) sum += L[i] * L[i] + R[i] * R[i];
  const ms = sum / (2 * (L.length - from));
  // Welch power spectrum of the mid signal, split into four bands.
  const N = 4096;
  const bands = [0, 0, 0, 0];
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let s = from; s + N <= L.length; s += N / 2) {
    for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); re[i] = 0.5 * (L[s + i] + R[s + i]) * w; im[i] = 0; }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) {
      const f = (k * RATE) / N, p = re[k] * re[k] + im[k] * im[k];
      bands[f < 200 ? 0 : f < 1000 ? 1 : f < 4000 ? 2 : 3] += p;
    }
  }
  const total = bands.reduce((a, b) => a + b, 0);
  // Short-term loudness in 20 ms windows: how far the loudest stands over the median.
  const win = RATE / 50, env = [];
  for (let s = from; s + win <= L.length; s += win) {
    let e = 0;
    for (let i = 0; i < win; i++) e += L[s + i] * L[s + i] + R[s + i] * R[s + i];
    env.push(e / (2 * win));
  }
  const sorted = [...env].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const p98 = sorted[Math.floor(sorted.length * 0.98)];
  // Periodicity of the envelope: the strongest autocorrelation lag between 0.2 and 1.2 s.
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  let bestLag = 0, best = -Infinity, zero = 0;
  for (let i = 0; i < env.length; i++) zero += (env[i] - mean) ** 2;
  for (let lag = 10; lag <= 60; lag++) {
    let c = 0;
    for (let i = 0; i + lag < env.length; i++) c += (env[i] - mean) * (env[i + lag] - mean);
    c /= zero || 1;
    if (c > best) { best = c; bestLag = lag; }
  }
  return {
    env,
    rms: db(ms), peak: 20 * Math.log10(peak || 1e-12),
    bands: bands.map((b) => db(ms * (b / (total || 1)))),
    transient: db(p98 / median), period: bestLag / 50, periodicity: best,
  };
}

function wav(buffer) {
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  const n = L.length, bytes = new Uint8Array(44 + n * 4), v = new DataView(bytes.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) bytes[o + i] = s.charCodeAt(i); };
  str(0, "RIFF"); v.setUint32(4, 36 + n * 4, true); str(8, "WAVE"); str(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
    v.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
  }
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function render(frameAt) {
  const ctx = new OfflineAudioContext(2, RATE * SECONDS, RATE);
  const sound = new IslandSound({ groundHeight: heightAt, seed: SEED, context: ctx });
  sound.start();
  const dt = 1 / FPS;
  sound.update(frameAt(0), dt);
  for (let i = 1; i < SECONDS * FPS; i++) {
    const t = i * dt;
    ctx.suspend(t).then(() => { sound.update(frameAt(t), dt); ctx.resume(); });
  }
  const buffer = await ctx.startRendering();
  sound.dispose();
  return buffer;
}

window.soundCheck = async () => {
  const places = findPlaces();
  const result = { places, scenes: {} };
  for (const [name, frameAt] of Object.entries(scenes(places))) {
    const buffer = await render(frameAt);
    result.scenes[name] = { ...measure(buffer), wav: wav(buffer), ground: frameAt(0).ground };
  }
  // Footsteps: each moving scene's 20 ms loudness over the same place standing still.
  for (const [move, still] of [["walk-sand", "bed-sand"], ["run-grass", "bed-grass"]]) {
    const a = result.scenes[move].env, b = result.scenes[still].env;
    const excess = a.map((v, i) => db(v / b[i]));
    const ratio = a.map((v, i) => v / b[i]).sort((x, y) => x - y);
    // The pace of the footsteps: the strongest repeat of that excess between 0.1 and 1.2 s.
    const m = excess.reduce((s, v) => s + v, 0) / excess.length;
    let z = 0, pace = 0, best = -Infinity;
    for (const v of excess) z += (v - m) ** 2;
    for (let lag = 5; lag <= 60; lag++) {
      let c = 0;
      for (let i = 0; i + lag < excess.length; i++) c += (excess[i] - m) * (excess[i + lag] - m);
      if (c / z > best) { best = c / z; pace = lag / 50; }
    }
    const sortedStill = [...b].sort((x, y) => x - y);
    result.scenes[move].steps = {
      overStill: db(ratio[Math.floor(ratio.length * 0.98)]),
      pace, paceStrength: best,
      overBed: db([...a].sort((x, y) => x - y)[Math.floor(a.length * 0.98)] / sortedStill[Math.floor(b.length / 2)]),
    };
  }
  for (const s of Object.values(result.scenes)) delete s.env;
  return result;
};
`;

const entryPath = join(out, "entry.mjs");
writeFileSync(entryPath, entry);
const bundlePath = join(out, "bundle.js");
execFileSync(findEsbuild(), [entryPath, "--bundle", "--format=iife", "--platform=browser", `--outfile=${bundlePath}`, "--log-level=warning"], {
  cwd: root,
  stdio: "inherit",
});

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error("page error:", e));
  await page.goto("about:blank");
  await page.addScriptTag({ path: bundlePath });
  const result = await page.evaluate(() => window.soundCheck());
  const f = (v) => (Number.isFinite(v) ? v.toFixed(1).padStart(6) : "  -inf");
  const p = result.places;
  console.log(
    `places: waterline (${p.wl.x}, ${p.wl.z.toFixed(1)}), sand (${p.sand.x}, ${p.sand.z.toFixed(1)}), summit (${p.top.x}, ${p.top.z}) ${p.top.h.toFixed(1)} m, grass (${p.grass.x.toFixed(1)}, ${p.grass.z.toFixed(1)})`,
  );
  console.log("scene              ground    RMS   peak   <200  200-1k  1k-4k   >4k  top20ms  period");
  for (const [name, s] of Object.entries(result.scenes)) {
    writeFileSync(join(out, `${name}.wav`), Buffer.from(s.wav, "base64"));
    console.log(
      `${name.padEnd(18)} ${f(s.ground)} ${f(s.rms)} ${f(s.peak)} ${f(s.bands[0])} ${f(s.bands[1])} ${f(s.bands[2])} ${f(s.bands[3])}   ${f(s.transient)}   ${s.period.toFixed(2)}s (${s.periodicity.toFixed(2)})${s.steps ? `  steps +${s.steps.overStill.toFixed(1)} dB over the same walk without steps, +${s.steps.overBed.toFixed(1)} dB over bed median, every ${s.steps.pace.toFixed(2)} s (${s.steps.paceStrength.toFixed(2)})` : ""}`,
    );
  }
  console.log(`WAVs in ${out}`);
} finally {
  await browser.close();
}
