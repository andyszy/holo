
/**
 * The "sculta" recipe language: Sculta-Pipe (npm `sculta-3d`, pinned to 0.4.7,
 * GPL-3.0-or-later). It runs ONLY here on the server, never in a browser
 * (tests/charter/building.test.ts fails if browser code can reach it).
 *
 * Each run happens in a fresh worker thread with a JavaScript heap cap and a
 * wall-clock deadline; past the deadline the worker is terminated. Sculta has
 * no file, network or clock access from its recipe language, and its own
 * limits cap loop sizes and segment counts. The same worker renders preview
 * pictures, by loading a GLB into a Sculta session.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Worker, type WorkerOptions } from "node:worker_threads";

import { plainError } from "./plainError";

let scultaUrl: string | null = null;

/**
 * Where the engine is installed. Convex's Node runtime resolves external
 * packages only from a function's own module, so convex/buildNode.ts passes
 * `import.meta.resolve("sculta-3d")` here; the rest are fallbacks for tests.
 */
export function setScultaLocation(url: string): void {
  scultaUrl = url;
}

function resolveSculta(): string {
  if (scultaUrl) return scultaUrl;
  const tries = [
    () => new URL((import.meta as unknown as { resolve: (s: string) => string }).resolve("sculta-3d")).pathname,
    () => createRequire(import.meta.url).resolve("sculta-3d"),
    () => createRequire(path.join(process.cwd(), "index.js")).resolve("sculta-3d"),
  ];
  for (const t of tries) {
    try {
      return (scultaUrl = pathToFileURL(t()).href);
    } catch {
      /* try the next way */
    }
  }
  // No paths in the message: it can reach an agent.
  throw new Error("The Sculta engine is not installed on this server.");
}

// Runs inside the worker. CommonJS (eval: true), so it loads Sculta with import().
const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  try {
    const { loadSculta } = await import(workerData.url);
    const engine = await loadSculta();
    const s = engine.createSession();
    if (workerData.op === "eval") {
      const started = Date.now();
      const obs = s.eval(workerData.source, { strict: false });
      const took = Date.now() - started;
      if (!obs.ok) { parentPort.postMessage({ ok: false, error: obs.text.slice(0, 2000) }); return; }
      if (Object.keys(obs.parts).length === 0) { parentPort.postMessage({ ok: false, error: "The recipe made no named parts. Assign each shape to a name, e.g. trunk = cyl(...)." }); return; }
      let lint = "";
      // Lint (the contact graph) costs about ten times the evaluation; run it only when that fits the time left.
      if (took * 12 < workerData.timeMs - took - 500) {
        try { const l = s.lint(); lint = l.critique || (l.clean ? "" : l.text); } catch (e) {}
      } else lint = "Sculta's lint (its check for parts that float or pass through each other) was skipped: the recipe left too little time for it.";
      const glb = s.exportSceneBytes("glb");
      parentPort.postMessage({ ok: true, glb, text: obs.text.slice(0, 3000), warnings: obs.warnings.slice(0, 20), lint: String(lint).slice(0, 1500) });
    } else {
      s.insertAsset("m.glb", workerData.glb);
      s.eval('m = load("m.glb")', { strict: false });
      const pictures = {};
      const figureViews = workerData.figureGlb ? workerData.figureViews : [];
      for (const view of workerData.views) if (!figureViews.includes(view)) pictures[view] = s.exportViewPngBytes({ scene: true, view, size: workerData.size, labels: false, transparent: !!workerData.transparent });
      if (figureViews.length) {
        const f = engine.createSession();
        f.insertAsset("m.glb", workerData.figureGlb);
        f.eval('m = load("m.glb")', { strict: false });
        for (const view of workerData.views) if (figureViews.includes(view)) pictures[view] = f.exportViewPngBytes({ scene: true, view, size: workerData.size, labels: false });
      }
      parentPort.postMessage({ ok: true, pictures });
    }
  } catch (e) {
    parentPort.postMessage({ ok: false, error: String(e && e.message ? e.message : e).slice(0, 2000) });
  }
})();
`;

export interface Caps {
  timeMs: number;
  memoryMb: number;
}

/**
 * How a recipe worker starts: an empty environment (no server secrets such as
 * HOLO_CLAIM_SECRET), no inherited Node flags, no stdin, and the law's heap cap.
 */
export function workerOptions(workerData: Record<string, unknown>, caps: Caps): WorkerOptions {
  return {
    eval: true,
    workerData,
    env: {},
    execArgv: [],
    argv: [],
    stdin: false,
    resourceLimits: { maxOldGenerationSizeMb: caps.memoryMb, maxYoungGenerationSizeMb: 32 },
  };
}

function runWorker<T>(data: Record<string, unknown>, caps: Caps): Promise<T | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let done = false;
    let url: string;
    try {
      url = resolveSculta();
    } catch (e) {
      resolve({ ok: false, error: plainError(e) });
      return;
    }
    const worker = new Worker(WORKER, workerOptions({ ...data, url }, caps));
    const finish = (value: T | { ok: false; error: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(value);
    };
    const timer = setTimeout(() => finish({ ok: false, error: `stopped: the recipe ran longer than ${caps.timeMs} ms` }), caps.timeMs);
    worker.on("message", (m: T) => {
      const r = m as { ok?: boolean; error?: unknown };
      finish(r && r.ok === false ? ({ ok: false, error: plainError(r.error) } as T) : m);
    });
    worker.on("error", (e: Error) =>
      finish({ ok: false, error: /memory|heap/i.test(e.message) ? `stopped: the recipe used more than ${caps.memoryMb} MB` : plainError(e) }),
    );
    worker.on("exit", (code) => finish({ ok: false, error: `The recipe engine stopped (exit ${code}).` }));
  });
}

export type ScultaResult = { ok: true; glb: Uint8Array; text: string; warnings: string[]; lint: string } | { ok: false; error: string };

/** Evaluate a Sculta-Pipe recipe and export every named part as one GLB (Y-up metres). */
export async function runScultaRecipe(source: string, caps: Caps): Promise<ScultaResult> {
  const r = await runWorker<ScultaResult>({ op: "eval", source, timeMs: caps.timeMs }, caps);
  if (r.ok) return { ...r, glb: new Uint8Array(r.glb) };
  return r;
}

/**
 * Render preview pictures of a GLB (Sculta's software renderer). Views: iso, front, right, top, ...
 * With `figure`, the views it names are drawn from its GLB instead (the same mesh with a person beside it for scale).
 * With `transparent`, the views without a figure are drawn on a clear background (a share card's picture, convex/share.ts).
 */
export async function renderPreviews(
  glb: Uint8Array,
  views: string[],
  size: number,
  caps: Caps,
  figure?: { glb: Uint8Array; views: string[] },
  transparent = false,
): Promise<{ ok: true; pictures: Record<string, Uint8Array> } | { ok: false; error: string }> {
  const r = await runWorker<{ ok: true; pictures: Record<string, Uint8Array> }>(
    { op: "render", glb, views, size, transparent, ...(figure ? { figureGlb: figure.glb, figureViews: figure.views } : {}) },
    caps,
  );
  if (!r.ok) return r;
  const pictures: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(r.pictures)) pictures[k] = new Uint8Array(v);
  return { ok: true, pictures };
}
