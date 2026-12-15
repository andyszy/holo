"use client";

import { type CSSProperties, useEffect, useRef } from "react";

import type { Site } from "@/net";
import type { HoloView } from "../../engine";
import { aboutMinutes, FONT } from "../kit";
import { Z_CHROME } from "./style";

/** A label shows when the eye is within this many metres of a site's sign. */
const NEAR_METERS = 14;
/** How high over the ground the caption's last line stands: a little above the top of the site's sign. */
const LIFT_METERS = 1.85;
const MOST = 3;

/** The twinkle caption's look: white text, a soft dark shadow to read over sky, sea and sand, no box. */
const caption: CSSProperties = {
  color: "#fff",
  textShadow: "0 1px 2px rgba(0, 0, 0, 0.6), 0 0 10px rgba(0, 0, 0, 0.35)",
  filter: "drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.55))",
};

/**
 * A caption over each of the nearest live construction sites: the site's title,
 * then "Under construction · mika · about 25 min" smaller. Plain text with a
 * soft shadow, like the caption over a twinkle (the same type and shadow as
 * src/world/beings/hookup.ts, copied here): a label fixed to a place in the
 * world is never glass. They move every frame, so they are positioned by
 * writing straight to their style from an animation-frame loop, never through
 * React state.
 */
export default function SiteLabels({ sites, view }: { sites: Site[]; view: HoloView }) {
  const slots = useRef<(HTMLDivElement | null)[]>([]);
  const titles = useRef<(HTMLSpanElement | null)[]>([]);
  const lines = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    if (sites.length === 0) return;
    const ground = new Map<string, number>();
    let frame = 0;
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const now = Date.now();
      const near: { site: Site; x: number; y: number; distance: number }[] = [];
      for (const site of sites) {
        let g = ground.get(site.id);
        if (g === undefined) {
          g = view.groundHeight(site.x, site.z);
          ground.set(site.id, g);
        }
        const p = view.project(site.x, g + LIFT_METERS, site.z);
        if (p && p.distance <= NEAR_METERS) near.push({ site, ...p });
      }
      near.sort((a, b) => a.distance - b.distance);
      for (let i = 0; i < MOST; i++) {
        const slot = slots.current[i];
        const title = titles.current[i];
        const line = lines.current[i];
        if (!slot || !title || !line) continue;
        const hit = near[i];
        if (!hit) {
          slot.style.visibility = "hidden";
          continue;
        }
        const words = `Under construction · ${hit.site.by} · ${aboutMinutes(hit.site.doneAbout - now)}`;
        if (title.textContent !== hit.site.title) title.textContent = hit.site.title;
        if (line.textContent !== words) line.textContent = words;
        slot.style.transform = `translate(${hit.x.toFixed(1)}px, ${hit.y.toFixed(1)}px) translate(-50%, -100%)`;
        slot.style.visibility = "visible";
      }
    };
    frame = window.requestAnimationFrame(tick);
    const hideAll = slots.current;
    return () => {
      window.cancelAnimationFrame(frame);
      for (const slot of hideAll) if (slot) slot.style.visibility = "hidden";
    };
  }, [sites, view]);

  return (
    <div aria-hidden style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: Z_CHROME - 1, overflow: "hidden" }}>
      {Array.from({ length: MOST }, (_, i) => (
        <div
          key={i}
          ref={(el) => {
            slots.current[i] = el;
          }}
          style={{ ...caption, position: "absolute", left: 0, top: 0, visibility: "hidden", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", willChange: "transform" }}
        >
          <span
            ref={(el) => {
              titles.current[i] = el;
            }}
            style={{ maxWidth: 380, font: `600 15px/1.2 ${FONT}`, textWrap: "balance" }}
          />
          <span
            ref={(el) => {
              lines.current[i] = el;
            }}
            style={{ marginTop: 2, font: `500 12.5px/1.25 ${FONT}`, color: "rgba(255,255,255,0.9)", whiteSpace: "nowrap" }}
          />
        </div>
      ))}
    </div>
  );
}
