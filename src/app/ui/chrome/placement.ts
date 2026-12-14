/**
 * Where the chrome's centred pieces go. "Build something", the composer and
 * the toasts are centred in the part of the world still visible beside the
 * drawer, and kept clear of the row of buttons at the bottom right.
 */
import { useEffect, useState, useSyncExternalStore } from "react";

import { EDGE, GAP } from "./style";

/** A phone: the drawer is a bottom sheet, the walking pad sits bottom left. */
export const PHONE_QUERY = "(max-width: 700px)";

/** The drawer's width on a computer: its navigation alone, and with a page open beside it. */
export const DRAWER_NAV_WIDTH = 232;
export const DRAWER_PAGE_WIDTH = 660;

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

/** An element's width, kept current. Pass the setter as the element's `ref`. */
export function useWidth(): [(el: HTMLElement | null) => void, number] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, el ? width : 0];
}

/**
 * The horizontal centre, in CSS pixels from the left, for a piece `width`
 * wide on the bottom edge, and whether it must rise above the button row
 * because there is no room beside it.
 */
export function placeLow(viewport: number, drawer: number, row: number, width: number): { center: number; raised: boolean } {
  const left = drawer;
  const center = (left + viewport) / 2;
  const limit = viewport - EDGE - row - GAP;
  if (row === 0 || center + width / 2 <= limit) return { center, raised: false };
  if (width <= limit - left - 2 * GAP) return { center: (left + limit) / 2, raised: false };
  return { center, raised: true };
}
