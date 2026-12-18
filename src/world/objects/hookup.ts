/**
 * Connects the objects layer to a running world: picks the object source,
 * feeds the layer from it, and (on /preview) frames one draft for a camera
 * taken from the query string and reports when it has drawn.
 *
 * Query parameters:
 *   ?fixture=palm,site,bigtree,plaque   draw fixtures instead of the server's objects
 *   ?draft=<id>&view=front|side|iso|eye|canopy   preview mode (with the /preview route)
 *   ?draft=inject&view=...   preview mode with no sign-in: a script hands the
 *                             draft in through window.__holoPreview.show(draft)
 */
import { Box3, InstancedMesh, Matrix4, MeshBasicMaterial, RingGeometry, Vector3, type PerspectiveCamera } from "three";
import { atCell, caveBounds } from "@/hooks/caves";

import type { World } from "@/world/World";
import { ObjectsLayer } from "./ObjectsLayer";
import { draftDrawables, liveSource } from "./live";
import type { Draft } from "@/net";
import type { Drawable, Site } from "./types";
import { emptySource, fixtureSource, type ObjectSource, type Unsubscribe } from "./source";

export type PreviewView = "front" | "side" | "iso" | "eye" | "canopy";

export interface HoloPreview {
  /** Resolves after the draft has drawn at least two frames. */
  ready: Promise<{ draft: string; view: PreviewView; bounds: [number, number, number, number, number, number] }>;
  /**
   * With ?draft=inject only: draw this draft (the JSON that GET /api/v1/drafts/:id
   * returns) at its place in the world. Resolves, like `ready`, after it has drawn.
   */
  show?: (draft: Draft) => Promise<Awaited<HoloPreview["ready"]>>;
}

declare global {
  interface Window {
    __holoPreview?: HoloPreview;
  }
}

export interface ObjectsHookup {
  layer: ObjectsLayer;
  /** True on the preview route: the camera belongs to the preview, not the walker. */
  preview: boolean;
  dispose(): void;
}

const EYE = 1.65;

/** Place `camera` to look at `box` from the named view. Ground keeps the eye above the terrain. */
export function frameView(
  camera: PerspectiveCamera,
  box: Box3,
  view: PreviewView,
  ground: (x: number, z: number) => number,
): void {
  const c = box.getCenter(new Vector3());
  const size = box.getSize(new Vector3());
  const span = Math.max(size.x, size.y, size.z, 0.5);
  const fov = (camera.fov * Math.PI) / 180;
  const fit = (span * 0.62) / Math.tan(fov / 2) + span * 0.5;
  const eye = new Vector3();
  const target = c.clone();
  switch (view) {
    case "front":
      eye.set(c.x, c.y, c.z + fit);
      break;
    case "side":
      eye.set(c.x + fit, c.y, c.z);
      break;
    case "iso":
      eye.copy(c).add(new Vector3(0.62, 0.48, 0.62).normalize().multiplyScalar(fit));
      break;
    case "eye": {
      const d = Math.max(4, size.x * 0.5 + 6, size.y * 0.9);
      eye.set(c.x, 0, c.z + d);
      eye.y = ground(eye.x, eye.z) + EYE;
      target.y = Math.max(eye.y, box.min.y + size.y * 0.45);
      break;
    }
    case "canopy": {
      const r = Math.max(1.2, Math.min(size.x, size.z) * 0.18);
      eye.set(c.x + r, 0, c.z + r * 0.6);
      eye.y = ground(eye.x, eye.z) + EYE;
      target.set(c.x - r * 0.3, box.max.y, c.z - r * 0.2);
      break;
    }
  }
  eye.y = Math.max(eye.y, ground(eye.x, eye.z) + 0.6, 0.6);
  camera.position.copy(eye);
  camera.up.set(0, 1, 0);
  camera.lookAt(target);
  camera.updateMatrixWorld();
}

function isView(v: string | null): v is PreviewView {
  return v === "front" || v === "side" || v === "iso" || v === "eye" || v === "canopy";
}

export function attachObjects(opts: {
  world: World;
  camera: PerspectiveCamera;
  params: URLSearchParams;
  /** World time now, seconds. */
  now: number;
  /** The live source, when the app has one; fixtures win when ?fixture= is given. */
  source?: ObjectSource;
  /** True on the /preview route. */
  preview?: boolean;
}): ObjectsHookup {
  const { world, camera, params } = opts;
  const ground = (x: number, z: number) => world.groundHeight(x, z);
  const layer = new ObjectsLayer(ground, {
    shadowLight: world.sky.sunLight, tier: world.qualityName,
    caveFloor: ({ x, y, z }) => {
      const tile = world.passages.get(atCell(x, z));
      return tile && y < ground(x, z) ? tile.floor[0] : undefined;
    },
  });
  world.scene.add(layer.group);
  const hook = (cam: PerspectiveCamera) => {
    layer.setTier(world.qualityName);
    layer.update(world.currentTime, cam);
  };
  world.beforeRender.push(hook);

  // Bench only: let a script show and hide the layer to measure its cost.
  if (params.get("bench") === "1") (window as unknown as { __holoObjects?: ObjectsLayer }).__holoObjects = layer;

  const fixtures = (params.get("fixture") ?? "").split(",").filter(Boolean);
  // Fixtures win when asked for; the bench draws an empty world so its numbers stay comparable (?live=1 adds what is built).
  const fallback = params.get("bench") === "1" && params.get("live") !== "1" ? emptySource : liveSource;
  const source = fixtures.length ? fixtureSource({ names: fixtures, ground, now: opts.now }) : (opts.source ?? fallback);
  const subs: Unsubscribe[] = [];
  let pads: Drawable[] = [], sites: Site[] | undefined;
  let rings: InstancedMesh<RingGeometry, MeshBasicMaterial> | undefined;
  function clearRings() {
    if (!rings) return;
    world.scene.remove(rings);
    rings.geometry.dispose();
    rings.material.dispose();
    rings.dispose();
    rings = undefined;
  }
  function link() {
    clearRings();
    if (!sites) return;
    world.surfaces.link(pads, sites);
    const links = world.surfaces.links;
    if (!links.size) return;
    rings = new InstancedMesh(new RingGeometry(0.74, 0.8, 48).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({ color: 0x52fff3, toneMapped: false }), links.size);
    let i = 0;
    for (const { center: p } of links.values())
      rings.setMatrixAt(i++, new Matrix4().makeTranslation(p.x, p.y + 0.012, p.z));
    world.scene.add(rings);
  }
  const show = (list: Drawable[]) => {
    pads = list.filter(d => d.portal);
    link();
    world.surfaces.set(list);
    world.setCaves(list.flatMap(d => d.cave ? [d.cave] : []));
    layer.setObjects(list.filter(d => !d.cave));
  };

  const draftId = params.get("draft");
  const preview = !!opts.preview && !!draftId;
  if (preview && draftId) {
    const viewParam = params.get("view");
    const view: PreviewView = isView(viewParam) ? viewParam : "iso";
    let resolve!: (v: Awaited<HoloPreview["ready"]>) => void;
    const ready = new Promise<Awaited<HoloPreview["ready"]>>((r) => (resolve = r));
    const api: HoloPreview = { ready };
    window.__holoPreview = api;
    // Draw one draft's objects, frame the camera on them, and resolve after two drawn frames.
    const draw = (id: string, draft: Drawable[] | null) => {
      // A draft is shown as already landed: no fade.
      show((draft ?? []).map((d) => ({ ...d, landedAt: -Infinity })));
      if (!draft || draft.length === 0) return;
      void layer.whenLoaded().then(async () => {
        const box = new Box3();
        for (const d of draft) {
          if (d.cave) {
            const { min, max } = caveBounds(d.cave);
            box.expandByPoint(new Vector3(...min)).expandByPoint(new Vector3(...max));
            continue;
          }
          const one = layer.bounds(d.id);
          if (one) box.union(one);
        }
        if (box.isEmpty()) return;
        frameView(camera, box, view, ground);
        // Two drawn frames after the camera is placed.
        for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
        const b = box;
        resolve({ draft: id, view, bounds: [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z] });
      });
    };
    if (draftId === "inject") {
      api.show = (draft: Draft) => {
        draw(draft.id, draftDrawables(draft));
        return ready;
      };
    } else {
      subs.push(source.watchDraft(draftId, (draft) => draw(draftId, draft)));
    }
  } else {
    subs.push(source.watchObjects(show));
    subs.push(source.watchSites((list) => {
      sites = list;
      link();
      layer.setSites(list);
    }));
  }

  return {
    layer,
    preview,
    dispose: () => {
      subs.forEach((u) => u());
      clearRings();
      const i = world.beforeRender.indexOf(hook);
      if (i >= 0) world.beforeRender.splice(i, 1);
      layer.dispose();
      if (preview) delete window.__holoPreview;
    },
  };
}
