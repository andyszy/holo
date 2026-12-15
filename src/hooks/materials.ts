/**
 * Materials as data. A material is a small node graph, never shader code.
 * This file is the ONE place that says what every node means: the server's
 * validator below reads it, and the browser compiles the same graphs to
 * three.js TSL node materials from it. LAWS/natural/harness/materials.md is
 * the plain-words copy the building agent reads; keep the two in step.
 *
 * A graph:
 *   {
 *     nodes: { [id]: { op: "<node>", in?: { <socket>: Ref }, ...params } },
 *     out:   { baseColor?: Ref, roughness?: Ref, ..., alphaCutoff?: number, displacementLimit?: number }
 *   }
 * A Ref is a node id (string), a number, or a 2- or 3-number array (a constant).
 *
 * Types: "float", "vec2", "vec3". A float may feed any socket (it is splatted
 * to every component). A vec2 or vec3 feeds only a socket of its own size or a
 * generic one; use `split` to take one component.
 */

export type SocketType = "float" | "vec2" | "vec3";
export type Ref = string | number | [number, number] | [number, number, number];

export interface GraphNode {
  op: string;
  in?: Record<string, Ref>;
  [param: string]: unknown;
}

export interface MaterialGraph {
  nodes: Record<string, GraphNode>;
  out: Partial<Record<OutputName, Ref>> & { alphaCutoff?: number; displacementLimit?: number; doubleSided?: boolean };
}

/** A param: number in a range, an integer, a colour, a choice, or a colour-ramp list. */
type ParamSpec =
  | { kind: "number"; min: number; max: number; default: number }
  | { kind: "int"; min: number; max: number; default: number }
  | { kind: "ramp"; maxStops: number }
  | { kind: "choice"; options: readonly string[]; default: string };

export interface NodeSpec {
  family: "input" | "math" | "noise" | "colour" | "lighting";
  /** Input sockets. "any" takes float, vec2 or vec3. */
  inputs: Record<string, SocketType | "any">;
  /** Output type. "widest" is the widest of the generic inputs. */
  output: SocketType | "widest";
  params?: Record<string, ParamSpec>;
  /** True if the node needs the camera, so it cannot drive vertex displacement. */
  viewDependent?: boolean;
  /** The node's exact meaning, for the shader compiler and the agent. */
  meaning: string;
}

const seed = { kind: "int", min: 0, max: 1_000_000, default: 0 } as const;
const scale = { kind: "number", min: 0.001, max: 1000, default: 1 } as const;

/** Every node the world knows. A node not listed here is refused. */
export const NODES: Record<string, NodeSpec> = {
  // Inputs. All positions are in metres; "object" space has its origin at the base centre, Y up.
  position: { family: "input", inputs: {}, output: "vec3", meaning: "Object-space position of the surface point, metres, before displacement." },
  normal: { family: "input", inputs: {}, output: "vec3", meaning: "Object-space unit normal of the surface point." },
  uv: { family: "input", inputs: {}, output: "vec2", meaning: "The mesh's texture coordinate (0,0 if the mesh has none)." },
  vertexColor: { family: "input", inputs: {}, output: "vec3", meaning: "The mesh's linear vertex colour (1,1,1 if it has none)." },
  worldPosition: { family: "input", inputs: {}, output: "vec3", meaning: "World-space position, metres, Y up, before displacement." },
  height: { family: "input", inputs: {}, output: "float", meaning: "Height above the object's base in metres: object-space y minus the mesh's lowest y." },
  heightFraction: { family: "input", inputs: {}, output: "float", meaning: "Height above the base divided by the object's height: 0 at the base, 1 at the top." },
  time: { family: "input", inputs: {}, output: "float", meaning: "World time in seconds from the world's one clock (server time / 1000), the same on every client." },
  wind: { family: "input", inputs: {}, output: "vec3", meaning: "The world's wind vector in world space, metres per second (horizontal; y is 0)." },
  objectSeed: { family: "input", inputs: {}, output: "float", meaning: "A number in [0,1) fixed per placed object, so copies of one material vary." },
  daylight: {
    family: "input",
    inputs: {},
    output: "float",
    meaning:
      "How much daylight there is, from the sun's height: 1 while the sun is more than about 7 degrees above the horizon, 0 once it is more than about 8 degrees below, eased between (smoothstep of sunHeight from -0.14 to 0.12). On the world's clock it falls from 1 at about 5:30 pm to 0 at about 6:35 pm, and rises from 0 at about 5:25 am to 1 at about 6:30 am. The same on every client at the same world time. To light something at dusk, multiply its emissive by (1 - daylight).",
  },
  sunHeight: {
    family: "input",
    inputs: {},
    output: "float",
    meaning:
      "The sun's height: the y of the unit vector toward the sun, 1 straight overhead, 0 on the horizon, -1 straight below. On this island it runs from about 0.95 at noon to about -0.95 at midnight. Use it for changes through the night, such as lights going out late; for dusk and dawn use daylight.",
  },

  // Maths. Generic sockets broadcast a float to the other input's size.
  add: { family: "math", inputs: { a: "any", b: "any" }, output: "widest", meaning: "a + b, per component." },
  subtract: { family: "math", inputs: { a: "any", b: "any" }, output: "widest", meaning: "a - b, per component." },
  multiply: { family: "math", inputs: { a: "any", b: "any" }, output: "widest", meaning: "a * b, per component." },
  divide: { family: "math", inputs: { a: "any", b: "any" }, output: "widest", meaning: "a / b per component; where |b| < 1e-6 the result is 0." },
  mix: { family: "math", inputs: { a: "any", b: "any", t: "float" }, output: "widest", meaning: "a + (b - a) * t, with t clamped to [0,1]." },
  clamp: { family: "math", inputs: { x: "any", min: "any", max: "any" }, output: "widest", meaning: "min(max(x, min), max), per component." },
  smoothstep: { family: "math", inputs: { edge0: "float", edge1: "float", x: "float" }, output: "float", meaning: "Hermite step: 0 below edge0, 1 above edge1, smooth between." },
  power: { family: "math", inputs: { x: "any", exponent: "float" }, output: "widest", meaning: "pow(max(x, 0), exponent), per component." },
  dot: { family: "math", inputs: { a: "any", b: "any" }, output: "float", meaning: "Dot product of a and b (a float times a float is their product)." },
  remap: {
    family: "math",
    inputs: { x: "float", inMin: "float", inMax: "float", outMin: "float", outMax: "float" },
    output: "float",
    meaning: "outMin + (x - inMin) / (inMax - inMin) * (outMax - outMin), not clamped; 0-width input range gives outMin.",
  },
  sin: { family: "math", inputs: { x: "float" }, output: "float", meaning: "sin(x), x in radians." },
  abs: { family: "math", inputs: { x: "any" }, output: "widest", meaning: "|x| per component." },
  oneMinus: { family: "math", inputs: { x: "any" }, output: "widest", meaning: "1 - x per component." },
  min: { family: "math", inputs: { a: "any", b: "any" }, output: "widest", meaning: "The smaller of a and b, per component." },
  max: { family: "math", inputs: { a: "any", b: "any" }, output: "widest", meaning: "The larger of a and b, per component." },
  fract: { family: "math", inputs: { x: "any" }, output: "widest", meaning: "x - floor(x), per component: repeats a pattern (planks, tiles, leaf cards in an atlas)." },
  step: { family: "math", inputs: { edge: "float", x: "float" }, output: "float", meaning: "0 where x < edge, else 1." },
  length: { family: "math", inputs: { x: "any" }, output: "float", meaning: "Euclidean length of x." },
  split: {
    family: "math",
    inputs: { x: "any" },
    output: "float",
    params: { component: { kind: "choice", options: ["x", "y", "z"], default: "x" } },
    meaning: "One component of x (x, y or z; for a float, the float itself; z of a vec2 is 0).",
  },
  combine: { family: "math", inputs: { x: "float", y: "float", z: "float" }, output: "vec3", meaning: "The vec3 (x, y, z)." },

  // Procedural noise. All are smooth, deterministic and seeded; the same input gives the same value on every client.
  noise: {
    family: "noise",
    inputs: { p: "vec3" },
    output: "float",
    params: { scale, seed },
    meaning: "3D value noise of p * scale, in [0,1], with smooth (quintic) interpolation between lattice points; the seed shifts the lattice.",
  },
  fbm: {
    family: "noise",
    inputs: { p: "vec3" },
    output: "float",
    params: {
      scale,
      seed,
      octaves: { kind: "int", min: 1, max: 6, default: 4 },
      lacunarity: { kind: "number", min: 1.5, max: 3, default: 2 },
      gain: { kind: "number", min: 0.2, max: 0.8, default: 0.5 },
    },
    meaning: "Fractal sum of `octaves` value-noise layers: layer i samples p * scale * lacunarity^i with weight gain^i; the sum is divided by the total weight, so it stays in [0,1].",
  },
  voronoi: {
    family: "noise",
    inputs: { p: "vec3" },
    output: "float",
    params: { scale, seed, jitter: { kind: "number", min: 0, max: 1, default: 1 } },
    meaning: "Distance from p * scale to the nearest feature point of a jittered 3D cell grid (one point per unit cell, offset by jitter), clamped to [0,1]. Small near cell centres: pebbles, cells, scales, cracks (use 1 - it).",
  },

  // Colour.
  colorRamp: {
    family: "colour",
    inputs: { t: "float" },
    output: "vec3",
    params: { stops: { kind: "ramp", maxStops: 8 } },
    meaning: "Linear-rgb colour at t from `stops` ([{at, color:[r,g,b]}], at ascending in [0,1]); linear between stops, held flat outside them.",
  },

  // Lighting-dependent.
  fresnel: {
    family: "lighting",
    inputs: {},
    output: "float",
    params: { power: { kind: "number", min: 0.1, max: 10, default: 5 } },
    viewDependent: true,
    meaning: "(1 - max(dot(N, V), 0))^power, with N the view-space normal and V the direction to the camera: 0 facing you, 1 at grazing angles.",
  },
};

export type OutputName =
  | "baseColor"
  | "roughness"
  | "metalness"
  | "emissive"
  | "bump"
  | "opacity"
  | "translucency"
  | "displacement";

/** What each output does. Missing outputs take their default. */
export const OUTPUTS: Record<OutputName, { type: SocketType; default: number | [number, number, number]; meaning: string }> = {
  baseColor: { type: "vec3", default: [0.8, 0.8, 0.8], meaning: "Linear-rgb albedo, clamped to [0,1]." },
  roughness: { type: "float", default: 0.6, meaning: "PBR roughness, clamped to [0.02,1]." },
  metalness: { type: "float", default: 0, meaning: "PBR metalness, clamped to [0,1]." },
  emissive: { type: "vec3", default: [0, 0, 0], meaning: "Light the surface gives off, linear rgb, clamped to [0,20] per component." },
  bump: {
    type: "float",
    default: 0,
    meaning: "Normal perturbation: a height field in metres; the shader tilts the normal by its screen-space slope (a bump map). Clamped to [-0.05,0.05].",
  },
  opacity: { type: "float", default: 1, meaning: "Opacity in [0,1]. With alphaCutoff set, pixels below the cutoff are discarded (alpha test, no blending); without it, the surface blends." },
  translucency: {
    type: "float",
    default: 0,
    meaning: "Light passing through thin surfaces such as leaves and paper, in [0,1]: the renderer adds back-lit diffuse light from behind the surface, tinted by baseColor.",
  },
  displacement: {
    type: "vec3",
    default: [0, 0, 0],
    meaning: "Object-space vertex offset in metres, for wind sway and breathing. Its length is clamped to displacementLimit, which is required and capped by law at a fraction of the object's size.",
  },
};

export interface GraphLimits {
  maxNodes: number;
  maxGraphBytes: number;
}

export interface GraphProblem {
  code: "UNKNOWN_NODE" | "BAD_GRAPH" | "CYCLE" | "TOO_MANY_NODES" | "TOO_BIG" | "BAD_TYPE" | "BAD_PARAM" | "UNCLAMPED_DISPLACEMENT";
  message: string;
}

const ID = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

function isVec(v: unknown, n: number): v is number[] {
  return Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 1e6);
}

/**
 * Check a graph against the catalogue. Returns the problems found (empty when
 * it is sound). `displacementCap`, when given, is the most the law lets this
 * object move (metres); a graph whose displacementLimit exceeds it is refused.
 */
export function validateGraph(graph: unknown, limits: GraphLimits, displacementCap?: number): GraphProblem[] {
  const problems: GraphProblem[] = [];
  const bad = (code: GraphProblem["code"], message: string) => problems.push({ code, message });
  if (graph === null || typeof graph !== "object" || Array.isArray(graph)) {
    bad("BAD_GRAPH", "A material graph is an object with `nodes` and `out`.");
    return problems;
  }
  const g = graph as { nodes?: unknown; out?: unknown };
  const bytes = JSON.stringify(graph).length;
  if (bytes > limits.maxGraphBytes) bad("TOO_BIG", `The graph is ${bytes} bytes; the law allows ${limits.maxGraphBytes}.`);
  if (!g.nodes || typeof g.nodes !== "object" || Array.isArray(g.nodes)) {
    bad("BAD_GRAPH", "`nodes` must be an object of id -> node.");
    return problems;
  }
  if (!g.out || typeof g.out !== "object" || Array.isArray(g.out)) {
    bad("BAD_GRAPH", "`out` must be an object of output -> ref.");
    return problems;
  }
  const nodes = g.nodes as Record<string, unknown>;
  const ids = Object.keys(nodes);
  if (ids.length > limits.maxNodes) bad("TOO_MANY_NODES", `The graph has ${ids.length} nodes; the law allows ${limits.maxNodes}.`);

  const types = new Map<string, SocketType>();
  const state = new Map<string, "visiting" | "done">();
  const viewDependent = new Set<string>();

  const refType = (ref: unknown, where: string): SocketType | null => {
    if (typeof ref === "number") return Number.isFinite(ref) && Math.abs(ref) <= 1e6 ? "float" : (bad("BAD_TYPE", `${where}: numbers must be finite.`), null);
    if (isVec(ref, 2)) return "vec2";
    if (isVec(ref, 3)) return "vec3";
    if (typeof ref === "string") {
      if (!(ref in nodes)) {
        bad("BAD_GRAPH", `${where}: there is no node "${ref}".`);
        return null;
      }
      return visit(ref);
    }
    bad("BAD_TYPE", `${where}: a ref is a node id, a number, or an array of 2 or 3 numbers.`);
    return null;
  };

  const visit = (id: string): SocketType | null => {
    const s = state.get(id);
    if (s === "done") return types.get(id) ?? null;
    if (s === "visiting") {
      bad("CYCLE", `Node "${id}" feeds itself (the graph has a cycle).`);
      return null;
    }
    state.set(id, "visiting");
    const t = checkNode(id);
    state.set(id, "done");
    if (t) types.set(id, t);
    return t;
  };

  const checkNode = (id: string): SocketType | null => {
    if (!ID.test(id)) bad("BAD_GRAPH", `Node id "${id}" must be letters, digits and _, at most 32 characters.`);
    const raw = nodes[id];
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      bad("BAD_GRAPH", `Node "${id}" must be an object with an "op".`);
      return null;
    }
    const node = raw as GraphNode;
    const spec = typeof node.op === "string" && Object.hasOwn(NODES, node.op) ? NODES[node.op] : undefined;
    if (!spec) {
      bad("UNKNOWN_NODE", `Node "${id}" uses "${String(node.op)}", which is not in the catalogue.`);
      return null;
    }
    for (const key of Object.keys(node)) {
      if (key !== "op" && key !== "in" && !(spec.params && key in spec.params)) bad("BAD_PARAM", `Node "${id}" (${node.op}) has no param "${key}".`);
    }
    for (const [name, p] of Object.entries(spec.params ?? {})) {
      const v = node[name];
      if (v === undefined) continue;
      if (p.kind === "number" || p.kind === "int") {
        if (typeof v !== "number" || !Number.isFinite(v) || v < p.min || v > p.max || (p.kind === "int" && !Number.isInteger(v))) {
          bad("BAD_PARAM", `Node "${id}" param "${name}" must be ${p.kind === "int" ? "a whole number" : "a number"} from ${p.min} to ${p.max}.`);
        }
      } else if (p.kind === "choice") {
        if (typeof v !== "string" || !p.options.includes(v)) bad("BAD_PARAM", `Node "${id}" param "${name}" must be one of ${p.options.join(", ")}.`);
      } else {
        const ok =
          Array.isArray(v) &&
          v.length >= 1 &&
          v.length <= p.maxStops &&
          v.every((s, i) => {
            const st = s as { at?: unknown; color?: unknown };
            const prev = i > 0 ? (v[i - 1] as { at: number }).at : -Infinity;
            return st && typeof st.at === "number" && st.at >= 0 && st.at <= 1 && st.at >= prev && isVec(st.color, 3);
          });
        if (!ok) bad("BAD_PARAM", `Node "${id}" param "${name}" must be 1 to ${p.maxStops} stops {at, color:[r,g,b]} with at ascending in [0,1].`);
      }
    }
    if (spec.params?.stops && node.stops === undefined) bad("BAD_PARAM", `Node "${id}" (${node.op}) needs "stops".`);
    const inputs = (node.in ?? {}) as Record<string, unknown>;
    if (node.in !== undefined && (typeof node.in !== "object" || node.in === null || Array.isArray(node.in))) {
      bad("BAD_GRAPH", `Node "${id}": "in" must be an object of socket -> ref.`);
      return null;
    }
    for (const key of Object.keys(inputs)) if (!(key in spec.inputs)) bad("BAD_GRAPH", `Node "${id}" (${node.op}) has no input "${key}".`);
    let widest: SocketType = "float";
    for (const [name, want] of Object.entries(spec.inputs)) {
      if (!(name in inputs)) {
        bad("BAD_GRAPH", `Node "${id}" (${node.op}) needs input "${name}".`);
        continue;
      }
      const ref = inputs[name];
      const t = refType(ref, `Node "${id}" input "${name}"`);
      if (typeof ref === "string" && viewDependent.has(ref)) viewDependent.add(id);
      if (!t) continue;
      if (want === "any") {
        if (t !== "float") {
          if (widest !== "float" && widest !== t) bad("BAD_TYPE", `Node "${id}" (${node.op}) mixes a vec2 and a vec3.`);
          widest = t;
        }
      } else if (t !== want && t !== "float") {
        bad("BAD_TYPE", `Node "${id}" input "${name}" wants a ${want} but gets a ${t}.`);
      }
    }
    if (spec.viewDependent) viewDependent.add(id);
    return spec.output === "widest" ? widest : spec.output;
  };

  for (const id of ids) visit(id);

  const out = g.out as Record<string, unknown>;
  for (const [name, ref] of Object.entries(out)) {
    if (name === "alphaCutoff") {
      if (typeof ref !== "number" || ref < 0 || ref > 1) bad("BAD_PARAM", "out.alphaCutoff must be a number from 0 to 1.");
      continue;
    }
    if (name === "doubleSided") {
      if (typeof ref !== "boolean") bad("BAD_PARAM", "out.doubleSided is true or false.");
      continue;
    }
    if (name === "displacementLimit") {
      if (typeof ref !== "number" || !Number.isFinite(ref) || ref <= 0) bad("UNCLAMPED_DISPLACEMENT", "out.displacementLimit must be a positive number of metres.");
      continue;
    }
    if (!Object.hasOwn(OUTPUTS, name)) {
      bad("BAD_GRAPH", `There is no output "${name}". Outputs: ${Object.keys(OUTPUTS).join(", ")}, alphaCutoff, doubleSided, displacementLimit.`);
      continue;
    }
    const want = OUTPUTS[name as OutputName].type;
    const t = refType(ref, `out.${name}`);
    if (t && t !== want && t !== "float") bad("BAD_TYPE", `out.${name} wants a ${want} but gets a ${t}.`);
  }
  if (out.displacement !== undefined) {
    const limit = out.displacementLimit;
    if (typeof limit !== "number") {
      bad("UNCLAMPED_DISPLACEMENT", "A graph with out.displacement must set out.displacementLimit (metres).");
    } else if (displacementCap !== undefined && limit > displacementCap + 1e-9) {
      bad("UNCLAMPED_DISPLACEMENT", `displacementLimit is ${limit} m; the law lets this object move at most ${displacementCap.toFixed(3)} m.`);
    }
    if (typeof out.displacement === "string" && viewDependent.has(out.displacement)) {
      bad("BAD_GRAPH", "Displacement cannot depend on the camera (fresnel).");
    }
  } else if (out.displacementLimit !== undefined && problems.length === 0) {
    // A limit without a displacement is harmless.
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Starter graphs: ready-made materials with a few parameters (`material.use`).

type Rgb = [number, number, number];

export interface StarterParam {
  kind: "color" | "number";
  default: number | Rgb;
  min?: number;
  max?: number;
  meaning: string;
}

export interface Starter {
  meaning: string;
  params: Record<string, StarterParam>;
  build(p: Record<string, number | Rgb>): MaterialGraph;
}

const c = (p: Record<string, number | Rgb>, k: string) => p[k] as Rgb;
const n = (p: Record<string, number | Rgb>, k: string) => p[k] as number;
const color = (d: Rgb, meaning: string): StarterParam => ({ kind: "color", default: d, meaning });
const num = (d: number, min: number, max: number, meaning: string): StarterParam => ({ kind: "number", default: d, min, max, meaning });

export const STARTERS: Record<string, Starter> = {
  "foliage-wind": {
    meaning: "Leaves and fronds: colour from base to tip, light through the blades, and sway in the world's wind that grows with height.",
    params: {
      base: color([0.05, 0.16, 0.03], "Colour near the base."),
      tip: color([0.28, 0.45, 0.08], "Colour at the tips."),
      sway: num(0.25, 0, 2, "How far the top moves in a strong wind, metres."),
      translucency: num(0.55, 0, 1, "Light through the leaves."),
      seed: num(7, 0, 1000, "Noise seed for colour variation."),
    },
    build: (p) => ({
      nodes: {
        h: { op: "heightFraction" },
        pos: { op: "position" },
        vary: { op: "fbm", in: { p: "pos" }, scale: 1.7, seed: n(p, "seed"), octaves: 3 },
        tone: { op: "mix", in: { a: c(p, "base"), b: c(p, "tip"), t: "h" } },
        dark: { op: "remap", in: { x: "vary", inMin: 0, inMax: 1, outMin: 0.7, outMax: 1.15 } },
        col: { op: "multiply", in: { a: "tone", b: "dark" } },
        vc: { op: "vertexColor" },
        colv: { op: "multiply", in: { a: "col", b: "vc" } },
        t: { op: "time" },
        w: { op: "wind" },
        ws: { op: "worldPosition" },
        phase: { op: "dot", in: { a: "ws", b: [0.35, 0, 0.27] } },
        tt: { op: "add", in: { a: "t", b: "phase" } },
        tt2: { op: "multiply", in: { a: "tt", b: 1.7 } },
        wave: { op: "sin", in: { x: "tt2" } },
        gust: { op: "remap", in: { x: "wave", inMin: -1, inMax: 1, outMin: 0.35, outMax: 1 } },
        hh: { op: "power", in: { x: "h", exponent: 2 } },
        amt: { op: "multiply", in: { a: "hh", b: "gust" } },
        amt2: { op: "multiply", in: { a: "amt", b: n(p, "sway") / 8 } },
        disp: { op: "multiply", in: { a: "w", b: "amt2" } },
      },
      out: {
        baseColor: "colv",
        roughness: 0.55,
        translucency: n(p, "translucency"),
        displacement: "disp",
        displacementLimit: Math.max(0.001, n(p, "sway")),
        doubleSided: true,
      },
    }),
  },
  bark: {
    meaning: "Bark: ridged, fissured, rough, with darker cracks.",
    params: {
      light: color([0.36, 0.27, 0.18], "Colour of the ridges."),
      dark: color([0.09, 0.06, 0.04], "Colour in the fissures."),
      ridges: num(9, 1, 60, "Ridge frequency per metre."),
      seed: num(3, 0, 1000, "Noise seed."),
    },
    build: (p) => ({
      nodes: {
        pos: { op: "position" },
        stretch: { op: "multiply", in: { a: "pos", b: [1, 0.18, 1] } },
        cells: { op: "voronoi", in: { p: "stretch" }, scale: n(p, "ridges"), seed: n(p, "seed") },
        crack: { op: "smoothstep", in: { edge0: 0.05, edge1: 0.35, x: "cells" } },
        grain: { op: "fbm", in: { p: "pos" }, scale: n(p, "ridges") * 3, seed: n(p, "seed") + 1, octaves: 4 },
        t: { op: "multiply", in: { a: "crack", b: "grain" } },
        col: { op: "mix", in: { a: c(p, "dark"), b: c(p, "light"), t: "t" } },
        vc: { op: "vertexColor" },
        colv: { op: "multiply", in: { a: "col", b: "vc" } },
        bumpy: { op: "multiply", in: { a: "t", b: 0.006 } },
        rough: { op: "remap", in: { x: "t", inMin: 0, inMax: 1, outMin: 0.98, outMax: 0.82 } },
      },
      out: { baseColor: "colv", roughness: "rough", bump: "bumpy" },
    }),
  },
  "wet-sand": {
    meaning: "Sand, darker and glossier where it is low and wet.",
    params: {
      dry: color([0.76, 0.66, 0.47], "Dry sand."),
      wet: color([0.38, 0.31, 0.21], "Wet sand."),
      wetBelow: num(0.3, 0, 5, "Height in metres below which the sand is wet."),
    },
    build: (p) => ({
      nodes: {
        h: { op: "height" },
        pos: { op: "worldPosition" },
        grain: { op: "noise", in: { p: "pos" }, scale: 40, seed: 11 },
        wetness: { op: "smoothstep", in: { edge0: n(p, "wetBelow"), edge1: n(p, "wetBelow") * 0.4, x: "h" } },
        base: { op: "mix", in: { a: c(p, "dry"), b: c(p, "wet"), t: "wetness" } },
        speck: { op: "remap", in: { x: "grain", inMin: 0, inMax: 1, outMin: 0.9, outMax: 1.08 } },
        col: { op: "multiply", in: { a: "base", b: "speck" } },
        rough: { op: "mix", in: { a: 0.95, b: 0.35, t: "wetness" } },
        b: { op: "multiply", in: { a: "grain", b: 0.0015 } },
      },
      out: { baseColor: "col", roughness: "rough", bump: "b" },
    }),
  },
  "dry-sand": {
    meaning: "Loose dry sand: pale, matte and grainy, with fine wind ripples.",
    params: {
      sand: color([0.8, 0.71, 0.53], "Sand colour."),
      ripples: num(0.5, 0, 1, "How strong the wind ripples are."),
    },
    build: (p) => ({
      nodes: {
        pos: { op: "worldPosition" },
        grain: { op: "noise", in: { p: "pos" }, scale: 55, seed: 23 },
        drift: { op: "fbm", in: { p: "pos" }, scale: 3, seed: 7, octaves: 3 },
        speck: { op: "remap", in: { x: "grain", inMin: 0, inMax: 1, outMin: 0.88, outMax: 1.08 } },
        shade: { op: "remap", in: { x: "drift", inMin: 0, inMax: 1, outMin: 0.94, outMax: 1.04 } },
        tone: { op: "multiply", in: { a: "speck", b: "shade" } },
        col: { op: "multiply", in: { a: c(p, "sand"), b: "tone" } },
        rip: { op: "multiply", in: { a: "drift", b: 0.004 * n(p, "ripples") } },
        fine: { op: "multiply", in: { a: "grain", b: 0.001 } },
        b: { op: "add", in: { a: "rip", b: "fine" } },
      },
      out: { baseColor: "col", roughness: 0.97, bump: "b" },
    }),
  },
  rock: {
    meaning: "Weathered stone with lichen in the crevices.",
    params: {
      stone: color([0.42, 0.4, 0.37], "Stone colour."),
      lichen: color([0.33, 0.36, 0.16], "Lichen colour."),
      lichenAmount: num(0.3, 0, 1, "How much lichen."),
      seed: num(5, 0, 1000, "Noise seed."),
    },
    build: (p) => ({
      nodes: {
        pos: { op: "position" },
        f: { op: "fbm", in: { p: "pos" }, scale: 2.5, seed: n(p, "seed"), octaves: 5 },
        cells: { op: "voronoi", in: { p: "pos" }, scale: 4, seed: n(p, "seed") + 2 },
        nrm: { op: "normal" },
        up: { op: "split", in: { x: "nrm" }, component: "y" },
        lic: { op: "smoothstep", in: { edge0: 1 - n(p, "lichenAmount"), edge1: 1.05 - n(p, "lichenAmount") * 0.5, x: "f" } },
        licUp: { op: "multiply", in: { a: "lic", b: "up" } },
        licC: { op: "clamp", in: { x: "licUp", min: 0, max: 1 } },
        shade: { op: "remap", in: { x: "cells", inMin: 0, inMax: 1, outMin: 0.75, outMax: 1.1 } },
        st: { op: "multiply", in: { a: c(p, "stone"), b: "shade" } },
        col: { op: "mix", in: { a: "st", b: c(p, "lichen"), t: "licC" } },
        b: { op: "multiply", in: { a: "f", b: 0.02 } },
      },
      out: { baseColor: "col", roughness: 0.88, bump: "b" },
    }),
  },
  "husk-fibre": {
    meaning: "Coarse plant fibre: coconut husk, rope, thatch, woven matting.",
    params: {
      light: color([0.45, 0.3, 0.16], "Light fibres."),
      dark: color([0.16, 0.09, 0.04], "Dark fibres."),
      fibres: num(60, 5, 300, "Fibre frequency per metre."),
    },
    build: (p) => ({
      nodes: {
        pos: { op: "position" },
        streak: { op: "multiply", in: { a: "pos", b: [1, 0.08, 1] } },
        f: { op: "fbm", in: { p: "streak" }, scale: n(p, "fibres"), seed: 21, octaves: 3 },
        col: { op: "mix", in: { a: c(p, "dark"), b: c(p, "light"), t: "f" } },
        vc: { op: "vertexColor" },
        colv: { op: "multiply", in: { a: "col", b: "vc" } },
        b: { op: "multiply", in: { a: "f", b: 0.004 } },
      },
      out: { baseColor: "colv", roughness: 0.93, bump: "b", translucency: 0.08 },
    }),
  },
  "painted-wood": {
    meaning: "Painted planks, worn back to the wood at the edges and with grain showing through.",
    params: {
      paint: color([0.12, 0.35, 0.45], "Paint colour."),
      wood: color([0.42, 0.3, 0.19], "Wood under the paint."),
      wear: num(0.35, 0, 1, "How worn the paint is."),
    },
    build: (p) => ({
      nodes: {
        pos: { op: "position" },
        grainP: { op: "multiply", in: { a: "pos", b: [6, 0.4, 6] } },
        grain: { op: "fbm", in: { p: "grainP" }, scale: 3, seed: 4, octaves: 4 },
        chips: { op: "fbm", in: { p: "pos" }, scale: 9, seed: 9, octaves: 5 },
        worn: { op: "smoothstep", in: { edge0: 1 - n(p, "wear") * 0.6, edge1: 1.02 - n(p, "wear") * 0.5, x: "chips" } },
        woodC: { op: "multiply", in: { a: c(p, "wood"), b: "grain" } },
        paintShade: { op: "remap", in: { x: "grain", inMin: 0, inMax: 1, outMin: 0.85, outMax: 1.05 } },
        paintC: { op: "multiply", in: { a: c(p, "paint"), b: "paintShade" } },
        col: { op: "mix", in: { a: "paintC", b: "woodC", t: "worn" } },
        rough: { op: "mix", in: { a: 0.55, b: 0.85, t: "worn" } },
        b: { op: "multiply", in: { a: "worn", b: -0.0015 } },
      },
      out: { baseColor: "col", roughness: "rough", bump: "b" },
    }),
  },
  glass: {
    meaning: "Clear or tinted glass, brighter at grazing angles.",
    params: {
      tint: color([0.75, 0.88, 0.9], "Glass tint."),
      clarity: num(0.25, 0.02, 1, "Opacity facing you (lower is clearer)."),
    },
    build: (p) => ({
      nodes: {
        f: { op: "fresnel", power: 4 },
        a: { op: "mix", in: { a: n(p, "clarity"), b: 1, t: "f" } },
      },
      out: { baseColor: c(p, "tint"), roughness: 0.04, metalness: 0, opacity: "a" },
    }),
  },
  "emissive-lamp": {
    meaning: "A glowing surface that breathes slowly with the world clock: lanterns, lamps, embers. With followDaylight at 1 it is dark by day and lights at dusk.",
    params: {
      glow: color([1, 0.62, 0.25], "Colour of the light."),
      strength: num(4, 0, 20, "Brightness."),
      flicker: num(0.15, 0, 1, "How much it flickers."),
      followDaylight: num(
        0,
        0,
        1,
        "0 glows day and night. 1 is dark while daylight is above 0.7 and full once it is below 0.3, so it comes on in the half hour after sunset and goes out after sunrise. Between 0 and 1 it dims by day without going out.",
      ),
    },
    build: (p) => {
      const graph: MaterialGraph = {
        nodes: {
          t: { op: "time" },
          t3: { op: "multiply", in: { a: "t", b: 3.1 } },
          s: { op: "sin", in: { x: "t3" } },
          k: { op: "remap", in: { x: "s", inMin: -1, inMax: 1, outMin: 1 - n(p, "flicker"), outMax: 1 } },
          e: { op: "multiply", in: { a: c(p, "glow"), b: "k" } },
          e2: { op: "multiply", in: { a: "e", b: n(p, "strength") } },
        },
        out: { baseColor: c(p, "glow"), emissive: "e2", roughness: 0.4 },
      };
      const follow = n(p, "followDaylight");
      if (follow > 0) {
        // Left out at 0, so a lamp that does not follow daylight keeps the graph it always had.
        Object.assign(graph.nodes, {
          day: { op: "daylight" },
          dayOn: { op: "smoothstep", in: { edge0: 0.3, edge1: 0.7, x: "day" } },
          night: { op: "oneMinus", in: { x: "dayOn" } },
          gate: { op: "mix", in: { a: 1, b: "night", t: follow } },
          e3: { op: "multiply", in: { a: "e2", b: "gate" } },
        });
        graph.out.emissive = "e3";
      }
      return graph;
    },
  },
  "lit-windows": {
    meaning:
      "A wall of windows that light up at night. By day the panes are dark glass in the wall. As daylight falls, panes come on a few at a time, each at its own moment (hashed from its cell and objectSeed, so copies differ). From about 8:30 pm some lit panes go dark again, about half of them by midnight, and they come back on in the small hours before dawn. The panes are laid out over the mesh's uv: columns across u from 0 to 1, rows up v from 0 to 1, each pane centred in its cell. The mesh must carry uv. In a js recipe, `box` gives every face its own 0..1 uv, so each face gets columns by rows panes, and `m.vertex(position, normal, [u, v])` sets uv by hand. Sculta meshes have no uv unless `unwrap()` packs one into an atlas, so on them the wall shows no panes; build a window wall in js, in its own slot.",
    params: {
      wall: color([0.55, 0.5, 0.43], "Colour of the wall between the panes."),
      glass: color([0.05, 0.07, 0.08], "Colour of the unlit glass."),
      light: color([1, 0.66, 0.34], "Colour of a lit pane: warm lamplight."),
      columns: num(6, 1, 64, "Panes across u, from u = 0 to u = 1. Whole numbers end in whole panes."),
      rows: num(3, 1, 64, "Panes up v, from v = 0 to v = 1."),
      share: num(0.7, 0, 1, "Share of the panes that light up at night: 0 none, 1 every one."),
      strength: num(1, 0, 20, "Brightness of a lit pane. 1 reads as a lit room at night; the light keeps its colour up to about 5 and whitens toward 20."),
    },
    build: (p) => {
      const lit = c(p, "light").map((x) => x * n(p, "strength")) as Rgb;
      return {
        nodes: {
          uvn: { op: "uv" },
          ux: { op: "split", in: { x: "uvn" }, component: "x" },
          uy: { op: "split", in: { x: "uvn" }, component: "y" },
          seed: { op: "objectSeed" },
          g3: { op: "combine", in: { x: "ux", y: "uy", z: "seed" } },
          // Pane column, pane row, and a whole number from the object's seed.
          grid: { op: "multiply", in: { a: "g3", b: [n(p, "columns"), n(p, "rows"), 61] } },
          local: { op: "fract", in: { x: "grid" } },
          cell: { op: "subtract", in: { a: "grid", b: "local" } },
          // Value noise at a whole-number point is the lattice's hash there: one random number per pane.
          hOn: { op: "noise", in: { p: "cell" }, scale: 1, seed: 0 },
          cellB: { op: "add", in: { a: "cell", b: [0, 0, 21] } },
          hPick: { op: "noise", in: { p: "cellB" }, scale: 1, seed: 0 },
          cellC: { op: "add", in: { a: "cell", b: [0, 0, 42] } },
          hBed: { op: "noise", in: { p: "cellC" }, scale: 1, seed: 0 },
          // The pane: 60% of its cell's width and 50% of its height, centred.
          off: { op: "subtract", in: { a: "local", b: [0.5, 0.5, 0.5] } },
          offAbs: { op: "abs", in: { x: "off" } },
          offN: { op: "multiply", in: { a: "offAbs", b: [1 / 0.3, 1 / 0.25, 0] } },
          offX: { op: "split", in: { x: "offN" }, component: "x" },
          offY: { op: "split", in: { x: "offN" }, component: "y" },
          offMax: { op: "max", in: { a: "offX", b: "offY" } },
          pane: { op: "step", in: { edge: "offMax", x: 1 } },
          // Dusk: each pane comes on as daylight falls past its own threshold.
          day: { op: "daylight" },
          onLo: { op: "remap", in: { x: "hOn", inMin: 0, inMax: 1, outMin: 0.07, outMax: 0.87 } },
          onHi: { op: "remap", in: { x: "hOn", inMin: 0, inMax: 1, outMin: 0.17, outMax: 0.97 } },
          dusk: { op: "smoothstep", in: { edge0: "onLo", edge1: "onHi", x: "day" } },
          on: { op: "oneMinus", in: { x: "dusk" } },
          picked: { op: "step", in: { edge: "hPick", x: n(p, "share") } },
          // Late at night some panes go dark as the sun sinks toward midnight.
          sun: { op: "sunHeight" },
          bedLo: { op: "remap", in: { x: "hBed", inMin: 0, inMax: 1, outMin: -1.4, outMax: -0.6 } },
          bedHi: { op: "remap", in: { x: "hBed", inMin: 0, inMax: 1, outMin: -1.34, outMax: -0.54 } },
          awake: { op: "smoothstep", in: { edge0: "bedLo", edge1: "bedHi", x: "sun" } },
          bright: { op: "remap", in: { x: "hPick", inMin: 0, inMax: 1, outMin: 0.6, outMax: 1 } },
          a1: { op: "multiply", in: { a: "on", b: "picked" } },
          a2: { op: "multiply", in: { a: "a1", b: "awake" } },
          a3: { op: "multiply", in: { a: "a2", b: "pane" } },
          a4: { op: "multiply", in: { a: "a3", b: "bright" } },
          glow: { op: "multiply", in: { a: lit, b: "a4" } },
          col: { op: "mix", in: { a: c(p, "wall"), b: c(p, "glass"), t: "pane" } },
          rough: { op: "mix", in: { a: 0.85, b: 0.08, t: "pane" } },
        },
        out: { baseColor: "col", emissive: "glow", roughness: "rough" },
      };
    },
  },
};

/** Expand `material.use` into a graph. Throws a plain-words Error on a bad starter or param. */
export function starterGraph(name: string, params: Record<string, unknown> = {}): MaterialGraph {
  const starter = Object.hasOwn(STARTERS, name) ? STARTERS[name] : undefined;
  if (!starter) throw new Error(`There is no starter material "${name}". Starters: ${Object.keys(STARTERS).join(", ")}.`);
  const values: Record<string, number | Rgb> = {};
  for (const key of Object.keys(params)) {
    if (!(key in starter.params)) throw new Error(`Starter "${name}" has no param "${key}". Params: ${Object.keys(starter.params).join(", ")}.`);
  }
  for (const [key, spec] of Object.entries(starter.params)) {
    const v = params[key];
    if (v === undefined) values[key] = spec.default;
    else if (spec.kind === "color") {
      if (!isVec(v, 3) || v.some((x) => x < 0 || x > 1)) throw new Error(`Starter "${name}" param "${key}" is a colour [r,g,b] in 0..1.`);
      values[key] = v as Rgb;
    } else {
      if (typeof v !== "number" || !Number.isFinite(v) || v < (spec.min ?? -Infinity) || v > (spec.max ?? Infinity)) {
        throw new Error(`Starter "${name}" param "${key}" is a number from ${spec.min} to ${spec.max}.`);
      }
      values[key] = v;
    }
  }
  return starter.build(values);
}

/** The colour a preview renderer can use for a graph: its constant base colour, or a ramp's middle, or grey. */
export function previewColor(graph: MaterialGraph): [number, number, number] {
  const ref = graph.out.baseColor;
  if (isVec(ref, 3)) return ref as Rgb;
  const seen = new Set<string>();
  const walk = (r: Ref | undefined): Rgb | null => {
    if (isVec(r, 3)) return r as Rgb;
    if (typeof r !== "string" || seen.has(r)) return null;
    seen.add(r);
    const node = graph.nodes[r];
    if (!node) return null;
    if (node.op === "colorRamp") {
      const stops = node.stops as { color: Rgb }[];
      return stops[Math.floor(stops.length / 2)]?.color ?? null;
    }
    for (const v of Object.values(node.in ?? {})) {
      const got = walk(v);
      if (got) return got;
    }
    return null;
  };
  return walk(ref) ?? [0.7, 0.7, 0.7];
}
