/**
 * The world's half of the inspector: find the object under a point on the
 * screen, and mark it while its card is open. Both run once per call, from a
 * click or a tap, never from the render loop.
 */
import { Raycaster, Vector2, type Object3D, type PerspectiveCamera } from "three";

import type { ObjectsLayer } from "./objects/ObjectsLayer";
import { Highlight } from "./objects/highlight";
import { groundBlocks, pickNearest } from "./pick";

/** Nothing farther than this is picked, metres. */
const FAR = 1500;

export interface InspectPick {
  /** The object's id (as the world's objects carry it), or null for ground, water, sky or nothing drawn. */
  id: string | null;
  /** How far away it is, metres. */
  distance: number;
  /** What the pick cost: milliseconds, and triangles tested. */
  ms: number;
  triangles: number;
}

export interface InspectView {
  /** What is under the point (clientX, clientY), in CSS pixels. */
  pick(clientX: number, clientY: number): InspectPick;
  /** Mark one object, or none. */
  highlight(id: string | null): void;
  /** Where the eye is now, metres. */
  eye(): { x: number; y: number; z: number };
}

export function attachInspect(opts: {
  canvas: HTMLElement;
  camera: PerspectiveCamera;
  layer: ObjectsLayer;
  scene: Object3D;
  ground: (x: number, z: number) => number;
}): InspectView & { dispose(): void } {
  const { canvas, camera, layer } = opts;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const highlight = new Highlight(opts.scene);

  return {
    pick(clientX, clientY) {
      const t0 = performance.now();
      const rect = canvas.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1, -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1);
      camera.updateMatrixWorld();
      raycaster.setFromCamera(ndc, camera);
      const result = pickNearest(raycaster.ray, layer.pickTargets(), { far: FAR });
      let id = result.hit?.id ?? null;
      const distance = result.hit?.distance ?? Infinity;
      if (id !== null && groundBlocks(raycaster.ray, distance, opts.ground)) id = null;
      return { id, distance, ms: performance.now() - t0, triangles: result.triangles };
    },
    highlight(id) {
      const frame = id === null ? null : layer.frameOf(id);
      if (frame) highlight.show(frame.box, frame.matrixWorld);
      else highlight.hide();
    },
    eye: () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z }),
    dispose: () => highlight.dispose(),
  };
}
