import type { Point, Stick } from "@/hooks/flight";
import { movePresence, type WorldObject } from "@/net/world";
import type { Id } from "../../convex/_generated/dataModel";

export async function sendPosition(position: Point, heading: number, support?: string, sample?: number): Promise<void> {
  await movePresence({ position, heading, ...(support ? { support, sample } : {}) });
}

export async function pilot(id: WorldObject["id"], command: "board" | "fly" | "land" | "exit", stick: Stick) {
  const request = movePresence({ flight: { id: id as Id<"objects">, command, stick } });
  if (!request) throw new Error("Offline");
  const result = await request;
  if (!("position" in result)) throw new Error("Flight unavailable");
  return result;
}
