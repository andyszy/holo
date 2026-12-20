/**
 * The world's half of the inspector: find the object under a point on the
 * screen, mark it while its card is open, and read visible plaque faces.
 */
import { Raycaster, Vector2, type Object3D, type PerspectiveCamera } from "three";

import type { ObjectsLayer } from "./objects/ObjectsLayer";
import { Highlight } from "./objects/highlight";
import { groundBlocks, pickNearest, visibleInscription } from "./pick";

/** Nothing farther than this is picked, metres. */
const FAR = 1500;

export interface InspectPick {
  inscription?: string;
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
}): InspectView & { readPlaque(): void; dispose(): void } {
  const { canvas, camera, layer } = opts;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const highlight = new Highlight(opts.scene);
  const caption = document.createElement("div");
  caption.style.cssText = `position:fixed;left:50%;top:max(12%,env(safe-area-inset-top));
    transform:translateX(-50%);z-index:16;pointer-events:none;box-sizing:border-box;
    width:max-content;max-width:min(32rem,92vw);padding:10px 16px;border-radius:12px;
    background:#24190ff5;color:#ffedc5;border:1px solid #ba925a;text-align:center;
    font-size:clamp(16px,2vw,21px);font-weight:650;line-height:1.35;
    white-space:pre-wrap;overflow-wrap:anywhere;text-wrap:balance`;
  caption.hidden = true;
  canvas.parentElement?.append(caption);
  let center = matchMedia("(pointer: coarse)").matches;
  let pointer: { x: number; y: number } | null = null;
  let inspecting = false;
  const aim = (event: PointerEvent) => {
    center = event.pointerType !== "mouse";
    pointer = center ? null : { x: event.clientX, y: event.clientY };
  };
  const clear = () => {
    pointer = null;
    caption.hidden = true;
  };
  canvas.addEventListener("pointerdown", aim);
  canvas.addEventListener("pointermove", aim);
  canvas.addEventListener("pointerleave", clear);
  canvas.addEventListener("pointercancel", clear);
  window.addEventListener("blur", clear);

  function point(x: number, y: number, rect: DOMRect) {
    ndc.set(((x - rect.left) / Math.max(rect.width, 1)) * 2 - 1, 1 - ((y - rect.top) / Math.max(rect.height, 1)) * 2);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(ndc, camera);
  }

  function inscription() {
    if (inspecting || (!center && !pointer) || document.hidden) return null;
    const rect = canvas.getBoundingClientRect();
    const x = pointer?.x ?? rect.left + rect.width / 2;
    const y = pointer?.y ?? rect.top + rect.height / 2;
    point(x, y, rect);
    const face = layer.plaqueAt(raycaster);
    if (!face || face.distance > FAR || face.distance < camera.near || document.elementFromPoint(x, y) !== canvas ||
        groundBlocks(raycaster.ray, face.distance, opts.ground)) return null;
    return visibleInscription(face, pickNearest(raycaster.ray, layer.pickTargets(), { far: face.distance + 0.001 }));
  }

  return {
    readPlaque() {
      const text = inscription();
      if (text && caption.textContent !== text) caption.textContent = text;
      if (caption.hidden !== !text) caption.hidden = !text;
    },
    pick(clientX, clientY) {
      const t0 = performance.now();
      point(clientX, clientY, canvas.getBoundingClientRect());
      const result = pickNearest(raycaster.ray, layer.pickTargets(), { far: FAR });
      let id = result.hit?.id ?? null;
      const distance = result.hit?.distance ?? Infinity;
      if (id !== null && groundBlocks(raycaster.ray, distance, opts.ground)) id = null;
      const inscription = id && distance >= camera.near ? visibleInscription(layer.plaqueAt(raycaster), result) : undefined;
      return { id, inscription, distance, ms: performance.now() - t0, triangles: result.triangles };
    },
    highlight(id) {
      inspecting = id !== null;
      const frame = id === null ? null : layer.frameOf(id);
      if (frame) highlight.show(frame.box, frame.matrixWorld);
      else highlight.hide();
    },
    eye: () => ({ x: camera.position.x, y: camera.position.y, z: camera.position.z }),
    dispose() {
      canvas.removeEventListener("pointerdown", aim);
      canvas.removeEventListener("pointermove", aim);
      canvas.removeEventListener("pointerleave", clear);
      canvas.removeEventListener("pointercancel", clear);
      window.removeEventListener("blur", clear);
      caption.remove();
      highlight.dispose();
    },
  };
}
