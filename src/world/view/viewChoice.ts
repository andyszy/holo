/**
 * Which view a person last chose, kept in this browser's localStorage so it
 * comes back on the next visit, and a visitor's look for this session. First
 * person is where everyone starts.
 */

export type ViewMode = "first" | "third";

export const VIEW_KEY = "holo-view";
/** sessionStorage: a visitor has no name, so their own figure is dressed from this instead. */
export const VISITOR_LOOK_KEY = "holo-visitor-look";

type Store = Pick<Storage, "getItem" | "setItem">;

/** The view to start in: the one last chosen here, or first person. */
export function loadView(store: Store | null | undefined): ViewMode {
  try {
    return store?.getItem(VIEW_KEY) === "third" ? "third" : "first";
  } catch {
    return "first";
  }
}

export function saveView(store: Store | null | undefined, mode: ViewMode): void {
  try {
    store?.setItem(VIEW_KEY, mode);
  } catch {
    // Storage full or blocked: the choice lasts until the page closes.
  }
}

/**
 * The name a visitor's own figure is dressed from: made up once per browser
 * session and kept, so they look the same until the tab closes. Nobody else
 * sees a visitor, so it never leaves this browser.
 */
export function visitorLook(store: Store | null | undefined, random: () => number = Math.random): string {
  try {
    const kept = store?.getItem(VISITOR_LOOK_KEY);
    if (kept) return kept;
  } catch {
    // Fall through to a fresh one.
  }
  const made = `visitor-${Math.floor(random() * 0x7fffffff).toString(36)}`;
  try {
    store?.setItem(VISITOR_LOOK_KEY, made);
  } catch {
    // Kept for this page only.
  }
  return made;
}
