

/**
 * Runs a "js" mesh recipe in a QuickJS sandbox and returns a checked mesh.
 *
 * The agent's code never touches Node: it runs inside QuickJS (compiled to
 * WebAssembly) with a fresh runtime and context per call, a memory cap, a
 * stack cap and a time deadline. The context gets the geometry kit
 * (jsKit.ts) and a `log` function, nothing else: no timers, no fetch, no
 * modules (no module loader is set, so `import` fails), no std/os. Date is
 * left out and Math.random is seeded, so a recipe builds the same mesh every
 * time.
 */
import {
  DefaultIntrinsics,
  getQuickJS,
  shouldInterruptAfterDeadline,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten";

import type { MeshData, MeshGroup } from "../hooks/mesh";
import { JS_KIT_SOURCE } from "./jsKit";
import { plainError } from "./plainError";

export interface JsRecipeLimits {
  timeMs: number;
  memoryBytes: number;
  maxTriangles: number;
  maxVertices: number;
}

export type JsRecipeResult = { ok: true; mesh: MeshData; log: string[] } | { ok: false; error: string; log: string[] };

const SLOT_RE = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_SLOTS = 8;
const MAX_LOG_LINES = 50;
const MAX_LOG_CHARS = 200;
const MAX_SOURCE_CHARS = 200_000;
// QuickJS runs on the host stack, so keep its own cap well under what Node leaves free.
const STACK_BYTES = 128 * 1024;
/** What goes before the recipe's first character (see runJsRecipe). */
const RECIPE_OPEN = "(function () {";

let modulePromise: Promise<QuickJSWASMModule> | null = null;
function loadQuickJS(): Promise<QuickJSWASMModule> {
  modulePromise ??= getQuickJS();
  return modulePromise;
}

class RecipeError extends Error {}

export async function runJsRecipe(source: string, limits: JsRecipeLimits): Promise<JsRecipeResult> {
  const log: string[] = [];
  if (typeof source !== "string" || source.trim() === "") return { ok: false, error: "the recipe is empty", log };
  if (source.length > MAX_SOURCE_CHARS) {
    return { ok: false, error: `the recipe is ${source.length} characters long; the most allowed is ${MAX_SOURCE_CHARS}`, log };
  }
  const timeMs = Math.max(1, Math.floor(limits.timeMs));
  const memoryMb = Math.round((limits.memoryBytes / (1024 * 1024)) * 10) / 10;

  const QuickJS = await loadQuickJS();
  let runtime: QuickJSRuntime | undefined;
  let context: QuickJSContext | undefined;
  const handles: QuickJSHandle[] = [];
  let started = Date.now();
  try {
    runtime = QuickJS.newRuntime();
    runtime.setMemoryLimit(limits.memoryBytes);
    runtime.setMaxStackSize(STACK_BYTES);
    // No module loader is ever set, so import() and import statements fail.
    runtime.removeModuleLoader();
    started = Date.now();
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(started + timeMs));
    const ctx = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false } });
    context = ctx;

    const logFn = ctx.newFunction("log", (...args: QuickJSHandle[]) => {
      if (log.length >= MAX_LOG_LINES) return;
      const text = args
        .map((h) => {
          try {
            const v: unknown = ctx.dump(h);
            if (typeof v === "string") return v;
            const json = JSON.stringify(v);
            return json === undefined ? String(v) : json;
          } catch {
            return "?";
          }
        })
        .join(" ");
      log.push(text.length > MAX_LOG_CHARS ? `${text.slice(0, MAX_LOG_CHARS - 1)}…` : text);
    });
    ctx.setProp(ctx.global, "log", logFn);
    logFn.dispose();

    const maxT = Math.max(0, Math.floor(limits.maxTriangles));
    const maxV = Math.max(0, Math.floor(limits.maxVertices));
    evalOrThrow(ctx, `globalThis.__HOLO_LIMITS = { maxTriangles: ${maxT}, maxVertices: ${maxV} };`, "limits.js");
    evalOrThrow(ctx, JS_KIT_SOURCE, "kit.js");
    // Take the packer before the agent's code runs, so the recipe cannot replace it.
    const pack = ctx.getProp(ctx.global, "__holoPack");
    handles.push(pack);
    evalOrThrow(ctx, "delete globalThis.__holoPack;", "kit.js");

    // The recipe runs inside a function, so its own const, let, var and function
    // names shadow the kit's (a recipe may declare its own TAU or lerp). The
    // opening shares the recipe's first line, so error line numbers stay right.
    const run = ctx.evalCode(`${RECIPE_OPEN}${source}\n})();`, "recipe.js");
    if (run.error) {
      const message = describeError(ctx, run.error, timeMs, memoryMb, started);
      run.error.dispose();
      return { ok: false, error: message, log };
    }
    run.value.dispose();
    const jobs = runtime.executePendingJobs();
    if (jobs.error) {
      const message = describeError(ctx, jobs.error, timeMs, memoryMb, started);
      jobs.error.dispose();
      return { ok: false, error: message, log };
    }

    const packed = ctx.callFunction(pack, ctx.undefined);
    if (packed.error) {
      const message = describeError(ctx, packed.error, timeMs, memoryMb, started);
      packed.error.dispose();
      return { ok: false, error: message, log };
    }
    const result = packed.value;
    handles.push(result);
    const metaHandle = ctx.getProp(result, 0);
    handles.push(metaHandle);
    const floatHandle = ctx.getProp(result, 1);
    handles.push(floatHandle);
    const indexHandle = ctx.getProp(result, 2);
    handles.push(indexHandle);
    const meta = JSON.parse(ctx.getString(metaHandle)) as unknown;
    const floats = copyBuffer(ctx, floatHandle);
    const indices = copyBuffer(ctx, indexHandle);
    const mesh = buildMesh(meta, floats, indices, maxT, maxV);
    return { ok: true, mesh, log };
  } catch (error) {
    if (error instanceof RecipeError) return { ok: false, error: error.message, log };
    const text = error instanceof Error ? error.message : String(error);
    if (/out of memory/i.test(text)) return { ok: false, error: `stopped: the recipe used more than ${memoryMb} MB`, log };
    if (/interrupted/i.test(text) || Date.now() - started >= timeMs) {
      return { ok: false, error: `stopped: the recipe ran longer than ${timeMs} ms`, log };
    }
    // Something went wrong in the sandbox itself: start the next run on a fresh module.
    modulePromise = null;
    return { ok: false, error: plainError(`the sandbox failed: ${text}`, "the sandbox failed on this recipe; simplify it or try again"), log };
  } finally {
    for (const h of handles.reverse()) {
      try {
        if (h.alive) h.dispose();
      } catch {
        // already gone
      }
    }
    try {
      context?.dispose();
    } catch {
      // a context that ran out of memory may not dispose cleanly
    }
    try {
      runtime?.dispose();
    } catch {
      // as above
    }
  }
}

function evalOrThrow(ctx: QuickJSContext, code: string, filename: string): void {
  const r = ctx.evalCode(code, filename);
  if (r.error) {
    let detail: unknown;
    try {
      detail = ctx.dump(r.error);
    } catch {
      detail = "unknown error";
    }
    r.error.dispose();
    const message = typeof detail === "object" && detail !== null && "message" in detail ? String((detail as { message: unknown }).message) : String(detail);
    throw new Error(`${filename}: ${message}`);
  }
  r.value.dispose();
}

function copyBuffer(ctx: QuickJSContext, handle: QuickJSHandle): ArrayBuffer {
  const lifetime = ctx.getArrayBuffer(handle);
  try {
    const view = lifetime.value;
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy.buffer;
  } finally {
    lifetime.dispose();
  }
}

/** Plain words for an error thrown inside the sandbox, with the recipe line number when QuickJS gives one. */
function describeError(ctx: QuickJSContext, handle: QuickJSHandle, timeMs: number, memoryMb: number, started: number): string {
  let dumped: unknown;
  try {
    dumped = ctx.dump(handle);
  } catch {
    dumped = undefined;
  }
  let name = "";
  let message = "";
  let stack = "";
  if (typeof dumped === "object" && dumped !== null) {
    const d = dumped as { name?: unknown; message?: unknown; stack?: unknown };
    name = typeof d.name === "string" ? d.name : "";
    message = typeof d.message === "string" ? d.message : JSON.stringify(dumped) ?? "";
    stack = typeof d.stack === "string" ? d.stack : "";
  } else {
    message = dumped === undefined ? "unknown error" : String(dumped);
  }
  if (/out of memory/i.test(message)) return `stopped: the recipe used more than ${memoryMb} MB`;
  if ((name === "InternalError" && /interrupted/i.test(message)) || (/interrupted/i.test(message) && Date.now() - started >= timeMs)) {
    return `stopped: the recipe ran longer than ${timeMs} ms`;
  }
  if (/stack overflow/i.test(message)) return "stopped: the recipe nested function calls too deeply (it ran out of stack)";
  if (message.startsWith("stopped:")) return message;
  const line = /recipe\.js:(\d+)(?::(\d+))?/.exec(stack) ?? /recipe\.js:(\d+)(?::(\d+))?/.exec(message);
  // Line 1 starts after the function opening the recipe is wrapped in.
  const column = line?.[2] ? Number(line[1]) === 1 ? Math.max(1, Number(line[2]) - RECIPE_OPEN.length) : Number(line[2]) : null;
  const where = line ? ` (line ${line[1]}${column ? `, column ${column}` : ""} of the recipe)` : "";
  const prefix = name && name !== "Error" ? `${name}: ` : "";
  return `${prefix}${message}${where}`;
}

function fail(message: string): never {
  throw new RecipeError(message);
}

function buildMesh(meta: unknown, floatBuf: ArrayBuffer, indexBuf: ArrayBuffer, maxT: number, maxV: number): MeshData {
  if (typeof meta !== "object" || meta === null) fail("the kit returned no mesh description");
  const m = meta as { vertices?: unknown; triangles?: unknown; uvs?: unknown; colors?: unknown; groups?: unknown };
  const nv = m.vertices;
  const nt = m.triangles;
  if (typeof nv !== "number" || typeof nt !== "number" || !Number.isInteger(nv) || !Number.isInteger(nt) || nv < 0 || nt < 0) {
    fail("the kit returned a broken mesh description");
  }
  if (nt === 0) fail("the recipe made no triangles: add geometry to a part, for example lathe(\"clay\", profile)");
  if (nt > maxT) fail(`the recipe made ${nt} triangles; the triangle limit in the building law is ${maxT}`);
  if (nv > maxV) fail(`the recipe made ${nv} vertices; the vertex limit in the building law is ${maxV}`);
  const hasUv = m.uvs === true;
  const hasColor = m.colors === true;
  const stride = 6 + (hasUv ? 2 : 0) + (hasColor ? 3 : 0);
  if (floatBuf.byteLength !== nv * stride * 4) fail("the kit returned vertex data of the wrong size");
  if (indexBuf.byteLength !== nt * 3 * 4) fail("the kit returned index data of the wrong size");
  const floats = new Float32Array(floatBuf);
  for (let i = 0; i < floats.length; i++) {
    if (!Number.isFinite(floats[i])) fail("the recipe made a vertex with a value that is not a finite number (check for division by zero or NaN)");
  }
  const indices = new Uint32Array(indexBuf);
  for (let i = 0; i < indices.length; i++) {
    if ((indices[i] as number) >= nv) fail("the recipe made a triangle that points at a vertex that does not exist");
  }
  if (!Array.isArray(m.groups)) fail("the kit returned no slot groups");
  if (m.groups.length > MAX_SLOTS) fail(`the recipe used ${m.groups.length} slots; the most allowed is ${MAX_SLOTS}`);
  const groups: MeshGroup[] = [];
  const seen = new Set<string>();
  let next = 0;
  for (const g of m.groups as unknown[]) {
    const group = g as { slot?: unknown; start?: unknown; count?: unknown };
    if (typeof group.slot !== "string" || !SLOT_RE.test(group.slot)) fail(`bad slot name ${JSON.stringify(group.slot)}`);
    if (seen.has(group.slot)) fail(`slot "${group.slot}" appears twice`);
    seen.add(group.slot);
    if (group.start !== next || typeof group.count !== "number" || group.count <= 0 || group.count % 3 !== 0) {
      fail("the slot groups do not cover the triangles in order");
    }
    groups.push({ slot: group.slot, start: group.start, count: group.count });
    next += group.count;
  }
  if (next !== indices.length) fail("the slot groups do not cover every triangle");

  const positions = floats.slice(0, nv * 3);
  const normals = floats.slice(nv * 3, nv * 6);
  for (let v = 0; v < nv; v++) {
    const x = normals[v * 3] as number;
    const y = normals[v * 3 + 1] as number;
    const z = normals[v * 3 + 2] as number;
    const len = Math.hypot(x, y, z);
    if (len < 1e-6) {
      normals[v * 3] = 0;
      normals[v * 3 + 1] = 1;
      normals[v * 3 + 2] = 0;
    } else if (Math.abs(len - 1) > 1e-3) {
      normals[v * 3] = x / len;
      normals[v * 3 + 1] = y / len;
      normals[v * 3 + 2] = z / len;
    }
  }
  const uvs = hasUv ? floats.slice(nv * 6, nv * 8) : null;
  const colors = hasColor ? floats.slice(nv * (hasUv ? 8 : 6), nv * (hasUv ? 11 : 9)) : null;
  if (colors) {
    for (let i = 0; i < colors.length; i++) colors[i] = Math.min(1, Math.max(0, colors[i] as number));
  }
  return { positions, normals, uvs, colors, indices, groups };
}
