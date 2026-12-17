import { getFunctionName } from "convex/server";
import { beforeEach, expect, test, vi } from "vitest";

import { sendPosition } from "@/net/presence";
import type { WorldObject } from "@/net/world";
import { pilot } from "@/world/gameplay";

const { connect, mutation } = vi.hoisted(() => ({ connect: vi.fn(), mutation: vi.fn() }));
vi.mock("@/net/connection", () => ({ connect }));

const id = "craft" as WorldObject["id"];
const stick = { forward: 1, right: 0, lift: 0, turn: -1 };
const position = { x: 1, y: 2, z: 3 };

beforeEach(() => {
  mutation.mockReset();
  connect.mockReturnValue({ client: { mutation } });
});

test("walking is optional offline but piloting reports the missing server", async () => {
  connect.mockReturnValue(null);
  await expect(sendPosition(position, 0)).resolves.toBeUndefined();
  await expect(pilot(id, "board", stick)).rejects.toThrow("Offline");
});

test("walking and flight send distinct inputs to the same movement endpoint", async () => {
  const pose = { at: 3, position, heading: 1 };
  mutation.mockResolvedValueOnce({ at: 1 }).mockResolvedValueOnce({ at: 2 }).mockResolvedValueOnce(pose);
  await sendPosition(position, 0, "");
  await sendPosition(position, 1, "platform");
  await expect(pilot(id, "fly", stick)).resolves.toEqual(pose);
  expect(mutation.mock.calls.map(([fn, args]) => [getFunctionName(fn), args])).toEqual([
    ["presence:move", { reality: "main", position, heading: 0 }],
    ["presence:move", { reality: "main", position, heading: 1, support: "platform" }],
    ["presence:move", { reality: "main", flight: { id, command: "fly", stick } }],
  ]);
});

test("flight requires a pose and propagates server refusals", async () => {
  mutation.mockResolvedValueOnce({ at: 1 }).mockRejectedValueOnce(new Error("refused"));
  await expect(pilot(id, "land", stick)).rejects.toThrow("Flight unavailable");
  await expect(pilot(id, "exit", stick)).rejects.toThrow("refused");
});
