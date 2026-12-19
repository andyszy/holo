/**
 * Draws placed objects, construction sites and drafts from data.
 *
 * Each object is one draw per material slot (one InstancedMesh per slot when
 * the object has instances). GLBs are loaded once per URL and their parts
 * merged per material name, so a palm made of 1,300 nodes is six draws.
 * Materials come from the graph compiler and are shared between objects.
 * Objects are lit by the scene's own sun and sky, cast and receive the sun's
 * shadow like the island, dissolve in over about a second when they land,
 * and dissolve out with distance when they are small.
 *
 * Everything that moves is a function of the world time handed to update().
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  Sphere,
  Vector3,
  type Camera,
  type DirectionalLight,
  type Object3D,
  type Raycaster,
} from "three";
import type { MeshStandardNodeMaterial } from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import type { MeshData } from "@/hooks/mesh";
import { poseAt } from "../../hooks/motion";
import type { PickMesh, PickTarget } from "../pick";
import { caveGlow, glowMap, steadyEmission } from "./caveGlow";
import { compileMaterial, releaseMaterial, type ObjectUniforms } from "./compile";
import { buildPlaque, disposeGroup } from "./plaque";
import { SiteMarker } from "./site";
import type { Drawable, Site } from "./types";

/** How far away a small object stays drawn, per quality tier: metres per metre of radius. */
const DISTANCE_PER_RADIUS: Record<string, number> = { high: 260, medium: 180, low: 120 };
/** Objects at least this big (bounding radius, metres) are never faded by distance. */
const ALWAYS_DRAWN_RADIUS = 6;
const FADE_SECONDS = 1.1;

type SlotGeometries = Map<string, BufferGeometry>;

// ---------------------------------------------------------------------------
// Geometry

const glbCache = new Map<string, { promise: Promise<SlotGeometries>; users: number }>();

/** Merge a loaded glTF scene into one geometry per material name, transforms baked. */
function mergeBySlot(root: Object3D): SlotGeometries {
  root.updateMatrixWorld(true);
  const parts = new Map<string, BufferGeometry[]>();
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const name = mats[0]?.name || "default";
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    for (const key of Object.keys(g.attributes)) {
      if (key !== "position" && key !== "normal" && key !== "color" && key !== "uv") g.deleteAttribute(key);
    }
    const list = parts.get(name) ?? [];
    list.push(g);
    parts.set(name, list);
  });
  const out: SlotGeometries = new Map();
  for (const [name, list] of parts) {
    const allColor = list.every((g) => g.attributes.color);
    const anyColor = list.some((g) => g.attributes.color);
    const allUv = list.every((g) => g.attributes.uv);
    for (const g of list) {
      if (!allUv) g.deleteAttribute("uv");
      if (anyColor && !allColor && !g.attributes.color) {
        const n = g.attributes.position!.count;
        g.setAttribute("color", new BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      }
      const color = g.attributes.color;
      if (color && color.itemSize === 4) {
        const c3 = new Float32Array(color.count * 3);
        for (let i = 0; i < color.count; i++) {
          c3[i * 3] = color.getX(i);
          c3[i * 3 + 1] = color.getY(i);
          c3[i * 3 + 2] = color.getZ(i);
        }
        g.setAttribute("color", new BufferAttribute(c3, 3));
      }
    }
    const indexed = list.map((g) => (g.index ? g : g.setIndex([...Array(g.attributes.position!.count).keys()])));
    const merged = mergeGeometries(indexed, false);
    for (const g of list) g.dispose();
    if (merged) {
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      out.set(name, merged);
    }
  }
  return out;
}

function loadGlb(url: string): Promise<SlotGeometries> {
  const hit = glbCache.get(url);
  if (hit) {
    hit.users++;
    return hit.promise;
  }
  const promise = new GLTFLoader().loadAsync(url).then((gltf) => mergeBySlot(gltf.scene));
  glbCache.set(url, { promise, users: 1 });
  promise.catch(() => glbCache.delete(url));
  return promise;
}

function releaseGlb(url: string): void {
  const hit = glbCache.get(url);
  if (!hit || --hit.users > 0) return;
  glbCache.delete(url);
  void hit.promise.then((m) => m.forEach((g) => g.dispose()));
}

function fromMeshData(mesh: MeshData): SlotGeometries {
  const out: SlotGeometries = new Map();
  for (const group of mesh.groups) {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    g.setAttribute("normal", new BufferAttribute(mesh.normals, 3));
    if (mesh.uvs) g.setAttribute("uv", new BufferAttribute(mesh.uvs, 2));
    if (mesh.colors) g.setAttribute("color", new BufferAttribute(mesh.colors, 3));
    g.setIndex(new BufferAttribute(mesh.indices.slice(group.start, group.start + group.count), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    out.set(group.slot, g);
  }
  return out;
}

// ---------------------------------------------------------------------------

interface Entry {
  data: Drawable;
  group: Group;
  meshes: Mesh[];
  materials: MeshStandardNodeMaterial[];
  /** The same materials without the fade's dither, one per mesh, worn at full strength. */
  solid: MeshStandardNodeMaterial[];
  settled: boolean;
  geometries: SlotGeometries | null;
  ownsGeometry: boolean;
  uniforms: ObjectUniforms;
  landedAt: number;
  radius: number;
  center: Vector3;
  /** The meshes' bounds (instances included) in the object's own space. */
  localBox: Box3;
  ready: boolean;
  dead: boolean;
  plaque: Group | null;
  glow?: ReturnType<typeof caveGlow>;
}

export interface ObjectsLayerOptions {
  caveFloor?: (center: Vector3) => number | undefined;
  /** The sun: its shadow map is refreshed while objects change. */
  shadowLight?: DirectionalLight;
  tier?: string;
}

export class ObjectsLayer {
  readonly group = new Group();
  private readonly entries = new Map<string, Entry>();
  private readonly sites = new Map<string, SiteMarker>();
  private readonly landing: SiteMarker[] = [];
  private readonly shadowLight?: DirectionalLight;
  private tier: string;
  private time = 0;
  private firstList = true;
  private shadowDirty = true;
  private readonly tmp = new Vector3();
  private glowTexture?: ReturnType<typeof glowMap>;
  private readonly ground: (x: number, z: number) => number;
  /** Resolves when every object in the current list has drawn its geometry. */
  private pending = new Set<Promise<unknown>>();

  constructor(ground: (x: number, z: number) => number, private readonly options: ObjectsLayerOptions = {}) {
    this.group.name = "Objects";
    this.ground = ground;
    this.shadowLight = options.shadowLight;
    this.tier = options.tier ?? "high";
  }

  setTier(tier: string): void {
    this.tier = tier;
  }

  /** Replace the list of placed objects. New ones dissolve in; missing ones are removed and freed. */
  setObjects(list: Drawable[]): void {
    const seen = new Set<string>();
    for (const d of list) {
      seen.add(d.id);
      const old = this.entries.get(d.id);
      if (old && sameDrawable(old.data, d)) continue;
      if (old) this.remove(old);
      this.add(d, this.firstList ? undefined : this.time);
    }
    for (const [id, e] of this.entries) if (!seen.has(id)) this.remove(e);
    this.firstList = false;
    this.shadowDirty = true;
  }

  /** Replace the list of live construction sites. A site that goes away falls down. */
  setSites(list: Site[]): void {
    const seen = new Set<string>();
    for (const s of list) {
      seen.add(s.id);
      if (this.sites.has(s.id)) continue;
      const marker = new SiteMarker(s, this.ground);
      this.sites.set(s.id, marker);
      this.group.add(marker.group);
    }
    for (const [id, marker] of this.sites) {
      if (seen.has(id)) continue;
      this.sites.delete(id);
      marker.land(this.time);
      this.landing.push(marker);
    }
    this.shadowDirty = true;
  }

  /** Wait until every object currently listed has its geometry in the scene. */
  async whenLoaded(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  private add(d: Drawable, landedAt?: number): void {
    const group = new Group();
    group.name = `object:${d.id}`;
    group.position.set(...d.position);
    if (d.quaternion) group.quaternion.set(...d.quaternion);
    else group.rotation.y = d.rotationY ?? 0;
    if (Array.isArray(d.scale)) group.scale.set(...d.scale);
    else group.scale.setScalar(d.scale ?? 1);
    group.updateMatrixWorld(true);
    this.group.add(group);

    const seed = hashString(d.id);
    const entry: Entry = {
      data: d,
      group,
      meshes: [],
      materials: [],
      solid: [],
      settled: false,
      geometries: null,
      ownsGeometry: !d.meshUrl,
      uniforms: { seed, baseY: 0, height: 1, fade: 0 },
      landedAt: d.landedAt ?? landedAt ?? -Infinity,
      radius: 1,
      center: new Vector3(),
      localBox: new Box3(),
      ready: false,
      dead: false,
      plaque: null,
    };
    this.entries.set(d.id, entry);

    const geometry = d.meshUrl ? loadGlb(d.meshUrl) : Promise.resolve(d.mesh ? fromMeshData(d.mesh) : new Map());
    const job = geometry
      .then((slots) => {
        if (entry.dead) {
          if (d.meshUrl) releaseGlb(d.meshUrl);
          else slots.forEach((g) => g.dispose());
          return;
        }
        this.build(entry, slots);
      })
      .catch((e: unknown) => console.error(`object ${d.id}: ${e instanceof Error ? e.message : String(e)}`));
    this.track(job);
    if (d.plaque) {
      const spec = d.plaque;
      this.track(
        buildPlaque(spec).then((p) => {
          if (entry.dead) return disposeGroup(p);
          p.position.set(...(spec.position ?? [0, 1.4, 0]));
          p.rotation.y = spec.rotationY ?? 0;
          p.traverse((o) => (o.userData.holo = entry.uniforms));
          entry.plaque = p;
          group.add(p);
          this.shadowDirty = true;
        }),
      );
    }
  }

  private track(p: Promise<unknown>): void {
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  private build(entry: Entry, slots: SlotGeometries): void {
    const d = entry.data;
    entry.geometries = slots;
    const box = new Box3();
    for (const g of slots.values()) box.union(g.boundingBox!);
    let instances: Matrix4[] | null = null;
    if (d.instances && d.instances.length >= 16) {
      instances = [];
      const all = new Box3();
      const corner = new Box3();
      for (let i = 0; i + 16 <= d.instances.length; i += 16) {
        const m = new Matrix4().fromArray(d.instances, i);
        instances.push(m);
        all.union(corner.copy(box).applyMatrix4(m));
      }
      box.copy(all);
    }
    entry.localBox.copy(box);
    entry.uniforms.baseY = box.min.y;
    entry.uniforms.height = Math.max(box.max.y - box.min.y, 1e-3);
    const sphere = box.getBoundingSphere(new Sphere());
    entry.center.copy(sphere.center).applyMatrix4(entry.group.matrixWorld);
    entry.radius = sphere.radius * maxScale(entry.group);
    const floor = this.options.caveFloor?.(entry.center);

    for (const [slot, geometry] of slots) {
      const graph = d.slots[slot];
      if (!graph) console.warn(`object ${d.id}: no material for slot "${slot}"; drawn grey`);
      const env = {
        covered: floor !== undefined,
        instanced: !!instances,
        hasUv: !!geometry.attributes.uv,
        hasColor: !!geometry.attributes.color,
      };
      let material: MeshStandardNodeMaterial;
      try {
        material = compileMaterial(graph ?? { nodes: {}, out: {} }, env);
      } catch (e) {
        console.error(`object ${d.id} slot ${slot}: ${e instanceof Error ? e.message : String(e)}`);
        material = compileMaterial({ nodes: {}, out: {} }, env);
      }
      entry.materials.push(material);
      if (floor !== undefined && graph && material.emissiveNode && !entry.glow) {
        const color = steadyEmission(graph, geometry);
        if (color) {
          entry.glow = caveGlow(this.glowTexture ??= glowMap(), color, entry.center, entry.radius, floor);
          this.group.add(entry.glow.group);
        }
      }
      let solid: MeshStandardNodeMaterial;
      try {
        solid = compileMaterial(graph ?? { nodes: {}, out: {} }, { ...env, solid: true });
      } catch {
        solid = compileMaterial({ nodes: {}, out: {} }, { ...env, solid: true });
      }
      entry.solid.push(solid);
      let mesh: Mesh;
      if (instances) {
        const im = new InstancedMesh(geometry, material, instances.length);
        instances.forEach((m, i) => im.setMatrixAt(i, m));
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        im.computeBoundingBox();
        mesh = im;
      } else {
        mesh = new Mesh(geometry, material);
      }
      mesh.name = `${d.id}:${slot}`;
      mesh.castShadow = !d.motion;
      mesh.receiveShadow = true;
      mesh.userData.holo = entry.uniforms;
      // Sway moves vertices a little past the mesh's own bounds.
      if (mesh.geometry.boundingSphere && !instances) mesh.frustumCulled = true;
      entry.group.add(mesh);
      entry.meshes.push(mesh);
    }
    entry.ready = true;
    this.shadowDirty = true;
  }

  private remove(entry: Entry): void {
    entry.dead = true;
    this.entries.delete(entry.data.id);
    entry.group.removeFromParent();
    entry.glow?.dispose();
    for (const m of entry.materials) releaseMaterial(m);
    for (const m of entry.solid) releaseMaterial(m);
    if (entry.ready) {
      if (entry.data.meshUrl) releaseGlb(entry.data.meshUrl);
      else entry.geometries?.forEach((g) => g.dispose());
    }
    for (const m of entry.meshes) if ((m as InstancedMesh).isInstancedMesh) (m as InstancedMesh).dispose();
    if (entry.plaque) disposeGroup(entry.plaque);
    this.shadowDirty = true;
  }

  /** Advance to world time `t` for this camera: fades, distance culling, site markers. */
  update(t: number, camera: Camera): void {
    this.time = t;
    let changing = this.shadowDirty;
    const reach = DISTANCE_PER_RADIUS[this.tier] ?? DISTANCE_PER_RADIUS.high!;
    const eye = camera.getWorldPosition(this.tmp);
    for (const e of this.entries.values()) {
      if (!e.ready) continue;
      if (e.data.motion) {
        const p = poseAt(e.data.motion, t);
        e.group.position.set(p.x, e.data.position[1], p.z);
        e.group.rotation.y = p.yaw + (e.data.rotationY ?? 0);
        e.group.updateMatrixWorld(true);
        e.localBox.getCenter(e.center).applyMatrix4(e.group.matrixWorld);
      }
      let fade = Math.min(1, Math.max(0, (t - e.landedAt) / FADE_SECONDS));
      if (fade < 1) changing = true;
      if (e.radius < ALWAYS_DRAWN_RADIUS) {
        const far = e.radius * reach;
        const dist = eye.distanceTo(e.center);
        fade *= Math.min(1, Math.max(0, (far - dist) / (far * 0.2)));
      }
      e.uniforms.fade = fade;
      e.group.visible = fade > 0;
      e.glow?.update(fade);
      const settled = fade >= 1;
      if (settled !== e.settled) {
        e.settled = settled;
        e.meshes.forEach((m, i) => (m.material = (settled ? e.solid : e.materials)[i]!));
        changing = true;
      }
    }
    for (const marker of this.sites.values()) marker.update(t);
    for (let i = this.landing.length - 1; i >= 0; i--) {
      const marker = this.landing[i]!;
      marker.update(t);
      changing = true;
      if (marker.finished) {
        marker.group.removeFromParent();
        marker.dispose();
        this.landing.splice(i, 1);
      }
    }
    if (changing && this.shadowLight) this.shadowLight.shadow.needsUpdate = true;
    this.shadowDirty = false;
  }

  /** Triangles and draws of the objects layer, for measuring. */
  stats(): { objects: number; draws: number; triangles: number } {
    let draws = 0;
    let triangles = 0;
    for (const e of this.entries.values()) {
      for (const m of e.meshes) {
        const count = (m as InstancedMesh).isInstancedMesh ? (m as InstancedMesh).count : 1;
        const tris = (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position!.count) / 3;
        draws++;
        triangles += tris * count;
      }
    }
    return { objects: this.entries.size, draws, triangles };
  }

  /** Bounds of one object in world space (for framing a camera), or null if not drawn yet. */
  flight(id: string, position?: {x:number;y:number;z:number}, heading=0) {
    const e=this.entries.get(id);
    if (!e?.ready) return;
    if (position) e.group.position.copy(position);
    else e.group.position.set(...e.data.position);
    e.group.rotation.y=heading;
    e.group.updateMatrixWorld(true);
    e.localBox.getCenter(e.center).applyMatrix4(e.group.matrixWorld);
    for (const m of e.meshes) {
      if (m.castShadow !== !position) this.shadowDirty = true;
      m.castShadow = !position;
    }
  }

  bounds(id: string): Box3 | null {
    const e = this.entries.get(id);
    if (!e?.ready) return null;
    e.group.updateMatrixWorld(true);
    return new Box3().setFromObject(e.group);
  }

  /** Only a front-face hit warrants the more expensive world occlusion check. */
  plaqueAt(raycaster: Raycaster) {
    let nearest: { id: string; text: string; distance: number } | null = null;
    for (const e of this.entries.values()) {
      if (!e.plaque || !e.data.plaque || !e.ready || !e.group.visible || e.uniforms.fade < 0.5) continue;
      const face = e.plaque.getObjectByName("PlaqueFace");
      if (!face) continue;
      face.updateWorldMatrix(true, false);
      const hit = raycaster.intersectObject(face, false)[0];
      if (hit && (!nearest || hit.distance < nearest.distance)) {
        nearest = { id: e.data.id, text: e.data.plaque.text, distance: hit.distance };
      }
    }
    return nearest;
  }

  /** The objects a click or plaque sightline could meet: drawn, and faded in at least halfway. */
  pickTargets(): PickTarget[] {
    const out: PickTarget[] = [];
    for (const e of this.entries.values()) {
      if (!e.ready || !e.group.visible || e.uniforms.fade < 0.5) continue;
      e.group.updateMatrixWorld(true);
      const meshes: PickMesh[] = [];
      e.group.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh || !m.geometry?.getAttribute("position")) return;
        const im = m as InstancedMesh;
        meshes.push(im.isInstancedMesh ? { geometry: m.geometry, matrixWorld: m.matrixWorld, instances: im.instanceMatrix.array, instanceCount: im.count } : { geometry: m.geometry, matrixWorld: m.matrixWorld });
      });
      const bounds = e.localBox.clone().applyMatrix4(e.group.matrixWorld);
      if (e.plaque) bounds.union(new Box3().setFromObject(e.plaque));
      out.push({ id: e.data.id, meshes, bounds });
    }
    return out;
  }

  /** An object's bounds in its own space and its place in the world, for drawing round it; null if not drawn. */
  frameOf(id: string): { box: Box3; matrixWorld: Matrix4 } | null {
    const e = this.entries.get(id);
    if (!e?.ready) return null;
    e.group.updateMatrixWorld(true);
    return { box: e.localBox.clone(), matrixWorld: e.group.matrixWorld.clone() };
  }

  dispose(): void {
    for (const e of [...this.entries.values()]) this.remove(e);
    this.glowTexture?.dispose();
    for (const m of [...this.sites.values(), ...this.landing]) {
      m.group.removeFromParent();
      m.dispose();
    }
    this.sites.clear();
    this.landing.length = 0;
    this.group.removeFromParent();
  }
}

function maxScale(o: Object3D): number {
  const s = o.getWorldScale(new Vector3());
  return Math.max(s.x, s.y, s.z);
}

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}

/**
 * The same instance matrices, number for number. Each list of objects from the
 * server arrives with freshly made arrays, so comparing the arrays themselves
 * would take a tree with instanced leaves down and fade it in again every
 * time anything else in the world changed.
 */
function sameNumbers(a: Float32Array | undefined, b: Float32Array | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameDrawable(a: Drawable, b: Drawable): boolean {
  if (a === b) return true;
  return (
    a.meshUrl === b.meshUrl &&
    a.mesh === b.mesh &&
    sameNumbers(a.instances, b.instances) &&
    JSON.stringify([a.slots, a.position, a.rotationY, a.quaternion, a.scale, a.plaque, a.motion]) ===
      JSON.stringify([b.slots, b.position, b.rotationY, b.quaternion, b.scale, b.plaque, b.motion])
  );
}

