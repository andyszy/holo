/**
 * How many people are here now, for a later "3 here now" in the drawer pill.
 * A tiny store that React can read with useSyncExternalStore:
 *
 *   const here = useSyncExternalStore(hereNow.subscribe, hereNow.get, hereNow.get);
 *
 * `count` is every citizen present by the law's timeout, this browser's own
 * citizen included when they are present; `others` leaves them out. It
 * changes only when someone arrives or leaves, never per frame. The people
 * layer (People.ts) keeps it up to date; nothing else writes it.
 */
export interface HereNow {
  count: number;
  others: number;
}

const ZERO: HereNow = { count: 0, others: 0 };
let current: HereNow = ZERO;
const listeners = new Set<() => void>();

export const hereNow = {
  get(): HereNow {
    return current;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** The people layer's way in. Calls listeners only when a number changes. */
  set(count: number, others: number): void {
    if (count === current.count && others === current.others) return;
    current = { count, others };
    for (const l of listeners) l();
  },
  reset(): void {
    hereNow.set(0, 0);
  },
};
