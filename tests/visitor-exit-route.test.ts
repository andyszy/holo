// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";

const mutation = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("convex/browser", () => ({ ConvexHttpClient: class { mutation = mutation; } }));

import { POST } from "@/app/api/visitor-leave/route";

const origin = "http://localhost:4321";
const request = (body: string, from = origin) => new Request(`${origin}/api/visitor-leave`, {
  method: "POST",
  headers: { origin: from, "content-type": "text/plain" },
  body,
});

afterEach(() => {
  vi.unstubAllEnvs();
  mutation.mockClear();
});

test("the same-origin exit beacon forwards only a visit row", async () => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "http://127.0.0.1:3210");
  expect((await POST(request(JSON.stringify({ row: "visit-row" })))).status).toBe(204);
  expect(mutation).toHaveBeenCalledWith(expect.anything(), { row: "visit-row" });
});

test("malformed and cross-origin beacons cannot trigger a leave", async () => {
  expect((await POST(request("not json"))).status).toBe(400);
  expect((await POST(request(JSON.stringify({ row: "" })))).status).toBe(400);
  expect((await POST(request(JSON.stringify({ row: 1 })))).status).toBe(400);
  expect((await POST(request(JSON.stringify({ row: "x".repeat(65) })))).status).toBe(400);
  expect((await POST(request(JSON.stringify({ row: "visit-row" }), "https://another.site"))).status).toBe(403);
  expect(mutation).not.toHaveBeenCalled();
});

test("the endpoint reports an unavailable backend rather than claiming success", async () => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "");
  expect((await POST(request(JSON.stringify({ row: "visit-row" })))).status).toBe(503);
  expect(mutation).not.toHaveBeenCalled();
});
