/**
 * Where the chrome's centred pieces go, clear of the drawer and both button rows.
 */
import { useCallback, useState, useSyncExternalStore } from "react";

import { EDGE, GAP } from "./style";

/** A phone: the drawer is a bottom sheet, the walking pad sits bottom left. */
export const PHONE_QUERY = "(max-width: 700px)";

/** The drawer's width on a computer: its navigation alone, and with a page open beside it. */
export const DRAWER_NAV_WIDTH = 232;
export const DRAWER_PAGE_WIDTH = 660;
/** On narrow computers the page replaces the nav, as on a phone (globals.css). */
export const COMPACT_DRAWER_QUERY = "(max-width: 980px)";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export function useViewportWidth(): number {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => window.innerWidth,
    () => 1280,
  );
}

export function useViewportHeight(): number {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener("resize", onChange);
      return () => window.removeEventListener("resize", onChange);
    },
    () => window.innerHeight,
    () => 800,
  );
}

/** A phone keyboard can cover the bottom of the layout viewport without resizing it. */
export function useKeyboardInset(active: boolean): number {
  return useSyncExternalStore(
    (onChange) => {
      const screen = active && window.visualViewport;
      if (!screen) return () => {};
      screen.addEventListener("resize", onChange);
      screen.addEventListener("scroll", onChange);
      return () => {
        screen.removeEventListener("resize", onChange);
        screen.removeEventListener("scroll", onChange);
      };
    },
    () => {
      const screen = active && window.visualViewport;
      return screen ? Math.max(0, window.innerHeight - screen.height - screen.offsetTop) : 0;
    },
    () => 0,
  );
}

/** An element's border box, kept current. Pass the setter as the element's `ref`. */
export function useSize(axis: "width" | "height") {
  const [size, setSize] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const measure = () => setSize(el.getBoundingClientRect()[axis]);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [axis]);
  return [ref, size] as const;
}

/**
 * In the bottom row, just after the account and balance pills (or the drawer's edge), so the box reads as spending
 * that balance; as wide as the row leaves, up to 720. Rise above the row only when that would leave it cramped.
 */
export function placeBuildBox(viewport: number, drawer: number, account: number, row: number) {
  const left = drawer ? drawer + EDGE : EDGE + account + GAP;
  const right = viewport - EDGE - row - 2 * GAP;
  const raised = !row || (!drawer && !account) || right - left < 380;
  const width = Math.min(720, raised ? viewport - drawer - 2 * EDGE : right - left);
  return { width, left: raised ? (viewport + drawer - width) / 2 : left, raised };
}
