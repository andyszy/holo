/**
 * The world's clock on the client. The server keeps the one clock; this
 * estimates the offset between the server and this browser (the sample with
 * the shortest round trip wins) and resyncs now and then. `worldTime()` is
 * cheap enough to call every frame and makes no network request.
 *
 * World time is in seconds: server time / 1000. The day's phase is
 * (worldTime / day_length_seconds) mod 1, as src/world/clock.ts computes it.
 */
import { api } from "../../convex/_generated/api";
import { connect } from "./connection";

const SAMPLES = 5;
const RESYNC_MS = 60_000;

let offsetMs = 0;
let bestRttMs = Infinity;
let synced = false;
let timer: ReturnType<typeof setInterval> | null = null;

function localNowMs(): number {
  return performance.timeOrigin + performance.now();
}

/** One round: a few samples, and the offset from the one with the shortest round trip. */
async function syncRound(): Promise<void> {
  const conn = connect();
  if (!conn) return;
  let best: { rtt: number; offset: number } | null = null;
  for (let i = 0; i < SAMPLES; i++) {
    try {
      const t0 = localNowMs();
      const { serverNow } = await conn.client.action(api.clock.now, {});
      const t1 = localNowMs();
      if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, offset: serverNow - (t0 + t1) / 2 };
    } catch {
      break; // offline: keep the last offset
    }
  }
  if (best) {
    offsetMs = best.offset;
    bestRttMs = best.rtt;
    synced = true;
  }
}

/** Start syncing with the server clock. Safe to call more than once. Returns a stop function. */
export function startClockSync(): () => void {
  if (timer === null && connect()) {
    void syncRound();
    timer = setInterval(() => void syncRound(), RESYNC_MS);
  }
  return () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
}

/** World time in seconds, by the server's clock. Until the first sync it is the local clock. */
export function worldTime(): number {
  return (localNowMs() + offsetMs) / 1000;
}

/** Whether `worldTime()` is following the server yet, and how sure it is. */
export function clockStatus(): { synced: boolean; offsetMs: number; roundTripMs: number } {
  return { synced, offsetMs, roundTripMs: bestRttMs };
}

/** The clock's law and the world's first event, for the day's number. */
export interface WorldClock {
  dayLengthSeconds: number;
  /** World seconds of the main reality's first event; null before there is one. */
  genesisSeconds: number | null;
}

/** The main reality's day length and first event, live. Null while unknown or with no server. */
export function watchWorldClock(callback: (clock: WorldClock | null) => void): () => void {
  const conn = connect();
  if (!conn) {
    callback(null);
    return () => {};
  }
  return conn.client.onUpdate(api.clock.state, { reality: "main" }, (s) =>
    callback({ dayLengthSeconds: s.dayLengthSeconds, genesisSeconds: s.genesisAt === null ? null : s.genesisAt / 1000 }),
  );
}
