/**
 * The agent key the "Build something" panel puts in the line a citizen copies
 * to their agent. Holo makes it the first time the panel opens and keeps it in
 * this browser's localStorage under the citizen's id, so the panel shows the
 * same key next time. This browser already holds the citizen's session, which
 * can do more than any agent key, so keeping the key here adds no exposure.
 * Signing out clears it.
 */
import { ConvexError } from "convex/values";

import { api } from "../../convex/_generated/api";
import { LAW } from "../../convex/law";
import { connect } from "./connection";

const PREFIX = "holo.myAgentKey.";
/** The name the key carries in the account page and in the record of what it builds. */
export const MY_KEY_NAME = "my agent";

export interface MyKey {
  id: string;
  key: string;
}

export type MyKeyResult = { ok: true; key: string } | { ok: false; full: true } | { ok: false; full: false; message: string };

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function load(citizenId: string): MyKey | null {
  try {
    const raw = storage()?.getItem(PREFIX + citizenId);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<MyKey>;
    return typeof v.id === "string" && typeof v.key === "string" ? { id: v.id, key: v.key } : null;
  } catch {
    return null;
  }
}

function save(citizenId: string, k: MyKey): void {
  try {
    storage()?.setItem(PREFIX + citizenId, JSON.stringify(k));
  } catch {
    // Storage full or blocked: the key still works for this panel.
  }
}

function drop(citizenId: string): void {
  try {
    storage()?.removeItem(PREFIX + citizenId);
  } catch {
    // Nothing to do.
  }
}

/** Forget every citizen's stored key in this browser. Called on sign-out. */
export function forgetMyKeys(): void {
  const s = storage();
  if (!s) return;
  try {
    const names: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const name = s.key(i);
      if (name?.startsWith(PREFIX)) names.push(name);
    }
    for (const name of names) s.removeItem(name);
  } catch {
    // Nothing to do.
  }
}

function codeOf(e: unknown): string | null {
  const data = e instanceof ConvexError ? (e.data as { code?: unknown }) : (e as { data?: { code?: unknown } } | null)?.data;
  return typeof data?.code === "string" ? data.code : null;
}

function messageOf(e: unknown): string {
  const data = (e as { data?: { message?: unknown } } | null)?.data;
  return typeof data?.message === "string" ? data.message : "Something went wrong. Try again in a moment.";
}

async function findOrMake(citizenId: string): Promise<MyKeyResult> {
  const conn = connect();
  if (!conn) return { ok: false, full: false, message: "This copy of Holo isn't connected to a server." };
  try {
    await conn.ready;
    const keys = await conn.client.query(api.agents.list, {});
    const live = keys.filter((k) => k.revokedAt === null);
    const held = load(citizenId);
    if (held && live.some((k) => k.id === held.id)) return { ok: true, key: held.key };
    if (held) drop(citizenId);
    if (live.length >= LAW.natural.building.maxAgentKeysPerCitizen) return { ok: false, full: true };
    const made = await conn.client.mutation(api.agents.mint, { name: MY_KEY_NAME });
    save(citizenId, { id: made.id, key: made.key });
    return { ok: true, key: made.key };
  } catch (e) {
    if (codeOf(e) === "TOO_MANY_KEYS") return { ok: false, full: true };
    return { ok: false, full: false, message: messageOf(e) };
  }
}

// One lookup per citizen at a time, so a panel opened twice in quick
// succession (or React's development double effects) never makes two keys.
const pending = new Map<string, Promise<MyKeyResult>>();

/**
 * The citizen's key for the panel: the one this browser holds if it is still
 * live, otherwise a new one named "my agent". Never makes a key past the law's
 * limit; says so instead.
 */
export function myAgentKey(citizenId: string): Promise<MyKeyResult> {
  const running = pending.get(citizenId);
  if (running) return running;
  const p = findOrMake(citizenId).finally(() => pending.delete(citizenId));
  pending.set(citizenId, p);
  return p;
}

/** Whether this browser holds a key for the citizen (so the panel can say "Getting" rather than "Making"). */
export function holdsMyKey(citizenId: string): boolean {
  return load(citizenId) !== null;
}
