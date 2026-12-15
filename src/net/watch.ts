/**
 * The watch link an agent hands its person: holo.build/token/<code>
 * (convex/watch.ts). The page reads the code from its address once, takes it
 * out of the address bar, and asks what the code shows through
 * POST /api/v1/watch, with the code in the body. It keeps the code in memory
 * only and sends it nowhere else.
 */
import type { WatchAnswer } from "../../convex/watch";

export type { WatchAnswer };

/** How often the page asks again while the agent has not landed its build. */
export const WATCH_POLL_MS = 20_000;
/** The page stops asking after this long. */
export const WATCH_POLL_FOR_MS = 30 * 60_000;

/** The code in a /token/<code> address, or null. */
export function watchCodeFrom(pathname: string): string | null {
  const m = /^\/token\/([^/?#]+)\/?$/.exec(pathname);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
}

/** What the code shows, or null when the world could not answer just now. */
export async function lookUpWatch(code: string): Promise<WatchAnswer | null> {
  try {
    const res = await fetch("/api/v1/watch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: unknown };
    return typeof body.status === "string" ? (body as WatchAnswer) : null;
  } catch {
    return null;
  }
}
