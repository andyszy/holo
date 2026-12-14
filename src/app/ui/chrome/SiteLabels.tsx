"use client";

import { useEffect, useRef } from "react";

import type { Site } from "@/net";
import type { HoloView } from "../../engine";
import { aboutMinutes, FONT } from "../kit";
import { Z_CHROME } from "./style";

/** A label shows when the eye is within this many metres of a site's sign. */
const NEAR_METERS = 14;
/** How high over the ground the label floats. */
const LIFT_METERS = 2.4;
const MOST = 3;

/**
 * Small glass labels over the nearest live construction sites. They move every
 * frame, so they are positioned by writing straight to their style from an
 * animation-frame loop, never through React state.
 */
export default function SiteLabels({ sites, view }: { sites: Site[]; view: HoloView }) {
  const slots = useRef<(HTMLDivElement | null)[]>([]);
  const texts = useRef<(HTMLSpanElement | null)[]>([]);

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
        const text = texts.current[i];
        if (!slot || !text) continue;
        const hit = near[i];
        if (!hit) {
          slot.style.visibility = "hidden";
          continue;
        }
        const words = `Under construction · ${hit.site.title} · ${hit.site.by} · ${aboutMinutes(hit.site.doneAbout - now)}`;
        if (text.textContent !== words) text.textContent = words;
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
          style={{ position: "absolute", left: 0, top: 0, visibility: "hidden", display: "flex", flexDirection: "column", alignItems: "center", willChange: "transform" }}
        >
          <span
            ref={(el) => {
              texts.current[i] = el;
            }}
            className="glass"
            data-glass=""
            style={{ minHeight: 32, padding: "0 14px", borderRadius: 16, font: `600 13.5px/1 ${FONT}`, whiteSpace: "nowrap" }}
          />
          <span style={{ width: 2, height: 30, background: "linear-gradient(rgba(255,255,255,0.85), rgba(255,255,255,0))" }} />
        </div>
      ))}
    </div>
  );
}
