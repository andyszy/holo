/**
 * The material compiler: a validated node graph (src/hooks/materials.ts) in,
 * a three TSL node material out, for WebGPU and WebGL2 alike.
 *
 * It only ever interprets data. Every node in the graph maps to a fixed TSL
 * expression written here; nothing from the graph becomes shader text, and
 * nothing is evaluated (no eval, no Function). A graph that fails
 * `validateGraph` is refused before anything is built.
 *
 * Per-object values (the object's seed, the height of its base and its
 * height, the fade-in) are uniforms updated per drawn object, so one compiled
 * material serves every object that uses the same graph. Compiled materials
 * are cached by a hash of the graph and the few mesh facts that change the
 * shader (instanced, has uv, has colours).
 */
import {
  Data3DTexture,
  DoubleSide,
  FrontSide,
  LinearFilter,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
  type Object3D,
} from "three";
import {
  Fn,
  abs,
  attribute,
  clamp,
  diffuseColor,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  screenCoordinate,
  select,
  sin,
  smoothstep,
  step,
  texture3D,
  time,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node, PhysicalLightingModel } from "three/webgpu";

import { NODES, OUTPUTS, validateGraph, type MaterialGraph, type OutputName, type Ref, type SocketType } from "@/hooks/materials";
import { shaderDaylight, shaderSunHeight } from "../shaderTime";
import { bumpNormal } from "./plaque";
import { windAt } from "./wind";
import { torchLight } from "../flashlight";

/** Mesh facts that change the shader. */
export interface CompileEnv {
  covered?: boolean;
  instanced?: boolean;
  hasUv?: boolean;
  hasColor?: boolean;
  /**
   * For an object at full strength (landed, within range): the fade's dither
   * is left out. A shader that may discard pixels makes a tile-based GPU shade
   * every hidden layer, which under a dense crown is most of the frame.
   */
  solid?: boolean;
}

/** Per-object values the compiled material reads; kept on object.userData.holo. */
export interface ObjectUniforms {
  /** In [0, 1), fixed per placed object. */
  seed: number;
  /** Lowest y of the object's mesh, its own space (metres). */
  baseY: number;
  /** Height of the object's mesh (metres). */
  height: number;
  /** 0 hidden .. 1 fully there; dithered in between. */
  fade: number;
}

const LIMITS = { maxNodes: 256, maxGraphBytes: 64 * 1024 };

function holoOf(object: Object3D): ObjectUniforms {
  const h = object.userData.holo as ObjectUniforms | undefined;
  return h ?? { seed: 0, baseY: 0, height: 1, fade: 1 };
}

// Per-object uniforms, refreshed as each object is drawn (main and shadow passes).
const objectSeed = uniform(0).onObjectUpdate(({ object }) => holoOf(object as Object3D).seed);
const objectBase = uniform(0).onObjectUpdate(({ object }) => holoOf(object as Object3D).baseY);
const objectHeight = uniform(1).onObjectUpdate(({ object }) => holoOf(object as Object3D).height);
const objectFade = uniform(1).onObjectUpdate(({ object }) => holoOf(object as Object3D).fade);

// ---------------------------------------------------------------------------
// Noise. Value noise on a hashed lattice, quintic interpolation, in [0, 1].

/** Sinless hash of a vec3 to a vec3 in [0, 1)^3 (one evaluation for all three). */
const hash33 = Fn(([p]: [Node<"vec3">]) => {
  const q = fract(p.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
  q.addAssign(dot(q, q.yxz.add(33.33)));
  return fract(q.xxy.add(q.yxx).mul(q.zyx));
});

/**
 * Value noise from a lattice of hashed values kept in a small 3D texture.
 * The lattice is made on the CPU from integer hashes, so it is the same bytes
 * on every client. Quintic interpolation comes from one trilinear fetch at a
 * warped coordinate (the cell index plus the eased fraction), which is about
 * eight times cheaper than hashing the eight corners per sample.
 */
const LATTICE = 64;
let latticeTexture: Data3DTexture | null = null;
function lattice(): Data3DTexture {
  if (latticeTexture) return latticeTexture;
  const n = LATTICE;
  const data = new Uint8Array(n * n * n);
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
        h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
        h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
        h ^= h >>> 15;
        data[(z * n + y) * n + x] = h & 255;
      }
    }
  }
  const t = new Data3DTexture(data, n, n, n);
  t.format = RedFormat;
  t.type = UnsignedByteType;
  t.minFilter = LinearFilter;
  t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.unpackAlignment = 1;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  latticeTexture = t;
  return t;
}

const valueNoise = (p: Node<"vec3">): Node<"float"> => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10));
  return texture3D(lattice(), i.add(u).add(0.5).div(LATTICE)).r;
};

/** Distance to the nearest jittered feature point of the 3x3x3 neighbourhood, clamped to [0, 1]. */
const voronoiNoise = Fn(([p, jitter]: [Node<"vec3">, Node<"float">]) => {
  const i = floor(p);
  const f = fract(p);
  const best = float(8).toVar();
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
      for (let z = -1; z <= 1; z++) {
        const cell = i.add(vec3(x, y, z));
        const o = hash33(cell);
        const point = vec3(x, y, z).add(o.sub(0.5).mul(jitter)).add(0.5);
        best.assign(min(best, length(point.sub(f))));
      }
    }
  }
  return clamp(best, 0, 1);
});

/** A lattice offset for a seed, so different seeds give unrelated noise. */
function seedOffset(seed: number): Node<"vec3"> {
  const f = (k: number) => ((seed * k) % 1) * 389 + 17;
  return vec3(f(0.7548776662), f(0.5698402910), f(0.3141592653));
}

// ---------------------------------------------------------------------------
// Lighting: physical lighting plus light through thin surfaces.

class TranslucentLighting extends PhysicalLightingModel {
  constructor(private readonly amount: Node<"float">) {
    super();
  }

  override direct(...args: Parameters<PhysicalLightingModel["direct"]>) {
    super.direct(...args);
    const [input] = args;
    const { lightDirection, lightColor, reflectedLight } = input as unknown as {
      lightDirection: Node<"vec3">;
      lightColor: Node<"vec3">;
      reflectedLight: { directDiffuse: { addAssign(v: Node): unknown } };
    };
    // Light arriving on the far side of the leaf scatters through it: a wrapped
    // diffuse term from behind, plus a forward lobe toward a viewer looking
    // into the light (the glow of sun through a canopy).
    const back = dot(normalView, lightDirection).negate().mul(0.8).add(0.2).clamp();
    const forward = pow(dot(positionViewDirection, lightDirection).negate().clamp(), 6).mul(1.6);
    const tint = diffuseColor.rgb.mul(diffuseColor.rgb.mul(0.6).add(0.4));
    reflectedLight.directDiffuse.addAssign(lightColor.mul(tint).mul(back.add(forward)).mul(this.amount).mul(1 / Math.PI));
  }
}

// ---------------------------------------------------------------------------

// Graph values change type at run time (float, vec2, vec3), which TSL's static
// node types cannot follow; the validator has already checked them.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyNode = any;
type Built = { node: AnyNode; type: SocketType };

function width(t: SocketType): number {
  return t === "float" ? 1 : t === "vec2" ? 2 : 3;
}

/** Stage-dependent inputs: the vertex stage (displacement) reads raw values, the fragment stage varyings. */
interface Inputs {
  position: Node<"vec3">;
  normal: Node<"vec3">;
  worldPosition: Node<"vec3">;
}

function compileGraph(graph: MaterialGraph, env: CompileEnv, inputs: Inputs) {
  const memo = new Map<string, Built>();

  const constant = (ref: Ref): Built => {
    if (typeof ref === "number") return { node: float(ref), type: "float" };
    if (Array.isArray(ref) && ref.length === 2) return { node: vec2(ref[0], ref[1]), type: "vec2" };
    if (Array.isArray(ref) && ref.length === 3) return { node: vec3(ref[0], ref[1], ref[2]), type: "vec3" };
    throw new Error("bad constant");
  };

  const ref = (r: Ref): Built => (typeof r === "string" ? build(r) : constant(r));

  const widest = (...xs: Built[]): SocketType => xs.reduce<SocketType>((w, x) => (width(x.type) > width(w) ? x.type : w), "float");

  const build = (id: string): Built => {
    const hit = memo.get(id);
    if (hit) return hit;
    const node = graph.nodes[id];
    if (!node || !Object.hasOwn(NODES, node.op)) throw new Error(`material: unknown node ${id}`);
    const spec = NODES[node.op]!;
    const I = (name: string): Built => ref((node.in ?? {})[name] as Ref);
    const P = (name: string): number => {
      const v = node[name];
      const p = spec.params?.[name];
      if (typeof v === "number") return v;
      return p && "default" in p && typeof p.default === "number" ? p.default : 0;
    };
    let out: Built;
    const f = (n: AnyNode): Built => ({ node: n, type: "float" });
    switch (node.op) {
      case "position":
        out = { node: inputs.position, type: "vec3" };
        break;
      case "normal":
        out = { node: inputs.normal, type: "vec3" };
        break;
      case "uv":
        out = { node: env.hasUv ? uv() : vec2(0, 0), type: "vec2" };
        break;
      case "vertexColor":
        out = { node: env.hasColor ? attribute("color", "vec3") : vec3(1, 1, 1), type: "vec3" };
        break;
      case "worldPosition":
        out = { node: inputs.worldPosition, type: "vec3" };
        break;
      case "height":
        out = f(inputs.position.y.sub(objectBase));
        break;
      case "heightFraction":
        out = f(inputs.position.y.sub(objectBase).div(max(objectHeight, 1e-3)));
        break;
      case "time":
        out = f(time);
        break;
      case "daylight":
        out = f(shaderDaylight);
        break;
      case "sunHeight":
        out = f(shaderSunHeight);
        break;
      case "wind":
        out = { node: windAt(inputs.worldPosition), type: "vec3" };
        break;
      case "objectSeed":
        out = f(objectSeed);
        break;
      case "add":
      case "subtract":
      case "multiply":
      case "divide": {
        const a = I("a");
        const b = I("b");
        const t = widest(a, b);
        const n =
          node.op === "add"
            ? a.node.add(b.node)
            : node.op === "subtract"
              ? a.node.sub(b.node)
              : node.op === "multiply"
                ? a.node.mul(b.node)
                : select(abs(b.node).lessThan(1e-6), float(0), a.node.div(b.node));
        out = { node: n, type: t };
        break;
      }
      case "mix": {
        const a = I("a");
        const b = I("b");
        out = { node: mix(a.node, b.node, clamp(I("t").node, 0, 1)), type: widest(a, b) };
        break;
      }
      case "clamp": {
        const x = I("x");
        const lo = I("min");
        const hi = I("max");
        out = { node: min(max(x.node, lo.node), hi.node), type: widest(x, lo, hi) };
        break;
      }
      case "smoothstep":
        out = f(smoothstep(I("edge0").node, I("edge1").node, I("x").node));
        break;
      case "power": {
        const x = I("x");
        out = { node: pow(max(x.node, 0), I("exponent").node), type: x.type };
        break;
      }
      case "dot": {
        const a = I("a");
        const b = I("b");
        out = f(a.type === "float" && b.type === "float" ? a.node.mul(b.node) : dot(a.node, b.node));
        break;
      }
      case "remap": {
        const x = I("x").node;
        const a = I("inMin").node;
        const b = I("inMax").node;
        const span = b.sub(a);
        const k = select(abs(span).lessThan(1e-9), float(0), x.sub(a).div(span));
        out = f(I("outMin").node.add(k.mul(I("outMax").node.sub(I("outMin").node))));
        break;
      }
      case "sin":
        out = f(sin(I("x").node));
        break;
      case "abs": {
        const x = I("x");
        out = { node: abs(x.node), type: x.type };
        break;
      }
      case "oneMinus": {
        const x = I("x");
        out = { node: float(1).sub(x.node), type: x.type };
        break;
      }
      case "min":
      case "max": {
        const a = I("a");
        const b = I("b");
        out = { node: node.op === "min" ? min(a.node, b.node) : max(a.node, b.node), type: widest(a, b) };
        break;
      }
      case "fract": {
        const x = I("x");
        out = { node: fract(x.node), type: x.type };
        break;
      }
      case "step":
        out = f(step(I("edge").node, I("x").node));
        break;
      case "length": {
        const x = I("x");
        out = f(x.type === "float" ? abs(x.node) : length(x.node));
        break;
      }
      case "split": {
        const x = I("x");
        const c = typeof node.component === "string" ? node.component : "x";
        if (x.type === "float") out = x;
        else if (x.type === "vec2" && c === "z") out = f(float(0));
        else out = f((x.node as Node<"vec3">)[c as "x" | "y" | "z"]);
        break;
      }
      case "combine":
        out = { node: vec3(I("x").node, I("y").node, I("z").node), type: "vec3" };
        break;
      case "noise": {
        const p = I("p").node.mul(P("scale")).add(seedOffset(P("seed")));
        out = f(valueNoise(p));
        break;
      }
      case "fbm": {
        const base = I("p").node.mul(P("scale"));
        const octaves = Math.round(P("octaves")) || 4;
        const lac = P("lacunarity") || 2;
        const gain = P("gain") || 0.5;
        let sum: AnyNode = null;
        let total = 0;
        for (let o = 0; o < octaves; o++) {
          const w = gain ** o;
          const v = valueNoise(base.mul(lac ** o).add(seedOffset(P("seed") + o * 101))).mul(w);
          sum = sum ? sum.add(v) : v;
          total += w;
        }
        out = f(sum!.div(total));
        break;
      }
      case "voronoi": {
        const p = I("p").node.mul(P("scale")).add(seedOffset(P("seed")));
        out = f(voronoiNoise(p, float(P("jitter"))));
        break;
      }
      case "colorRamp": {
        const stops = (node.stops as { at: number; color: [number, number, number] }[]) ?? [];
        const t = I("t").node;
        let col: AnyNode = vec3(...(stops[0]?.color ?? [0.5, 0.5, 0.5]));
        for (let i = 1; i < stops.length; i++) {
          const a = stops[i - 1]!;
          const b = stops[i]!;
          const span = Math.max(b.at - a.at, 1e-6);
          col = mix(col, vec3(...b.color), clamp(t.sub(a.at).div(span), 0, 1));
        }
        out = { node: col, type: "vec3" };
        break;
      }
      case "fresnel":
        out = f(pow(float(1).sub(max(dot(normalView, positionViewDirection), 0)), P("power") || 5));
        break;
      default:
        throw new Error(`material: node "${node.op}" has no compiler rule`);
    }
    memo.set(id, out);
    return out;
  };

  const output = (name: OutputName): AnyNode => {
    const r = graph.out[name];
    if (r === undefined) return null;
    const b = ref(r);
    const want = OUTPUTS[name].type;
    if (want === "vec3" && b.type === "float") return vec3(b.node, b.node, b.node);
    return b.node;
  };
  return { output };
}

/** A stable hash of a graph (FNV-1a over its canonical JSON). */
export function graphHash(graph: MaterialGraph): string {
  const canon = (v: unknown): string =>
    v === null || typeof v !== "object"
      ? JSON.stringify(v)
      : Array.isArray(v)
        ? `[${v.map(canon).join(",")}]`
        : `{${Object.keys(v as object)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
            .join(",")}}`;
  const s = canon(graph);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + s.length.toString(36);
}

const cache = new Map<string, { material: MeshStandardNodeMaterial; users: number }>();

/**
 * Compile a validated graph to a node material. Throws a plain-words Error if
 * the graph does not validate. Cached: the same graph and env return the same
 * material; call `releaseMaterial` once per call when done.
 */
export function compileMaterial(graph: MaterialGraph, env: CompileEnv = {}): MeshStandardNodeMaterial {
  const key = `${graphHash(graph)}|${env.instanced ? 1 : 0}${env.hasUv ? 1 : 0}${env.hasColor ? 1 : 0}${env.solid ? 1 : 0}${env.covered ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) {
    hit.users++;
    return hit.material;
  }
  const problems = validateGraph(graph, LIMITS);
  if (problems.length) throw new Error(`material refused: ${problems.map((p) => p.message).join(" ")}`);

  const material = new MeshStandardNodeMaterial();
  material.name = `graph:${key}`;
  material.userData.cacheKey = key;

  // Fragment stage: the object's own space (instance space included), varied across the surface.
  const fragment = compileGraph(graph, env, {
    position: varying(positionLocal, "vHoloObj") as Node<"vec3">,
    normal: normalLocal,
    worldPosition: varying(modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz, "vHoloWorld") as Node<"vec3">,
  });

  const clamp3 = (n: AnyNode, lo: number, hi: number): AnyNode => (n ? clamp(n, lo, hi) : null);
  const base = clamp3(fragment.output("baseColor"), 0, 1);
  if (base) material.colorNode = base as Node<"vec3">;
  if (env.covered) {
    material.lights = false;
    material.colorNode = (base ? base as Node<"vec3"> : vec3(1)).mul(vec3(0.013, 0.024, 0.048).add(torchLight()));
  }
  const rough = clamp3(fragment.output("roughness"), 0.02, 1);
  material.roughnessNode = (rough ?? float(OUTPUTS.roughness.default as number)) as Node<"float">;
  const metal = clamp3(fragment.output("metalness"), 0, 1);
  material.metalnessNode = (metal ?? float(0)) as Node<"float">;
  const emissive = clamp3(fragment.output("emissive"), 0, 20);
  if (emissive) material.emissiveNode = emissive as Node<"vec3">;
  const bump = clamp3(fragment.output("bump"), -0.05, 0.05);
  if (bump) material.normalNode = bumpNormal(bump as Node<"float">);

  const translucency = clamp3(fragment.output("translucency"), 0, 1);
  if (translucency) material.setupLightingModel = () => new TranslucentLighting(translucency as Node<"float">);

  // Opacity: a cutout when alphaCutoff is set (double-sided, no blending),
  // else blended. The fade-in is a screen-space dither on top, so a landing
  // object dissolves into place without sorting and casts a matching shadow.
  const opacity = fragment.output("opacity") as Node<"float"> | null;
  const cutoff = graph.out.alphaCutoff;
  const dither = fract(sin(dot(floor(screenCoordinate.xy), vec2(12.9898, 78.233))).mul(43758.5453));
  let keep = env.solid ? null : dither.lessThan(objectFade);
  if (opacity && cutoff !== undefined) {
    const cut = clamp(opacity, 0, 1).greaterThanEqual(cutoff);
    keep = keep ? keep.and(cut) : cut;
    material.side = DoubleSide;
  } else if (opacity) {
    material.opacityNode = clamp(opacity, 0, 1);
    material.transparent = true;
    material.depthWrite = false;
    material.side = DoubleSide;
  } else {
    material.side = FrontSide;
  }
  if (keep) material.maskNode = keep;

  // Displacement: object-space offset, its length clamped to displacementLimit.
  const limit = graph.out.displacementLimit;
  if (graph.out.displacement !== undefined && typeof limit === "number") {
    const vertex = compileGraph(graph, env, {
      position: positionLocal,
      normal: normalLocal,
      worldPosition: modelWorldMatrix.mul(vec4(positionLocal, 1)).xyz,
    });
    const d = vertex.output("displacement") as Node<"vec3">;
    const len = length(d);
    const clamped = d.mul(min(float(1), float(limit).div(max(len, 1e-6))));
    material.positionNode = positionLocal.add(clamped);
  }

  cache.set(key, { material, users: 1 });
  return material;
}

/** Give back a material from compileMaterial; frees it when nothing uses it. */
export function releaseMaterial(material: MeshStandardNodeMaterial): void {
  const key = material.userData.cacheKey as string | undefined;
  const hit = key ? cache.get(key) : undefined;
  if (!hit) {
    material.dispose();
    return;
  }
  if (--hit.users <= 0) {
    cache.delete(key!);
    hit.material.dispose();
  }
}

export function compiledMaterialCount(): number {
  return cache.size;
}
