/**
 * A visitor's key for this page. "Build something" asks for one when a visitor
 * opens it, through the same door an agent uses (POST /api/v1/visitor, with
 * the law's lifetime and its keys-a-minute limit), and puts it in the line the
 * visitor copies. The page keeps it in memory only, never in storage, and
 * reuses it until it runs out. While it lasts the page tells that key's agent
 * where the visitor stands (src/world/people/visitorReport.ts).
 */

export interface PageVisitorKey {
  key: string;
  expiresAt: number;
}

export type PageVisitorKeyResult = ({ ok: true } & PageVisitorKey) | { ok: false; message: string };

/** A key this close to running out is not handed out again; a fresh one is made instead. */
const MARGIN_MS = 60_000;

let held: PageVisitorKey | null = null;
let asking: Promise<PageVisitorKeyResult> | null = null;

/** The page's key while it lasts, or null. */
export function heldVisitorKey(now = Date.now()): PageVisitorKey | null {
  return held !== null && held.expiresAt > now ? held : null;
}

/** Forget the page's key (tests, and signing in). */
export function forgetPageVisitorKey(): void {
  held = null;
  asking = null;
}

/** The page's key, made the first time and reused while it lasts. Several callers at once share one request. */
export function pageVisitorKey(): Promise<PageVisitorKeyResult> {
  const now = Date.now();
  if (held !== null && held.expiresAt - MARGIN_MS > now) return Promise.resolve({ ok: true, ...held });
  if (asking) return asking;
  asking = (async (): Promise<PageVisitorKeyResult> => {
    try {
      const res = await fetch("/api/v1/visitor", { method: "POST" });
      const body = (await res.json()) as { key?: unknown; expiresAt?: unknown; error?: { message?: string } };
      if (res.ok && typeof body.key === "string" && typeof body.expiresAt === "number") {
        held = { key: body.key, expiresAt: body.expiresAt };
        return { ok: true, ...held };
      }
      return { ok: false, message: body.error?.message ?? "Holo could not make a key just now. Try again in a minute." };
    } catch {
      return { ok: false, message: "Holo could not make a key just now. Try again in a minute." };
    } finally {
      asking = null;
    }
  })();
  return asking;
}

/** Tell the key's agent where the visitor stands. A refusal rejects. */
export async function reportVisitorWhere(key: string, position: { x: number; y: number; z: number }, heading: number): Promise<void> {
  const res = await fetch("/api/v1/visitor/where", {
    method: "PUT",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ position: [position.x, position.y, position.z], heading }),
  });
  if (!res.ok) throw new Error(`visitor reading refused: ${res.status}`);
}

/** The page is leaving: forget where the visitor stood. `keepalive` lets it finish as the tab closes. */
export async function leaveVisitorWhere(key: string): Promise<void> {
  await fetch("/api/v1/visitor/where", { method: "DELETE", headers: { authorization: `Bearer ${key}` }, keepalive: true });
}
