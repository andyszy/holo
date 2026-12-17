import type { WebGPURenderer } from "three/webgpu";
import type { WorldObject } from "@/net";
import type { InspectView } from "@/world/inspect";
import type { PeopleHookup } from "@/world/people/hookup";
import type { ViewRig } from "@/world/view/thirdPerson";
import type { Walker } from "@/world/walker";
import type { World } from "@/world/World";

export type Booth = Pick<WorldObject, "id" | "name" | "position" | "sand" | "visibility" | "handle" | "owner">;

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
