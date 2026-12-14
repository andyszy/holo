"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { FONT } from "../kit";
import { Z_CHROME } from "./style";

/** Where a click on the world landed, and which click it was (a new click starts the tip again). */
export interface TipAt {
  id: number;
  x: number;
  y: number;
}

/** The keys that walk (walker.ts): pressing one puts the tip away. */
export const WALKING_KEYS: ReadonlySet<string> = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"]);

/** How long the tip stays, and its fade at the end; the CSS (`chrome-toast-out`) fades over 150 ms. */
const TIP_MS = 4000;
const TIP_FADE_MS = 150;
/** The tip keeps this far from the window's edges, and stands this far below the pointer. */
const MARGIN = 12;
const BELOW = 18;

/**
 * The one piece of help shown outside the `?` menu, by the owner's wish: a
 * click on the world that did not drag says how to get about. Placed once,
 * under the pointer and inside the window; it never takes the pointer.
 */
export default function WorldTip({ at, onDone }: { at: TipAt; onDone(): void }) {
  const el = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);

  // One layout read, when the tip appears: keep it inside the window, above the pointer if there is no room below.
  useLayoutEffect(() => {
    const tip = el.current;
    if (!tip) return;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const left = Math.max(MARGIN, Math.min(at.x - w / 2, window.innerWidth - w - MARGIN));
    const below = at.y + BELOW;
    const top = below + h + MARGIN <= window.innerHeight ? below : Math.max(MARGIN, at.y - BELOW - h);
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    tip.style.visibility = "visible";
  }, [at]);

  useEffect(() => {
    const fade = window.setTimeout(() => setLeaving(true), TIP_MS - TIP_FADE_MS);
    const gone = window.setTimeout(onDone, TIP_MS);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(gone);
    };
  }, [onDone]);

  return (
    <div
      ref={el}
      role="status"
      className={leaving ? "glass chrome-toast-out" : "glass chrome-toast"}
      data-glass=""
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        visibility: "hidden",
        zIndex: Z_CHROME,
        pointerEvents: "none",
        width: "max-content",
        maxWidth: `calc(100vw - ${2 * MARGIN}px)`,
        minHeight: 32,
        padding: "7px 14px",
        font: `600 13.5px/1.35 ${FONT}`,
        textAlign: "center",
      }}
    >
      Drag to look around. Walk with W A S D or the arrow keys.
    </div>
  );
}
