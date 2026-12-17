import { PerspectiveCamera, RenderTarget, SRGBColorSpace } from "three";
import type { WebGPURenderer } from "three/webgpu";
import type { WorldObject } from "@/net";
import { dayPhase } from "@/world/clock";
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

export function portraitRange(base: Point, feet: Point): boolean {
  const distance = Math.hypot(feet.x - base.x, feet.z - base.z);
  const range = Math.hypot(distance, feet.y - base.y);
  return range >= 2 && range <= 8 && distance >= 1.5;
}

export function boothTitle(row: Booth) {
  return !row.handle && row.owner?.kind === "citizen" && !row.sand && row.visibility === "public" && row.name?.startsWith("Photo booth: ")
    ? row.name.slice(13).trim() : "";
}

export function framePortrait(base: Point, feet: Point, stature: number, aspect: number) {
  const dx = feet.x - base.x, dz = feet.z - base.z;
  const distance = Math.hypot(dx, dz);
  if (!portraitRange(base, feet) || !Number.isFinite(aspect) || aspect <= 0) {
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

export function createPortraitCapture({ world, renderer, walker, rig, people, inspect, worldTime, dayLengthSeconds, available }: PortraitContext): PortraitCapture {
  let busy = false;
  return async (row) => {
    const title = boothTitle(row);
    if (!title || !available() || document.hidden || busy) throw new Error("Booth unavailable.");
    const feet = walker.feet;
    const width = 960;
    const height = 640;
    const frame = framePortrait(row.position, feet, people.figure.stature, width / height);
    const glass = world.glass.isEnabled;
    const body = { name: rig.own.name, x: feet.x, y: feet.y, z: feet.z, heading: frame.heading, visible: 1 };
    const target = new RenderTarget(width, height);
    target.texture.colorSpace = SRGBColorSpace;
    const previousTarget = renderer.getRenderTarget();
    busy = true;
    try {
      inspect.highlight(null);
      let pixels: ReturnType<typeof renderer.readRenderTargetPixelsAsync>;
      try {
        world.glass.setEnabled(false);
        pixels = people.portrait(body, () => {
          renderer.setRenderTarget(target);
          world.render(frame.camera);
          return renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
        });
      } finally {
        renderer.setRenderTarget(previousTarget);
        world.glass.setEnabled(glass);
        inspect.highlight(row.id);
      }
      const raw = await pixels;
      if (!(raw instanceof Uint8Array)) throw new Error("Portrait readback did not return 8-bit pixels.");
      return await postcard(raw, width, height, title, dayPhase(worldTime(), dayLengthSeconds), new Date());
    } finally {
      busy = false;
      target.dispose();
    }
  };
}

/** Assemble only pixels read from the isolated world render target, never the displayed canvas. */
export function postcard(pixels: Uint8Array, width: number, height: number, title: string, phase: number, date: Date): Promise<Blob> {
  if (pixels.length !== width * height * 4 || width <= 0 || height <= 0) throw new Error("Picture unavailable.");
  const canvas = document.createElement("canvas");
  const w = canvas.width = width;
  const h = height;
  const font = Math.max(14, Math.round(w / 34));
  canvas.height = h + font * 3;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Picture unavailable.");
  const image = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) image.data.set(pixels.subarray((h - y - 1) * w * 4, (h - y) * w * 4), y * w * 4);
  ctx.putImageData(image, 0, 0);
  ctx.fillStyle = "#fff8e9";
  ctx.fillRect(0, h, w, font * 3);
  ctx.fillStyle = "#193c43";
  ctx.font = "bold " + font + "px Georgia";
  ctx.fillText(title, font, h + 1.85 * font, w * 0.54);
  ctx.textAlign = "right";
  ctx.font = "bold " + font * 0.67 + "px monospace";
  const minutes = Math.floor(phase * 1440);
  const pad = (n: number) => String(n).padStart(2, "0");
  ctx.fillText(date.toISOString().slice(0, 10) + " UTC  /  HOLO " + pad(Math.floor(minutes / 60)) + ":" + pad(minutes % 60), w - font, h + font * 1.78, w * 0.43);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not encode the portrait as PNG.")), "image/png"),
  );
}
