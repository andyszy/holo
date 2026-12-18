/**
 * Which view a person last chose, kept in this browser's localStorage so it
 * comes back on the next visit. First person is where everyone starts.
 */

export type ViewMode = "first" | "third";

export const VIEW_KEY = "holo-view";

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
