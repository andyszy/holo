"use client";

/**
 * The facts the status language reads (src/app/ui/status.ts), shared by the
 * world's cards and the drawer: who is present, the agents at work, the
 * steward's sky, the citizens, the visitor count and the signed-in citizen's
 * own keys. The first component that reads these facts opens the subscriptions
 * for the whole page and the last one closes them. Every part is public but
 * `mine`, which the server gives only to its own citizen.
 */
import { useSyncExternalStore } from "react";

import { LAW } from "../../../convex/law";
import { useNow } from "./drawer/useNow";
import { agentsAtWorkNow, visitorsSince } from "./counts";

import { type Citizen, type Presence, watchCitizens, watchPopulation, watchPresence, watchVisitorsHere, worldTime } from "@/net";
import { type AgentAtWork, type MyKey, type StewardSkyState, watchAgentsAtWork, watchMyKeys, watchStewardSky } from "@/net/beings";

export interface StatusWorld {
  presence: readonly Presence[];
  atWork: readonly AgentAtWork[];
  sky: StewardSkyState | null;
  /** Undefined until the server answers; null with no server. */
  citizens: readonly Citizen[] | null | undefined;
  mine: readonly MyKey[];
  /** How many citizens there are (the drawer's pill and the Citizens page both say this one). */
  population: number | null;
  /** Null until the server answers, or with no server. */
  visitors: number | null;
}

let state: StatusWorld = { presence: [], atWork: [], sky: null, citizens: undefined, mine: [], population: null, visitors: null };
const listeners = new Set<() => void>();
let stops: (() => void)[] = [];

function update(part: Partial<StatusWorld>): void {
  state = { ...state, ...part };
  for (const l of listeners) l();
}

/**
 * Change the question as soon as the rounded cutoff moves, even if no page has
 * spoken. The old question stays open until the new one has answered, so a slow
 * connection still shows a count.
 */
function watchVisitorCount(): () => void {
  // The question that has answered, and a newer one still waiting for its first answer.
  let current: (() => void) | null = null;
  let waiting: (() => void) | null = null;
  let timer = 0;
  const refresh = () => {
    const now = worldTime() * 1000;
    const since = visitorsSince(now);
    waiting?.();
    let answered = false;
    let stopThis: (() => void) | null = null;
    const promote = () => {
      if (!stopThis || !answered || waiting !== stopThis) return;
      current?.();
      current = stopThis;
      waiting = null;
    };
    stopThis = watchVisitorsHere(since, (visitors) => {
      answered = true;
      promote();
      update({ visitors });
    });
    waiting = stopThis;
    // With no server the answer came at once, before the stop function existed.
    promote();
    // A report exactly at the cutoff still counts through this millisecond.
    const nextCutoff = since + LAW.natural.presence.visitorSeenSeconds * 1000;
    timer = window.setTimeout(refresh, nextCutoff - now + 1);
  };
  refresh();
  return () => {
    window.clearTimeout(timer);
    waiting?.();
    current?.();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    stops = [
      watchPresence((presence) => update({ presence })),
      watchAgentsAtWork((atWork) => update({ atWork })),
      watchStewardSky((sky) => update({ sky })),
      watchCitizens((citizens) => update({ citizens })),
      watchMyKeys((mine) => update({ mine })),
      watchPopulation((population) => update({ population })),
      watchVisitorCount(),
    ];
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      for (const stop of stops) stop();
      stops = [];
    }
  };
}

const read = () => state;

export function useStatusWorld(): StatusWorld {
  return useSyncExternalStore(subscribe, read, read);
}

/** The pill and the Citizens page share these three counts. */
export function useCounts(): { citizens: number | null; visitors: number; agents: number } {
  const world = useStatusWorld();
  const now = useNow(5000);
  return { citizens: world.population, visitors: world.visitors ?? 0, agents: agentsAtWorkNow(world.atWork, now) };
}
