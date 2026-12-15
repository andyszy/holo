"use client";

/**
 * The facts the status language reads (src/app/ui/status.ts), shared by the
 * world's cards and the drawer: who is present, the agents at work, the
 * steward's sky, the citizens, and the signed-in citizen's own keys. One set
 * of subscriptions for the whole page, opened by the first component that
 * reads it and closed after the last one goes. Every part is public but
 * `mine`, which the server gives only to its own citizen.
 */
import { useSyncExternalStore } from "react";

import { useNow } from "./drawer/useNow";
import { agentsAtWorkNow } from "./counts";

import { type Citizen, type Presence, watchCitizens, watchPopulation, watchPresence } from "@/net";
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
}

let state: StatusWorld = { presence: [], atWork: [], sky: null, citizens: undefined, mine: [], population: null };
const listeners = new Set<() => void>();
let stops: (() => void)[] = [];

function update(part: Partial<StatusWorld>): void {
  state = { ...state, ...part };
  for (const l of listeners) l();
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

/** The two counts the pill shows and the Citizens page says in words, from one place so they never disagree. */
export function useCounts(): { citizens: number | null; agents: number } {
  const world = useStatusWorld();
  const now = useNow(5000);
  return { citizens: world.population, agents: agentsAtWorkNow(world.atWork, now) };
}
