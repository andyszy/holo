import { ConvexHttpClient } from "convex/browser";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return new Response(null, { status: 403 });
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!payload || typeof payload !== "object" || !("row" in payload) ||
      typeof payload.row !== "string" || payload.row.length > 64 || payload.row.length === 0) {
    return new Response(null, { status: 400 });
  }
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) return new Response(null, { status: 503 });
  await new ConvexHttpClient(url, { logger: false }).mutation(api.visitors.leave, {
    row: payload.row as Id<"visitorsHere">,
  });
  return new Response(null, { status: 204 });
}
