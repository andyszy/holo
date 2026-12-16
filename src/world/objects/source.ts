/**
 * Where the browser gets what to draw. The live source (Convex) is written
 * by the lead later; this file holds the interface and a fixture source for
 * looking at objects without a server (`?fixture=palm`, `?fixture=site`,
 * `?fixture=bigtree`, comma-separated to combine).
 */
import { starterGraph, type MaterialGraph } from "@/hooks/materials";
import type { MeshData } from "@/hooks/mesh";
import type { Drawable, Site, Vec3 } from "./types";

export type Unsubscribe = () => void;

export interface ObjectSource {
  /** Every placed object; called again with the full list whenever it changes. */
  watchObjects(cb: (objects: Drawable[]) => void): Unsubscribe;
  /** Every live construction site; called again whenever the list changes. */
  watchSites(cb: (sites: Site[]) => void): Unsubscribe;
  /** The objects of one draft (not yet in the log), or null while it is missing. */
  watchDraft(id: string, cb: (draft: Drawable[] | null) => void): Unsubscribe;
}

/** A source with nothing in it. */
export const emptySource: ObjectSource = {
  watchObjects: (cb) => (cb([]), () => {}),
  watchSites: (cb) => (cb([]), () => {}),
  watchDraft: (_id, cb) => (cb(null), () => {}),
};

// ---------------------------------------------------------------------------
// Fixtures

/** The slots of the coconut palm made with Sculta tonight (.run/palm). */
export function palmSlots(): Record<string, MaterialGraph> {
  const frondCard = (base: [number, number, number], tip: [number, number, number], translucency: number) => {
    const g = starterGraph("foliage-wind", { base, tip, sway: 0.35, translucency, seed: 7 });
    // The palm's leaflets are solid sheets; keep them opaque (no cutout needed).
    delete g.out.alphaCutoff;
    return g;
  };
  return {
    trunk: starterGraph("bark", { light: [0.42, 0.34, 0.25], dark: [0.12, 0.09, 0.07], ridges: 7, seed: 3 }),
    frond: frondCard([0.05, 0.13, 0.025], [0.2, 0.36, 0.06], 0.6),
    frond_old: frondCard([0.22, 0.15, 0.05], [0.42, 0.29, 0.1], 0.45),
    rachis: frondCard([0.12, 0.13, 0.04], [0.32, 0.33, 0.1], 0.3),
    husk: starterGraph("husk-fibre", { light: [0.34, 0.2, 0.09], dark: [0.1, 0.05, 0.02] }),
    coconut: {
      nodes: {
        pos: { op: "position" },
        f: { op: "fbm", in: { p: "pos" }, scale: 9, seed: 31, octaves: 3 },
        ramp: {
          op: "colorRamp",
          in: { t: "f" },
          stops: [
            { at: 0.2, color: [0.2, 0.26, 0.04] },
            { at: 0.6, color: [0.36, 0.38, 0.06] },
            { at: 0.9, color: [0.45, 0.3, 0.06] },
          ],
        },
        b: { op: "multiply", in: { a: "f", b: 0.002 } },
      },
      out: { baseColor: "ramp", roughness: 0.45, bump: "b" },
    },
  };
}

/** A point `inland` metres in from the beach on a bearing, on the ground. */
function inlandSpot(ground: (x: number, z: number) => number, bearingDeg: number, inland: number): Vec3 {
  const b = (bearingDeg * Math.PI) / 180;
  const cx = Math.cos(b);
  const cz = Math.sin(b);
  let d = 200;
  while (d > 0 && ground(cx * d, cz * d) < 0.6) d -= 0.5;
  d = Math.max(0, d - inland);
  const x = cx * d;
  const z = cz * d;
  return [x, ground(x, z) - 0.05, z];
}

/** A deterministic PRNG (mulberry32) for building fixtures. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A stand-in for the monkeypod's cost: a 40k-triangle trunk and limbs, and
 * 3,000 alpha-cutout leaf cards on a dome 35 m across and 22 m tall.
 * Returns the trunk and the canopy as two drawables.
 */
export function bigTreeStandIn(at: Vec3): Drawable[] {
  const rand = rng(0x6d0);
  // Trunk: a flared, lobed cylinder, 96 around x 200 up = 38,400 triangles, plus limbs.
  const around = 96;
  const up = 200;
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= up; j++) {
    const v = j / up;
    const y = v * 13;
    const r = 0.9 + 1.6 * Math.exp(-y * 1.4) + 0.25 * v;
    for (let i = 0; i <= around; i++) {
      const a = (i / around) * Math.PI * 2;
      const lobe = 1 + 0.12 * Math.sin(a * 5 + y * 0.4) * Math.exp(-y * 0.5);
      const x = Math.cos(a) * r * lobe;
      const z = Math.sin(a) * r * lobe;
      pos.push(x, y, z);
      nrm.push(Math.cos(a), 0.15, Math.sin(a));
    }
  }
  for (let j = 0; j < up; j++) {
    for (let i = 0; i < around; i++) {
      const a = j * (around + 1) + i;
      const b = a + around + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const trunk: MeshData = {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    uvs: null,
    colors: null,
    indices: new Uint32Array(idx),
    groups: [{ slot: "bark", start: 0, count: idx.length }],
  };

  // One leaf card: a quad 1.6 m across; the leaf-cluster shape comes from the material's opacity.
  const card: MeshData = {
    positions: new Float32Array([-0.8, 0, 0, 0.8, 0, 0, 0.8, 1.6, 0, -0.8, 1.6, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    colors: null,
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    groups: [{ slot: "leaves", start: 0, count: 6 }],
  };
  const n = 3000;
  const inst = new Float32Array(n * 16);
  for (let k = 0; k < n; k++) {
    // Points on a flattened dome (radius 17.5 m, crown from 11 to 22 m).
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand());
    const h = Math.sqrt(Math.max(0, 1 - r * r));
    const x = Math.cos(a) * r * 17.5;
    const z = Math.sin(a) * r * 17.5;
    const y = 11 + h * 10.5 + (rand() - 0.5) * 2;
    const yaw = rand() * Math.PI * 2;
    const tilt = (rand() - 0.5) * 1.2;
    const s = 0.8 + rand() * 0.6;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);
    // R = Ry(yaw) * Rx(tilt), column-major, times scale.
    inst.set([cy * s, 0, -sy * s, 0, sy * st * s, ct * s, cy * st * s, 0, sy * ct * s, -st * s, cy * ct * s, 0, x, y, z, 1], k * 16);
  }
  const leaves: MaterialGraph = (() => {
    const g = starterGraph("foliage-wind", { sway: 0.5 });
    // A ragged leaf-cluster silhouette: a disc whose edge is broken by cheap noise of the card's uv.
    g.nodes.uvn = { op: "uv" };
    g.nodes.c = { op: "subtract", in: { a: "uvn", b: [0.5, 0.5] } };
    g.nodes.d = { op: "length", in: { x: "c" } };
    g.nodes.uvx = { op: "split", in: { x: "uvn" }, component: "x" };
    g.nodes.uvy = { op: "split", in: { x: "uvn" }, component: "y" };
    g.nodes.uv3 = { op: "combine", in: { x: "uvx", y: "uvy", z: "objectSeedN" } };
    g.nodes.objectSeedN = { op: "objectSeed" };
    g.nodes.rag = { op: "noise", in: { p: "uv3" }, scale: 7, seed: 9 };
    g.nodes.edge = { op: "multiply", in: { a: "d", b: 1.7 } };
    g.nodes.shape = { op: "subtract", in: { a: "rag", b: "edge" } };
    g.nodes.op = { op: "add", in: { a: "shape", b: 0.95 } };
    g.out.opacity = "op";
    return g;
  })();
  return [
    { id: "bigtree-trunk", mesh: trunk, slots: { bark: starterGraph("bark", { ridges: 5 }) }, position: at },
    { id: "bigtree-canopy", mesh: card, slots: { leaves }, position: at, instances: inst },
  ];
}

export interface FixtureOptions {
  /** Names from ?fixture=: palm, site, bigtree, plaque. */
  names: string[];
  ground: (x: number, z: number) => number;
  /** World time now (seconds), so a site's countdown starts fresh. */
  now: number;
}

/**
 * A source of fixed objects for looking without a server. Pure data; the
 * draft id "palm" (or any id) returns the palm.
 */
export function fixtureSource(opts: FixtureOptions): ObjectSource {
  const { ground, names } = opts;
  const palmAt = inlandSpot(ground, 100, 9);
  const palm: Drawable = {
    id: "fixture-palm",
    meshUrl: "/fixtures/palm.glb",
    slots: palmSlots(),
    position: palmAt,
    rotationY: 0.6,
    plaque: names.includes("plaque")
      ? {
          // On the trunk at 1.4 m: the trunk's centre there is (0.19, -0.23), radius about 0.2 m.
          text: "Holo · founded 12/14/2026 by Andy Szybalski",
          width: 0.44,
          style: "bronze",
          position: [0.19 - Math.sin(0.5) * 0.205, 1.4, -0.23 + Math.cos(0.5) * 0.205],
          rotationY: -0.5,
        }
      : undefined,
  };
  const objects: Drawable[] = [];
  if (names.includes("cave")) objects.push({
    id: "fixture-cave", position: [-23.625, 3.5, 14], slots: {},
    cave: { mouth: [-14, 8], floor: 3.5, height: 2.3, cells: [
      [-14, 1], [-14, 0], [-15, 0], [-13, 0], [-12, 0], [-14, -1], [-13, -1], [-12, -1],
      [-14, -2], [-13, -2], [-12, -2], [-14, -3], [-15, -3], [-15, -4], [-15, -5],
      [-11, -1], [-10, -1], [-10, -2], [-9, -2], [-10, -3], [-9, -3],
    ] },
  });
  if (names.includes("palm") || names.includes("plaque")) objects.push(palm);
  if (names.includes("bigtree")) objects.push(...bigTreeStandIn(inlandSpot(ground, 100, 40)));
  const sites: Site[] = [];
  if (names.includes("site")) {
    const at = inlandSpot(ground, 108, 7);
    sites.push({ id: "fixture-site", position: at, radius: 2.2, title: "A coconut palm", builderName: "andy", etaMinutes: 4, startedAt: opts.now - 30 });
  }
  return {
    watchObjects: (cb) => (cb(objects), () => {}),
    watchSites: (cb) => (cb(sites), () => {}),
    watchDraft: (_id, cb) => (cb([{ ...palm, id: "draft" }]), () => {}),
  };
}
