import { PerspectiveCamera } from "three";
import type { WebGPURenderer } from "three/webgpu";
import type { WorldObject } from "@/net";
import type { InspectView } from "@/world/inspect";
import type { PeopleHookup } from "@/world/people/hookup";
import type { ViewRig } from "@/world/view/thirdPerson";
import type { Walker } from "@/world/walker";
import type { World } from "@/world/World";

export type Booth = Pick<WorldObject, "id" | "name" | "position" | "sand" | "visibility" | "handle" | "owner">;
type Point = Booth["position"];

export interface PortraitContext {
  world: World;
  renderer: WebGPURenderer;
  walker: Walker;
  rig: ViewRig;
  people: PeopleHookup;
  inspect: InspectView;
  worldTime: () => number;
  dayLengthSeconds: number;
  available: () => boolean;
}

export type PortraitCapture = (row: Booth) => Promise<Blob>;

/** No portrait capability exists until a natural-law act supplies the capture implementation. */
export const createPortraitCapture: (context: PortraitContext) => PortraitCapture | undefined = () => undefined;

export function boothTitle(row: Booth) {
  return !row.handle && row.owner?.kind === "citizen" && !row.sand && row.visibility === "public" && row.name?.startsWith("Photo booth: ")
    ? row.name.slice(13).trim() : "";
}

export function framePortrait(base: Point, feet: Point, stature: number, aspect: number) {
  const dx = feet.x - base.x, dz = feet.z - base.z;
  const range = Math.hypot(dx, dz, feet.y - base.y);
  const distance = Math.hypot(dx, dz);
  if (!(range >= 2 && range <= 8 && distance >= 1.5 && aspect > 0)) {
    throw new Error("Stand 2–8 metres away on level ground and try again.");
  }
  // Start just in front of the housing. Leave space for hats and narrow screens.
  const height = stature * Math.max(1.45, 0.9 / aspect);
  const fov = 360 / Math.PI * Math.atan(height / (2 * (distance - 0.6)));
  const camera = new PerspectiveCamera(fov, aspect, 0.1, 30000);
  camera.userData.privatePortrait = true;
  camera.position.set(base.x + 0.6 * dx / distance, base.y + 1.25, base.z + 0.6 * dz / distance);
  camera.lookAt(feet.x, feet.y + stature * 0.53, feet.z);
  camera.updateMatrixWorld();
  return { camera, heading: Math.atan2(dx, dz) };
}

// Copy synchronously before the GPU canvas is presented. No DOM or page capture.
export function postcard(source: HTMLCanvasElement, title: string, phase: number) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 2048 / Math.max(source.width, source.height));
  const w = canvas.width = Math.round(source.width * scale);
  const h = Math.round(source.height * scale);
  const font = Math.max(14, Math.round(w / 34));
  canvas.height = h + font * 3;
  const ctx = canvas.getContext("2d");
  if (!ctx || !w || !h) throw new Error("Picture unavailable.");
  ctx.drawImage(source, 0, 0, w, h);
  ctx.fillStyle = "#fff8e9";
  ctx.fillRect(0, h, w, font * 3);
  ctx.fillStyle = "#193c43";
  ctx.font = "bold " + font + "px Georgia";
  ctx.fillText(title, font, h + 1.85 * font, w * 0.54);
  ctx.textAlign = "right";
  ctx.font = "bold " + font * 0.67 + "px monospace";
  const minutes = Math.floor(phase * 1440);
  const pad = (n: number) => String(n).padStart(2, "0");
  ctx.fillText("HOLO  /  " + pad(Math.floor(minutes / 60)) + ":" + pad(minutes % 60), w - font, h + font * 1.78, w * 0.32);
  return canvas;
}
